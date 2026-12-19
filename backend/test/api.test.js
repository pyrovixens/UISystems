process.env.DB_PATH = ':memory:';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createApp } = await import('../src/app.js');
const { seed } = await import('../src/seed.js');
const { db, initDb } = await import('../src/db.js');
await initDb();
await seed();

const server = createApp().listen(0);
const base = `http://localhost:${server.address().port}/api`;
const call = async (path, { method = 'GET', body, token } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, data: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.arrayBuffer() };
};

test('flujo completo', async (t) => {
  t.after(() => server.close());

  // Healthcheck y cabeceras de seguridad
  const hRes = await fetch(`${base}/health`);
  assert.equal(hRes.status, 200);
  assert.equal(hRes.headers.get('x-powered-by'), null);
  assert.equal(hRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(hRes.headers.get('x-frame-options'), 'SAMEORIGIN');
  const health = await hRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.db, 'ok');
  assert.equal(health.db_engine, 'sqlite');

  assert.equal((await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'mala' } })).status, 401);
  const { data: { token } } = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'admin123' } });
  assert.ok(token);
  assert.equal((await call('/unidades')).status, 401);

  const unidades = (await call('/unidades', { token })).data;
  const b1 = unidades.find((u) => u.codigo === 'B-1');
  assert.equal((await call(`/unidades/${b1.id}`, { token })).data.codigo, 'B-1');

  // Cuadratura con faltante y daño -> fallas automáticas + unidad con observaciones
  const inv = (await call(`/inventario?unidad_id=${b1.id}`, { token })).data;
  const mang = inv.find((i) => i.implemento.startsWith('Manguera'));
  const era = inv.find((i) => i.implemento.includes('ERA'));
  const r = await call('/chequeos', { method: 'POST', token, body: { unidad_id: b1.id, tipo: 'cuadratura', detalles: [
    { inventario_id: mang.id, cantidad_contada: 8, estado: 'ok' },
    { inventario_id: era.id, cantidad_contada: 4, estado: 'danado', observacion: 'Válvula con fuga' },
  ] } });
  assert.equal(r.status, 201);
  assert.equal(r.data.resultado, 'con_observaciones');
  assert.equal(r.data.fallas.length, 2);
  assert.equal((await db.get('SELECT cantidad_actual FROM inventario WHERE id=?', mang.id)).cantidad_actual, 8);
  assert.equal((await call(`/unidades/${b1.id}`, { token })).data.estado, 'con_observaciones');

  // Falla crítica -> fuera de servicio; al cerrarla vuelve a con_observaciones
  const f = await call('/fallas', { method: 'POST', token, body: { unidad_id: b1.id, titulo: 'Frenos', categoria: 'vehiculo', severidad: 'critica' } });
  assert.match(f.data.medida_sugerida, /taller/);
  assert.equal((await call(`/unidades/${b1.id}`, { token })).data.estado, 'fuera_de_servicio');
  await call(`/fallas/${f.data.id}`, { method: 'PUT', token, body: { estado: 'cerrada' } });
  assert.equal((await call(`/unidades/${b1.id}`, { token })).data.estado, 'con_observaciones');

  // Renombrar roles predefinidos (incluido el rol de sistema)
  const rolesList = (await call('/roles', { token })).data;
  const rolSistema = rolesList.find((x) => x.sistema);
  assert.equal((await call(`/roles/${rolSistema.id}`, { method: 'PUT', token, body: { nombre: '   ' } })).status, 400);
  const renRes = await call(`/roles/${rolSistema.id}`, { method: 'PUT', token, body: { nombre: 'Jefatura General', descripcion: 'Control total' } });
  assert.equal(renRes.status, 200);
  assert.equal((await call('/auth/me', { token })).data.rol, 'Jefatura General');

  // Rol solo lectura -> 403 al escribir + ficha respeta permisos
  const rol = await call('/roles', { method: 'POST', token, body: { nombre: 'Lector', permisos: { unidades: { leer: true } } } });
  assert.equal((await call('/usuarios', { method: 'POST', token, body: { username: 'debil', password: '123', rol_id: rol.data.id } })).status, 400);
  const uLector = await call('/usuarios', { method: 'POST', token, body: { username: 'lector', password: 'Lector123', rol_id: rol.data.id, personal_id: 1 } });
  await call(`/usuarios/${uLector.data.id}`, { method: 'PUT', token, body: { nombre: 'Lector Demo' } });
  assert.equal((await db.get('SELECT personal_id FROM usuarios WHERE id=?', uLector.data.id)).personal_id, 1);

  const lt = (await call('/auth/login', { method: 'POST', body: { username: 'lector', password: 'Lector123' } })).data.token;
  assert.equal((await call('/unidades', { token: lt })).status, 200);
  assert.equal((await call('/unidades', { method: 'POST', token: lt, body: { nombre: 'X' } })).status, 403);
  assert.equal((await call('/inventario', { token: lt })).status, 403);

  const fichaAdmin = (await call(`/unidades/${b1.id}/ficha`, { token })).data;
  assert.equal(fichaAdmin.unidad.codigo, 'B-1');
  assert.ok(fichaAdmin.inventario.length > 0);
  assert.ok(fichaAdmin.dotaciones.length > 0);
  assert.ok(fichaAdmin.fallas.length >= 2);
  assert.ok(fichaAdmin.chequeos.length >= 1);

  const fichaLector = (await call(`/unidades/${b1.id}/ficha`, { token: lt })).data;
  assert.equal(fichaLector.unidad.codigo, 'B-1');
  assert.equal(fichaLector.inventario, null);
  assert.equal(fichaLector.fallas, null);

  // Filtros nuevos (inventario descuadrado / por vencer, fallas, chequeos, auditoria)
  const desc = (await call('/inventario?descuadrados=1', { token })).data;
  assert.ok(desc.some((x) => x.id === mang.id));
  const fAltas = (await call(`/fallas?unidad_id=${b1.id}&severidad=alta`, { token })).data;
  assert.ok(fAltas.length >= 1);
  const chCuad = (await call(`/chequeos?unidad_id=${b1.id}&tipo=cuadratura&resultado=con_observaciones`, { token })).data;
  assert.ok(chCuad.length >= 1);
  const aud = (await call('/auditoria?modulo=fallas&accion=crear', { token })).data;
  assert.ok(aud.length >= 1 && aud.every((a) => a.modulo === 'fallas' && a.accion === 'crear'));

  // Dashboard y PDFs
  const d = (await call('/dashboard', { token })).data;
  assert.ok(d.alertas.length > 0);
  assert.ok(d.alertas.some((a) => a.tipo === 'falla' && a.unidad_id === b1.id));
  assert.ok(d.alertas.some((a) => a.tipo === 'cuadratura' && a.unidad_id === b1.id));
  for (const p of [`/pdf/inventario/${b1.id}`, `/pdf/chequeo/${r.data.id}`, `/pdf/falla/${f.data.id}`, '/pdf/fallas', `/pdf/dotacion/${b1.id}`, '/pdf/vestimenta/1', '/pdf/unidades']) {
    const res = await call(p, { token });
    assert.equal(res.status, 200, p);
    assert.equal(Buffer.from(res.data).subarray(0, 4).toString(), '%PDF', p);
  }

  // Excel: plantilla, exportación, vista previa e importación masiva (CSV con ;)
  for (const p of ['/excel/inventario/plantilla', `/excel/inventario/exportar?unidad_id=${b1.id}`, '/excel/implementos/plantilla', '/excel/implementos/exportar']) {
    const res = await call(p, { token });
    assert.equal(res.status, 200, p);
    assert.equal(Buffer.from(res.data).subarray(0, 2).toString(), 'PK', p);
  }

  const csvInv = [
    'implemento_codigo;implemento_nombre;categoria;cantidad_esperada;cantidad_actual;estado;fecha_vencimiento;ubicacion',
    'H-001;Manguera 52 mm x 15 m;herramienta;12;12;bueno;;Cajonera 1',
    'E-777;Linterna LED Alta Potencia;epp;6;6;bueno;31/12/2028;Cabina',
    'X-999;Item Fecha Mala;otro;1;1;bueno;fecha-mala;',
  ].join('\n');
  const prevRes = await fetch(`${base}/excel/inventario/preview?filename=carga.csv&unidad_id=${b1.id}&crear_implementos=1`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    body: csvInv,
  });
  assert.equal(prevRes.status, 200);
  const prev = await prevRes.json();
  assert.equal(prev.resumen.total, 3);
  assert.equal(prev.resumen.validas, 2);
  assert.equal(prev.resumen.errores, 1);
  assert.equal(prev.resumen.a_actualizar, 1);
  assert.equal(prev.resumen.a_crear, 1);
  assert.equal(prev.resumen.nuevos_implementos, 1);

  const impRes = await fetch(`${base}/excel/inventario/importar?filename=carga.csv&unidad_id=${b1.id}&crear_implementos=1`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    body: csvInv,
  });
  assert.equal(impRes.status, 201);
  const imp = await impRes.json();
  assert.equal(imp.creados, 1);
  assert.equal(imp.actualizados, 1);
  assert.equal(imp.implementos_creados, 1);
  assert.equal((await db.get('SELECT cantidad_esperada FROM inventario WHERE id=?', mang.id)).cantidad_esperada, 12);
  const nuevaLint = await db.get("SELECT inv.* FROM inventario inv JOIN implementos i ON i.id = inv.implemento_id WHERE i.codigo = 'E-777'");
  assert.equal(nuevaLint.cantidad_actual, 6);
  assert.equal(nuevaLint.fecha_vencimiento, '2028-12-31');

  // Escalamiento a Supervisor desde Líder de Postura / Brigadista (reglas de visibilidad, solo lectura y avisos)
  const rolesNow = (await call('/roles', { token })).data;
  const rBrig = rolesNow.find((x) => x.nombre === 'Brigadista');
  const rLider = rolesNow.find((x) => x.nombre === 'Líder de Postura');
  const rSup = rolesNow.find((x) => x.nombre === 'Supervisor');
  await call('/usuarios', { method: 'POST', token, body: { username: 'brig1', password: 'Brig1234', nombre: 'Carlos Brigadista', rol_id: rBrig.id } });
  await call('/usuarios', { method: 'POST', token, body: { username: 'lider1', password: 'Lider123', nombre: 'Luis Líder', rol_id: rLider.id } });
  await call('/usuarios', { method: 'POST', token, body: { username: 'sup1', password: 'Super123', nombre: 'Ana Supervisora', rol_id: rSup.id } });
  const bt = (await call('/auth/login', { method: 'POST', body: { username: 'brig1', password: 'Brig1234' } })).data.token;
  const lidT = (await call('/auth/login', { method: 'POST', body: { username: 'lider1', password: 'Lider123' } })).data.token;
  const st = (await call('/auth/login', { method: 'POST', body: { username: 'sup1', password: 'Super123' } })).data.token;

  // Líder de Postura reporta falla -> inicialmente 'pendiente', aún NO aparece en su lista 'en_revision'
  const fLider = await call('/fallas', { method: 'POST', token: lidT, body: { unidad_id: b1.id, categoria: 'faltante', severidad: 'alta', titulo: 'Falta pitón de repuesto' } });
  assert.equal(fLider.status, 201);
  assert.ok(fLider.data.revision_id);
  assert.equal((await call('/revisiones', { token: lidT })).status, 403);
  assert.equal((await call(`/revisiones/${fLider.data.revision_id}`, { method: 'PUT', token: lidT, body: { estado: 'revisado' } })).status, 403);
  assert.equal((await call('/revisiones/mias', { token: lidT })).data.length, 0);

  // Supervisor toma el ítem y lo pasa a 'en_revision' -> se notifica al Líder, aparece SOLO al Líder (no al Brigadista) y bloquea edición (solo lectura)
  const supEnRev = await call(`/revisiones/${fLider.data.revision_id}`, { method: 'PUT', token: st, body: { estado: 'en_revision', comentario_supervisor: 'Verificando en bodega' } });
  assert.equal(supEnRev.status, 200);
  const miasLider = (await call('/revisiones/mias', { token: lidT })).data;
  assert.equal(miasLider.length, 1);
  assert.equal(miasLider[0].id, fLider.data.revision_id);
  // Brigadista NO ve el reporte del Líder
  assert.equal((await call('/revisiones/mias', { token: bt })).data.length, 0);
  assert.equal((await call(`/revisiones/${fLider.data.revision_id}`, { token: bt })).status, 403);
  // Líder NO puede modificar la falla mientras está en revisión de supervisor (solo lectura -> 403)
  assert.equal((await call(`/fallas/${fLider.data.id}`, { method: 'PUT', token: lidT, body: { titulo: 'Intento editar' } })).status, 403);

  // Supervisor cambia estatus a 'revisado' -> desaparece de 'en_revision' y genera aviso informativo al Líder
  const revUpd = await call(`/revisiones/${fLider.data.revision_id}`, { method: 'PUT', token: st, body: { estado: 'revisado', comentario_supervisor: 'Reposición autorizada desde bodega central' } });
  assert.equal(revUpd.status, 200);
  assert.equal(revUpd.data.estado, 'revisado');
  assert.equal(revUpd.data.revisado_nombre, 'Ana Supervisora');
  assert.equal((await call('/revisiones/mias', { token: lidT })).data.length, 0);

  // Líder recibe las notificaciones informativas de cambio de estatus
  const notifs = (await call('/notificaciones', { token: lidT })).data;
  assert.equal(notifs.no_leidas, 2);
  assert.ok(notifs.items.some((x) => x.estado_nuevo === 'revisado' && x.mensaje.includes('Reposición autorizada')));
  await call('/notificaciones/leer-todas', { method: 'PUT', token: lidT });
  assert.equal((await call('/notificaciones', { token: lidT })).data.no_leidas, 0);

  const revPdf = await call(`/pdf/revision/${fLider.data.revision_id}`, { token: st });
  assert.equal(revPdf.status, 200);
  assert.equal(Buffer.from(revPdf.data).subarray(0, 4).toString(), '%PDF');

  // Celdas configurables y campos personalizados en Inventario
  const camposInit = (await call('/campos/inventario', { token })).data;
  assert.ok(camposInit.some((c) => c.clave === 'ubicacion'));
  const camposNew = [
    ...camposInit.map((c) => (c.clave === 'ubicacion' ? { ...c, etiqueta: 'Cajonera / Sector' } : c)),
    { etiqueta: 'Código SAP', tipo: 'text', visible: 1 },
  ];
  const camposSaved = (await call('/campos/inventario', { method: 'PUT', token, body: { campos: camposNew } })).data;
  const sapCol = camposSaved.find((c) => c.etiqueta === 'Código SAP');
  assert.ok(sapCol && !sapCol.sistema);
  assert.equal(camposSaved.find((c) => c.clave === 'ubicacion').etiqueta, 'Cajonera / Sector');

  const invWithExtra = await call('/inventario', {
    method: 'POST', token,
    body: { unidad_id: b1.id, implemento_id: 1, cantidad_esperada: 2, cantidad_actual: 2, extras: { [sapCol.clave]: 'SAP-9981' } },
  });
  assert.equal(invWithExtra.status, 201);
  const invFetched = (await call(`/inventario/${invWithExtra.data.id}`, { token })).data;
  assert.equal(invFetched.extras[sapCol.clave], 'SAP-9981');

  // Cambio de cajonera/ubicación durante chequeo + actualización automática + filtro ubicacion + PDFs completos
  const chUb = await call('/chequeos', {
    method: 'POST', token,
    body: {
      unidad_id: b1.id, tipo: 'chequeo',
      detalles: [{ inventario_id: invWithExtra.data.id, cantidad_contada: 2, estado: 'ok', ubicacion: 'Cajonera 3' }],
    },
  });
  assert.equal(chUb.status, 201);
  assert.equal(chUb.data.cambios_ubicacion, 1);
  assert.equal((await call(`/inventario/${invWithExtra.data.id}`, { token })).data.ubicacion, 'Cajonera 3');
  const byCaj = (await call('/inventario?ubicacion=Cajonera%203', { token })).data;
  assert.ok(byCaj.some((x) => x.id === invWithExtra.data.id));
  for (const p of ['/pdf/inventario', `/pdf/inventario?unidad_id=${b1.id}`, '/pdf/implementos', `/pdf/chequeo/${chUb.data.id}`]) {
    const res = await call(p, { token });
    assert.equal(res.status, 200, p);
    assert.equal(Buffer.from(res.data).subarray(0, 4).toString(), '%PDF', p);
  }

  // Traslado masivo de ítems entre cuarteles/unidades -> mueve todos, escala a Supervisor y notifica
  const b2 = unidades.find((u) => u.codigo === 'B-2'); // Segundo Cuartel
  const trasRes = await call('/inventario/traslado', {
    method: 'POST', token: lidT,
    body: {
      ids: [invWithExtra.data.id, mang.id],
      tipo_destino: 'cuartel',
      unidad_id: b2.id,
      ubicacion: 'Cajonera Central',
      motivo: 'Apoyo operativo a Segundo Cuartel',
    },
  });
  assert.equal(trasRes.status, 200);
  assert.equal(trasRes.data.movidos, 2);
  assert.equal(trasRes.data.cambio_unidad, true);
  assert.equal(trasRes.data.cambio_cuartel, true);
  assert.ok(trasRes.data.notificados >= 1);
  assert.equal((await call(`/inventario/${invWithExtra.data.id}`, { token })).data.unidad_id, b2.id);
  assert.equal((await call(`/inventario/${invWithExtra.data.id}`, { token })).data.ubicacion, 'Cajonera Central');

  // Supervisor recibe notificación inmediata del traslado entre cuarteles
  const supNotifs = (await call('/notificaciones', { token: st })).data;
  assert.ok(supNotifs.items.some((x) => x.titulo.includes('Traslado masivo entre cuarteles')));

  // Control de ramas visibles del menú por rol
  const ramasList = (await call('/ramas', { token })).data;
  assert.equal(ramasList.length, 5);
  const updRamas = await call(`/roles/${rBrig.id}`, { method: 'PUT', token, body: { ramas: ['general', 'inventario'] } });
  assert.equal(updRamas.status, 200);
  assert.deepEqual(updRamas.data.ramas, ['general', 'inventario']);
  const brigMe = (await call('/auth/me', { token: bt })).data;
  assert.deepEqual(brigMe.ramas, ['general', 'inventario']);

  // Protocolos de seguridad: policy pública, revocación de sesión en logout, timeout por inactividad y bloqueo por intentos fallidos
  const pol = await call('/auth/policy');
  assert.equal(pol.status, 200);
  assert.equal(pol.data.idle_timeout_minutes, 60);

  // Logout revoca el token en el servidor inmediatamente
  assert.equal((await call('/auth/logout', { method: 'POST', token: lt })).status, 200);
  assert.equal((await call('/unidades', { token: lt })).status, 401);

  // Inactividad prolongada invalida la sesión en servidor (> 60 min)
  await db.run('UPDATE sesiones SET ultima_actividad = ? WHERE usuario_id = (SELECT id FROM usuarios WHERE username = ?)', Date.now() - 65 * 60 * 1000, 'brig1');
  const idleRes = await call('/unidades', { token: bt });
  assert.equal(idleRes.status, 401);
  assert.equal(idleRes.data.code, 'IDLE_TIMEOUT');

  // 5 intentos fallidos bloquean temporalmente la cuenta (423 Locked)
  for (let k = 0; k < 4; k++) {
    assert.equal((await call('/auth/login', { method: 'POST', body: { username: 'lector', password: 'WrongPass1' } })).status, 401);
  }
  const lockedRes = await call('/auth/login', { method: 'POST', body: { username: 'lector', password: 'WrongPass1' } });
  assert.equal(lockedRes.status, 423);
  assert.equal(lockedRes.data.code, 'ACCOUNT_LOCKED');

  // Restricción por cuartel asignado al crear usuario + acceso global para Supervisor, Administrador y ADC
  const cuartelesList = (await call('/cuarteles', { token })).data;
  const c1 = cuartelesList.find((x) => x.codigo === 'C-01');
  const c2 = cuartelesList.find((x) => x.codigo === 'C-02');
  assert.ok(c1 && c2);

  // Usuario con rol no global (Líder de Postura) asignado a Cuartel 1 -> solo ve unidades e inventario de Cuartel 1
  const uC1 = await call('/usuarios', {
    method: 'POST', token,
    body: { username: 'lider_c1', password: 'Lider123', nombre: 'Líder C1', rol_id: rLider.id, cuartel_id: c1.id },
  });
  assert.equal(uC1.status, 201);
  const c1Login = (await call('/auth/login', { method: 'POST', body: { username: 'lider_c1', password: 'Lider123' } })).data;
  const c1Token = c1Login.token;
  assert.equal(c1Login.user.cuartel_id, c1.id);
  assert.equal(c1Login.user.acceso_global, false);
  assert.equal(c1Login.user.cuartel_restringido, c1.id);

  const c1Unidades = (await call('/unidades', { token: c1Token })).data;
  assert.ok(c1Unidades.length > 0 && c1Unidades.every((u) => u.cuartel_id === c1.id));
  assert.ok(!c1Unidades.some((u) => u.id === b2.id));

  const c1Inv = (await call('/inventario', { token: c1Token })).data;
  assert.ok(c1Inv.length > 0 && c1Inv.every((it) => it.unidad_id !== b2.id));
  // No puede acceder a la ficha ni crear inventario en unidad de otro cuartel ni gestionar inventario general
  assert.equal((await call(`/unidades/${b2.id}/ficha`, { token: c1Token })).status, 403);
  assert.equal((await call('/inventario', { method: 'POST', token: c1Token, body: { unidad_id: b2.id, implemento_id: 1 } })).status, 403);
  assert.equal((await call('/implementos', { method: 'POST', token: c1Token, body: { nombre: 'Bloqueado' } })).status, 403);
  assert.equal((await call('/pdf/implementos', { token: c1Token })).status, 403);
  assert.equal((await call(`/pdf/inventario/${b2.id}`, { token: c1Token })).status, 403);

  // Rol futuro ADC -> detecta acceso_global=true automáticamente y ve TODOS los cuarteles e inventario general aunque tenga cuartel asignado
  const rAdc = await call('/roles', {
    method: 'POST', token,
    body: { nombre: 'ADC', descripcion: 'Administrador de Control', permisos: { cuarteles: { leer: true }, unidades: { leer: true }, inventario: { leer: true }, implementos: { leer: true, escribir: true }, reportes: { leer: true } } },
  });
  assert.equal(rAdc.status, 201);
  assert.equal(rAdc.data.acceso_global, true);
  await call('/usuarios', {
    method: 'POST', token,
    body: { username: 'adc1', password: 'AdcPass1', nombre: 'Usuario ADC', rol_id: rAdc.data.id, cuartel_id: c1.id },
  });
  const adcLogin = (await call('/auth/login', { method: 'POST', body: { username: 'adc1', password: 'AdcPass1' } })).data;
  assert.equal(adcLogin.user.acceso_global, true);
  assert.equal(adcLogin.user.cuartel_restringido, null);
  const adcUnidades = (await call('/unidades', { token: adcLogin.token })).data;
  assert.ok(adcUnidades.some((u) => u.cuartel_id === c1.id) && adcUnidades.some((u) => u.cuartel_id === c2.id));
  assert.equal((await call('/pdf/implementos', { token: adcLogin.token })).status, 200);

  // Dotaciones: estado_faena visible y editable SOLO por Administrador, Supervisor y ADC (oculto para otros roles)
  const dotAdmin = await call('/dotaciones', {
    method: 'POST', token,
    body: { personal_id: 1, unidad_id: b1.id, cuartel_id: c1.id, clave: 'Bravo 10', turno: 'Turno B', funcion: 'Brigadista Maquinista', estado_faena: 'Vacaciones' },
  });
  assert.equal(dotAdmin.status, 201);
  const dotForAdmin = (await call(`/dotaciones/${dotAdmin.data.id}`, { token })).data;
  assert.equal(dotForAdmin.estado_faena, 'Vacaciones');
  const dotForSup = (await call(`/dotaciones/${dotAdmin.data.id}`, { token: st })).data;
  assert.equal(dotForSup.estado_faena, 'Vacaciones');
  const dotForLider = (await call(`/dotaciones/${dotAdmin.data.id}`, { token: c1Token })).data;
  assert.equal(dotForLider.estado_faena, undefined);
  assert.equal(dotForLider.clave, 'Bravo 10');
  const dotListLider = (await call('/dotaciones', { token: c1Token })).data;
  assert.ok(dotListLider.every((x) => x.estado_faena === undefined));

  // Al mover material o asignar cajonera, se refleja y notifica a todos los asignados a esa postura (y NO a otras posturas)
  await call('/usuarios', {
    method: 'POST', token,
    body: { username: 'brig_c1', password: 'Brig1234', nombre: 'Compañero C1', rol_id: rBrig.id, cuartel_id: c1.id },
  });
  await call('/usuarios', {
    method: 'POST', token,
    body: { username: 'brig_c2', password: 'Brig1234', nombre: 'Compañero C2', rol_id: rBrig.id, cuartel_id: c2.id },
  });
  const brigC1Token = (await call('/auth/login', { method: 'POST', body: { username: 'brig_c1', password: 'Brig1234' } })).data.token;
  const brigC2Token = (await call('/auth/login', { method: 'POST', body: { username: 'brig_c2', password: 'Brig1234' } })).data.token;

  const invC1Item = c1Inv[0];
  const updCaj = await call(`/inventario/${invC1Item.id}`, {
    method: 'PUT', token: c1Token,
    body: { ubicacion: 'Cajonera Cabina A' },
  });
  assert.equal(updCaj.status, 200);
  // Compañero de la misma postura ve la nueva cajonera inmediatamente y recibe notificación
  const invSeenByC1Peer = (await call(`/inventario/${invC1Item.id}`, { token: brigC1Token })).data;
  assert.equal(invSeenByC1Peer.ubicacion, 'Cajonera Cabina A');
  const notifsC1Peer = (await call('/notificaciones', { token: brigC1Token })).data;
  assert.ok(notifsC1Peer.items.some((n) => n.titulo.includes('Cajonera actualizada') && n.mensaje.includes('Cajonera Cabina A')));
  // Compañero de otra postura (C-02) NO recibe esa notificación
  const notifsC2Peer = (await call('/notificaciones', { token: brigC2Token })).data;
  assert.ok(!notifsC2Peer.items.some((n) => n.mensaje.includes('Cajonera Cabina A')));

  // Traslado masivo de cajonera también notifica a la postura
  const bulkUb = await call('/inventario/traslado', {
    method: 'POST', token: c1Token,
    body: { ids: [invC1Item.id], tipo_destino: 'ubicacion', ubicacion: 'Cajonera Derecha 2' },
  });
  assert.equal(bulkUb.status, 200);
  assert.ok(bulkUb.data.notificados >= 1);
  assert.equal((await call(`/inventario/${invC1Item.id}`, { token: brigC1Token })).data.ubicacion, 'Cajonera Derecha 2');

  // Catálogo de prendas: líneas y sublíneas expandibles
  const tiposInit = (await call('/prendas/tipos', { token })).data;
  assert.ok(tiposInit.lineas.some((l) => l.nombre === 'Calzado' && l.sublineas.length > 0));
  assert.ok(tiposInit.lineas.some((l) => l.nombre === 'EPP' && l.sublineas.length > 0));

  const newLinea = await call('/prendas/tipos', { method: 'POST', token, body: { nombre: 'Rescate Técnico' } });
  assert.equal(newLinea.status, 201);
  // Duplicado rechazado
  assert.equal((await call('/prendas/tipos', { method: 'POST', token, body: { nombre: 'rescate técnico' } })).status, 409);

  const newSub = await call('/prendas/tipos', { method: 'POST', token, body: { nombre: 'Arnés Integral', parent_id: newLinea.data.id } });
  assert.equal(newSub.status, 201);
  // Al crear sublínea se crea automáticamente la prenda correspondiente en el catálogo
  assert.ok(newSub.data.prenda_id);
  const autoPrenda = (await call(`/prendas/${newSub.data.prenda_id}`, { token })).data;
  assert.equal(autoPrenda.nombre, 'Arnés Integral');
  assert.equal(autoPrenda.tipo, 'Rescate Técnico');
  assert.equal(autoPrenda.sublinea, 'Arnés Integral');
  // No permite tercer nivel
  assert.equal((await call('/prendas/tipos', { method: 'POST', token, body: { nombre: 'Sub-sub', parent_id: newSub.data.id } })).status, 400);

  const prResc = await call('/prendas', {
    method: 'POST', token,
    body: { nombre: 'Arnés Cuerpo Completo', tipo: 'Rescate Técnico', sublinea: 'Arnés Integral', marca: 'Petzl', modelo: 'AVAO Bod', vida_util_meses: 60 },
  });
  assert.equal(prResc.status, 201);

  // Renombrar sublínea actualiza sublinea y también nombre cuando coincide con la sublínea
  const renSub = await call(`/prendas/tipos/${newSub.data.id}`, { method: 'PUT', token, body: { nombre: 'Arnés de Rescate' } });
  assert.equal(renSub.status, 200);
  const autoPrendaRen = (await call(`/prendas/${newSub.data.prenda_id}`, { token })).data;
  assert.equal(autoPrendaRen.nombre, 'Arnés de Rescate');
  assert.equal(autoPrendaRen.sublinea, 'Arnés de Rescate');
  const prCheck = (await call(`/prendas/${prResc.data.id}`, { token })).data;
  assert.equal(prCheck.tipo, 'Rescate Técnico');
  assert.equal(prCheck.sublinea, 'Arnés de Rescate');
  assert.equal(prCheck.marca, 'Petzl');
  assert.equal(prCheck.modelo, 'AVAO Bod');
  const prFiltered = (await call('/prendas?tipo=Rescate%20T%C3%A9cnico&sublinea=Arn%C3%A9s%20de%20Rescate', { token })).data;
  assert.equal(prFiltered.length, 2);

  // Entrega múltiple de una misma prenda a varios del personal -> se crea 1 registro unitario en la ficha de cada persona
  const persList = (await call('/personal', { token })).data;
  const persA = persList[0];
  const persB = persList[1];
  const persC2 = await call('/personal', { method: 'POST', token, body: { nombre: 'Carlos', apellido: 'Norte', cuartel_id: c2.id } });
  assert.equal(persC2.status, 201);

  const entregaMasiva = await call('/vestimenta/masiva', {
    method: 'POST', token,
    body: {
      prenda_id: prResc.data.id,
      talla: 'M',
      cantidad: 1,
      fecha_entrega: '2026-12-16',
      fecha_vencimiento: '2031-12-16',
      estado: 'nuevo',
      entregas: [
        { personal_id: persA.id, talla: 'L', cantidad: 2 },
        { personal_id: persB.id },
      ],
    },
  });
  assert.equal(entregaMasiva.status, 201);
  assert.equal(entregaMasiva.data.creados, 2);
  assert.equal(entregaMasiva.data.ids.length, 2);
  assert.notEqual(entregaMasiva.data.ids[0], entregaMasiva.data.ids[1]);

  // Verifica ficha individual de cada persona con sus registros unitarios independientes
  const fichaA = (await call(`/personal/${persA.id}/ficha`, { token })).data;
  const fichaB = (await call(`/personal/${persB.id}/ficha`, { token })).data;
  const itemA = fichaA.vestimenta.find((v) => v.id === entregaMasiva.data.ids[0]);
  const itemB = fichaB.vestimenta.find((v) => v.id === entregaMasiva.data.ids[1]);
  assert.ok(itemA && itemB);
  assert.equal(itemA.talla, 'L');
  assert.equal(itemA.cantidad, 2);
  assert.equal(itemA.estado, 'nuevo');
  assert.equal(itemB.talla, 'M');
  assert.equal(itemB.cantidad, 1);
  assert.equal(itemB.estado, 'nuevo');
  assert.equal(itemA.prenda_tipo, 'Rescate Técnico');
  assert.equal(itemA.prenda_sublinea, 'Arnés de Rescate');
  assert.equal(itemA.prenda_marca, 'Petzl');
  assert.equal(itemA.prenda_modelo, 'AVAO Bod');

  // Usuario restringido a C-01 NO puede entregar masivamente a personal de C-02
  const blockedEntrega = await call('/vestimenta/masiva', {
    method: 'POST', token: c1Token,
    body: { prenda_id: prResc.data.id, personal_ids: [persA.id, persC2.data.id] },
  });
  assert.equal(blockedEntrega.status, 403);

  // PDF de ficha de vestimenta personal sigue funcionando con línea y sublínea
  const pdfVest = await fetch(`${base}/pdf/vestimenta/${persA.id}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(pdfVest.status, 200);
  assert.ok(pdfVest.headers.get('content-type').includes('application/pdf'));

  // Eliminar línea limpia la línea, sus sublíneas y prendas sin vestimenta; las que tienen vestimenta se conservan sin línea
  assert.equal((await call(`/prendas/tipos/${newLinea.data.id}`, { method: 'DELETE', token })).status, 200);
  assert.equal((await call(`/prendas/${newSub.data.prenda_id}`, { token })).status, 404);
  const prStillAssigned = (await call(`/prendas/${prResc.data.id}`, { token })).data;
  assert.equal(prStillAssigned.tipo, null);
  assert.equal(prStillAssigned.sublinea, null);

  // ---------- Regresiones de seguridad, RBAC, validaciones y limpieza de sesiones ----------

  // 1) Dashboard respeta RBAC por módulo (no filtra datos ni alertas de módulos sin permiso de lectura)
  const rolMin = await call('/roles', {
    method: 'POST', token,
    body: { nombre: 'Solo Cuarteles', permisos: { cuarteles: { leer: true } } },
  });
  assert.equal(rolMin.status, 201);
  const uMin = await call('/usuarios', {
    method: 'POST', token,
    body: { username: 'solo_cuarteles', password: 'User1234', nombre: 'Usuario Mínimo', rol_id: rolMin.data.id },
  });
  assert.equal(uMin.status, 201);
  const minToken = (await call('/auth/login', { method: 'POST', body: { username: 'solo_cuarteles', password: 'User1234' } })).data.token;
  const minDash = (await call('/dashboard', { token: minToken })).data;
  assert.ok(minDash.totales.cuarteles >= 2);
  assert.equal(minDash.totales.unidades, null);
  assert.equal(minDash.totales.operativas, null);
  assert.equal(minDash.totales.personal, null);
  assert.equal(minDash.totales.items, null);
  assert.equal(minDash.totales.fallas_abiertas, null);
  assert.deepEqual(minDash.ultimos_chequeos, []);
  assert.ok(!minDash.alertas.some((a) => ['falla', 'vencimiento', 'vestimenta', 'cuadratura', 'revision'].includes(a.tipo)));

  // 2) Usuario restringido a cuartel NO puede modificar/restablecer celdas de /campos/implementos (403)
  const rolCampos = await call('/roles', {
    method: 'POST', token,
    body: { nombre: 'Encargado Cuartel', permisos: { implementos: { leer: true, modificar: true }, inventario: { leer: true, modificar: true } } },
  });
  assert.equal(rolCampos.status, 201);
  await call('/usuarios', {
    method: 'POST', token,
    body: { username: 'enc_c1', password: 'User1234', nombre: 'Encargado C1', rol_id: rolCampos.data.id, cuartel_id: c1.id },
  });
  const encToken = (await call('/auth/login', { method: 'POST', body: { username: 'enc_c1', password: 'User1234' } })).data.token;
  assert.equal((await call('/campos/implementos', { method: 'PUT', token: encToken, body: { campos: [{ clave: 'nombre', etiqueta: 'Hack', visible: 1 }] } })).status, 403);
  assert.equal((await call('/campos/implementos/restablecer', { method: 'POST', token: encToken })).status, 403);

  // 3) Protección de cuenta propia y último administrador activo en PUT /usuarios/:id
  const meAdmin = (await call('/auth/me', { token })).data;
  assert.equal((await call(`/usuarios/${meAdmin.id}`, { method: 'PUT', token, body: { activo: 0 } })).status, 400);
  assert.equal((await call(`/usuarios/${meAdmin.id}`, { method: 'PUT', token, body: { username: '   ' } })).status, 400);
  assert.equal((await call(`/usuarios/${meAdmin.id}`, { method: 'PUT', token, body: { rol_id: rolMin.data.id } })).status, 400);

  // 4) Validación de cantidades numéricas negativas o no enteras
  assert.equal((await call('/inventario', { method: 'POST', token, body: { unidad_id: b1.id, implemento_id: 1, cantidad_esperada: -2, cantidad_actual: 1 } })).status, 400);
  assert.equal((await call('/inventario', { method: 'POST', token, body: { unidad_id: b1.id, implemento_id: 1, cantidad_esperada: 1.5, cantidad_actual: 1 } })).status, 400);
  assert.equal((await call('/chequeos', { method: 'POST', token, body: { unidad_id: b1.id, tipo: 'chequeo', detalles: [{ inventario_id: invC1Item.id, cantidad_contada: -5, estado: 'ok' }] } })).status, 400);
  assert.equal((await call('/vestimenta', { method: 'POST', token, body: { personal_id: persA.id, prenda_id: prResc.data.id, cantidad: 0 } })).status, 400);
  assert.equal((await call('/vestimenta/masiva', { method: 'POST', token, body: { prenda_id: prResc.data.id, cantidad: -1, personal_ids: [persA.id] } })).status, 400);
  assert.equal((await call('/prendas', { method: 'POST', token, body: { nombre: 'Prenda Inválida', vida_util_meses: 0 } })).status, 400);

  // 5) Token por query string (?token=...) es rechazado (401)
  assert.equal((await call(`/unidades?token=${encodeURIComponent(token)}`)).status, 401);

  // 6) Limpieza automática de sesiones expiradas/revocadas al iniciar sesión
  const oldTs = Date.now() - 24 * 3600 * 1000;
  await db.run('INSERT INTO sesiones (jti, usuario_id, ip, user_agent, creada, ultima_actividad, revocada) VALUES (?,?,?,?,?,?,?)',
    'expired-jti-test', meAdmin.id, '127.0.0.1', 'test', '2025-01-01 00:00:00', oldTs, 0);
  await db.run('INSERT INTO sesiones (jti, usuario_id, ip, user_agent, creada, ultima_actividad, revocada) VALUES (?,?,?,?,?,?,?)',
    'revoked-jti-test', meAdmin.id, '127.0.0.1', 'test', '2025-01-01 00:00:00', Date.now(), 1);
  const reLogin = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'admin123' } });
  assert.equal(reLogin.status, 200);
  assert.equal(await db.get('SELECT jti FROM sesiones WHERE jti = ?', 'expired-jti-test'), undefined);
  assert.equal(await db.get('SELECT jti FROM sesiones WHERE jti = ?', 'revoked-jti-test'), undefined);

  // ---------- Inventario EPP (exclusivo Administrador, Supervisor y ADC) ----------
  const freshToken = reLogin.data.token;

  // Acceso permitido para Administrador y Supervisor; bloqueado para Líder de Postura y Brigadista
  assert.equal((await call('/inventario-epp', { token: freshToken })).status, 200);
  assert.equal((await call('/inventario-epp', { token: st })).status, 200);
  assert.equal((await call('/inventario-epp', { token: lidT })).status, 403);
  assert.equal((await call('/inventario-epp', { token: c1Token })).status, 403);
  assert.equal((await call('/inventario-epp', { token: brigC1Token })).status, 403);
  assert.equal((await call('/pdf/inventario-epp', { token: lidT })).status, 403);

  // Habilitar permiso inventario_epp al rol ADC -> ADC sí tiene acceso
  const rAdcUpd = await call(`/roles/${rAdc.data.id}`, {
    method: 'PUT', token: freshToken,
    body: {
      permisos: {
        cuarteles: { leer: true }, unidades: { leer: true }, inventario: { leer: true },
        implementos: { leer: true, escribir: true }, reportes: { leer: true },
        inventario_epp: { leer: true, escribir: true, modificar: true, borrar: false },
      },
    },
  });
  assert.equal(rAdcUpd.status, 200);
  assert.equal((await call('/inventario-epp', { token: adcLogin.token })).status, 200);

  // Crear línea de stock en Bodega EPP, probar duplicado y movimientos (ingreso / baja)
  const prendasAll = (await call('/prendas', { token: freshToken })).data;
  const prCasco = prendasAll.find((p) => p.nombre === 'Casco');
  assert.ok(prCasco);

  const eppNew = await call('/inventario-epp', {
    method: 'POST', token: freshToken,
    body: { prenda_id: prCasco.id, talla: 'MSA F1XF Pro', stock_bodega: 10, stock_minimo: 3, ubicacion: 'Bodega Central · Estante C1' },
  });
  assert.equal(eppNew.status, 201);
  // Duplicado prenda+modelo rechazado (409)
  assert.equal((await call('/inventario-epp', { method: 'POST', token: freshToken, body: { prenda_id: prCasco.id, talla: 'MSA F1XF Pro', stock_bodega: 2 } })).status, 409);

  // Ingreso (+5 -> 15), baja excesiva (400), baja válida (-2 -> 13)
  const movIng = await call(`/inventario-epp/${eppNew.data.id}/movimiento`, {
    method: 'POST', token: st,
    body: { tipo: 'ingreso', cantidad: 5, motivo: 'Compra reposición' },
  });
  assert.equal(movIng.status, 201);
  assert.equal(movIng.data.stock_nuevo, 15);
  assert.equal((await call(`/inventario-epp/${eppNew.data.id}/movimiento`, { method: 'POST', token: st, body: { tipo: 'baja', cantidad: 99 } })).status, 400);
  const movBaja = await call(`/inventario-epp/${eppNew.data.id}/movimiento`, {
    method: 'POST', token: st,
    body: { tipo: 'baja', cantidad: 2, motivo: 'Cascos vencidos' },
  });
  assert.equal(movBaja.status, 201);
  assert.equal(movBaja.data.stock_nuevo, 13);

  // Entregar EPP al personal guarda `modelo` (y `talla = null`), descuenta de Bodega EPP y refleja en ficha y kardex
  const entEpp = await call('/vestimenta/masiva', {
    method: 'POST', token: freshToken,
    body: {
      prenda_id: prCasco.id,
      modelo: 'MSA F1XF Pro',
      estado: 'nuevo',
      entregas: [
        { personal_id: persA.id, cantidad: 2 },
        { personal_id: persB.id, cantidad: 1 },
      ],
    },
  });
  assert.equal(entEpp.status, 201);

  const fichaEppA = (await call(`/personal/${persA.id}/ficha`, { token: freshToken })).data;
  const cascoEntA = fichaEppA.vestimenta.find((v) => v.id === entEpp.data.ids[0]);
  assert.ok(cascoEntA);
  assert.equal(cascoEntA.modelo, 'MSA F1XF Pro');
  assert.equal(cascoEntA.talla, null);

  const eppSnap = (await call('/inventario-epp', { token: adcLogin.token })).data;
  const cascoPro = eppSnap.items.find((x) => x.id === eppNew.data.id);
  assert.ok(cascoPro);
  assert.equal(cascoPro.stock_bodega, 10);
  assert.equal(cascoPro.entregado_personal, 3);
  assert.equal(cascoPro.total_general, 13);
  assert.equal(cascoPro.personas_count, 2);

  // No permite eliminar ítem EPP que tiene unidades entregadas al personal
  assert.equal((await call(`/inventario-epp/${eppNew.data.id}`, { method: 'DELETE', token: freshToken })).status, 400);

  // Listado de entregas al personal y kardex de movimientos
  const eppEntregas = (await call(`/inventario-epp/entregas?prenda_id=${prCasco.id}&talla=${encodeURIComponent('MSA F1XF Pro')}`, { token: st })).data;
  assert.equal(eppEntregas.length, 2);
  assert.equal(eppEntregas[0].modelo, 'MSA F1XF Pro');
  assert.equal(eppEntregas[0].talla, null);
  const eppMovs = (await call(`/inventario-epp/movimientos?prenda_id=${prCasco.id}`, { token: st })).data;
  assert.ok(eppMovs.some((m) => m.tipo === 'entrega' && m.cantidad === -2));

  // Cuadratura física EPP con diferencia (-2) aplicando ajuste automático
  const cuadEpp = await call('/inventario-epp/cuadraturas', {
    method: 'POST', token: st,
    body: {
      observaciones: 'Cuadratura mensual bodega EPP',
      aplicar_ajuste: true,
      detalles: [{ inventario_epp_id: eppNew.data.id, stock_contado: 8, observacion: '2 unidades en revisión externa' }],
    },
  });
  assert.equal(cuadEpp.status, 201);
  assert.equal(cuadEpp.data.resultado, 'con_diferencias');
  assert.equal(cuadEpp.data.items_con_diferencia, 1);
  assert.equal(cuadEpp.data.total_bodega_contado, 8);
  assert.equal(cuadEpp.data.total_entregado_personal, 3);

  const eppAfterCuad = (await call('/inventario-epp', { token: st })).data.items.find((x) => x.id === eppNew.data.id);
  assert.equal(eppAfterCuad.stock_bodega, 8);
  const cuadDet = (await call(`/inventario-epp/cuadraturas/${cuadEpp.data.id}`, { token: st })).data;
  assert.equal(cuadDet.detalles.length, 1);
  assert.equal(cuadDet.detalles[0].diferencia, -2);

  // PDFs de Inventario EPP y Acta de Cuadratura EPP
  for (const p of ['/pdf/inventario-epp', `/pdf/cuadratura-epp/${cuadEpp.data.id}`]) {
    const resPdf = await call(p, { token: st });
    assert.equal(resPdf.status, 200, p);
    assert.equal(Buffer.from(resPdf.data).subarray(0, 4).toString(), '%PDF', p);
  }

  // ---------- Fichas de Entrega EPP con Firma Digital y aislamiento por usuario ----------
  // Crear dos usuarios normales vinculados a persA y persB
  await call('/usuarios', {
    method: 'POST', token: freshToken,
    body: { username: 'pers_a_usr', password: 'User1234', nombre: 'Usuario Pers A', rol_id: rBrig.id, personal_id: persA.id },
  });
  await call('/usuarios', {
    method: 'POST', token: freshToken,
    body: { username: 'pers_b_usr', password: 'User1234', nombre: 'Usuario Pers B', rol_id: rBrig.id, personal_id: persB.id },
  });
  const loginA = (await call('/auth/login', { method: 'POST', body: { username: 'pers_a_usr', password: 'User1234' } })).data;
  const loginB = (await call('/auth/login', { method: 'POST', body: { username: 'pers_b_usr', password: 'User1234' } })).data;
  assert.equal(loginA.user.personal_id, persA.id);
  assert.equal(loginB.user.personal_id, persB.id);

  // Usuarios normales y Líder de Postura NO pueden emitir nuevas fichas de entrega (403)
  assert.equal((await call('/entregas-epp', {
    method: 'POST', token: loginA.token,
    body: { personal_ids: [persA.id], items: [{ prenda_id: prCasco.id, modelo: 'Gallet F1XF', cantidad: 1 }] },
  })).status, 403);
  assert.equal((await call('/entregas-epp', {
    method: 'POST', token: lidT,
    body: { personal_ids: [persA.id], items: [{ prenda_id: prCasco.id, modelo: 'Gallet F1XF', cantidad: 1 }] },
  })).status, 403);

  // Supervisor emite ficha multi-ítem (1 EPP con modelo + 1 ropa con talla) para persA y persB
  const prChaq = prendasAll.find((p) => p.nombre === 'Chaqueta Estructural');
  assert.ok(prChaq);
  const emitRes = await call('/entregas-epp', {
    method: 'POST', token: st,
    body: {
      personal_ids: [persA.id, persB.id],
      observaciones: 'Dotación anual de brigada',
      items: [
        { prenda_id: prCasco.id, modelo: 'Gallet F1XF', cantidad: 1, estado: 'nuevo' },
        { prenda_id: prChaq.id, talla: 'L', cantidad: 1, estado: 'nuevo' },
      ],
    },
  });
  assert.equal(emitRes.status, 201);
  assert.equal(emitRes.data.creadas, 2);
  const fichaEntA = emitRes.data.fichas.find((f) => f.personal_id === persA.id);
  const fichaEntB = emitRes.data.fichas.find((f) => f.personal_id === persB.id);
  assert.ok(fichaEntA && fichaEntB);

  // persA solo ve SUS propias fichas (incluso intentando filtrar por personal_id de persB)
  const listA = (await call(`/entregas-epp?personal_id=${persB.id}`, { token: loginA.token })).data;
  assert.ok(listA.length >= 1 && listA.every((f) => f.personal_id === persA.id));
  assert.ok(!listA.some((f) => f.id === fichaEntB.id));

  // persA NO puede ver, firmar ni descargar PDF de la ficha de persB (403)
  const fakePng = 'data:image/png;base64,' + Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf000000050001a5f645400000000049454e44ae426082',
    'hex',
  ).toString('base64');
  assert.equal((await call(`/entregas-epp/${fichaEntB.id}`, { token: loginA.token })).status, 403);
  assert.equal((await call(`/entregas-epp/${fichaEntB.id}/pdf`, { token: loginA.token })).status, 403);
  assert.equal((await call(`/entregas-epp/${fichaEntB.id}/firmar`, {
    method: 'POST', token: loginA.token,
    body: { firma_nombre: 'Intruso', firma_rut: '11.111.111-1', firma_imagen: fakePng },
  })).status, 403);

  // persA SÍ puede ver su propia ficha, firmarla con nombre + RUT + firma y descargar su PDF firmado
  const detA = (await call(`/entregas-epp/${fichaEntA.id}`, { token: loginA.token })).data;
  assert.equal(detA.estado, 'pendiente_firma');
  assert.equal(detA.puede_firmar, true);
  assert.equal(detA.items.length, 2);

  // Rechaza firma sin datos completos
  assert.equal((await call(`/entregas-epp/${fichaEntA.id}/firmar`, {
    method: 'POST', token: loginA.token,
    body: { firma_nombre: 'Juan', firma_rut: '11.111.111-1', firma_imagen: '' },
  })).status, 400);

  const signA = await call(`/entregas-epp/${fichaEntA.id}/firmar`, {
    method: 'POST', token: loginA.token,
    body: { firma_nombre: 'Juan Pérez', firma_rut: '11.111.111-1', firma_imagen: fakePng },
  });
  assert.equal(signA.status, 200);
  assert.equal(signA.data.estado, 'firmada');
  assert.equal(signA.data.firma_nombre, 'Juan Pérez');
  assert.equal(signA.data.firma_rut, '11.111.111-1');

  // No permite volver a firmar una ficha ya firmada (400)
  assert.equal((await call(`/entregas-epp/${fichaEntA.id}/firmar`, {
    method: 'POST', token: loginA.token,
    body: { firma_nombre: 'Otro', firma_rut: '99.999.999-9', firma_imagen: fakePng },
  })).status, 400);

  // PDF firmado accesible por el propio usuario (aun sin permiso reportes) y por Supervisor/ADC/Admin para chequeo y respaldo
  for (const tk of [loginA.token, freshToken, st, adcLogin.token]) {
    const pdfCheck = await call(`/entregas-epp/${fichaEntA.id}/pdf`, { token: tk });
    assert.equal(pdfCheck.status, 200);
    assert.equal(Buffer.from(pdfCheck.data).subarray(0, 4).toString(), '%PDF');
  }
  const resumenSup = (await call('/entregas-epp/resumen', { token: st })).data;
  assert.ok(resumenSup.firmadas_por_validar >= 1);

  // Supervisor, ADC y Admin ven el historial completo (tanto fichaEntA como fichaEntB)
  for (const tk of [freshToken, st, adcLogin.token]) {
    const hist = (await call('/entregas-epp', { token: tk })).data;
    assert.ok(hist.some((f) => f.id === fichaEntA.id) && hist.some((f) => f.id === fichaEntB.id));
  }

  // Ciclo de Revisión de Firma:
  // 1) Usuario normal NO puede cambiar estado de revisión (403)
  assert.equal((await call(`/entregas-epp/${fichaEntA.id}/revision`, {
    method: 'PUT', token: loginA.token,
    body: { accion: 'en_revision_firma', observacion_revision: 'No autorizado' },
  })).status, 403);

  // 2) Supervisor devuelve fichaEntA a `en_revision_firma` indicando la acción requerida
  assert.equal((await call(`/entregas-epp/${fichaEntA.id}/revision`, {
    method: 'PUT', token: st,
    body: { accion: 'en_revision_firma', observacion_revision: '' },
  })).status, 400);
  const devRev = await call(`/entregas-epp/${fichaEntA.id}/revision`, {
    method: 'PUT', token: st,
    body: { accion: 'en_revision_firma', observacion_revision: 'Firma borrosa, favor confirmar RUT y volver a firmar' },
  });
  assert.equal(devRev.status, 200);
  assert.equal(devRev.data.estado, 'en_revision_firma');

  // 3) Personal ve la ficha habilitada nuevamente (`puede_firmar: true`), aparece en su resumen pendiente,
  //    y otro usuario (persB) sigue bloqueado (403)
  const resMiasA = (await call('/entregas-epp/resumen', { token: loginA.token })).data;
  assert.ok(resMiasA.pendientes_mias >= 1);
  const detRevA = (await call(`/entregas-epp/${fichaEntA.id}`, { token: loginA.token })).data;
  assert.equal(detRevA.estado, 'en_revision_firma');
  assert.equal(detRevA.puede_firmar, true);
  assert.equal(detRevA.observacion_revision, 'Firma borrosa, favor confirmar RUT y volver a firmar');
  assert.equal((await call(`/entregas-epp/${fichaEntA.id}/firmar`, {
    method: 'POST', token: loginB.token,
    body: { firma_nombre: 'Intruso B', firma_rut: '22.222.222-2', firma_imagen: fakePng },
  })).status, 403);

  // 4) Personal corrige y reenvía la documentación firmada a los encargados
  const resendA = await call(`/entregas-epp/${fichaEntA.id}/firmar`, {
    method: 'POST', token: loginA.token,
    body: {
      firma_nombre: 'Juan Pérez González',
      firma_rut: '11.111.111-1',
      firma_imagen: fakePng,
      comentario_personal: 'Firma repetida legible y nombre completo actualizado',
    },
  });
  assert.equal(resendA.status, 200);
  assert.equal(resendA.data.estado, 'firmada');
  assert.equal(resendA.data.firma_nombre, 'Juan Pérez González');
  assert.equal(resendA.data.comentario_personal, 'Firma repetida legible y nombre completo actualizado');

  // Supervisor recibe notificación del reenvío y valida conforme la ficha (`validada` -> inmutable)
  const supNotifsEnd = (await call('/notificaciones', { token: st })).data;
  assert.ok(supNotifsEnd.items.some((n) => n.titulo.includes(`#${fichaEntA.id} corregida y reenviada`)));

  const valRes = await call(`/entregas-epp/${fichaEntA.id}/revision`, {
    method: 'PUT', token: st,
    body: { accion: 'validada' },
  });
  assert.equal(valRes.status, 200);
  assert.equal(valRes.data.estado, 'validada');
  assert.equal((await call(`/entregas-epp/${fichaEntA.id}/firmar`, {
    method: 'POST', token: loginA.token,
    body: { firma_nombre: 'Juan Pérez', firma_rut: '11.111.111-1', firma_imagen: fakePng },
  })).status, 400);
  assert.equal((await call(`/entregas-epp/${fichaEntA.id}/revision`, {
    method: 'PUT', token: st,
    body: { accion: 'en_revision_firma', observacion_revision: 'Ya validada' },
  })).status, 400);

  // ---------- Configuración de Empresa y Logo Institucional (inicio + PDFs) ----------
  // Lectura pública disponible antes de iniciar sesión (para Login)
  const empInit = await call('/config/empresa');
  assert.equal(empInit.status, 200);
  assert.equal(empInit.data.nombre, 'IUP Sistema');

  // Usuario normal NO puede cambiar el logo/empresa (403)
  assert.equal((await call('/config/empresa', {
    method: 'PUT', token: loginA.token,
    body: { nombre: 'Hack Corp' },
  })).status, 403);

  // Formato inválido de logo es rechazado (400)
  assert.equal((await call('/config/empresa', {
    method: 'PUT', token: freshToken,
    body: { nombre: 'Minera Demo', logo_data: 'not-an-image' },
  })).status, 400);

  // Escala fuera de rango es rechazada (400)
  assert.equal((await call('/config/empresa', {
    method: 'PUT', token: freshToken,
    body: { nombre: 'Minera Demo', logo_escala_web: 500 },
  })).status, 400);

  // Admin / Supervisor / ADC actualiza nombre, subtítulo, logo PNG y escalas -> se refleja en público y en PDFs
  const empUpd = await call('/config/empresa', {
    method: 'PUT', token: freshToken,
    body: { nombre: 'Brigada Demo S.A.', subtitulo: 'Control Operativo y EPP', logo_data: fakePng, logo_escala_web: 140, logo_escala_pdf: 130 },
  });
  assert.equal(empUpd.status, 200);
  assert.equal(empUpd.data.nombre, 'Brigada Demo S.A.');
  assert.equal(empUpd.data.logo_data, fakePng);
  assert.equal(empUpd.data.logo_escala_web, 140);
  assert.equal(empUpd.data.logo_escala_pdf, 130);

  const empPub = (await call('/config/empresa')).data;
  assert.equal(empPub.nombre, 'Brigada Demo S.A.');
  assert.equal(empPub.logo_data, fakePng);
  assert.equal(empPub.logo_escala_web, 140);
  assert.equal(empPub.logo_escala_pdf, 130);

  // PDFs generados con el logo incrustado funcionan sin errores
  for (const p of ['/config/empresa/pdf-prueba', '/pdf/unidades', `/entregas-epp/${fichaEntA.id}/pdf`]) {
    const rPdf = await call(p, { token: st });
    assert.equal(rPdf.status, 200, p);
    assert.equal(Buffer.from(rPdf.data).subarray(0, 4).toString(), '%PDF', p);
  }

  // ---------- Importación Excel/CSV SIN código de implemento (ingresar después sin generar error) ----------
  // 1) Inventario por unidad sin columna de código y con valores vacíos/placeholder ("-", "S/C")
  const csvInvSinCod = [
    'implemento_codigo;implemento_nombre;categoria;cantidad_esperada;cantidad_actual;estado;ubicacion',
    ';Foco Portátil Sin Código;herramienta;3;3;bueno;Cajonera 4',
    '-;Cono Reflectante 70 cm;otro;6;6;nuevo;Cajonera 4',
    'S/C;Cuerda Rescate 30m;epp;2;2;bueno;Cabina',
  ].join('\n');

  const prevSinCod = await fetch(`${base}/excel/inventario/preview?filename=sin-codigo.csv&unidad_id=${b1.id}&crear_implementos=1`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'text/csv' },
    body: csvInvSinCod,
  });
  assert.equal(prevSinCod.status, 200);
  const prevSinCodData = await prevSinCod.json();
  assert.equal(prevSinCodData.resumen.errores, 0);
  assert.equal(prevSinCodData.resumen.validas, 3);
  assert.equal(prevSinCodData.resumen.sin_codigo, 3);
  assert.ok(prevSinCodData.filas.every((f) => f.codigo_pendiente === true && f.implemento_codigo === null));

  const impSinCod = await fetch(`${base}/excel/inventario/importar?filename=sin-codigo.csv&unidad_id=${b1.id}&crear_implementos=1`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'text/csv' },
    body: csvInvSinCod,
  });
  assert.equal(impSinCod.status, 201);
  const impSinCodData = await impSinCod.json();
  assert.equal(impSinCodData.errores, 0);
  assert.equal(impSinCodData.creados, 3);
  assert.equal(impSinCodData.sin_codigo, 3);

  // 2) Inventario General (implementos) con múltiples filas sin código o con placeholders ("-", "N/A", "Pendiente")
  const csvImpSinCod = [
    'codigo;nombre;categoria;vida_util_meses',
    ';Bomba Sumergible Auxiliar;herramienta;48',
    '-;Escalera Telescópica 6m;herramienta;60',
    'N/A;Camilla Plegable Aluminio;medico;36',
    'Pendiente;Megáfono 30W;comunicaciones;24',
  ].join('\n');
  const impGenRes = await fetch(`${base}/excel/implementos/importar?filename=imp-sin-codigo.csv`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'text/csv' },
    body: csvImpSinCod,
  });
  assert.equal(impGenRes.status, 201);
  const impGenData = await impGenRes.json();
  assert.equal(impGenData.errores, 0);
  assert.equal(impGenData.creados, 4);
  assert.equal(impGenData.sin_codigo, 4);

  // 3) Filtro ?sin_codigo=1 en implementos e inventario
  const sinCodImps = (await call('/implementos?sin_codigo=1', { token: freshToken })).data;
  const focoImp = sinCodImps.find((i) => i.nombre === 'Foco Portátil Sin Código');
  const conoImp = sinCodImps.find((i) => i.nombre === 'Cono Reflectante 70 cm');
  assert.ok(focoImp && focoImp.codigo === null);
  assert.ok(conoImp && conoImp.codigo === null);
  assert.ok(sinCodImps.some((i) => i.nombre === 'Bomba Sumergible Auxiliar' && i.codigo === null));
  const sinCodInv = (await call(`/inventario?unidad_id=${b1.id}&sin_codigo=1`, { token: freshToken })).data;
  assert.ok(sinCodInv.some((r) => r.implemento === 'Foco Portátil Sin Código'));

  // 4) Ingresar código después mediante PATCH /api/implementos/:id/codigo
  const setCodOk = await call(`/implementos/${focoImp.id}/codigo`, {
    method: 'PATCH', token: freshToken,
    body: { codigo: 'H-777' },
  });
  assert.equal(setCodOk.status, 200);
  assert.equal(setCodOk.data.codigo, 'H-777');

  // Rechaza código duplicado con 409 claro
  const setCodDup = await call(`/implementos/${conoImp.id}/codigo`, {
    method: 'PATCH', token: freshToken,
    body: { codigo: 'H-777' },
  });
  assert.equal(setCodDup.status, 409);

  // Ya no aparece en ?sin_codigo=1 tras asignar el código
  const sinCodAfter = (await call('/implementos?sin_codigo=1', { token: freshToken })).data;
  assert.ok(!sinCodAfter.some((i) => i.id === focoImp.id));

  // 5) Re-importar Excel ahora con código completado para un implemento que estaba sin código
  const csvReimpConCod = [
    'implemento_codigo;implemento_nombre;categoria;cantidad_esperada;cantidad_actual;estado;ubicacion',
    'O-888;Cono Reflectante 70 cm;otro;6;6;nuevo;Cajonera 4',
  ].join('\n');
  const reimpRes = await fetch(`${base}/excel/inventario/importar?filename=con-codigo.csv&unidad_id=${b1.id}&crear_implementos=1`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'text/csv' },
    body: csvReimpConCod,
  });
  assert.equal(reimpRes.status, 201);
  const conoAfter = (await call(`/implementos/${conoImp.id}`, { token: freshToken })).data;
  assert.equal(conoAfter.codigo, 'O-888');

  // 6) Excel/CSV con fila de título previa y encabezado "Nombre Complemento" (sin columna de código)
  const csvNombreComplemento = [
    'INVENTARIO GENERAL DE EQUIPAMIENTO CARRO B-1;;;;',
    'Fecha: 2026-12-19;;;;',
    'Nombre Complemento;Categoría;Cantidad;Estado;Ubicación',
    'Motosierra Rescate 20";herramienta;1;bueno;Cajonera 2',
    'Bipode Iluminación LED;otro;2;nuevo;Cajonera 3',
  ].join('\n');
  const prevComp = await fetch(`${base}/excel/inventario/preview?filename=complementos.csv&unidad_id=${b1.id}&crear_implementos=1`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'text/csv' },
    body: csvNombreComplemento,
  });
  assert.equal(prevComp.status, 200);
  const prevCompData = await prevComp.json();
  assert.equal(prevCompData.resumen.errores, 0);
  assert.equal(prevCompData.resumen.validas, 2);
  assert.equal(prevCompData.filas[0].implemento_label, 'Motosierra Rescate 20"');
  assert.ok(prevCompData.columnas_detectadas.includes('Nombre Complemento'));

  const impComp = await fetch(`${base}/excel/inventario/importar?filename=complementos.csv&unidad_id=${b1.id}&crear_implementos=1`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'text/csv' },
    body: csvNombreComplemento,
  });
  assert.equal(impComp.status, 201);
  const impCompData = await impComp.json();
  assert.equal(impCompData.errores, 0);
  assert.equal(impCompData.creados, 2);

  // 7) Filas vacías pre-numeradas ignoradas y selección manual de columna (col_nombre)
  const csvCustomCol = [
    'N°;Denominación Técnica;Cantidad;Ubicación',
    '1;Trípode Rescate Aluminio;1;Cajonera 5',
    '2;;;',
    '3;;;',
  ].join('\n');
  const prevCustom = await fetch(`${base}/excel/inventario/preview?filename=custom.csv&unidad_id=${b1.id}&crear_implementos=1&col_nombre=${encodeURIComponent('Denominación Técnica')}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'text/csv' },
    body: csvCustomCol,
  });
  assert.equal(prevCustom.status, 200);
  const prevCustomData = await prevCustom.json();
  assert.equal(prevCustomData.resumen.total, 1);
  assert.equal(prevCustomData.resumen.errores, 0);
  assert.equal(prevCustomData.filas[0].implemento_label, 'Trípode Rescate Aluminio');

  // ---------- Creador de Categorías / Familias de Recursos de Inventario ----------
  const catsInit = (await call('/inventario-categorias', { token: freshToken })).data;
  assert.ok(catsInit.length >= 7);
  assert.ok(catsInit.some((c) => c.clave === 'herramienta'));

  // Brigadista sin permiso de escritura en inventario/implementos no puede crear familias (403)
  assert.equal((await call('/inventario-categorias', {
    method: 'POST', token: loginA.token,
    body: { nombre: 'No Autorizada' },
  })).status, 403);

  // Crear nueva familia "Rescate Vertical"
  const catNew = await call('/inventario-categorias', {
    method: 'POST', token: freshToken,
    body: { nombre: 'Rescate Vertical', descripcion: 'Cuerdas, arneses y poleas' },
  });
  assert.equal(catNew.status, 201);
  assert.equal(catNew.data.clave, 'rescate_vertical');

  // Duplicada es rechazada con 409
  assert.equal((await call('/inventario-categorias', {
    method: 'POST', token: freshToken,
    body: { nombre: 'rescate vertical' },
  })).status, 409);

  // Importar Excel usando la nueva familia creada dinámicamente -> debe conservar clave "rescate_vertical"
  const csvCatDyn = [
    'nombre;categoria;cantidad_esperada;cantidad_actual',
    'Polea Doble Rescate;Rescate Vertical;2;2',
  ].join('\n');
  const impCatDyn = await fetch(`${base}/excel/inventario/importar?filename=familia.csv&unidad_id=${b1.id}&crear_implementos=1`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${freshToken}`, 'Content-Type': 'text/csv' },
    body: csvCatDyn,
  });
  assert.equal(impCatDyn.status, 201);
  const impsRV = (await call('/implementos?categoria=rescate_vertical', { token: freshToken })).data;
  assert.ok(impsRV.some((i) => i.nombre === 'Polea Doble Rescate' && i.categoria === 'rescate_vertical'));

  // Renombrar la familia -> actualiza clave y cascada en implementos
  const catRen = await call(`/inventario-categorias/${catNew.data.id}`, {
    method: 'PUT', token: freshToken,
    body: { nombre: 'Rescate en Altura', descripcion: 'Equipamiento para trabajos en altura' },
  });
  assert.equal(catRen.status, 200);
  assert.equal(catRen.data.clave, 'rescate_en_altura');
  const impsRA = (await call('/implementos?categoria=rescate_en_altura', { token: freshToken })).data;
  assert.ok(impsRA.some((i) => i.nombre === 'Polea Doble Rescate'));

  // No se puede eliminar la familia base "otro"
  const catOtro = catsInit.find((c) => c.clave === 'otro');
  assert.equal((await call(`/inventario-categorias/${catOtro.id}`, { method: 'DELETE', token: freshToken })).status, 400);

  // Eliminar la familia creada -> sus implementos pasan a "otro"
  const catDel = await call(`/inventario-categorias/${catNew.data.id}`, { method: 'DELETE', token: freshToken });
  assert.equal(catDel.status, 200);
  assert.equal(catDel.data.reasignados, 1);
  const poleaAfter = (await call('/implementos?categoria=otro', { token: freshToken })).data.find((i) => i.nombre === 'Polea Doble Rescate');
  assert.ok(poleaAfter);

  // ---------- Multi-selección y Cambio Masivo de Postura en Dotaciones ----------
  const dotAll = (await call('/dotaciones', { token: freshToken })).data;
  assert.ok(dotAll.length >= 2);
  const dotIds = dotAll.slice(0, 2).map((d) => d.id);

  // Usuario sin permiso de modificar dotaciones recibe 403
  assert.equal((await call('/dotaciones/masivo', {
    method: 'PUT', token: loginA.token,
    body: { ids: dotIds, turno: 'Turno B' },
  })).status, 403);

  // Sin cambios especificados -> 400
  assert.equal((await call('/dotaciones/masivo', {
    method: 'PUT', token: freshToken,
    body: { ids: dotIds },
  })).status, 400);

  // Cambio masivo de postura (Turno, Máquina, Estado de Faena y Función)
  const unitsAll = (await call('/unidades', { token: freshToken })).data;
  const r1Unit = unitsAll.find((u) => u.codigo === 'R-1') || unitsAll[0];
  const bulkDot = await call('/dotaciones/masivo', {
    method: 'PUT', token: freshToken,
    body: {
      ids: dotIds,
      turno: 'Turno B',
      unidad_id: r1Unit.id,
      estado_faena: 'Fuera de Faena',
      funcion: 'Brigadista Maquinista',
      clave: 'Bravo 12',
    },
  });
  assert.equal(bulkDot.status, 200);
  assert.equal(bulkDot.data.actualizados, 2);

  const dotAfter = (await call('/dotaciones', { token: freshToken })).data.filter((d) => dotIds.includes(d.id));
  assert.equal(dotAfter.length, 2);
  for (const d of dotAfter) {
    assert.equal(d.turno, 'Turno B');
    assert.equal(d.unidad_id, r1Unit.id);
    assert.equal(d.estado_faena, 'Fuera de Faena');
    assert.equal(d.funcion, 'Brigadista Maquinista');
    assert.equal(d.clave, 'Bravo 12');
  }

  // Eliminación masiva en dotaciones (crea 2 registros temporales y los elimina en lote)
  const dTmp1 = (await call('/dotaciones', {
    method: 'POST', token: freshToken,
    body: { personal_id: persA.id, turno: 'Turno A', funcion: 'Brigadista' },
  })).data;
  const dTmp2 = (await call('/dotaciones', {
    method: 'POST', token: freshToken,
    body: { personal_id: persB.id, turno: 'Turno A', funcion: 'Brigadista' },
  })).data;
  const delBulkDot = await call('/dotaciones/eliminar-masivo', {
    method: 'POST', token: freshToken,
    body: { ids: [dTmp1.id, dTmp2.id] },
  });
  assert.equal(delBulkDot.status, 200);
  assert.equal(delBulkDot.data.eliminados, 2);

  // ---------- Consolidado en Inventario General y Cruce de Faltantes ----------
  const impCruce = (await call('/implementos', {
    method: 'POST', token: freshToken,
    body: { codigo: 'CR-01', nombre: 'Llave Storz Cruce', categoria: 'herramienta' },
  })).data;
  const impNeto = (await call('/implementos', {
    method: 'POST', token: freshToken,
    body: { codigo: 'CR-02', nombre: 'Hacha Faltante Neto', categoria: 'herramienta' },
  })).data;

  // Unidad B-1: faltan 2 Llaves Storz (esperado 5, actual 3); Unidad R-1: sobran 2 (esperado 2, actual 4)
  assert.equal((await call('/inventario', {
    method: 'POST', token: freshToken,
    body: { unidad_id: b1.id, implemento_id: impCruce.id, cantidad_esperada: 5, cantidad_actual: 3, estado: 'bueno', ubicacion: 'Cajonera 1' },
  })).status, 201);
  assert.equal((await call('/inventario', {
    method: 'POST', token: freshToken,
    body: { unidad_id: r1Unit.id, implemento_id: impCruce.id, cantidad_esperada: 2, cantidad_actual: 4, estado: 'bueno', ubicacion: 'Cajonera 2' },
  })).status, 201);
  // Unidad B-1: faltan 3 Hachas sin sobrante en ninguna otra unidad
  assert.equal((await call('/inventario', {
    method: 'POST', token: freshToken,
    body: { unidad_id: b1.id, implemento_id: impNeto.id, cantidad_esperada: 4, cantidad_actual: 1, estado: 'faltante', ubicacion: 'Cajonera 3' },
  })).status, 201);

  // Totales consolidados en GET /api/implementos
  const impsCons = (await call('/implementos', { token: freshToken })).data;
  const crRow = impsCons.find((x) => x.id === impCruce.id);
  assert.ok(crRow);
  assert.equal(crRow.total_esperado, 7);
  assert.equal(crRow.total_actual, 7);
  assert.equal(crRow.total_faltantes, 2);
  assert.equal(crRow.total_sobrantes, 2);
  assert.equal(crRow.total_unidades, 2);

  // Filtros ?con_faltantes=1 y ?con_cruce=1
  const conFal = (await call('/implementos?con_faltantes=1', { token: freshToken })).data;
  assert.ok(conFal.some((x) => x.id === impCruce.id));
  assert.ok(conFal.some((x) => x.id === impNeto.id));
  const conCru = (await call('/implementos?con_cruce=1', { token: freshToken })).data;
  assert.ok(conCru.some((x) => x.id === impCruce.id));
  assert.ok(!conCru.some((x) => x.id === impNeto.id));

  // Distribución detallada por cuartel y unidad
  const distRes = await call(`/implementos/${impCruce.id}/distribucion`, { token: freshToken });
  assert.equal(distRes.status, 200);
  assert.equal(distRes.data.totales.esperado, 7);
  assert.equal(distRes.data.totales.actual, 7);
  assert.equal(distRes.data.totales.cruce_posible, 2);
  assert.equal(distRes.data.totales.faltante_neto, 0);
  assert.equal(distRes.data.por_unidad.length, 2);
  assert.ok(distRes.data.por_cuartel.length >= 1);

  // Reporte global de Cruce de Faltantes
  const cruceRes = await call('/implementos/cruce-faltantes', { token: freshToken });
  assert.equal(cruceRes.status, 200);
  const crItem = cruceRes.data.items.find((x) => x.id === impCruce.id);
  const netoItem = cruceRes.data.items.find((x) => x.id === impNeto.id);
  assert.equal(crItem.estado_cruce, 'cubrible');
  assert.equal(crItem.cruce_posible, 2);
  assert.equal(crItem.faltante_neto, 0);
  assert.equal(netoItem.estado_cruce, 'reposicion');
  assert.equal(netoItem.faltante_neto, 3);

  // PDF y Excel de Inventario General consolidado funcionan sin errores
  const pdfImpGen = await call('/pdf/implementos', { token: freshToken });
  assert.equal(pdfImpGen.status, 200);
  assert.equal(Buffer.from(pdfImpGen.data).subarray(0, 4).toString(), '%PDF');
  const xlsxImpGen = await call('/excel/implementos/exportar', { token: freshToken });
  assert.equal(xlsxImpGen.status, 200);

  // ---------- Historial de Revisión de Entregas por Personal ----------
  // Usuario normal NO puede ver el listado global por personal (403)
  assert.equal((await call('/entregas-epp/historial-personal', { token: loginA.token })).status, 403);

  // Supervisor/ADC/Admin consulta historial global agrupado por persona
  const histGlobal = await call('/entregas-epp/historial-personal', { token: st });
  assert.equal(histGlobal.status, 200);
  assert.ok(histGlobal.data.resumen.total_personal >= 2);
  const histPersA = histGlobal.data.personas.find((x) => x.personal_id === persA.id);
  assert.ok(histPersA);
  assert.ok(histPersA.total_unidades >= 2);
  assert.ok(histPersA.validadas >= 1);
  assert.ok(histPersA.prendas_resumen.length > 0);

  // Detalle cronológico + acumulado por prenda de persA
  const detHistA = await call(`/entregas-epp/historial-personal/${persA.id}`, { token: st });
  assert.equal(detHistA.status, 200);
  assert.ok(detHistA.data.cronologia.length >= 2);
  assert.ok(detHistA.data.resumen_por_prenda.length >= 1);
  assert.ok(detHistA.data.totales.total_unidades >= 2);

  // Aislamiento: persA puede ver su propio historial pero NO el de persB (403)
  assert.equal((await call(`/entregas-epp/historial-personal/${persA.id}`, { token: loginA.token })).status, 200);
  assert.equal((await call(`/entregas-epp/historial-personal/${persB.id}`, { token: loginA.token })).status, 403);

  // Filtro de rango de fechas futuro devuelve 0 registros
  const detFut = await call(`/entregas-epp/historial-personal/${persA.id}?desde=2099-01-01`, { token: st });
  assert.equal(detFut.status, 200);
  assert.equal(detFut.data.cronologia.length, 0);

  // PDF del historial de entregas por personal (accesible por supervisor y por el propio usuario, bloqueado para otros)
  const pdfHistSup = await call(`/entregas-epp/historial-personal/${persA.id}/pdf`, { token: st });
  assert.equal(pdfHistSup.status, 200);
  assert.equal(Buffer.from(pdfHistSup.data).subarray(0, 4).toString(), '%PDF');
  assert.equal((await call(`/entregas-epp/historial-personal/${persA.id}/pdf`, { token: loginA.token })).status, 200);
  assert.equal((await call(`/entregas-epp/historial-personal/${persB.id}/pdf`, { token: loginA.token })).status, 403);
});
