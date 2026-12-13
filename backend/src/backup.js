import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, isPostgres } from './db.js';

if (isPostgres) {
  console.log('El sistema está usando PostgreSQL (Supabase). Los respaldos automáticos se gestionan desde el panel de Supabase o con pg_dump "$DATABASE_URL".');
  await db.close();
  process.exit(0);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backupDir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
const keep = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);

fs.mkdirSync(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const dest = path.join(backupDir, `postura-${stamp}.db`);
const safeDest = dest.replaceAll("'", "''");

await db.exec(`VACUUM INTO '${safeDest}'`);
console.log(`Respaldo creado: ${dest}`);

const files = fs.readdirSync(backupDir)
  .filter((f) => f.startsWith('postura-') && f.endsWith('.db'))
  .sort()
  .reverse();

for (const old of files.slice(keep)) {
  fs.unlinkSync(path.join(backupDir, old));
  console.log(`Respaldo antiguo eliminado: ${old}`);
}

await db.close();
