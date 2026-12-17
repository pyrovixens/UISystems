import './env.js';
import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'node:url';
import { db, initDb, MODULOS, tx } from './db.js';

const ALL = { leer: 1, escribir: 1, modificar: 1, borrar: 1 };
const RW = { leer: 1, escribir: 1, modificar: 1, borrar: 0 };
const R = { leer: 1, escribir: 0, modificar: 0, borrar: 0 };

export async function seed({ demo = true } = {}) {
  await initDb();
  await tx(async () => {
    const addRol = async (nombre, descripcion, perms, sistema = 0, accesoGlobal = 0) => {
      const id = (await db.run('INSERT INTO roles (nombre, descripcion, sistema, acceso_global) VALUES (?,?,?,?)', nombre, descripcion, sistema, accesoGlobal)).lastInsertRowid;
      for (const m of MODULOS) {
        const p = perms(m) || {};
        await db.run('INSERT INTO permisos (rol_id, modulo, leer, escribir, modificar, borrar) VALUES (?,?,?,?,?,?)',
          id, m, p.leer || 0, p.escribir || 0, p.modificar || 0, p.borrar || 0);
      }
      return id;
    };
    const admin = await addRol('Administrador', 'Acceso total al sistema', () => ALL, 1, 1);
    await addRol('Supervisor', 'Revisión de escalamientos, fallas, chequeos e inventarios',
      (m) => (['usuarios', 'roles', 'auditoria'].includes(m) ? R : ALL), 0, 1);
    await addRol('Líder de Postura', 'Chequeos, cuadraturas, ingresos de inventario y reporte de fallas (escala a Supervisor)',
      (m) => (['inventario', 'implementos', 'chequeos', 'fallas', 'prendas', 'vestimenta'].includes(m) ? RW
        : ['usuarios', 'roles', 'auditoria', 'reglas', 'revisiones', 'inventario_epp'].includes(m) ? null : R));
    await addRol('Brigadista', 'Reporte de fallas, faltantes y chequeos de postura (escala a Supervisor)',
      (m) => (m === 'fallas' ? { leer: 1, escribir: 1 } : m === 'chequeos' ? { leer: 1, escribir: 1 } : ['usuarios', 'roles', 'auditoria', 'revisiones', 'inventario_epp'].includes(m) ? null : R));

    await db.run('INSERT INTO usuarios (username, password_hash, nombre, rol_id) VALUES (?,?,?,?)',
      'admin', bcrypt.hashSync('admin123', 10), 'Administrador', admin);

    const reglas = [
      ['*', 'critica', 'Dejar la unidad FUERA DE SERVICIO de inmediato, informar al oficial a cargo y solicitar reparación urgente.', 'fuera_de_servicio'],
      ['*', 'alta', 'Informar al oficial a cargo, evaluar operatividad y gestionar reparación o reemplazo prioritario.', 'con_observaciones'],
      ['*', 'media', 'Registrar la observación, programar reparación y reponer el implemento desde bodega.', 'con_observaciones'],
      ['*', 'baja', 'Registrar para mantención programada.', null],
      ['vehiculo', 'critica', 'Retirar el vehículo de servicio, trasladar a taller mecánico y activar unidad de reemplazo.', 'fuera_de_servicio'],
      ['vehiculo', 'alta', 'Solicitar revisión mecánica dentro de 24 h; restringir salidas a emergencias imprescindibles.', 'con_observaciones'],
      ['epp', 'alta', 'Retirar el EPP de uso inmediatamente y reemplazar desde bodega antes del próximo turno. No usar equipo dañado.', 'con_observaciones'],
      ['faltante', 'media', 'Verificar en otras unidades/bodega, levantar acta de pérdida si corresponde y reponer el implemento.', 'con_observaciones'],
      ['faltante', 'alta', 'Reponer de inmediato el implemento crítico faltante; informar al oficial y levantar acta de pérdida.', 'con_observaciones'],
      ['comunicaciones', 'alta', 'Reemplazar el equipo de radio por uno de reserva y enviar a servicio técnico.', 'con_observaciones'],
      ['medico', 'alta', 'Reponer insumos médicos de inmediato; verificar fechas de vencimiento del botiquín.', 'con_observaciones'],
      ['infraestructura', '*', 'Informar a administración del cuartel y solicitar mantención de instalaciones.', null],
    ];
    for (const r of reglas) {
      await db.run('INSERT INTO reglas_medidas (categoria, severidad, medida, estado_unidad) VALUES (?,?,?,?)', ...r);
    }

    if (!demo) return;
    const ins = async (sql, ...p) => (await db.run(sql, ...p)).lastInsertRowid;
    const c1 = await ins('INSERT INTO cuarteles (codigo, nombre, direccion, telefono) VALUES (?,?,?,?)', 'C-01', 'Primer Cuartel', 'Av. Principal 123', '+56 2 2222 0001');
    const c2 = await ins('INSERT INTO cuarteles (codigo, nombre, direccion, telefono) VALUES (?,?,?,?)', 'C-02', 'Segundo Cuartel', 'Calle Norte 456', '+56 2 2222 0002');
    const u1 = await ins('INSERT INTO unidades (cuartel_id, codigo, nombre, tipo, patente) VALUES (?,?,?,?,?)', c1, 'B-1', 'Bomba B-1', 'vehiculo', 'ABCD-12');
    const u2 = await ins('INSERT INTO unidades (cuartel_id, codigo, nombre, tipo, patente) VALUES (?,?,?,?,?)', c1, 'R-1', 'Rescate R-1', 'vehiculo', 'EFGH-34');
    await ins('INSERT INTO unidades (cuartel_id, codigo, nombre, tipo) VALUES (?,?,?,?)', c1, 'OF-1', 'Oficina Guardia', 'oficina');
    await ins('INSERT INTO unidades (cuartel_id, codigo, nombre, tipo, patente) VALUES (?,?,?,?,?)', c2, 'B-2', 'Bomba B-2', 'vehiculo', 'IJKL-56');

    const imp = (codigo, nombre, categoria) => ins('INSERT INTO implementos (codigo, nombre, categoria) VALUES (?,?,?)', codigo, nombre, categoria);
    const i = {
      manguera: await imp('H-001', 'Manguera 52 mm x 15 m', 'herramienta'),
      pitón: await imp('H-002', 'Pitón regulable', 'herramienta'),
      hacha: await imp('H-003', 'Hacha de bombero', 'herramienta'),
      era: await imp('E-001', 'Equipo de respiración autónoma (ERA)', 'epp'),
      radio: await imp('C-001', 'Radio portátil', 'comunicaciones'),
      botiquin: await imp('M-001', 'Botiquín de primeros auxilios', 'medico'),
      extintor: await imp('H-004', 'Extintor PQS 10 kg', 'herramienta'),
      cizalla: await imp('H-005', 'Cizalla hidráulica', 'herramienta'),
    };
    const inv = 'INSERT INTO inventario (unidad_id, implemento_id, cantidad_esperada, cantidad_actual, numero_serie, fecha_vencimiento) VALUES (?,?,?,?,?,?)';
    await ins(inv, u1, i.manguera, 10, 10, null, null);
    await ins(inv, u1, i.pitón, 4, 4, null, null);
    await ins(inv, u1, i.hacha, 2, 2, null, null);
    await ins(inv, u1, i.era, 4, 4, 'ERA-1001', '2027-01-05');
    await ins(inv, u1, i.radio, 3, 3, null, null);
    await ins(inv, u1, i.extintor, 2, 2, null, '2026-12-01');
    await ins(inv, u2, i.cizalla, 1, 1, 'CZ-55', null);
    await ins(inv, u2, i.botiquin, 2, 2, null, '2027-06-30');
    await ins(inv, u2, i.radio, 2, 2, null, null);

    const per = (rut, nombre, apellido, rango, cuartel) => ins('INSERT INTO personal (rut, nombre, apellido, rango, cargo, cuartel_id) VALUES (?,?,?,?,?,?)', rut, nombre, apellido, rango, 'Bombero', cuartel);
    const p1 = await per('11.111.111-1', 'Juan', 'Pérez', 'Teniente', c1);
    const p2 = await per('22.222.222-2', 'María', 'González', 'Bombero', c1);
    const p3 = await per('33.333.333-3', 'Pedro', 'Soto', 'Maquinista', c1);
    const dot = 'INSERT INTO dotaciones (unidad_id, personal_id, turno, funcion, fecha_inicio) VALUES (?,?,?,?,?)';
    await ins(dot, u1, p1, 'Día', 'Jefe de máquina', '2026-01-01');
    await ins(dot, u1, p3, 'Día', 'Conductor', '2026-01-01');
    await ins(dot, u1, p2, 'Día', 'Pitonero', '2026-01-01');

    const pr = (n, t, s, ma, mo, v) => ins('INSERT INTO prendas (nombre, tipo, sublinea, marca, modelo, vida_util_meses) VALUES (?,?,?,?,?,?)', n, t, s, ma, mo, v);
    const chaqueta = await pr('Chaqueta Estructural', 'Estructural', 'Chaqueta Estructural', 'Rosenbauer', 'Fire Flex', 60);
    const casco = await pr('Casco', 'EPP', 'Casco', 'MSA', 'Gallet F1XF', 120);
    const botas = await pr('Botas', 'Calzado', 'Botas', 'Haix', 'Fire Hero 2', 36);
    const extrasPrendas = [
      ['Guantes', 'EPP', 'Guantes', 12],
      ['Protección Ocular', 'EPP', 'Protección Ocular', 24],
      ['Protección Respiratoria', 'EPP', 'Protección Respiratoria', 60],
      ['Protección Auditiva', 'EPP', 'Protección Auditiva', 24],
      ['Arnés', 'EPP', 'Arnés', 60],
      ['Linterna', 'EPP', 'Linterna', null],
      ['Botas Estructurales', 'Calzado', 'Botas Estructurales', 36],
      ['Botas Forestales', 'Calzado', 'Botas Forestales', 36],
      ['Botín de Seguridad', 'Calzado', 'Botín de Seguridad', 24],
      ['Zapato de Cuartel', 'Calzado', 'Zapato de Cuartel', 24],
      ['Pantalón Estructural', 'Estructural', 'Pantalón Estructural', 60],
      ['Esclavina', 'Estructural', 'Esclavina', 36],
      ['Suspensores', 'Estructural', 'Suspensores', null],
      ['Polera', 'Uniforme', 'Polera', null],
      ['Pantalón de Faena', 'Uniforme', 'Pantalón de Faena', null],
      ['Parka', 'Uniforme', 'Parka', null],
      ['Camisa', 'Uniforme', 'Camisa', null],
      ['Gorro / Jockey', 'Uniforme', 'Gorro / Jockey', null],
    ];
    for (const [n, t, s, v] of extrasPrendas) await pr(n, t, s, null, null, v);
    const ves = 'INSERT INTO vestimenta (personal_id, prenda_id, talla, modelo, fecha_entrega, fecha_vencimiento) VALUES (?,?,?,?,?,?)';
    await ins(ves, p1, chaqueta, 'L', null, '2022-03-01', '2027-03-01');
    await ins(ves, p1, casco, null, 'Gallet F1XF', '2020-01-10', '2030-01-10');
    await ins(ves, p2, botas, '38', null, '2024-01-01', '2026-12-30');

    const epp = 'INSERT INTO inventario_epp (prenda_id, talla, stock_bodega, stock_minimo, ubicacion, actualizado) VALUES (?,?,?,?,?,?)';
    await ins(epp, chaqueta, 'L', 6, 3, 'Bodega Central · Estante A1', '2026-01-01 09:00:00');
    await ins(epp, casco, 'Gallet F1XF', 10, 4, 'Bodega Central · Estante A2', '2026-01-01 09:00:00');
    await ins(epp, botas, '38', 4, 2, 'Bodega Central · Estante B1', '2026-01-01 09:00:00');
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await initDb();
  const count = Number((await db.get('SELECT COUNT(*) AS n FROM usuarios')).n);
  if (count) console.log('La base ya tiene datos; no se ejecutó seed.');
  else { await seed(); console.log('Seed OK. admin / admin123'); }
  await db.close();
}
