import { createApp } from '../backend/src/app.js';
import { db, initDb } from '../backend/src/db.js';
import { seed } from '../backend/src/seed.js';

const app = createApp();
let readyPromise = null;

async function ensureReady() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await initDb();
      const usersCount = Number((await db.get('SELECT COUNT(*) AS n FROM usuarios'))?.n || 0);
      if (!usersCount) await seed();
    })().catch((err) => {
      readyPromise = null;
      throw err;
    });
  }
  return readyPromise;
}

export default async function handler(req, res) {
  try {
    await ensureReady();
    return app(req, res);
  } catch (err) {
    console.error('Error inicializando API en Vercel:', err);
    res.status(503).json({ error: 'Servicio temporalmente no disponible' });
  }
}
