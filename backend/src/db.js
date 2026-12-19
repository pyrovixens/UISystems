import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATABASE_URL = process.env.DATABASE_URL || '';
export const isPostgres = /^postgres(ql)?:\/\//i.test(DATABASE_URL);
export const dialect = isPostgres ? 'postgres' : 'sqlite';

// Módulos sobre los que se aplican permisos (leer/escribir/modificar/borrar)
export const MODULOS = [
  'usuarios', 'roles', 'cuarteles', 'unidades', 'implementos', 'inventario',
  'inventario_epp', 'personal', 'dotaciones', 'prendas', 'vestimenta', 'chequeos', 'fallas',
  'revisiones', 'reglas', 'reportes', 'auditoria',
];

export const RAMAS = [
  { id: 'general', label: 'General' },
  { id: 'operacion', label: 'Operación' },
  { id: 'inventario', label: 'Inventario' },
  { id: 'personal', label: 'Personal' },
  { id: 'administracion', label: 'Administración' },
];
export const ALL_RAMAS = RAMAS.map((r) => r.id);

export const DEFAULT_PRENDA_TIPOS = [
  { nombre: 'EPP', sublineas: ['Casco', 'Guantes', 'Protección Ocular', 'Protección Respiratoria', 'Protección Auditiva', 'Arnés', 'Linterna'] },
  { nombre: 'Calzado', sublineas: ['Botas', 'Botas Estructurales', 'Botas Forestales', 'Botín de Seguridad', 'Zapato de Cuartel'] },
  { nombre: 'Estructural', sublineas: ['Chaqueta Estructural', 'Pantalón Estructural', 'Esclavina', 'Suspensores'] },
  { nombre: 'Uniforme', sublineas: ['Polera', 'Pantalón de Faena', 'Parka', 'Camisa', 'Gorro / Jockey'] },
];

export const DEFAULT_INVENTARIO_CATEGORIAS = [
  ['herramienta', 'Herramienta', 'Herramientas manuales, hidráulicas y de trabajo'],
  ['epp', 'EPP', 'Equipos de protección personal'],
  ['comunicaciones', 'Comunicaciones', 'Radios, antenas y equipos de enlace'],
  ['medico', 'Médico', 'Insumos médicos, trauma y primeros auxilios'],
  ['vehiculo', 'Vehículo', 'Accesorios y equipamiento vehicular'],
  ['mobiliario', 'Mobiliario', 'Mobiliario de cuartel y oficina'],
  ['otro', 'Otro', 'Otros recursos generales'],
];

export const DEFAULT_CAMPOS = {
  inventario: [
    ['unidad', 'Unidad', 'text', 1],
    ['implemento', 'Implemento', 'text', 1],
    ['categoria', 'Categoría', 'text', 1],
    ['cantidad_esperada', 'Esperado', 'number', 1],
    ['cantidad_actual', 'Actual', 'number', 1],
    ['diferencia', 'Dif.', 'number', 1],
    ['estado', 'Estado', 'text', 1],
    ['numero_serie', 'Serie', 'text', 1],
    ['fecha_vencimiento', 'Vence', 'date', 1],
    ['ubicacion', 'Ubicación', 'text', 1],
  ],
  implementos: [
    ['codigo', 'Código', 'text', 1],
    ['nombre', 'Nombre', 'text', 1],
    ['categoria', 'Categoría', 'text', 1],
    ['total_esperado', 'Esperado', 'number', 1],
    ['total_actual', 'Existencia Total', 'number', 1],
    ['total_faltantes', 'Faltantes', 'number', 1],
    ['total_unidades', 'Unidades', 'number', 1],
    ['vida_util_meses', 'Vida útil (meses)', 'number', 1],
    ['descripcion', 'Descripción', 'text', 1],
  ],
};

export function nowLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function todayDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Convierte placeholders '?' a '$1, $2, ...' ignorando literales entre comillas simples. */
function toPgSql(sql) {
  let out = '';
  let idx = 0;
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inSingle) {
      out += ch;
      if (ch === "'" && sql[i + 1] === "'") { out += "'"; i++; }
      else if (ch === "'") inSingle = false;
    } else if (ch === "'") {
      inSingle = true;
      out += ch;
    } else if (ch === '?') {
      out += `$${++idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

const NO_ID_TABLES = new Set(['permisos', 'sesiones']);

function maybeAddReturningId(sql) {
  if (/\bRETURNING\b/i.test(sql)) return sql;
  const m = sql.match(/^\s*INSERT\s+INTO\s+([a-zA-Z0-9_]+)/i);
  if (!m || NO_ID_TABLES.has(m[1].toLowerCase())) return sql;
  return `${sql} RETURNING id`;
}

// ---------- Conexión SQLite o PostgreSQL (Supabase) ----------
let sqliteDb = null;
let pgPool = null;
const txStorage = new AsyncLocalStorage();
let sqliteTxDepth = 0;

if (isPostgres) {
  // Asegurar que BIGINT/INT8 y NUMERIC pequeños se devuelvan como Number en JS
  pg.types.setTypeParser(20, (val) => (val === null ? null : Number(val)));
  pgPool = new pg.Pool({
    connectionString: DATABASE_URL,
    ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
    max: Number(process.env.DB_POOL_MAX) || (process.env.VERCEL ? 5 : 10),
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 12000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  });
  // Evita que la caída de una conexión inactiva (ej. suspensión del equipo o reciclaje del pooler) cierre el proceso
  pgPool.on('error', (err) => {
    console.error('[pg-pool] conexión inactiva cerrada:', err.code || err.message);
  });
} else {
  const { DatabaseSync } = await import('node:sqlite');
  const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'postura.db');
  if (DB_PATH !== ':memory:') fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  sqliteDb = new DatabaseSync(DB_PATH);
  sqliteDb.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
}

export const db = {
  dialect,
  rawSqlite: sqliteDb,
  async all(sql, ...params) {
    if (isPostgres) {
      const target = txStorage.getStore() || pgPool;
      const r = await target.query(toPgSql(sql), params);
      return r.rows;
    }
    return sqliteDb.prepare(sql).all(...params);
  },
  async get(sql, ...params) {
    if (isPostgres) {
      const target = txStorage.getStore() || pgPool;
      const r = await target.query(toPgSql(sql), params);
      return r.rows[0];
    }
    return sqliteDb.prepare(sql).get(...params);
  },
  async run(sql, ...params) {
    if (isPostgres) {
      const target = txStorage.getStore() || pgPool;
      const pgSql = toPgSql(maybeAddReturningId(sql));
      const r = await target.query(pgSql, params);
      return {
        lastInsertRowid: r.rows?.[0]?.id != null ? Number(r.rows[0].id) : 0,
        changes: r.rowCount ?? 0,
      };
    }
    const r = sqliteDb.prepare(sql).run(...params);
    return { lastInsertRowid: Number(r.lastInsertRowid || 0), changes: r.changes ?? 0 };
  },
  async exec(sql) {
    if (isPostgres) {
      const target = txStorage.getStore() || pgPool;
      await target.query(sql);
      return;
    }
    sqliteDb.exec(sql);
  },
  async close() {
    if (isPostgres) {
      await pgPool.end();
    } else if (sqliteDb) {
      try { sqliteDb.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch { /* ignore */ }
      sqliteDb.close();
    }
  },
};

export async function tx(fn) {
  if (isPostgres) {
    if (txStorage.getStore()) return fn();
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      const r = await txStorage.run(client, fn);
      await client.query('COMMIT');
      return r;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    } finally {
      client.release();
    }
  }
  if (sqliteTxDepth > 0) return fn();
  sqliteTxDepth++;
  sqliteDb.exec('BEGIN');
  try {
    const r = await fn();
    sqliteDb.exec('COMMIT');
    return r;
  } catch (e) {
    sqliteDb.exec('ROLLBACK');
    throw e;
  } finally {
    sqliteTxDepth--;
  }
}

export async function audit(user, accion, modulo, registroId, detalle) {
  await db.run(
    'INSERT INTO auditoria (usuario_id, username, accion, modulo, registro_id, detalle, fecha) VALUES (?,?,?,?,?,?,?)',
    user?.id ?? null,
    user?.username ?? null,
    accion,
    modulo,
    registroId ?? null,
    detalle ? JSON.stringify(detalle).slice(0, 2000) : null,
    nowLocal(),
  );
}

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL UNIQUE,
  descripcion TEXT,
  sistema INTEGER DEFAULT 0,
  ramas_json TEXT,
  acceso_global INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS permisos (
  rol_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  modulo TEXT NOT NULL,
  leer INTEGER DEFAULT 0, escribir INTEGER DEFAULT 0,
  modificar INTEGER DEFAULT 0, borrar INTEGER DEFAULT 0,
  PRIMARY KEY (rol_id, modulo)
);
CREATE TABLE IF NOT EXISTS cuarteles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT UNIQUE, nombre TEXT NOT NULL, direccion TEXT, telefono TEXT
);
CREATE TABLE IF NOT EXISTS personal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rut TEXT UNIQUE, nombre TEXT NOT NULL, apellido TEXT, cargo TEXT, rango TEXT,
  cuartel_id INTEGER REFERENCES cuarteles(id) ON DELETE SET NULL,
  telefono TEXT, email TEXT, activo INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, nombre TEXT,
  rol_id INTEGER REFERENCES roles(id) ON DELETE SET NULL,
  personal_id INTEGER REFERENCES personal(id) ON DELETE SET NULL,
  cuartel_id INTEGER REFERENCES cuarteles(id) ON DELETE SET NULL,
  activo INTEGER DEFAULT 1, ultimo_acceso TEXT,
  intentos_fallidos INTEGER DEFAULT 0, bloqueado_hasta TEXT
);
CREATE TABLE IF NOT EXISTS unidades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cuartel_id INTEGER REFERENCES cuarteles(id) ON DELETE SET NULL,
  codigo TEXT UNIQUE, nombre TEXT NOT NULL,
  tipo TEXT DEFAULT 'vehiculo',
  patente TEXT,
  estado TEXT DEFAULT 'operativa',
  observaciones TEXT
);
CREATE TABLE IF NOT EXISTS implementos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT UNIQUE, nombre TEXT NOT NULL,
  categoria TEXT DEFAULT 'herramienta',
  descripcion TEXT, vida_util_meses INTEGER, extras_json TEXT
);
CREATE TABLE IF NOT EXISTS inventario (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unidad_id INTEGER NOT NULL REFERENCES unidades(id) ON DELETE CASCADE,
  implemento_id INTEGER NOT NULL REFERENCES implementos(id) ON DELETE CASCADE,
  cantidad_esperada INTEGER DEFAULT 1, cantidad_actual INTEGER DEFAULT 1,
  numero_serie TEXT,
  estado TEXT DEFAULT 'bueno',
  fecha_vencimiento TEXT, ubicacion TEXT, extras_json TEXT
);
CREATE TABLE IF NOT EXISTS dotaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unidad_id INTEGER REFERENCES unidades(id) ON DELETE SET NULL,
  personal_id INTEGER NOT NULL REFERENCES personal(id) ON DELETE CASCADE,
  cuartel_id INTEGER REFERENCES cuarteles(id) ON DELETE SET NULL,
  clave TEXT,
  turno TEXT, funcion TEXT,
  estado_faena TEXT DEFAULT 'En turno',
  fecha_inicio TEXT, fecha_fin TEXT
);
CREATE TABLE IF NOT EXISTS prenda_tipos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  parent_id INTEGER REFERENCES prenda_tipos(id) ON DELETE CASCADE,
  orden INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS prendas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL, tipo TEXT, sublinea TEXT, marca TEXT, modelo TEXT, descripcion TEXT, vida_util_meses INTEGER
);
CREATE TABLE IF NOT EXISTS vestimenta (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  personal_id INTEGER NOT NULL REFERENCES personal(id) ON DELETE CASCADE,
  prenda_id INTEGER NOT NULL REFERENCES prendas(id) ON DELETE CASCADE,
  talla TEXT, modelo TEXT, cantidad INTEGER DEFAULT 1, fecha_entrega TEXT, fecha_vencimiento TEXT,
  estado TEXT DEFAULT 'bueno'
);
CREATE TABLE IF NOT EXISTS chequeos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unidad_id INTEGER NOT NULL REFERENCES unidades(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  tipo TEXT DEFAULT 'chequeo',
  fecha TEXT, resultado TEXT, observaciones TEXT
);
CREATE TABLE IF NOT EXISTS chequeo_detalle (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chequeo_id INTEGER NOT NULL REFERENCES chequeos(id) ON DELETE CASCADE,
  inventario_id INTEGER REFERENCES inventario(id) ON DELETE SET NULL,
  implemento TEXT, cantidad_esperada INTEGER, cantidad_contada INTEGER,
  estado TEXT, observacion TEXT, ubicacion_anterior TEXT, ubicacion_nueva TEXT
);
CREATE TABLE IF NOT EXISTS reglas_medidas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  categoria TEXT NOT NULL DEFAULT '*', severidad TEXT NOT NULL DEFAULT '*',
  medida TEXT NOT NULL,
  estado_unidad TEXT
);
CREATE TABLE IF NOT EXISTS fallas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unidad_id INTEGER NOT NULL REFERENCES unidades(id) ON DELETE CASCADE,
  inventario_id INTEGER REFERENCES inventario(id) ON DELETE SET NULL,
  chequeo_id INTEGER REFERENCES chequeos(id) ON DELETE SET NULL,
  categoria TEXT DEFAULT 'otro',
  severidad TEXT DEFAULT 'media',
  titulo TEXT NOT NULL, descripcion TEXT, medida_sugerida TEXT,
  estado TEXT DEFAULT 'abierta',
  reportado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha TEXT, fecha_cierre TEXT, resolucion TEXT
);
CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER, username TEXT, accion TEXT, modulo TEXT, registro_id INTEGER,
  detalle TEXT, fecha TEXT
);
CREATE TABLE IF NOT EXISTS revisiones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL,
  prioridad TEXT DEFAULT 'media',
  unidad_id INTEGER REFERENCES unidades(id) ON DELETE SET NULL,
  referencia_modulo TEXT,
  referencia_id INTEGER,
  titulo TEXT NOT NULL,
  resumen TEXT,
  detalle_json TEXT,
  reportado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  reportado_nombre TEXT,
  reportado_rol TEXT,
  fecha TEXT,
  estado TEXT DEFAULT 'pendiente',
  revisado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha_revision TEXT,
  comentario_supervisor TEXT
);
CREATE TABLE IF NOT EXISTS notificaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  revision_id INTEGER REFERENCES revisiones(id) ON DELETE SET NULL,
  titulo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  estado_anterior TEXT,
  estado_nuevo TEXT,
  leida INTEGER DEFAULT 0,
  fecha TEXT
);
CREATE TABLE IF NOT EXISTS inventario_campos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ambito TEXT NOT NULL,
  clave TEXT NOT NULL,
  etiqueta TEXT NOT NULL,
  tipo TEXT DEFAULT 'text',
  opciones TEXT,
  visible INTEGER DEFAULT 1,
  orden INTEGER DEFAULT 0,
  sistema INTEGER DEFAULT 0,
  UNIQUE(ambito, clave)
);
CREATE TABLE IF NOT EXISTS sesiones (
  jti TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  ip TEXT,
  user_agent TEXT,
  creada TEXT,
  ultima_actividad INTEGER NOT NULL,
  revocada INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inventario_epp (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prenda_id INTEGER NOT NULL REFERENCES prendas(id) ON DELETE CASCADE,
  talla TEXT NOT NULL DEFAULT '',
  stock_bodega INTEGER NOT NULL DEFAULT 0 CHECK (stock_bodega >= 0),
  stock_minimo INTEGER NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0),
  ubicacion TEXT,
  observaciones TEXT,
  actualizado TEXT,
  UNIQUE(prenda_id, talla)
);
CREATE TABLE IF NOT EXISTS epp_movimientos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventario_epp_id INTEGER REFERENCES inventario_epp(id) ON DELETE SET NULL,
  prenda_id INTEGER NOT NULL REFERENCES prendas(id) ON DELETE CASCADE,
  talla TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL,
  cantidad INTEGER NOT NULL,
  stock_anterior INTEGER NOT NULL DEFAULT 0,
  stock_nuevo INTEGER NOT NULL DEFAULT 0,
  personal_id INTEGER REFERENCES personal(id) ON DELETE SET NULL,
  vestimenta_id INTEGER REFERENCES vestimenta(id) ON DELETE SET NULL,
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  motivo TEXT,
  fecha TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS epp_cuadraturas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha TEXT NOT NULL,
  resultado TEXT DEFAULT 'conforme',
  total_items INTEGER DEFAULT 0,
  items_con_diferencia INTEGER DEFAULT 0,
  total_bodega_esperado INTEGER DEFAULT 0,
  total_bodega_contado INTEGER DEFAULT 0,
  total_entregado_personal INTEGER DEFAULT 0,
  observaciones TEXT
);
CREATE TABLE IF NOT EXISTS epp_cuadratura_detalle (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cuadratura_id INTEGER NOT NULL REFERENCES epp_cuadraturas(id) ON DELETE CASCADE,
  inventario_epp_id INTEGER REFERENCES inventario_epp(id) ON DELETE SET NULL,
  prenda_id INTEGER REFERENCES prendas(id) ON DELETE SET NULL,
  prenda TEXT NOT NULL,
  tipo_linea TEXT,
  talla TEXT NOT NULL DEFAULT '',
  stock_esperado INTEGER NOT NULL DEFAULT 0,
  stock_contado INTEGER NOT NULL DEFAULT 0,
  diferencia INTEGER NOT NULL DEFAULT 0,
  entregado_personal INTEGER NOT NULL DEFAULT 0,
  observacion TEXT
);
CREATE TABLE IF NOT EXISTS epp_entregas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  personal_id INTEGER NOT NULL REFERENCES personal(id) ON DELETE CASCADE,
  entregado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  entregado_nombre TEXT,
  entregado_rol TEXT,
  fecha_entrega TEXT NOT NULL,
  observaciones TEXT,
  estado TEXT NOT NULL DEFAULT 'pendiente_firma',
  firma_nombre TEXT,
  firma_rut TEXT,
  firma_imagen TEXT,
  firmado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  fecha_firma TEXT,
  observacion_revision TEXT,
  revisado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  revisado_nombre TEXT,
  fecha_revision TEXT,
  comentario_personal TEXT
);
CREATE TABLE IF NOT EXISTS epp_entrega_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entrega_id INTEGER NOT NULL REFERENCES epp_entregas(id) ON DELETE CASCADE,
  vestimenta_id INTEGER REFERENCES vestimenta(id) ON DELETE SET NULL,
  prenda_id INTEGER REFERENCES prendas(id) ON DELETE SET NULL,
  prenda TEXT NOT NULL,
  linea TEXT,
  marca TEXT,
  talla TEXT,
  modelo TEXT,
  cantidad INTEGER NOT NULL DEFAULT 1 CHECK (cantidad >= 1),
  fecha_vencimiento TEXT,
  estado_item TEXT DEFAULT 'nuevo'
);
CREATE TABLE IF NOT EXISTS empresa_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  nombre TEXT NOT NULL DEFAULT 'IUP Sistema',
  subtitulo TEXT DEFAULT 'Sistema de Gestión de Posturas',
  logo_data TEXT,
  logo_escala_web INTEGER NOT NULL DEFAULT 100,
  logo_escala_pdf INTEGER NOT NULL DEFAULT 100,
  actualizado TEXT
);
CREATE TABLE IF NOT EXISTS inventario_categorias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  clave TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  descripcion TEXT,
  orden INTEGER NOT NULL DEFAULT 0,
  sistema INTEGER NOT NULL DEFAULT 0
);
`;

let initPromise = null;
export async function initDb() {
  if (!initPromise) {
    initPromise = runInitDb().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function runInitDb() {
  if (isPostgres) {
    let schemaReady = false;
    try {
      await db.get('SELECT acceso_global FROM roles LIMIT 1');
      await db.get('SELECT cuartel_id FROM usuarios LIMIT 1');
      await db.get('SELECT estado_faena, clave, cuartel_id FROM dotaciones LIMIT 1');
      await db.get('SELECT sublinea, marca, modelo FROM prendas LIMIT 1');
      await db.get('SELECT id FROM prenda_tipos LIMIT 1');
      await db.get('SELECT modelo FROM vestimenta LIMIT 1');
      await db.get('SELECT id FROM inventario_epp LIMIT 1');
      await db.get('SELECT id FROM epp_movimientos LIMIT 1');
      await db.get('SELECT id FROM epp_cuadraturas LIMIT 1');
      await db.get('SELECT id FROM epp_cuadratura_detalle LIMIT 1');
      await db.get('SELECT id, observacion_revision, comentario_personal FROM epp_entregas LIMIT 1');
      await db.get('SELECT id FROM epp_entrega_items LIMIT 1');
      await db.get('SELECT id, logo_escala_web, logo_escala_pdf FROM empresa_config LIMIT 1');
      await db.get('SELECT id FROM inventario_categorias LIMIT 1');
      schemaReady = true;
    } catch {
      schemaReady = false;
    }
    if (!schemaReady) {
      const schemaPath = path.join(__dirname, '..', '..', 'supabase', 'schema.sql');
      const sql = fs.readFileSync(schemaPath, 'utf8');
      await db.exec(sql);
      await db.exec('ALTER TABLE roles ADD COLUMN IF NOT EXISTS acceso_global INTEGER DEFAULT 0;');
      await db.exec('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cuartel_id BIGINT REFERENCES cuarteles(id) ON DELETE SET NULL;');
      await db.exec('CREATE INDEX IF NOT EXISTS idx_usuarios_cuartel ON usuarios(cuartel_id);');
      await db.exec('ALTER TABLE dotaciones ALTER COLUMN unidad_id DROP NOT NULL;');
      await db.exec('ALTER TABLE dotaciones ADD COLUMN IF NOT EXISTS cuartel_id BIGINT REFERENCES cuarteles(id) ON DELETE SET NULL;');
      await db.exec('ALTER TABLE dotaciones ADD COLUMN IF NOT EXISTS clave TEXT;');
      await db.exec("ALTER TABLE dotaciones ADD COLUMN IF NOT EXISTS estado_faena TEXT DEFAULT 'En turno';");
      await db.exec('CREATE INDEX IF NOT EXISTS idx_dotaciones_cuartel ON dotaciones(cuartel_id);');
      await db.exec('ALTER TABLE prendas ADD COLUMN IF NOT EXISTS sublinea TEXT;');
      await db.exec('ALTER TABLE prendas ADD COLUMN IF NOT EXISTS marca TEXT;');
      await db.exec('ALTER TABLE prendas ADD COLUMN IF NOT EXISTS modelo TEXT;');
      await db.exec('ALTER TABLE vestimenta ADD COLUMN IF NOT EXISTS modelo TEXT;');
      await db.exec('ALTER TABLE epp_entregas ADD COLUMN IF NOT EXISTS observacion_revision TEXT;');
      await db.exec('ALTER TABLE epp_entregas ADD COLUMN IF NOT EXISTS revisado_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL;');
      await db.exec('ALTER TABLE epp_entregas ADD COLUMN IF NOT EXISTS revisado_nombre TEXT;');
      await db.exec('ALTER TABLE epp_entregas ADD COLUMN IF NOT EXISTS fecha_revision TEXT;');
      await db.exec('ALTER TABLE epp_entregas ADD COLUMN IF NOT EXISTS comentario_personal TEXT;');
      await db.exec('CREATE INDEX IF NOT EXISTS idx_epp_entregas_revisado ON epp_entregas(revisado_por);');
      await db.exec('ALTER TABLE empresa_config ADD COLUMN IF NOT EXISTS logo_escala_web INTEGER NOT NULL DEFAULT 100;');
      await db.exec('ALTER TABLE empresa_config ADD COLUMN IF NOT EXISTS logo_escala_pdf INTEGER NOT NULL DEFAULT 100;');
      await db.exec('CREATE TABLE IF NOT EXISTS prenda_tipos (id BIGSERIAL PRIMARY KEY, nombre TEXT NOT NULL, parent_id BIGINT REFERENCES prenda_tipos(id) ON DELETE CASCADE, orden INTEGER DEFAULT 0);');
      await db.exec('CREATE INDEX IF NOT EXISTS idx_prenda_tipos_parent ON prenda_tipos(parent_id);');
      await db.exec('ALTER TABLE prenda_tipos ENABLE ROW LEVEL SECURITY;');
      await db.exec('CREATE TABLE IF NOT EXISTS inventario_categorias (id BIGSERIAL PRIMARY KEY, clave TEXT NOT NULL UNIQUE, nombre TEXT NOT NULL, descripcion TEXT, orden INTEGER NOT NULL DEFAULT 0, sistema INTEGER NOT NULL DEFAULT 0);');
      await db.exec('CREATE INDEX IF NOT EXISTS idx_inventario_categorias_orden ON inventario_categorias(orden, id);');
      await db.exec('ALTER TABLE inventario_categorias ENABLE ROW LEVEL SECURITY;');
      await db.exec(`UPDATE roles SET acceso_global = 1 WHERE sistema = 1 OR id IN (SELECT rol_id FROM permisos WHERE modulo = 'revisiones' AND modificar = 1);`);
    }
  } else {
    sqliteDb.exec(SQLITE_SCHEMA);
    // Migraciones idempotentes para bases SQLite existentes
    const addCol = (tbl, col, def) => {
      const cols = sqliteDb.prepare(`PRAGMA table_info(${tbl})`).all().map((c) => c.name);
      if (!cols.includes(col)) {
        sqliteDb.exec(`ALTER TABLE ${tbl} ADD COLUMN ${col} ${def}`);
        return true;
      }
      return false;
    };
    addCol('inventario', 'extras_json', 'TEXT');
    addCol('implementos', 'extras_json', 'TEXT');
    addCol('chequeo_detalle', 'ubicacion_anterior', 'TEXT');
    addCol('chequeo_detalle', 'ubicacion_nueva', 'TEXT');
    addCol('roles', 'ramas_json', 'TEXT');
    const addedGlobal = addCol('roles', 'acceso_global', 'INTEGER DEFAULT 0');
    addCol('usuarios', 'cuartel_id', 'INTEGER REFERENCES cuarteles(id) ON DELETE SET NULL');
    addCol('usuarios', 'intentos_fallidos', 'INTEGER DEFAULT 0');
    addCol('usuarios', 'bloqueado_hasta', 'TEXT');
    addCol('dotaciones', 'cuartel_id', 'INTEGER REFERENCES cuarteles(id) ON DELETE SET NULL');
    addCol('dotaciones', 'clave', 'TEXT');
    addCol('dotaciones', 'estado_faena', "TEXT DEFAULT 'En turno'");
    addCol('prendas', 'sublinea', 'TEXT');
    addCol('prendas', 'marca', 'TEXT');
    addCol('prendas', 'modelo', 'TEXT');
    addCol('vestimenta', 'modelo', 'TEXT');
    addCol('epp_entregas', 'observacion_revision', 'TEXT');
    addCol('epp_entregas', 'revisado_por', 'INTEGER REFERENCES usuarios(id) ON DELETE SET NULL');
    addCol('epp_entregas', 'revisado_nombre', 'TEXT');
    addCol('epp_entregas', 'fecha_revision', 'TEXT');
    addCol('epp_entregas', 'comentario_personal', 'TEXT');
    addCol('empresa_config', 'logo_escala_web', 'INTEGER NOT NULL DEFAULT 100');
    addCol('empresa_config', 'logo_escala_pdf', 'INTEGER NOT NULL DEFAULT 100');
    if (addedGlobal) {
      sqliteDb.exec(`UPDATE roles SET acceso_global = 1 WHERE sistema = 1 OR id IN (SELECT rol_id FROM permisos WHERE modulo = 'revisiones' AND modificar = 1)`);
    }
  }

  // Semilla idempotente de configuración de empresa (singleton id=1)
  await db.run(
    "INSERT INTO empresa_config (id, nombre, subtitulo) VALUES (1, 'IUP Sistema', 'Sistema de Gestión de Posturas') ON CONFLICT(id) DO NOTHING",
  );

  // Semilla idempotente de categorías / familias de recursos de inventario
  const invCatCount = Number((await db.get('SELECT COUNT(*) AS n FROM inventario_categorias'))?.n || 0);
  if (!invCatCount) {
    for (let idx = 0; idx < DEFAULT_INVENTARIO_CATEGORIAS.length; idx++) {
      const [clave, nombre, descripcion] = DEFAULT_INVENTARIO_CATEGORIAS[idx];
      await db.run(
        'INSERT INTO inventario_categorias (clave, nombre, descripcion, orden, sistema) VALUES (?,?,?,?,1) ON CONFLICT (clave) DO NOTHING',
        clave, nombre, descripcion, idx,
      );
    }
    // Importa automáticamente categorías ya existentes en implementos que no estén en la semilla base
    const catExistentes = await db.all("SELECT DISTINCT categoria FROM implementos WHERE categoria IS NOT NULL AND TRIM(categoria) != ''");
    let extraOrden = DEFAULT_INVENTARIO_CATEGORIAS.length;
    for (const row of catExistentes) {
      const raw = String(row.categoria).trim();
      const clave = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      if (!clave) continue;
      const nombre = raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      await db.run(
        'INSERT INTO inventario_categorias (clave, nombre, descripcion, orden, sistema) VALUES (?,?,?,?,0) ON CONFLICT (clave) DO NOTHING',
        clave, nombre, null, extraOrden++,
      );
    }
  }

  // Semilla idempotente de líneas y sublíneas del catálogo de prendas
  const prendaTiposCount = Number((await db.get('SELECT COUNT(*) AS n FROM prenda_tipos'))?.n || 0);
  if (!prendaTiposCount) {
    let ordenLinea = 0;
    const insertedLineas = new Map();
    for (const ln of DEFAULT_PRENDA_TIPOS) {
      const lid = Number((await db.run('INSERT INTO prenda_tipos (nombre, parent_id, orden) VALUES (?,?,?)', ln.nombre, null, ordenLinea++)).lastInsertRowid);
      insertedLineas.set(ln.nombre.toLowerCase(), lid);
      let ordenSub = 0;
      for (const sub of ln.sublineas) {
        await db.run('INSERT INTO prenda_tipos (nombre, parent_id, orden) VALUES (?,?,?)', sub, lid, ordenSub++);
      }
    }
    // Importa automáticamente tipos ya existentes en prendas que no estén en la semilla base
    const existentes = await db.all("SELECT DISTINCT tipo FROM prendas WHERE tipo IS NOT NULL AND TRIM(tipo) != ''");
    for (const row of existentes) {
      const t = String(row.tipo).trim();
      if (!insertedLineas.has(t.toLowerCase())) {
        const lid = Number((await db.run('INSERT INTO prenda_tipos (nombre, parent_id, orden) VALUES (?,?,?)', t, null, ordenLinea++)).lastInsertRowid);
        insertedLineas.set(t.toLowerCase(), lid);
      }
    }
  }

  // Semilla idempotente de celdas configurables por defecto (y asegura nuevas columnas base en bases existentes)
  const camposCount = Number((await db.get('SELECT COUNT(*) AS n FROM inventario_campos'))?.n || 0);
  if (!camposCount) {
    for (const [ambito, list] of Object.entries(DEFAULT_CAMPOS)) {
      for (let idx = 0; idx < list.length; idx++) {
        const [clave, etiqueta, tipo, visible] = list[idx];
        await db.run(
          'INSERT INTO inventario_campos (ambito, clave, etiqueta, tipo, visible, orden, sistema) VALUES (?,?,?,?,?,?,1) ON CONFLICT (ambito, clave) DO NOTHING',
          ambito, clave, etiqueta, tipo, visible, idx,
        );
      }
    }
  } else {
    const newImpCols = [
      ['total_esperado', 'Esperado', 'number', 1, 3],
      ['total_actual', 'Existencia Total', 'number', 1, 4],
      ['total_faltantes', 'Faltantes', 'number', 1, 5],
      ['total_unidades', 'Unidades', 'number', 1, 6],
    ];
    for (const [clave, etiqueta, tipo, visible, orden] of newImpCols) {
      await db.run(
        "INSERT INTO inventario_campos (ambito, clave, etiqueta, tipo, visible, orden, sistema) VALUES ('implementos',?,?,?,?,?,1) ON CONFLICT (ambito, clave) DO NOTHING",
        clave, etiqueta, tipo, visible, orden,
      );
    }
  }

  // Migración idempotente: asegura permisos de `revisiones` e `inventario_epp` en bases ya inicializadas
  const roles = await db.all('SELECT id, sistema, acceso_global FROM roles');
  for (const r of roles) {
    const exists = await db.get("SELECT 1 AS ok FROM permisos WHERE rol_id = ? AND modulo = 'revisiones'", r.id);
    if (!exists) {
      if (r.sistema) {
        await db.run("INSERT INTO permisos (rol_id, modulo, leer, escribir, modificar, borrar) VALUES (?, 'revisiones', 1, 1, 1, 1)", r.id);
      } else {
        const esNivelSup = (await db.get("SELECT leer FROM permisos WHERE rol_id = ? AND modulo = 'usuarios'", r.id))?.leer;
        if (esNivelSup) {
          await db.run("INSERT INTO permisos (rol_id, modulo, leer, escribir, modificar, borrar) VALUES (?, 'revisiones', 1, 1, 1, 0)", r.id);
        } else {
          await db.run("INSERT INTO permisos (rol_id, modulo, leer, escribir, modificar, borrar) VALUES (?, 'revisiones', 0, 0, 0, 0)", r.id);
        }
      }
    }
    const existsEpp = await db.get("SELECT 1 AS ok FROM permisos WHERE rol_id = ? AND modulo = 'inventario_epp'", r.id);
    if (!existsEpp) {
      const esGlobal = !!(r.sistema || r.acceso_global);
      await db.run(
        "INSERT INTO permisos (rol_id, modulo, leer, escribir, modificar, borrar) VALUES (?, 'inventario_epp', ?, ?, ?, ?)",
        r.id, esGlobal ? 1 : 0, esGlobal ? 1 : 0, esGlobal ? 1 : 0, esGlobal ? 1 : 0,
      );
    }
  }
}
