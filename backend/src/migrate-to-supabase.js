import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATABASE_URL = process.env.DATABASE_URL || '';
const SQLITE_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'postura.db');

if (!/^postgres(ql)?:\/\//i.test(DATABASE_URL)) {
  console.error('Error: defina DATABASE_URL=postgresql://... de su proyecto Supabase en .env antes de migrar.');
  process.exit(1);
}
if (!fs.existsSync(SQLITE_PATH)) {
  console.error(`Error: no se encontró la base local SQLite en ${SQLITE_PATH}`);
  process.exit(1);
}

// Orden respetando llaves foráneas
const TABLES = [
  'roles', 'permisos', 'cuarteles', 'personal', 'usuarios', 'unidades',
  'implementos', 'inventario', 'dotaciones', 'prenda_tipos', 'prendas', 'vestimenta',
  'chequeos', 'chequeo_detalle', 'reglas_medidas', 'fallas', 'auditoria',
  'revisiones', 'notificaciones', 'inventario_campos', 'inventario_categorias',
];
const SERIAL_TABLES = TABLES.filter((t) => t !== 'permisos');

const sqlite = new DatabaseSync(SQLITE_PATH, { readOnly: true });
const pool = new pg.Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
});

const schemaSql = fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'schema.sql'), 'utf8');

const client = await pool.connect();
try {
  await client.query(schemaSql);
  const existingUsers = Number((await client.query('SELECT COUNT(*) AS n FROM usuarios')).rows[0].n);
  if (existingUsers > 0 && !process.argv.includes('--force')) {
    console.error('La base Supabase ya contiene usuarios. Pase --force para limpiar y re-migrar todo desde SQLite.');
    process.exit(1);
  }

  await client.query('BEGIN');
  if (process.argv.includes('--force')) {
    await client.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
  }

  for (const tbl of TABLES) {
    const exists = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(tbl);
    if (!exists) continue;
    const rows = sqlite.prepare(`SELECT * FROM ${tbl}`).all();
    if (!rows.length) continue;

    const pgCols = (await client.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1",
      [tbl],
    )).rows.map((r) => r.column_name);
    const cols = Object.keys(rows[0]).filter((c) => pgCols.includes(c));
    const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(',');
    const sql = `INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;

    for (const row of rows) {
      await client.query(sql, cols.map((c) => row[c] ?? null));
    }
    console.log(`✓ ${tbl}: ${rows.length} registro(s) migrados`);
  }

  // Sincronizar secuencias BIGSERIAL de PostgreSQL
  for (const tbl of SERIAL_TABLES) {
    await client.query(`SELECT setval(pg_get_serial_sequence('${tbl}', 'id'), COALESCE((SELECT MAX(id) FROM ${tbl}), 1), (SELECT COUNT(*) > 0 FROM ${tbl}))`);
  }

  await client.query('COMMIT');
  console.log('\nMigración a Supabase completada con éxito.');
} catch (e) {
  await client.query('ROLLBACK');
  console.error('Error durante la migración:', e.message);
  process.exit(1);
} finally {
  client.release();
  await pool.end();
  sqlite.close();
}
