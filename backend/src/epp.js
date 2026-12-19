import { db, tx, audit, nowLocal, todayDate } from './db.js';
import { pdfResponse, kv, table, firmas } from './pdf.js';

export const normTalla = (val) => String(val ?? '').trim();
export const isPrendaEpp = (tipo) => String(tipo || '').trim().toLowerCase() === 'epp';
export const normVariante = (tipo, talla, modelo, prendaModelo = '') => (
  isPrendaEpp(tipo)
    ? normTalla(modelo || prendaModelo || talla)
    : normTalla(talla)
);

const VEST_VAR_SQL = `CASE WHEN LOWER(TRIM(COALESCE(pr.tipo, ''))) = 'epp'
  THEN COALESCE(NULLIF(TRIM(v.modelo), ''), NULLIF(TRIM(pr.modelo), ''), COALESCE(TRIM(v.talla), ''))
  ELSE COALESCE(TRIM(v.talla), '')
END`;

/**
 * Asegura que exista un registro en `inventario_epp` para la dupla (prenda_id, talla).
 * Devuelve el registro completo.
 */
export async function ensureEppRow(prendaId, talla = '') {
  const pid = Number(prendaId);
  const t = normTalla(talla);
  let row = await db.get('SELECT * FROM inventario_epp WHERE prenda_id = ? AND talla = ?', pid, t);
  if (row) return row;
  const ts = nowLocal();
  await db.run(
    'INSERT INTO inventario_epp (prenda_id, talla, stock_bodega, stock_minimo, actualizado) VALUES (?,?,0,0,?) ON CONFLICT(prenda_id, talla) DO NOTHING',
    pid, t, ts,
  );
  row = await db.get('SELECT * FROM inventario_epp WHERE prenda_id = ? AND talla = ?', pid, t);
  return row;
}

/**
 * Registra un movimiento en el kardex EPP y actualiza `stock_bodega`.
 * Si `clampZero` es true (entregas operativas desde vestimenta), el stock nunca baja de 0.
 */
export async function registrarMovimientoEpp({
  prendaId,
  talla = '',
  tipo,
  delta,
  personalId = null,
  vestimentaId = null,
  usuarioId = null,
  motivo = null,
  clampZero = true,
}) {
  const row = await ensureEppRow(prendaId, talla);
  const stockAnterior = Number(row.stock_bodega || 0);
  const rawNuevo = stockAnterior + Number(delta || 0);
  const stockNuevo = clampZero ? Math.max(0, rawNuevo) : rawNuevo;
  const ts = nowLocal();

  await db.run('UPDATE inventario_epp SET stock_bodega = ?, actualizado = ? WHERE id = ?', stockNuevo, ts, row.id);
  const r = await db.run(
    `INSERT INTO epp_movimientos
      (inventario_epp_id, prenda_id, talla, tipo, cantidad, stock_anterior, stock_nuevo, personal_id, vestimenta_id, usuario_id, motivo, fecha)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    row.id,
    Number(prendaId),
    normTalla(talla),
    tipo,
    Number(delta || 0),
    stockAnterior,
    stockNuevo,
    personalId ? Number(personalId) : null,
    vestimentaId ? Number(vestimentaId) : null,
    usuarioId ? Number(usuarioId) : null,
    motivo ? String(motivo).trim() : null,
    ts,
  );
  return {
    movimiento_id: Number(r.lastInsertRowid),
    inventario_epp_id: Number(row.id),
    stock_anterior: stockAnterior,
    stock_nuevo: stockNuevo,
  };
}

/** Hook automático al crear un registro de vestimenta (entrega individual o masiva). */
export async function syncVestimentaCreate({ prendaId, talla, modelo, cantidad = 1, personalId, vestimentaId, usuarioId, motivo = 'Entrega a personal' }) {
  const pr = await db.get('SELECT tipo, modelo FROM prendas WHERE id = ?', prendaId);
  const variante = normVariante(pr?.tipo, talla, modelo, pr?.modelo);
  const qty = Math.max(1, Number(cantidad) || 1);
  return registrarMovimientoEpp({
    prendaId,
    talla: variante,
    tipo: 'entrega',
    delta: -qty,
    personalId,
    vestimentaId,
    usuarioId,
    motivo,
    clampZero: true,
  });
}

/** Hook automático al editar un registro de vestimenta. */
export async function syncVestimentaUpdate({ before, after, usuarioId }) {
  if (!before || !after) return;
  const oldPid = Number(before.prenda_id);
  const newPid = Number(after.prenda_id);
  const oldPr = await db.get('SELECT tipo, modelo FROM prendas WHERE id = ?', oldPid);
  const newPr = oldPid === newPid ? oldPr : await db.get('SELECT tipo, modelo FROM prendas WHERE id = ?', newPid);
  const oldVar = normVariante(oldPr?.tipo, before.talla, before.modelo, oldPr?.modelo);
  const newVar = normVariante(newPr?.tipo, after.talla, after.modelo, newPr?.modelo);
  const oldQty = Math.max(1, Number(before.cantidad) || 1);
  const newQty = Math.max(1, Number(after.cantidad) || 1);

  if (oldPid !== newPid || oldVar !== newVar) {
    await registrarMovimientoEpp({
      prendaId: oldPid,
      talla: oldVar,
      tipo: 'devolucion',
      delta: oldQty,
      personalId: before.personal_id,
      vestimentaId: before.id,
      usuarioId,
      motivo: 'Reasignación de prenda, talla o modelo en vestimenta',
      clampZero: true,
    });
    await registrarMovimientoEpp({
      prendaId: newPid,
      talla: newVar,
      tipo: 'entrega',
      delta: -newQty,
      personalId: after.personal_id,
      vestimentaId: after.id,
      usuarioId,
      motivo: 'Reasignación de prenda, talla o modelo en vestimenta',
      clampZero: true,
    });
  } else if (oldQty !== newQty) {
    const diff = oldQty - newQty; // positivo => devuelven a bodega; negativo => entregan más
    await registrarMovimientoEpp({
      prendaId: newPid,
      talla: newVar,
      tipo: diff > 0 ? 'devolucion' : 'entrega',
      delta: diff,
      personalId: after.personal_id,
      vestimentaId: after.id,
      usuarioId,
      motivo: `Ajuste de cantidad en entrega (${oldQty} → ${newQty})`,
      clampZero: true,
    });
  }
}

/** Hook automático al eliminar un registro de vestimenta. */
export async function syncVestimentaDelete({ before, usuarioId }) {
  if (!before) return;
  const pr = await db.get('SELECT tipo, modelo FROM prendas WHERE id = ?', before.prenda_id);
  const variante = normVariante(pr?.tipo, before.talla, before.modelo, pr?.modelo);
  const oldQty = Math.max(1, Number(before.cantidad) || 1);
  await registrarMovimientoEpp({
    prendaId: before.prenda_id,
    talla: variante,
    tipo: 'devolucion',
    delta: oldQty,
    personalId: before.personal_id,
    vestimentaId: null,
    usuarioId,
    motivo: 'Devolución por retiro de entrega de vestimenta',
    clampZero: true,
  });
}

/**
 * Emite una Ficha de Entrega EPP pendiente de firma para un integrante del personal
 * y notifica a su cuenta de usuario vinculada (si existe).
 */
export async function emitirFichaEntregaParaPersona({
  personalId,
  items = [],
  fechaEntrega = null,
  observaciones = null,
  user,
}) {
  const pid = Number(personalId);
  const ts = nowLocal();
  const fecha = fechaEntrega ? String(fechaEntrega).trim() : ts;
  const emisorNombre = user?.nombre || user?.username || 'Sistema';
  const emisorRol = user?.rol || null;

  const head = await db.run(
    `INSERT INTO epp_entregas
      (personal_id, entregado_por, entregado_nombre, entregado_rol, fecha_entrega, observaciones, estado)
     VALUES (?,?,?,?,?,?,'pendiente_firma')`,
    pid,
    user?.id ?? null,
    emisorNombre,
    emisorRol,
    fecha,
    observaciones ? String(observaciones).trim() : null,
  );
  const entregaId = Number(head.lastInsertRowid);

  for (const it of items) {
    await db.run(
      `INSERT INTO epp_entrega_items
        (entrega_id, vestimenta_id, prenda_id, prenda, linea, marca, talla, modelo, cantidad, fecha_vencimiento, estado_item)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      entregaId,
      it.vestimenta_id ?? null,
      it.prenda_id ?? null,
      it.prenda,
      it.linea ?? null,
      it.marca ?? null,
      it.talla ?? null,
      it.modelo ?? null,
      Math.max(1, Number(it.cantidad) || 1),
      it.fecha_vencimiento ?? null,
      it.estado_item || 'nuevo',
    );
  }

  // Notifica al usuario vinculado a este personal (para que firme su ficha)
  const linkedUsers = await db.all('SELECT id FROM usuarios WHERE activo = 1 AND personal_id = ?', pid);
  const totalUnid = items.reduce((a, x) => a + Math.max(1, Number(x.cantidad) || 1), 0);
  const resumenPrendas = items.slice(0, 3).map((x) => `${x.prenda}${x.cantidad > 1 ? ` (x${x.cantidad})` : ''}`).join(', ')
    + (items.length > 3 ? ` (+${items.length - 3} más)` : '');
  for (const lu of linkedUsers) {
    await db.run(
      'INSERT INTO notificaciones (usuario_id, revision_id, titulo, mensaje, estado_anterior, estado_nuevo, fecha) VALUES (?,?,?,?,?,?,?)',
      lu.id,
      null,
      `Ficha de Entrega EPP #${entregaId} pendiente de firma`,
      `${emisorNombre}${emisorRol ? ` (${emisorRol})` : ''} registró la entrega de ${totalUnid} unidad(es): ${resumenPrendas}. Ingresa a "Mis Fichas de Entrega" para revisar y firmar.`,
      null,
      'pendiente',
      ts,
    );
  }

  return entregaId;
}

/** Sincroniza cualquier (prenda_id, talla/modelo) que exista en `vestimenta` pero aún no tenga fila en `inventario_epp`. */
async function syncMissingFromVestimenta() {
  const ts = nowLocal();
  await db.run(
    `INSERT INTO inventario_epp (prenda_id, talla, stock_bodega, stock_minimo, actualizado)
     SELECT DISTINCT v.prenda_id, ${VEST_VAR_SQL}, 0, 0, ?
     FROM vestimenta v
     JOIN prendas pr ON pr.id = v.prenda_id
     WHERE NOT EXISTS (
       SELECT 1 FROM inventario_epp ie
       WHERE ie.prenda_id = v.prenda_id AND ie.talla = (${VEST_VAR_SQL})
     )`,
    ts,
  );
}

/** Consulta consolidada de Inventario EPP con stock en bodega y conteo en vivo entregado al personal. */
async function queryEppInventory({ tipo = '', estadoStock = '', q = '' } = {}) {
  await syncMissingFromVestimenta();
  const limite30 = todayDate(30);
  const rows = await db.all(
    `SELECT ie.*,
            pr.nombre AS prenda,
            pr.tipo AS linea,
            pr.sublinea,
            pr.marca,
            pr.modelo,
            pr.vida_util_meses,
            COALESCE((
              SELECT CAST(SUM(COALESCE(v.cantidad, 1)) AS INTEGER)
              FROM vestimenta v
              WHERE v.prenda_id = ie.prenda_id AND (${VEST_VAR_SQL}) = ie.talla
            ), 0) AS entregado_personal,
            COALESCE((
              SELECT CAST(COUNT(DISTINCT v.personal_id) AS INTEGER)
              FROM vestimenta v
              WHERE v.prenda_id = ie.prenda_id AND (${VEST_VAR_SQL}) = ie.talla
            ), 0) AS personas_count,
            COALESCE((
              SELECT CAST(SUM(COALESCE(v.cantidad, 1)) AS INTEGER)
              FROM vestimenta v
              WHERE v.prenda_id = ie.prenda_id AND (${VEST_VAR_SQL}) = ie.talla
                AND v.estado IN ('danado', 'faltante')
            ), 0) AS con_novedad_personal,
            COALESCE((
              SELECT CAST(COUNT(*) AS INTEGER)
              FROM vestimenta v
              WHERE v.prenda_id = ie.prenda_id AND (${VEST_VAR_SQL}) = ie.talla
                AND v.fecha_vencimiento IS NOT NULL AND v.fecha_vencimiento <= ?
            ), 0) AS por_vencer_personal
     FROM inventario_epp ie
     JOIN prendas pr ON pr.id = ie.prenda_id
     ORDER BY COALESCE(pr.tipo, '~') ASC, LOWER(pr.nombre) ASC, LOWER(ie.talla) ASC, ie.id ASC`,
    limite30,
  );

  const enriched = rows.map((r) => {
    const stock_bodega = Number(r.stock_bodega || 0);
    const stock_minimo = Number(r.stock_minimo || 0);
    const entregado_personal = Number(r.entregado_personal || 0);
    const personas_count = Number(r.personas_count || 0);
    const con_novedad_personal = Number(r.con_novedad_personal || 0);
    const por_vencer_personal = Number(r.por_vencer_personal || 0);
    const total_general = stock_bodega + entregado_personal;
    const estado_stock = stock_bodega === 0
      ? 'sin_stock'
      : (stock_minimo > 0 && stock_bodega <= stock_minimo ? 'bajo' : 'ok');
    return {
      ...r,
      stock_bodega,
      stock_minimo,
      entregado_personal,
      personas_count,
      con_novedad_personal,
      por_vencer_personal,
      total_general,
      estado_stock,
    };
  });

  const personasDistintas = Number((await db.get('SELECT CAST(COUNT(DISTINCT personal_id) AS INTEGER) AS n FROM vestimenta'))?.n || 0);
  const resumen = {
    total_skus: enriched.length,
    total_bodega: enriched.reduce((a, x) => a + x.stock_bodega, 0),
    total_entregado: enriched.reduce((a, x) => a + x.entregado_personal, 0),
    total_general: enriched.reduce((a, x) => a + x.total_general, 0),
    stock_bajo: enriched.filter((x) => x.estado_stock === 'bajo').length,
    sin_stock: enriched.filter((x) => x.estado_stock === 'sin_stock').length,
    personas_con_epp: personasDistintas,
    por_vencer: enriched.reduce((a, x) => a + x.por_vencer_personal, 0),
  };

  let items = enriched;
  if (tipo) {
    const tLow = String(tipo).trim().toLowerCase();
    items = items.filter((x) => String(x.linea || '').trim().toLowerCase() === tLow);
  }
  if (estadoStock) {
    if (estadoStock === 'bajo') items = items.filter((x) => x.estado_stock === 'bajo');
    else if (estadoStock === 'sin_stock') items = items.filter((x) => x.estado_stock === 'sin_stock');
    else if (estadoStock === 'alerta') items = items.filter((x) => x.estado_stock === 'bajo' || x.estado_stock === 'sin_stock');
    else if (estadoStock === 'con_stock') items = items.filter((x) => x.stock_bodega > 0);
    else if (estadoStock === 'con_entregas') items = items.filter((x) => x.entregado_personal > 0);
  }
  if (q) {
    const qn = String(q).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    items = items.filter((x) => {
      const hay = `${x.prenda || ''} ${x.linea || ''} ${x.sublinea || ''} ${x.marca || ''} ${x.modelo || ''} ${x.talla || ''} ${x.ubicacion || ''} ${x.observaciones || ''}`
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return hay.includes(qn);
    });
  }

  return { resumen, items };
}

export function mountEppRoutes(api, pdf, { wrap, fail, can, assertEppAdminAccess, pdfBrandMw }) {
  const guard = (accion) => [
    (req, res, next) => {
      try { assertEppAdminAccess(req.user); next(); }
      catch (e) { res.status(e.status || 403).json({ error: e.message }); }
    },
    can('inventario_epp', accion),
  ];

  // ---------- Resumen y listado de stock EPP ----------
  api.get('/inventario-epp', ...guard('leer'), wrap(async (req, res) => {
    const data = await queryEppInventory({
      tipo: req.query.tipo || '',
      estadoStock: req.query.estado_stock || '',
      q: req.query.q || '',
    });
    res.json(data);
  }));

  // ---------- Crear ítem de stock EPP ----------
  api.post('/inventario-epp', ...guard('escribir'), wrap(async (req, res) => {
    const prendaId = Number(req.body.prenda_id);
    if (!Number.isInteger(prendaId) || prendaId <= 0) throw fail(400, 'Seleccione una prenda del catálogo');
    const prenda = await db.get('SELECT * FROM prendas WHERE id = ?', prendaId);
    if (!prenda) throw fail(404, 'Prenda no encontrada');

    const talla = normTalla(req.body.talla);
    const stockBodega = req.body.stock_bodega == null || req.body.stock_bodega === '' ? 0 : Number(req.body.stock_bodega);
    const stockMinimo = req.body.stock_minimo == null || req.body.stock_minimo === '' ? 0 : Number(req.body.stock_minimo);
    if (!Number.isFinite(stockBodega) || !Number.isInteger(stockBodega) || stockBodega < 0) {
      throw fail(400, 'Stock en bodega debe ser un número entero mayor o igual a 0');
    }
    if (!Number.isFinite(stockMinimo) || !Number.isInteger(stockMinimo) || stockMinimo < 0) {
      throw fail(400, 'Stock mínimo debe ser un número entero mayor o igual a 0');
    }

    const dup = await db.get('SELECT id FROM inventario_epp WHERE prenda_id = ? AND talla = ?', prendaId, talla);
    if (dup) {
      throw fail(409, 'Ya existe un registro en Inventario EPP para esta prenda y talla. Usa "Ingreso / Movimiento" para actualizar el stock.');
    }

    const ubicacion = req.body.ubicacion ? String(req.body.ubicacion).trim() : null;
    const observaciones = req.body.observaciones ? String(req.body.observaciones).trim() : null;
    const motivo = req.body.motivo ? String(req.body.motivo).trim() : 'Ingreso inicial a bodega EPP';

    const id = await tx(async () => {
      const ts = nowLocal();
      const r = await db.run(
        'INSERT INTO inventario_epp (prenda_id, talla, stock_bodega, stock_minimo, ubicacion, observaciones, actualizado) VALUES (?,?,?,?,?,?,?)',
        prendaId, talla, stockBodega, stockMinimo, ubicacion, observaciones, ts,
      );
      const newId = Number(r.lastInsertRowid);
      if (stockBodega > 0) {
        await db.run(
          `INSERT INTO epp_movimientos
            (inventario_epp_id, prenda_id, talla, tipo, cantidad, stock_anterior, stock_nuevo, usuario_id, motivo, fecha)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          newId, prendaId, talla, 'ingreso', stockBodega, 0, stockBodega, req.user.id, motivo, ts,
        );
      }
      return newId;
    });

    await audit(req.user, 'crear', 'inventario_epp', id, { prenda_id: prendaId, prenda: prenda.nombre, talla, stock_bodega: stockBodega, stock_minimo: stockMinimo });
    res.status(201).json({ id });
  }));

  // ---------- Editar metadatos o stock de un ítem EPP ----------
  api.put('/inventario-epp/:id', ...guard('modificar'), wrap(async (req, res) => {
    const cur = await db.get('SELECT * FROM inventario_epp WHERE id = ?', req.params.id);
    if (!cur) throw fail(404, 'Registro de inventario EPP no encontrado');

    const talla = req.body.talla !== undefined ? normTalla(req.body.talla) : cur.talla;
    const stockMinimo = req.body.stock_minimo !== undefined && req.body.stock_minimo !== ''
      ? Number(req.body.stock_minimo)
      : Number(cur.stock_minimo || 0);
    if (!Number.isFinite(stockMinimo) || !Number.isInteger(stockMinimo) || stockMinimo < 0) {
      throw fail(400, 'Stock mínimo debe ser un número entero mayor o igual a 0');
    }

    let nextStock = Number(cur.stock_bodega || 0);
    if (req.body.stock_bodega !== undefined && req.body.stock_bodega !== '') {
      nextStock = Number(req.body.stock_bodega);
      if (!Number.isFinite(nextStock) || !Number.isInteger(nextStock) || nextStock < 0) {
        throw fail(400, 'Stock en bodega debe ser un número entero mayor o igual a 0');
      }
    }

    if (talla !== cur.talla) {
      const dup = await db.get('SELECT id FROM inventario_epp WHERE prenda_id = ? AND talla = ? AND id != ?', cur.prenda_id, talla, cur.id);
      if (dup) throw fail(409, 'Ya existe otro registro para esta prenda con la talla indicada');
    }

    const ubicacion = req.body.ubicacion !== undefined ? (String(req.body.ubicacion || '').trim() || null) : cur.ubicacion;
    const observaciones = req.body.observaciones !== undefined ? (String(req.body.observaciones || '').trim() || null) : cur.observaciones;
    const ts = nowLocal();

    await tx(async () => {
      await db.run(
        'UPDATE inventario_epp SET talla = ?, stock_bodega = ?, stock_minimo = ?, ubicacion = ?, observaciones = ?, actualizado = ? WHERE id = ?',
        talla, nextStock, stockMinimo, ubicacion, observaciones, ts, cur.id,
      );
      const diff = nextStock - Number(cur.stock_bodega || 0);
      if (diff !== 0) {
        await db.run(
          `INSERT INTO epp_movimientos
            (inventario_epp_id, prenda_id, talla, tipo, cantidad, stock_anterior, stock_nuevo, usuario_id, motivo, fecha)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          cur.id, cur.prenda_id, talla, 'ajuste', diff, Number(cur.stock_bodega || 0), nextStock, req.user.id,
          String(req.body.motivo || '').trim() || 'Ajuste directo en edición', ts,
        );
      }
    });

    await audit(req.user, 'modificar', 'inventario_epp', cur.id, { talla, stock_bodega: nextStock, stock_minimo: stockMinimo, ubicacion });
    res.json({ ok: true });
  }));

  // ---------- Eliminar línea de inventario EPP ----------
  api.delete('/inventario-epp/:id', ...guard('borrar'), wrap(async (req, res) => {
    const cur = await db.get('SELECT * FROM inventario_epp WHERE id = ?', req.params.id);
    if (!cur) throw fail(404, 'Registro de inventario EPP no encontrado');
    const entregados = Number((await db.get(
      `SELECT COALESCE(SUM(COALESCE(v.cantidad, 1)), 0) AS n
       FROM vestimenta v JOIN prendas pr ON pr.id = v.prenda_id
       WHERE v.prenda_id = ? AND (${VEST_VAR_SQL}) = ?`,
      cur.prenda_id, cur.talla,
    ))?.n || 0);
    if (entregados > 0) {
      throw fail(400, `No se puede eliminar: existen ${entregados} unidad(es) entregada(s) al personal para esta prenda y talla/modelo.`);
    }
    await db.run('DELETE FROM inventario_epp WHERE id = ?', cur.id);
    await audit(req.user, 'borrar', 'inventario_epp', cur.id, { prenda_id: cur.prenda_id, talla: cur.talla });
    res.json({ ok: true });
  }));

  // ---------- Registrar movimiento de bodega (ingreso / devolucion / baja / ajuste) ----------
  api.post('/inventario-epp/:id/movimiento', ...guard('modificar'), wrap(async (req, res) => {
    const cur = await db.get('SELECT * FROM inventario_epp WHERE id = ?', req.params.id);
    if (!cur) throw fail(404, 'Registro de inventario EPP no encontrado');

    const tipo = String(req.body.tipo || '').trim();
    if (!['ingreso', 'devolucion', 'baja', 'ajuste'].includes(tipo)) {
      throw fail(400, 'Tipo de movimiento inválido (use ingreso, devolucion, baja o ajuste)');
    }
    const motivo = String(req.body.motivo || '').trim() || null;
    const personalId = req.body.personal_id ? Number(req.body.personal_id) : null;
    const stockAnterior = Number(cur.stock_bodega || 0);

    let delta = 0;
    if (tipo === 'ajuste') {
      const stockNuevo = Number(req.body.stock_nuevo);
      if (req.body.stock_nuevo == null || req.body.stock_nuevo === '' || !Number.isFinite(stockNuevo) || !Number.isInteger(stockNuevo) || stockNuevo < 0) {
        throw fail(400, 'Indique el nuevo stock de bodega (entero >= 0)');
      }
      delta = stockNuevo - stockAnterior;
    } else {
      const cantidad = Number(req.body.cantidad);
      if (!Number.isFinite(cantidad) || !Number.isInteger(cantidad) || cantidad < 1) {
        throw fail(400, 'La cantidad debe ser un número entero mayor o igual a 1');
      }
      if (tipo === 'baja') {
        if (cantidad > stockAnterior) {
          throw fail(400, `No se puede dar de baja ${cantidad} unidad(es): solo hay ${stockAnterior} disponible(s) en bodega.`);
        }
        delta = -cantidad;
      } else {
        delta = cantidad;
      }
    }

    const out = await tx(async () => registrarMovimientoEpp({
      prendaId: cur.prenda_id,
      talla: cur.talla,
      tipo,
      delta,
      personalId,
      usuarioId: req.user.id,
      motivo: motivo || (tipo === 'ingreso' ? 'Ingreso a bodega EPP' : tipo === 'devolucion' ? 'Devolución a bodega EPP' : tipo === 'baja' ? 'Baja de inventario EPP' : 'Ajuste de inventario EPP'),
      clampZero: false,
    }));

    await audit(req.user, 'movimiento', 'inventario_epp', cur.id, { tipo, delta, stock_anterior: out.stock_anterior, stock_nuevo: out.stock_nuevo, motivo });
    res.status(201).json(out);
  }));

  // ---------- Listado consolidado de todo lo entregado al personal ----------
  api.get('/inventario-epp/entregas', ...guard('leer'), wrap(async (req, res) => {
    const where = [];
    const params = [];
    if (req.query.prenda_id) { where.push('v.prenda_id = ?'); params.push(req.query.prenda_id); }
    if (req.query.talla !== undefined && req.query.talla !== '') {
      where.push(`(${VEST_VAR_SQL}) = ?`);
      params.push(normTalla(req.query.talla));
    }
    if (req.query.tipo) { where.push('LOWER(COALESCE(pr.tipo, \'\')) = LOWER(?)'); params.push(req.query.tipo); }
    if (req.query.cuartel_id) { where.push('p.cuartel_id = ?'); params.push(req.query.cuartel_id); }
    if (req.query.estado) { where.push('v.estado = ?'); params.push(req.query.estado); }
    if (req.query.q) {
      const like = `%${req.query.q}%`;
      where.push("(LOWER(p.nombre || ' ' || COALESCE(p.apellido, '')) LIKE LOWER(?) OR LOWER(COALESCE(p.rut, '')) LIKE LOWER(?) OR LOWER(pr.nombre) LIKE LOWER(?) OR LOWER(COALESCE(v.talla, '')) LIKE LOWER(?) OR LOWER(COALESCE(v.modelo, pr.modelo, '')) LIKE LOWER(?))");
      params.push(like, like, like, like, like);
    }
    const rows = await db.all(
      `SELECT v.*,
              (p.nombre || ' ' || COALESCE(p.apellido, '')) AS persona,
              p.rut,
              p.rango,
              p.cargo,
              c.nombre AS cuartel,
              pr.nombre AS prenda,
              pr.tipo AS linea,
              pr.sublinea,
              pr.marca,
              pr.modelo AS prenda_modelo
       FROM vestimenta v
       JOIN personal p ON p.id = v.personal_id
       LEFT JOIN cuarteles c ON c.id = p.cuartel_id
       JOIN prendas pr ON pr.id = v.prenda_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY COALESCE(v.fecha_entrega, '') DESC, v.id DESC
       LIMIT 500`,
      ...params,
    );
    res.json(rows);
  }));

  // ---------- Kardex / Historial de movimientos ----------
  api.get('/inventario-epp/movimientos', ...guard('leer'), wrap(async (req, res) => {
    const where = [];
    const params = [];
    if (req.query.tipo) { where.push('m.tipo = ?'); params.push(req.query.tipo); }
    if (req.query.prenda_id) { where.push('m.prenda_id = ?'); params.push(req.query.prenda_id); }
    if (req.query.q) {
      const like = `%${req.query.q}%`;
      where.push("(LOWER(pr.nombre) LIKE LOWER(?) OR LOWER(COALESCE(m.talla, '')) LIKE LOWER(?) OR LOWER(COALESCE(m.motivo, '')) LIKE LOWER(?) OR LOWER(COALESCE(p.nombre || ' ' || COALESCE(p.apellido, ''), '')) LIKE LOWER(?))");
      params.push(like, like, like, like);
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);
    const rows = await db.all(
      `SELECT m.*,
              pr.nombre AS prenda,
              pr.tipo AS linea,
              (p.nombre || ' ' || COALESCE(p.apellido, '')) AS persona,
              COALESCE(u.nombre, u.username) AS responsable
       FROM epp_movimientos m
       JOIN prendas pr ON pr.id = m.prenda_id
       LEFT JOIN personal p ON p.id = m.personal_id
       LEFT JOIN usuarios u ON u.id = m.usuario_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY m.id DESC
       LIMIT ?`,
      ...params,
      limit,
    );
    res.json(rows);
  }));

  // ---------- Cuadraturas EPP ----------
  api.get('/inventario-epp/cuadraturas', ...guard('leer'), wrap(async (req, res) => {
    const rows = await db.all(
      `SELECT c.*, COALESCE(u.nombre, u.username) AS responsable
       FROM epp_cuadraturas c
       LEFT JOIN usuarios u ON u.id = c.usuario_id
       ORDER BY c.id DESC
       LIMIT 100`,
    );
    res.json(rows);
  }));

  api.get('/inventario-epp/cuadraturas/:id', ...guard('leer'), wrap(async (req, res) => {
    const c = await db.get(
      `SELECT c.*, COALESCE(u.nombre, u.username) AS responsable
       FROM epp_cuadraturas c
       LEFT JOIN usuarios u ON u.id = c.usuario_id
       WHERE c.id = ?`,
      req.params.id,
    );
    if (!c) throw fail(404, 'Cuadratura EPP no encontrada');
    const detalles = await db.all(
      'SELECT * FROM epp_cuadratura_detalle WHERE cuadratura_id = ? ORDER BY COALESCE(tipo_linea, \'~\') ASC, LOWER(prenda) ASC, LOWER(talla) ASC, id ASC',
      c.id,
    );
    res.json({ ...c, detalles });
  }));

  api.post('/inventario-epp/cuadraturas', ...guard('escribir'), wrap(async (req, res) => {
    const rawDetalles = Array.isArray(req.body.detalles) ? req.body.detalles : [];
    if (!rawDetalles.length) throw fail(400, 'Debe incluir al menos un ítem en la cuadratura EPP');
    const aplicarAjuste = req.body.aplicar_ajuste !== false;
    const observaciones = req.body.observaciones ? String(req.body.observaciones).trim() : null;

    const result = await tx(async () => {
      const ts = nowLocal();
      const head = await db.run(
        'INSERT INTO epp_cuadraturas (usuario_id, fecha, observaciones) VALUES (?,?,?)',
        req.user.id, ts, observaciones,
      );
      const cuadraturaId = Number(head.lastInsertRowid);

      let totalItems = 0;
      let itemsConDif = 0;
      let totalEsperado = 0;
      let totalContado = 0;
      let totalEntregado = 0;

      for (const d of rawDetalles) {
        const ie = await db.get(
          `SELECT ie.*, pr.nombre AS prenda, pr.tipo AS linea
           FROM inventario_epp ie JOIN prendas pr ON pr.id = ie.prenda_id
           WHERE ie.id = ?`,
          d.inventario_epp_id,
        );
        if (!ie) continue;
        const esperado = Number(ie.stock_bodega || 0);
        const contado = d.stock_contado == null || d.stock_contado === '' ? esperado : Number(d.stock_contado);
        if (!Number.isFinite(contado) || !Number.isInteger(contado) || contado < 0) {
          throw fail(400, `Stock contado inválido para "${ie.prenda}" (debe ser un entero mayor o igual a 0)`);
        }
        const diferencia = contado - esperado;
        const entregado = Number((await db.get(
          `SELECT COALESCE(SUM(COALESCE(v.cantidad, 1)), 0) AS n
           FROM vestimenta v JOIN prendas pr ON pr.id = v.prenda_id
           WHERE v.prenda_id = ? AND (${VEST_VAR_SQL}) = ?`,
          ie.prenda_id, ie.talla,
        ))?.n || 0);
        const obsItem = d.observacion ? String(d.observacion).trim() : null;

        await db.run(
          `INSERT INTO epp_cuadratura_detalle
            (cuadratura_id, inventario_epp_id, prenda_id, prenda, tipo_linea, talla, stock_esperado, stock_contado, diferencia, entregado_personal, observacion)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          cuadraturaId, ie.id, ie.prenda_id, ie.prenda, ie.linea || null, ie.talla, esperado, contado, diferencia, entregado, obsItem,
        );

        totalItems += 1;
        if (diferencia !== 0) itemsConDif += 1;
        totalEsperado += esperado;
        totalContado += contado;
        totalEntregado += entregado;

        if (aplicarAjuste && diferencia !== 0) {
          await db.run('UPDATE inventario_epp SET stock_bodega = ?, actualizado = ? WHERE id = ?', contado, ts, ie.id);
          await db.run(
            `INSERT INTO epp_movimientos
              (inventario_epp_id, prenda_id, talla, tipo, cantidad, stock_anterior, stock_nuevo, usuario_id, motivo, fecha)
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
            ie.id, ie.prenda_id, ie.talla, 'ajuste', diferencia, esperado, contado, req.user.id,
            `Cuadratura EPP #${cuadraturaId}${obsItem ? ` · ${obsItem}` : ''}`, ts,
          );
        }
      }

      if (!totalItems) throw fail(400, 'No se encontraron ítems válidos de inventario EPP para cuadrar');

      const resultado = itemsConDif > 0 ? 'con_diferencias' : 'conforme';
      await db.run(
        `UPDATE epp_cuadraturas
         SET resultado = ?, total_items = ?, items_con_diferencia = ?, total_bodega_esperado = ?, total_bodega_contado = ?, total_entregado_personal = ?
         WHERE id = ?`,
        resultado, totalItems, itemsConDif, totalEsperado, totalContado, totalEntregado, cuadraturaId,
      );

      return {
        id: cuadraturaId,
        resultado,
        total_items: totalItems,
        items_con_diferencia: itemsConDif,
        total_bodega_esperado: totalEsperado,
        total_bodega_contado: totalContado,
        total_entregado_personal: totalEntregado,
        aplicar_ajuste: aplicarAjuste,
      };
    });

    await audit(req.user, 'cuadratura', 'inventario_epp', result.id, result);
    res.status(201).json(result);
  }));

  // ---------- PDFs de Inventario EPP y Acta de Cuadratura EPP ----------
  pdf.get('/inventario-epp', ...guard('leer'), wrap(async (req, res) => {
    const { resumen, items } = await queryEppInventory({
      tipo: req.query.tipo || '',
      estadoStock: req.query.estado_stock || '',
    });
    pdfResponse(res, `inventario-epp-${todayDate(0)}.pdf`, 'Inventario General de EPP y Vestimenta', (doc) => {
      kv(doc, [
        ['Fecha de emisión', nowLocal()],
        ['Emitido por', `${req.user.nombre || req.user.username} (${req.user.rol || ''})`],
        ['Resumen de conteo', `Ítems: ${resumen.total_skus} · En Bodega: ${resumen.total_bodega} · Entregado a Personal: ${resumen.total_entregado} · Total General: ${resumen.total_general}`],
        ['Alertas de stock', `Sin Stock: ${resumen.sin_stock} · Stock Bajo: ${resumen.stock_bajo} · Personal con EPP: ${resumen.personas_con_epp}`],
      ]);
      table(doc, [
        { header: 'Línea', key: 'linea', width: 70 },
        { header: 'Prenda / EPP', key: 'prenda_txt', width: 165 },
        { header: 'Talla / Modelo', key: 'talla_txt', width: 75 },
        { header: 'Bodega', key: 'stock_bodega', width: 48 },
        { header: 'Personal', key: 'entregado_personal', width: 52 },
        { header: 'Total', key: 'total_general', width: 45 },
        { header: 'Mín.', key: 'stock_minimo', width: 40 },
        { header: 'Ubicación', key: 'ubicacion', width: 115 },
        { header: 'Estado', key: 'estado_txt', width: 70, color: (v) => (v === 'Sin Stock' ? '#b91c1c' : v === 'Stock Bajo' ? '#b45309' : '#15803d') },
      ], items.map((x) => ({
        ...x,
        linea: x.linea || '-',
        prenda_txt: isPrendaEpp(x.linea)
          ? [x.prenda, x.marca].filter(Boolean).join(' · ')
          : [x.prenda, [x.marca, x.modelo].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
        talla_txt: x.talla || (isPrendaEpp(x.linea) ? 'Sin modelo' : 'Única'),
        ubicacion: x.ubicacion || '-',
        estado_txt: x.estado_stock === 'sin_stock' ? 'Sin Stock' : x.estado_stock === 'bajo' ? 'Stock Bajo' : 'Normal',
      })));
      firmas(doc, ['Encargado de Bodega', 'Supervisor / ADC', 'V°B° Administración']);
    }, { landscape: true });
  }));

  pdf.get('/cuadratura-epp/:id', ...guard('leer'), wrap(async (req, res) => {
    const c = await db.get(
      `SELECT c.*, COALESCE(u.nombre, u.username) AS responsable
       FROM epp_cuadraturas c
       LEFT JOIN usuarios u ON u.id = c.usuario_id
       WHERE c.id = ?`,
      req.params.id,
    );
    if (!c) throw fail(404, 'Cuadratura EPP no encontrada');
    const detalles = await db.all(
      'SELECT * FROM epp_cuadratura_detalle WHERE cuadratura_id = ? ORDER BY COALESCE(tipo_linea, \'~\') ASC, LOWER(prenda) ASC, LOWER(talla) ASC, id ASC',
      c.id,
    );
    pdfResponse(res, `cuadratura-epp-${c.id}.pdf`, `Acta de Cuadratura de Inventario EPP N° ${c.id}`, (doc) => {
      kv(doc, [
        ['Acta N°', String(c.id)],
        ['Fecha', c.fecha],
        ['Responsable', c.responsable || '-'],
        ['Resultado', c.resultado === 'conforme' ? 'CONFORME' : 'CON DIFERENCIAS'],
        ['Totales', `Ítems: ${c.total_items} · Esperado Bodega: ${c.total_bodega_esperado} · Contado Bodega: ${c.total_bodega_contado} · En Personal: ${c.total_entregado_personal}`],
        ['Observaciones', c.observaciones || '-'],
      ]);
      table(doc, [
        { header: 'Línea', key: 'tipo_linea', width: 70 },
        { header: 'Prenda / EPP', key: 'prenda', width: 155 },
        { header: 'Talla / Modelo', key: 'talla_txt', width: 70 },
        { header: 'Esperado', key: 'stock_esperado', width: 52 },
        { header: 'Contado', key: 'stock_contado', width: 52 },
        { header: 'Dif.', key: 'dif_txt', width: 42, color: (v, r) => (r.diferencia !== 0 ? '#b91c1c' : '#15803d') },
        { header: 'En Personal', key: 'entregado_personal', width: 62 },
        { header: 'Total', key: 'total_txt', width: 47 },
        { header: 'Observación', key: 'observacion', width: 140 },
      ], detalles.map((d) => ({
        ...d,
        tipo_linea: d.tipo_linea || '-',
        talla_txt: d.talla || (isPrendaEpp(d.tipo_linea) ? 'Sin modelo' : 'Única'),
        dif_txt: d.diferencia > 0 ? `+${d.diferencia}` : String(d.diferencia),
        total_txt: Number(d.stock_contado || 0) + Number(d.entregado_personal || 0),
        observacion: d.observacion || '-',
      })));
      firmas(doc, ['Realizado por', 'Encargado de Bodega', 'V°B° Supervisor / ADC']);
    }, { landscape: true });
  }));

  // ============================================================================
  // FICHAS DE ENTREGA EPP CON FIRMA DIGITAL
  // - Historial completo y emisión: SOLO Administrador, Supervisor y ADC
  // - Cada usuario normal solo puede ver, firmar y descargar SUS propias fichas
  // ============================================================================
  const ENTREGA_SELECT = `
    SELECT e.id, e.personal_id, e.entregado_por, e.entregado_nombre, e.entregado_rol,
           e.fecha_entrega, e.observaciones, e.estado,
           e.firma_nombre, e.firma_rut, e.firmado_por, e.fecha_firma,
           e.observacion_revision, e.revisado_por, e.revisado_nombre, e.fecha_revision, e.comentario_personal,
           (p.nombre || ' ' || COALESCE(p.apellido, '')) AS persona,
           p.rut, p.rango, p.cargo, p.cuartel_id, c.nombre AS cuartel,
           COALESCE((SELECT CAST(COUNT(*) AS INTEGER) FROM epp_entrega_items it WHERE it.entrega_id = e.id), 0) AS items_count,
           COALESCE((SELECT CAST(SUM(it.cantidad) AS INTEGER) FROM epp_entrega_items it WHERE it.entrega_id = e.id), 0) AS unidades_count
    FROM epp_entregas e
    JOIN personal p ON p.id = e.personal_id
    LEFT JOIN cuarteles c ON c.id = p.cuartel_id
  `;

  const canAccessEntrega = (user, entrega) => {
    if (!user || !entrega) return false;
    if (user.acceso_global) return true;
    return Boolean(user.personal_id && Number(entrega.personal_id) === Number(user.personal_id));
  };

  api.get('/entregas-epp/resumen', wrap(async (req, res) => {
    const myPid = req.user?.personal_id ? Number(req.user.personal_id) : null;
    const pendientes_mias = myPid
      ? Number((await db.get("SELECT COUNT(*) AS n FROM epp_entregas WHERE personal_id = ? AND estado IN ('pendiente_firma', 'en_revision_firma')", myPid))?.n || 0)
      : 0;
    const pendientes_total = req.user?.acceso_global
      ? Number((await db.get("SELECT COUNT(*) AS n FROM epp_entregas WHERE estado IN ('pendiente_firma', 'en_revision_firma')"))?.n || 0)
      : 0;
    const firmadas_por_validar = req.user?.acceso_global
      ? Number((await db.get("SELECT COUNT(*) AS n FROM epp_entregas WHERE estado = 'firmada'"))?.n || 0)
      : 0;
    const validadas_total = req.user?.acceso_global
      ? Number((await db.get("SELECT COUNT(*) AS n FROM epp_entregas WHERE estado = 'validada'"))?.n || 0)
      : 0;
    res.json({
      pendientes_mias,
      pendientes_total,
      firmadas_por_validar,
      validadas_total,
      por_atender_gestor: pendientes_total + firmadas_por_validar,
      es_gestor: !!req.user?.acceso_global,
      tiene_personal_vinculado: Boolean(myPid),
    });
  }));

  api.get('/entregas-epp', wrap(async (req, res) => {
    const isGlobal = !!req.user?.acceso_global;
    const myPid = req.user?.personal_id ? Number(req.user.personal_id) : null;
    if (!isGlobal && !myPid) return res.json([]);

    const where = [];
    const params = [];
    if (!isGlobal || req.query.solo_mias === '1') {
      if (!myPid) return res.json([]);
      where.push('e.personal_id = ?');
      params.push(myPid);
    } else {
      if (req.query.personal_id) { where.push('e.personal_id = ?'); params.push(req.query.personal_id); }
      if (req.query.cuartel_id) { where.push('p.cuartel_id = ?'); params.push(req.query.cuartel_id); }
    }
    if (req.query.estado) { where.push('e.estado = ?'); params.push(req.query.estado); }
    if (req.query.q) {
      const like = `%${req.query.q}%`;
      where.push("(LOWER(p.nombre || ' ' || COALESCE(p.apellido, '')) LIKE LOWER(?) OR LOWER(COALESCE(p.rut, '')) LIKE LOWER(?) OR LOWER(COALESCE(e.entregado_nombre, '')) LIKE LOWER(?) OR LOWER(COALESCE(e.firma_nombre, '')) LIKE LOWER(?) OR CAST(e.id AS TEXT) LIKE ?)");
      params.push(like, like, like, like, like);
    }

    const rows = await db.all(
      `${ENTREGA_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY CASE e.estado WHEN 'en_revision_firma' THEN 0 WHEN 'pendiente_firma' THEN 1 WHEN 'firmada' THEN 2 ELSE 3 END, e.id DESC LIMIT 300`,
      ...params,
    );

    if (!rows.length) return res.json([]);
    const ids = rows.map((r) => r.id);
    const ph = ids.map(() => '?').join(',');
    const allItems = await db.all(`SELECT entrega_id, prenda, linea, talla, modelo, cantidad FROM epp_entrega_items WHERE entrega_id IN (${ph}) ORDER BY id ASC`, ...ids);
    const byEntrega = new Map();
    for (const it of allItems) {
      const list = byEntrega.get(it.entrega_id) || [];
      list.push(it);
      byEntrega.set(it.entrega_id, list);
    }
    res.json(rows.map((r) => {
      const its = byEntrega.get(r.id) || [];
      const resumen_items = its.slice(0, 3).map((x) => {
        const det = isPrendaEpp(x.linea) ? (x.modelo ? ` (${x.modelo})` : '') : (x.talla ? ` (${x.talla})` : '');
        return `${x.prenda}${det}${x.cantidad > 1 ? ` x${x.cantidad}` : ''}`;
      }).join(', ') + (its.length > 3 ? ` +${its.length - 3}` : '');
      return { ...r, resumen_items };
    }));
  }));

  api.get('/entregas-epp/:id', wrap(async (req, res) => {
    const row = await db.get(
      `SELECT e.*,
              (p.nombre || ' ' || COALESCE(p.apellido, '')) AS persona,
              p.rut, p.rango, p.cargo, p.cuartel_id, c.nombre AS cuartel
       FROM epp_entregas e
       JOIN personal p ON p.id = e.personal_id
       LEFT JOIN cuarteles c ON c.id = p.cuartel_id
       WHERE e.id = ?`,
      req.params.id,
    );
    if (!row) throw fail(404, 'Ficha de entrega no encontrada');
    if (!canAccessEntrega(req.user, row)) {
      throw fail(403, 'Acceso restringido: solo puedes consultar tus propias fichas de entrega.');
    }
    const items = await db.all('SELECT * FROM epp_entrega_items WHERE entrega_id = ? ORDER BY id ASC', row.id);
    const editableFirma = row.estado === 'pendiente_firma' || row.estado === 'en_revision_firma';
    res.json({
      ...row,
      items,
      puede_firmar: editableFirma && canAccessEntrega(req.user, row),
    });
  }));

  api.post('/entregas-epp', ...guard('escribir'), wrap(async (req, res) => {
    const rawPids = Array.isArray(req.body.personal_ids) && req.body.personal_ids.length
      ? req.body.personal_ids
      : (req.body.personal_id ? [req.body.personal_id] : []);
    const pids = [...new Set(rawPids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!pids.length) throw fail(400, 'Seleccione al menos un integrante del personal');

    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
    if (!rawItems.length) throw fail(400, 'Agregue al menos un EPP o prenda para entregar');

    const fechaEntrega = req.body.fecha_entrega ? String(req.body.fecha_entrega).trim() : todayDate(0);
    const observaciones = req.body.observaciones ? String(req.body.observaciones).trim() : null;

    // Validar personas y prendas antes de iniciar la transacción
    const personasMap = new Map();
    for (const pid of pids) {
      const p = await db.get("SELECT id, (nombre || ' ' || COALESCE(apellido, '')) AS persona FROM personal WHERE id = ?", pid);
      if (!p) throw fail(404, `Personal N° ${pid} no encontrado`);
      personasMap.set(pid, p.persona);
    }

    const parsedItems = [];
    for (const raw of rawItems) {
      const prendaId = Number(raw?.prenda_id);
      if (!Number.isInteger(prendaId) || prendaId <= 0) throw fail(400, 'Todas las filas deben tener una prenda seleccionada');
      const pr = await db.get('SELECT * FROM prendas WHERE id = ?', prendaId);
      if (!pr) throw fail(404, `Prenda N° ${prendaId} no encontrada`);
      const cantidad = raw.cantidad == null || raw.cantidad === '' ? 1 : Number(raw.cantidad);
      if (!Number.isFinite(cantidad) || !Number.isInteger(cantidad) || cantidad < 1) {
        throw fail(400, `Cantidad inválida para "${pr.nombre}" (debe ser un entero mayor o igual a 1)`);
      }
      const esEpp = isPrendaEpp(pr.tipo);
      const rawTalla = raw.talla != null && String(raw.talla).trim() !== '' ? String(raw.talla).trim() : null;
      const rawModelo = raw.modelo != null && String(raw.modelo).trim() !== '' ? String(raw.modelo).trim() : null;
      const talla = esEpp ? null : rawTalla;
      const modelo = esEpp ? (rawModelo || rawTalla || (pr.modelo ? String(pr.modelo).trim() : null)) : null;
      const fechaVenc = raw.fecha_vencimiento ? String(raw.fecha_vencimiento).trim() : null;
      const estado = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'].includes(raw.estado) ? raw.estado : 'nuevo';
      parsedItems.push({ pr, talla, modelo, cantidad, fechaVenc, estado });
    }

    const fichas = await tx(async () => {
      const out = [];
      for (const pid of pids) {
        const fichaItems = [];
        for (const it of parsedItems) {
          const rVest = await db.run(
            'INSERT INTO vestimenta (personal_id, prenda_id, talla, modelo, cantidad, fecha_entrega, fecha_vencimiento, estado) VALUES (?,?,?,?,?,?,?,?)',
            pid, it.pr.id, it.talla, it.modelo, it.cantidad, fechaEntrega, it.fechaVenc, it.estado,
          );
          const vestId = Number(rVest.lastInsertRowid);
          await syncVestimentaCreate({
            prendaId: it.pr.id,
            talla: it.talla,
            modelo: it.modelo,
            cantidad: it.cantidad,
            personalId: pid,
            vestimentaId: vestId,
            usuarioId: req.user.id,
            motivo: 'Ficha de entrega EPP',
          });
          fichaItems.push({
            vestimenta_id: vestId,
            prenda_id: it.pr.id,
            prenda: it.pr.nombre,
            linea: it.pr.tipo || null,
            marca: it.pr.marca || null,
            talla: it.talla,
            modelo: it.modelo,
            cantidad: it.cantidad,
            fecha_vencimiento: it.fechaVenc,
            estado_item: it.estado,
          });
        }
        const entregaId = await emitirFichaEntregaParaPersona({
          personalId: pid,
          items: fichaItems,
          fechaEntrega,
          observaciones,
          user: req.user,
        });
        out.push({ id: entregaId, personal_id: pid, persona: personasMap.get(pid) });
      }
      return out;
    });

    await audit(req.user, 'crear', 'inventario_epp', fichas[0]?.id || null, {
      accion_detalle: 'emitir_ficha_entrega',
      creadas: fichas.length,
      items_por_ficha: parsedItems.length,
      personal_ids: pids,
    });
    res.status(201).json({ ok: true, creadas: fichas.length, fichas });
  }));

  api.post('/entregas-epp/:id/firmar', wrap(async (req, res) => {
    const row = await db.get('SELECT * FROM epp_entregas WHERE id = ?', req.params.id);
    if (!row) throw fail(404, 'Ficha de entrega no encontrada');
    if (!canAccessEntrega(req.user, row)) {
      throw fail(403, 'Acceso restringido: solo el destinatario o un Supervisor/ADC puede firmar esta ficha.');
    }
    if (row.estado !== 'pendiente_firma' && row.estado !== 'en_revision_firma') {
      throw fail(400, row.estado === 'validada'
        ? 'Esta ficha de entrega ya fue validada y no puede modificarse.'
        : 'Esta ficha de entrega ya se encuentra firmada.');
    }

    const esReenvio = row.estado === 'en_revision_firma';
    const firmaNombre = String(req.body.firma_nombre || '').trim();
    const firmaRut = String(req.body.firma_rut || '').trim();
    const firmaImagen = String(req.body.firma_imagen || '').trim();
    const comentarioPersonal = req.body.comentario_personal !== undefined
      ? (String(req.body.comentario_personal || '').trim() || null)
      : row.comentario_personal;

    if (firmaNombre.length < 3) throw fail(400, 'Ingrese su nombre completo para firmar.');
    if (firmaRut.length < 6) throw fail(400, 'Ingrese su RUT válido para firmar.');
    if (!firmaImagen.startsWith('data:image/png;base64,') || firmaImagen.length < 100 || firmaImagen.length > 350000) {
      throw fail(400, 'Dibuje su firma en el recuadro antes de confirmar.');
    }

    const ts = nowLocal();
    await tx(async () => {
      await db.run(
        `UPDATE epp_entregas
         SET estado = 'firmada', firma_nombre = ?, firma_rut = ?, firma_imagen = ?, firmado_por = ?, fecha_firma = ?, comentario_personal = ?
         WHERE id = ?`,
        firmaNombre, firmaRut, firmaImagen, req.user.id, ts, comentarioPersonal, row.id,
      );
      const notifyIds = new Set();
      if (row.entregado_por && Number(row.entregado_por) !== Number(req.user.id)) notifyIds.add(Number(row.entregado_por));
      if (row.revisado_por && Number(row.revisado_por) !== Number(req.user.id)) notifyIds.add(Number(row.revisado_por));
      const notifTitle = esReenvio
        ? `Ficha de Entrega EPP #${row.id} corregida y reenviada`
        : `Ficha de Entrega EPP #${row.id} firmada`;
      const notifMsg = esReenvio
        ? `${firmaNombre} (RUT ${firmaRut}) completó la revisión y reenvió firmada la Ficha de Entrega EPP #${row.id}.${comentarioPersonal ? ` Comentario: ${comentarioPersonal}` : ''}`
        : `${firmaNombre} (RUT ${firmaRut}) firmó conforme la recepción de la Ficha de Entrega EPP #${row.id}.`;
      for (const uid of notifyIds) {
        await db.run(
          'INSERT INTO notificaciones (usuario_id, revision_id, titulo, mensaje, estado_anterior, estado_nuevo, fecha) VALUES (?,?,?,?,?,?,?)',
          uid,
          null,
          notifTitle,
          notifMsg,
          esReenvio ? 'observado' : 'pendiente',
          'revisado',
          ts,
        );
      }
    });

    await audit(req.user, esReenvio ? 'reenviar_firma' : 'firmar', 'inventario_epp', row.id, {
      firma_nombre: firmaNombre, firma_rut: firmaRut, fecha_firma: ts, comentario_personal: comentarioPersonal,
    });
    const updated = await db.get(
      `SELECT e.*, (p.nombre || ' ' || COALESCE(p.apellido, '')) AS persona,
              p.rut, p.rango, p.cargo, p.cuartel_id, c.nombre AS cuartel
       FROM epp_entregas e JOIN personal p ON p.id = e.personal_id LEFT JOIN cuarteles c ON c.id = p.cuartel_id
       WHERE e.id = ?`,
      row.id,
    );
    const items = await db.all('SELECT * FROM epp_entrega_items WHERE entrega_id = ? ORDER BY id ASC', row.id);
    res.json({ ...updated, items, puede_firmar: false });
  }));

  // Revisión de firma por Encargados (solo Administrador, Supervisor y ADC):
  // permite devolver a `en_revision_firma` (habilitando al personal para corregir y reenviar) o marcar `validada`
  api.put('/entregas-epp/:id/revision', ...guard('modificar'), wrap(async (req, res) => {
    const row = await db.get('SELECT * FROM epp_entregas WHERE id = ?', req.params.id);
    if (!row) throw fail(404, 'Ficha de entrega no encontrada');

    const accion = String(req.body.accion || '').trim();
    if (!['en_revision_firma', 'validada'].includes(accion)) {
      throw fail(400, 'Acción de revisión inválida (use en_revision_firma o validada)');
    }
    const obs = String(req.body.observacion_revision || '').trim() || null;

    if (accion === 'en_revision_firma') {
      if (row.estado === 'validada') {
        throw fail(400, 'No se puede devolver a revisión una ficha que ya fue validada.');
      }
      if (!obs || obs.length < 3) {
        throw fail(400, 'Indique la acción requerida u observación para que el personal corrija su firma.');
      }
    } else if (accion === 'validada') {
      if (row.estado !== 'firmada') {
        throw fail(400, 'Solo se pueden validar fichas que ya estén firmadas por el personal.');
      }
    }

    const ts = nowLocal();
    const revNombre = req.user.nombre || req.user.username;
    await tx(async () => {
      await db.run(
        `UPDATE epp_entregas
         SET estado = ?, observacion_revision = ?, revisado_por = ?, revisado_nombre = ?, fecha_revision = ?
         WHERE id = ?`,
        accion,
        accion === 'en_revision_firma' ? obs : (obs || row.observacion_revision),
        req.user.id,
        revNombre,
        ts,
        row.id,
      );
      const linkedUsers = await db.all('SELECT id FROM usuarios WHERE activo = 1 AND personal_id = ?', row.personal_id);
      for (const lu of linkedUsers) {
        if (accion === 'en_revision_firma') {
          await db.run(
            'INSERT INTO notificaciones (usuario_id, revision_id, titulo, mensaje, estado_anterior, estado_nuevo, fecha) VALUES (?,?,?,?,?,?,?)',
            lu.id,
            null,
            `Acción requerida en Ficha de Entrega EPP #${row.id}`,
            `${revNombre} devolvió tu ficha a Revisión de Firma: "${obs}". Ingresa a "Mis Fichas de Entrega" para completar la corrección y reenviar.`,
            row.estado,
            'observado',
            ts,
          );
        } else {
          await db.run(
            'INSERT INTO notificaciones (usuario_id, revision_id, titulo, mensaje, estado_anterior, estado_nuevo, fecha) VALUES (?,?,?,?,?,?,?)',
            lu.id,
            null,
            `Ficha de Entrega EPP #${row.id} validada`,
            `${revNombre} validó conforme tu Ficha de Entrega EPP #${row.id}.`,
            row.estado,
            'revisado',
            ts,
          );
        }
      }
    });

    await audit(req.user, 'revisar_firma', 'inventario_epp', row.id, { estado_anterior: row.estado, estado: accion, observacion_revision: obs });
    const updated = await db.get(
      `SELECT e.*, (p.nombre || ' ' || COALESCE(p.apellido, '')) AS persona,
              p.rut, p.rango, p.cargo, p.cuartel_id, c.nombre AS cuartel
       FROM epp_entregas e JOIN personal p ON p.id = e.personal_id LEFT JOIN cuarteles c ON c.id = p.cuartel_id
       WHERE e.id = ?`,
      row.id,
    );
    const items = await db.all('SELECT * FROM epp_entrega_items WHERE entrega_id = ? ORDER BY id ASC', row.id);
    res.json({
      ...updated,
      items,
      puede_firmar: (updated.estado === 'pendiente_firma' || updated.estado === 'en_revision_firma') && canAccessEntrega(req.user, updated),
    });
  }));

  // PDF Comprobante de Ficha de Entrega (accesible por el destinatario o por Admin/Supervisor/ADC)
  const handleEntregaPdf = wrap(async (req, res) => {
    const row = await db.get(
      `SELECT e.*, (p.nombre || ' ' || COALESCE(p.apellido, '')) AS persona,
              p.rut, p.rango, p.cargo, c.nombre AS cuartel
       FROM epp_entregas e
       JOIN personal p ON p.id = e.personal_id
       LEFT JOIN cuarteles c ON c.id = p.cuartel_id
       WHERE e.id = ?`,
      req.params.id,
    );
    if (!row) throw fail(404, 'Ficha de entrega no encontrada');
    if (!canAccessEntrega(req.user, row)) {
      throw fail(403, 'Acceso restringido: solo puedes descargar tus propias fichas de entrega.');
    }
    const items = await db.all('SELECT * FROM epp_entrega_items WHERE entrega_id = ? ORDER BY id ASC', row.id);

    const estadoPdfMap = {
      validada: 'VALIDADA CONFORME',
      firmada: 'FIRMADA · ENVIADA',
      en_revision_firma: 'EN REVISIÓN DE FIRMA',
      pendiente_firma: 'PENDIENTE DE FIRMA',
    };
    const tieneFirmaValida = (row.estado === 'firmada' || row.estado === 'validada')
      && row.firma_imagen?.startsWith('data:image/png;base64,');

    pdfResponse(res, `ficha-entrega-epp-${row.id}.pdf`, `Ficha de Entrega de EPP N° ${row.id}`, (doc) => {
      kv(doc, [
        ['Folio', `N° ${row.id}`],
        ['Estado', estadoPdfMap[row.estado] || row.estado],
        ['Fecha de entrega', row.fecha_entrega],
        ['Personal receptor', `${row.persona} · RUT: ${row.rut || '-'}`],
        ['Rango / Cargo / Cuartel', `${row.rango || '-'} · ${row.cargo || '-'} · ${row.cuartel || '-'}`],
        ['Entregado por', `${row.entregado_nombre || '-'}${row.entregado_rol ? ` (${row.entregado_rol})` : ''}`],
        ...(row.observaciones ? [['Observaciones', row.observaciones]] : []),
        ...(row.observacion_revision ? [['Observación de revisión', `${row.observacion_revision}${row.revisado_nombre ? ` (${row.revisado_nombre})` : ''}`]] : []),
        ...(row.comentario_personal ? [['Respuesta del personal', row.comentario_personal]] : []),
      ]);

      table(doc, [
        { header: 'Prenda / EPP', key: 'prenda_txt', width: 140 },
        { header: 'Línea', key: 'linea', width: 70 },
        { header: 'Talla / Modelo', key: 'var_txt', width: 85 },
        { header: 'Cant.', key: 'cantidad', width: 35 },
        { header: 'Vence', key: 'vence', width: 65 },
        { header: 'Estado', key: 'estado_item', width: 65 },
      ], items.map((it) => {
        const esEpp = isPrendaEpp(it.linea);
        return {
          ...it,
          prenda_txt: [it.prenda, it.marca].filter(Boolean).join(' · '),
          linea: it.linea || '-',
          var_txt: esEpp ? (it.modelo || '-') : (it.talla || '-'),
          vence: it.fecha_vencimiento || 'No aplica',
        };
      }));

      doc.font('Helvetica').fontSize(8.8).fillColor('#333')
        .text('Declaro haber recibido conforme los elementos de protección personal y/o vestimenta detallados en la presente ficha, comprometiéndome a su correcto uso, cuidado y devolución cuando corresponda.')
        .moveDown(1.2);

      const usableW = doc.page.width - 80;
      if (doc.y > doc.page.height - 150) doc.addPage();
      const boxTop = doc.y;
      const colW = usableW / 2;

      // Columna izquierda: Firma del receptor
      if (tieneFirmaValida) {
        try {
          const imgBuf = Buffer.from(row.firma_imagen.slice('data:image/png;base64,'.length), 'base64');
          doc.image(imgBuf, 40 + 25, boxTop, { fit: [colW - 50, 56], align: 'center', valign: 'center' });
        } catch { /* ignore invalid image */ }
      } else {
        doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#888')
          .text(row.estado === 'en_revision_firma' ? '(En revisión de firma)' : '(Pendiente de firma)', 40, boxTop + 22, { width: colW, align: 'center' });
      }
      const lineY = boxTop + 62;
      doc.moveTo(40 + 20, lineY).lineTo(40 + colW - 20, lineY).strokeColor('#000').stroke();
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#000')
        .text('Recibe Conforme', 40, lineY + 4, { width: colW, align: 'center' });
      if (tieneFirmaValida) {
        doc.font('Helvetica').fontSize(8.3).fillColor('#222')
          .text(`${row.firma_nombre || '-'}`, 40, lineY + 17, { width: colW, align: 'center' })
          .text(`RUT: ${row.firma_rut || '-'}`, 40, lineY + 28, { width: colW, align: 'center' })
          .text(`Firmado: ${row.fecha_firma || '-'}`, 40, lineY + 39, { width: colW, align: 'center' });
      } else {
        doc.font('Helvetica').fontSize(8.3).fillColor('#666')
          .text(`${row.persona}`, 40, lineY + 17, { width: colW, align: 'center' })
          .text(`RUT: ${row.rut || '-'}`, 40, lineY + 28, { width: colW, align: 'center' });
      }

      // Columna derecha: Emisor (Supervisor / ADC / Admin)
      const rightX = 40 + colW;
      doc.moveTo(rightX + 20, lineY).lineTo(rightX + colW - 20, lineY).strokeColor('#000').stroke();
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#000')
        .text('Entrega Conforme', rightX, lineY + 4, { width: colW, align: 'center' });
      doc.font('Helvetica').fontSize(8.3).fillColor('#222')
        .text(`${row.entregado_nombre || '-'}`, rightX, lineY + 17, { width: colW, align: 'center' })
        .text(`${row.entregado_rol || ''}`, rightX, lineY + 28, { width: colW, align: 'center' });
    });
  });

  if (pdfBrandMw) api.get('/entregas-epp/:id/pdf', pdfBrandMw, handleEntregaPdf);
  else api.get('/entregas-epp/:id/pdf', handleEntregaPdf);
  pdf.get('/entrega-epp/:id', handleEntregaPdf);
}
