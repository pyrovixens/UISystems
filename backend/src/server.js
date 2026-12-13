import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { db, initDb } from './db.js';
import { seed } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

await initDb();
const usersCount = Number((await db.get('SELECT COUNT(*) AS n FROM usuarios')).n);
if (!usersCount) {
  await seed();
  console.log('Base de datos inicializada. Usuario: admin / Contraseña: admin123');
}

const PORT = Number(process.env.PORT) || 5001;
const HOST = process.env.HOST || '0.0.0.0';
const ENV = process.env.NODE_ENV || 'development';
const dist = path.join(__dirname, '..', '..', 'frontend', 'dist');

const server = createApp().listen(PORT, HOST, () => {
  console.log(`IUP Sistema [${ENV} · ${db.dialect}] escuchando en http://localhost:${PORT} (bind ${HOST}:${PORT})`);
  if (!fs.existsSync(dist)) {
    console.warn('Aviso: frontend/dist no existe. Ejecute "npm run build" para servir la interfaz en producción.');
  }
});

const shutdown = (signal) => {
  console.log(`\nRecibido ${signal}, cerrando servidor…`);
  server.close(async () => {
    try { await db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
