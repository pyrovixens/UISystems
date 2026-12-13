import { db, nowLocal } from './db.js';

export const REV_SQL = `SELECT rv.*,
  u.codigo AS unidad_codigo, u.nombre AS unidad,
  COALESCE(sup.nombre, sup.username) AS revisado_nombre
  FROM revisiones rv
  LEFT JOIN unidades u ON u.id = rv.unidad_id
  LEFT JOIN usuarios sup ON sup.id = rv.revisado_por`;

/** Registra un evento escalado para revisión de Supervisor con detalle completo. */
export async function escalarRevision({
  tipo,
  prioridad = 'media',
  unidad_id = null,
  referencia_modulo = null,
  referencia_id = null,
  titulo,
  resumen = null,
  detalle = null,
}, user) {
  const r = await db.run(`INSERT INTO revisiones
    (tipo, prioridad, unidad_id, referencia_modulo, referencia_id, titulo, resumen, detalle_json, reportado_por, reportado_nombre, reportado_rol, fecha)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    tipo,
    prioridad,
    unidad_id ?? null,
    referencia_modulo ?? null,
    referencia_id ?? null,
    titulo,
    resumen ?? null,
    detalle ? JSON.stringify(detalle) : null,
    user?.id ?? null,
    user?.nombre || user?.username || 'Sistema',
    user?.rol || 'Sin rol',
    nowLocal(),
  );
  return Number(r.lastInsertRowid);
}

export function hydrateRevision(row) {
  if (!row) return null;
  let detalle = null;
  if (row.detalle_json) {
    try { detalle = JSON.parse(row.detalle_json); } catch { detalle = null; }
  }
  return { ...row, detalle };
}
