import { db, nowLocal } from './db.js';

const SEV_ORDEN = { baja: 1, media: 2, alta: 3, critica: 4 };

/** Busca la regla más específica para categoría + severidad (ANSI SQL compatible SQLite + PostgreSQL). */
export async function sugerirMedida(categoria, severidad) {
  const regla = await db.get(`
    SELECT * FROM reglas_medidas
    WHERE (categoria = ? OR categoria = '*') AND (severidad = ? OR severidad = '*')
    ORDER BY CASE WHEN categoria = '*' THEN 1 ELSE 0 END ASC, CASE WHEN severidad = '*' THEN 1 ELSE 0 END ASC
    LIMIT 1`, categoria, severidad);
  return regla || { medida: 'Evaluar la falla con el encargado de material y registrar acciones correctivas.', estado_unidad: null };
}

/** Recalcula el estado de la unidad según sus fallas abiertas. */
export async function recalcularEstadoUnidad(unidadId) {
  const abiertas = await db.all("SELECT categoria, severidad FROM fallas WHERE unidad_id = ? AND estado != 'cerrada'", unidadId);
  let estado = 'operativa';
  for (const f of abiertas) {
    const r = await sugerirMedida(f.categoria, f.severidad);
    const candidato = r.estado_unidad || (SEV_ORDEN[f.severidad] >= 2 ? 'con_observaciones' : null);
    if (candidato === 'fuera_de_servicio') { estado = candidato; break; }
    if (candidato === 'con_observaciones') estado = candidato;
  }
  await db.run('UPDATE unidades SET estado = ? WHERE id = ?', estado, unidadId);
  return estado;
}

export async function crearFalla(data, userId) {
  const categoria = data.categoria || 'otro';
  const severidad = data.severidad || 'media';
  const regla = await sugerirMedida(categoria, severidad);
  const r = await db.run(`INSERT INTO fallas (unidad_id, inventario_id, chequeo_id, categoria, severidad, titulo, descripcion, medida_sugerida, reportado_por, fecha)
    VALUES (?,?,?,?,?,?,?,?,?,?)`,
    data.unidad_id, data.inventario_id ?? null, data.chequeo_id ?? null, categoria, severidad,
    data.titulo, data.descripcion ?? null, data.medida_sugerida || regla.medida, userId ?? null, nowLocal());
  const id = Number(r.lastInsertRowid);
  await recalcularEstadoUnidad(data.unidad_id);
  return id;
}
