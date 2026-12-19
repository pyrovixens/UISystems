import { todayDate } from './db.js';

// Definición declarativa de recursos CRUD. Compatible con SQLite y PostgreSQL (Supabase).
export const RESOURCES = {
  cuarteles: {
    alias: 'c',
    table: 'cuarteles',
    fields: ['codigo', 'nombre', 'direccion', 'telefono'],
    required: ['nombre'],
    list: 'SELECT c.*, (SELECT CAST(COUNT(*) AS INTEGER) FROM unidades u WHERE u.cuartel_id = c.id) AS total_unidades FROM cuarteles c',
    order: 'c.nombre',
  },
  unidades: {
    alias: 'u',
    table: 'unidades',
    fields: ['cuartel_id', 'codigo', 'nombre', 'tipo', 'patente', 'estado', 'observaciones'],
    required: ['nombre'],
    list: `SELECT u.*, c.nombre AS cuartel,
            (SELECT CAST(COUNT(*) AS INTEGER) FROM fallas f WHERE f.unidad_id = u.id AND f.estado != 'cerrada') AS fallas_abiertas
           FROM unidades u LEFT JOIN cuarteles c ON c.id = u.cuartel_id`,
    order: 'u.nombre',
    filters: { cuartel_id: 'u.cuartel_id', estado: 'u.estado', tipo: 'u.tipo' },
  },
  implementos: {
    alias: 'i',
    table: 'implementos',
    fields: ['codigo', 'nombre', 'categoria', 'descripcion', 'vida_util_meses', 'extras_json'],
    required: ['nombre'],
    list: `SELECT i.*,
            CAST(COALESCE((SELECT SUM(inv.cantidad_esperada) FROM inventario inv WHERE inv.implemento_id = i.id), 0) AS INTEGER) AS total_esperado,
            CAST(COALESCE((SELECT SUM(inv.cantidad_actual) FROM inventario inv WHERE inv.implemento_id = i.id), 0) AS INTEGER) AS total_actual,
            CAST(COALESCE((SELECT SUM(inv.cantidad_actual - inv.cantidad_esperada) FROM inventario inv WHERE inv.implemento_id = i.id), 0) AS INTEGER) AS diferencia_total,
            CAST(COALESCE((SELECT SUM(CASE WHEN inv.cantidad_esperada > inv.cantidad_actual THEN inv.cantidad_esperada - inv.cantidad_actual ELSE 0 END) FROM inventario inv WHERE inv.implemento_id = i.id), 0) AS INTEGER) AS total_faltantes,
            CAST(COALESCE((SELECT SUM(CASE WHEN inv.cantidad_actual > inv.cantidad_esperada THEN inv.cantidad_actual - inv.cantidad_esperada ELSE 0 END) FROM inventario inv WHERE inv.implemento_id = i.id), 0) AS INTEGER) AS total_sobrantes,
            CAST(COALESCE((SELECT COUNT(DISTINCT inv.unidad_id) FROM inventario inv WHERE inv.implemento_id = i.id), 0) AS INTEGER) AS total_unidades,
            CAST(COALESCE((SELECT COUNT(*) FROM inventario inv WHERE inv.implemento_id = i.id AND (inv.cantidad_actual < inv.cantidad_esperada OR inv.estado = 'faltante')), 0) AS INTEGER) AS registros_faltantes
           FROM implementos i`,
    order: 'i.nombre',
    filters: { categoria: 'i.categoria' },
    extraWhere: (query, where) => {
      if (query.sin_codigo === '1') where.push("(i.codigo IS NULL OR TRIM(i.codigo) = '')");
      if (query.con_faltantes === '1') {
        where.push("EXISTS (SELECT 1 FROM inventario inv WHERE inv.implemento_id = i.id AND (inv.cantidad_actual < inv.cantidad_esperada OR inv.estado = 'faltante'))");
      }
      if (query.con_cruce === '1') {
        where.push(`EXISTS (SELECT 1 FROM inventario inv WHERE inv.implemento_id = i.id AND (inv.cantidad_actual < inv.cantidad_esperada OR inv.estado = 'faltante'))
          AND EXISTS (SELECT 1 FROM inventario inv2 WHERE inv2.implemento_id = i.id AND inv2.cantidad_actual > inv2.cantidad_esperada)`);
      }
    },
  },
  inventario: {
    alias: 'inv',
    table: 'inventario',
    fields: ['unidad_id', 'implemento_id', 'cantidad_esperada', 'cantidad_actual', 'numero_serie', 'estado', 'fecha_vencimiento', 'ubicacion', 'extras_json'],
    required: ['unidad_id', 'implemento_id'],
    list: `SELECT inv.*, u.codigo AS unidad_codigo, u.nombre AS unidad, i.codigo AS implemento_codigo, i.nombre AS implemento, i.categoria,
            (inv.cantidad_actual - inv.cantidad_esperada) AS diferencia,
            CASE WHEN EXISTS(SELECT 1 FROM revisiones rv WHERE rv.referencia_modulo = 'inventario' AND rv.referencia_id = inv.id AND rv.estado = 'en_revision') THEN 1 ELSE 0 END AS en_revision_supervisor
           FROM inventario inv JOIN unidades u ON u.id = inv.unidad_id JOIN implementos i ON i.id = inv.implemento_id`,
    order: "u.nombre, COALESCE(inv.ubicacion, '~'), i.nombre",
    filters: { unidad_id: 'inv.unidad_id', estado: 'inv.estado', categoria: 'i.categoria', ubicacion: 'inv.ubicacion' },
    extraWhere: (query, where, params) => {
      if (query.descuadrados === '1') where.push('inv.cantidad_actual != inv.cantidad_esperada');
      if (query.por_vencer === '1') {
        where.push('inv.fecha_vencimiento IS NOT NULL AND inv.fecha_vencimiento <= ?');
        params.push(todayDate(30));
      }
      if (query.sin_codigo === '1') where.push("(i.codigo IS NULL OR TRIM(i.codigo) = '')");
    },
  },
  personal: {
    alias: 'p',
    table: 'personal',
    fields: ['rut', 'nombre', 'apellido', 'cargo', 'rango', 'cuartel_id', 'telefono', 'email', 'activo'],
    required: ['nombre'],
    list: 'SELECT p.*, c.nombre AS cuartel FROM personal p LEFT JOIN cuarteles c ON c.id = p.cuartel_id',
    order: 'p.apellido, p.nombre',
    filters: { cuartel_id: 'p.cuartel_id' },
  },
  dotaciones: {
    alias: 'd',
    table: 'dotaciones',
    fields: ['unidad_id', 'personal_id', 'cuartel_id', 'clave', 'turno', 'funcion', 'estado_faena', 'fecha_inicio', 'fecha_fin'],
    required: ['personal_id'],
    list: `SELECT d.*, u.nombre AS unidad, COALESCE(c.nombre, cu.nombre) AS cuartel,
            (p.nombre || ' ' || COALESCE(p.apellido,'')) AS persona, p.rango, p.telefono
           FROM dotaciones d
           LEFT JOIN unidades u ON u.id = d.unidad_id
           LEFT JOIN cuarteles c ON c.id = d.cuartel_id
           LEFT JOIN cuarteles cu ON cu.id = u.cuartel_id
           JOIN personal p ON p.id = d.personal_id`,
    order: "COALESCE(d.turno, '~'), COALESCE(c.nombre, cu.nombre, '~'), p.nombre, p.apellido",
    filters: { unidad_id: 'd.unidad_id', personal_id: 'd.personal_id', cuartel_id: 'COALESCE(d.cuartel_id, u.cuartel_id)', turno: 'd.turno', estado_faena: 'd.estado_faena' },
  },
  prendas: {
    alias: 'pr',
    table: 'prendas',
    fields: ['nombre', 'tipo', 'sublinea', 'marca', 'modelo', 'descripcion', 'vida_util_meses'],
    required: ['nombre'],
    list: 'SELECT pr.* FROM prendas pr',
    order: "COALESCE(pr.tipo, '~'), COALESCE(pr.sublinea, '~'), pr.nombre",
    filters: { tipo: 'pr.tipo', sublinea: 'pr.sublinea' },
  },
  vestimenta: {
    alias: 'v',
    table: 'vestimenta',
    fields: ['personal_id', 'prenda_id', 'talla', 'modelo', 'cantidad', 'fecha_entrega', 'fecha_vencimiento', 'estado'],
    required: ['personal_id', 'prenda_id'],
    list: `SELECT v.*, (p.nombre || ' ' || COALESCE(p.apellido,'')) AS persona, p.rut, c.nombre AS cuartel,
            pr.nombre AS prenda, pr.tipo AS prenda_tipo, pr.sublinea AS prenda_sublinea,
            pr.marca AS prenda_marca, pr.modelo AS prenda_modelo
           FROM vestimenta v
           JOIN personal p ON p.id = v.personal_id
           LEFT JOIN cuarteles c ON c.id = p.cuartel_id
           JOIN prendas pr ON pr.id = v.prenda_id`,
    order: 'p.apellido, p.nombre, pr.nombre',
    filters: { personal_id: 'v.personal_id', prenda_id: 'v.prenda_id', tipo: 'pr.tipo', estado: 'v.estado' },
  },
  reglas: {
    alias: 'r',
    table: 'reglas_medidas',
    fields: ['categoria', 'severidad', 'medida', 'estado_unidad'],
    required: ['medida'],
    list: 'SELECT r.* FROM reglas_medidas r',
    order: 'r.categoria, r.severidad',
  },
};
