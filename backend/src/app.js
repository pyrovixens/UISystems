import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db, audit, tx, nowLocal, todayDate, MODULOS, RAMAS, ALL_RAMAS, DEFAULT_CAMPOS } from './db.js';
import { login, logoutSession, revokeUserSessions, authRequired, can, parseRamas, isGlobalRoleName, SECURITY_POLICY, validatePasswordStrength } from './auth.js';
import { RESOURCES } from './resources.js';
import { crearFalla, recalcularEstadoUnidad, sugerirMedida } from './fallas.js';
import { escalarRevision, REV_SQL, hydrateRevision } from './revisiones.js';
import { pdfResponse, pdfBrandMiddleware, kv, table, firmas } from './pdf.js';
import {
  buildInventarioExcel, planInventarioImport, executeInventarioImport,
  buildImplementosExcel, planImplementosImport, executeImplementosImport,
} from './excel.js';
import {
  mountEppRoutes,
  isPrendaEpp,
  emitirFichaEntregaParaPersona,
  syncVestimentaCreate,
  syncVestimentaUpdate,
  syncVestimentaDelete,
} from './epp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k] === '' ? null : obj[k]]));
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    const isConflict = e.code === '23505' || e.code === '23503'
      || String(e.message).includes('UNIQUE')
      || String(e.message).includes('FOREIGN KEY');
    const isBadInput = e.code === '22P02';
    const status = e.status || (isConflict ? 409 : isBadInput ? 400 : 500);
    const message = status === 409
      ? 'Conflicto: registro duplicado o en uso por otros datos'
      : (isBadInput && !e.status ? 'Identificador o dato numérico inválido' : e.message);
    res.status(status).json({ error: message });
  }
};
const fail = (status, message) => Object.assign(new Error(message), { status });
const validateIntField = (data, field, label, { min = 0 } = {}) => {
  if (!(field in data) || data[field] == null) return;
  const num = Number(data[field]);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < min) {
    throw fail(400, `${label} debe ser un número entero mayor o igual a ${min}`);
  }
  data[field] = num;
};
const validateResourceData = (name, data) => {
  if (name === 'inventario') {
    validateIntField(data, 'cantidad_esperada', 'Cantidad esperada', { min: 0 });
    validateIntField(data, 'cantidad_actual', 'Cantidad actual', { min: 0 });
  } else if (name === 'vestimenta') {
    validateIntField(data, 'cantidad', 'Cantidad', { min: 1 });
  } else if (name === 'prendas') {
    validateIntField(data, 'vida_util_meses', 'Vida útil (meses)', { min: 1 });
  }
};
const FALLAS_SQL = `SELECT f.*, u.nombre AS unidad, u.estado AS estado_unidad, us.nombre AS reportado, i.nombre AS implemento,
  CASE WHEN EXISTS(SELECT 1 FROM revisiones rv WHERE rv.referencia_modulo = 'fallas' AND rv.referencia_id = f.id AND rv.estado = 'en_revision') THEN 1 ELSE 0 END AS en_revision_supervisor
  FROM fallas f JOIN unidades u ON u.id = f.unidad_id LEFT JOIN usuarios us ON us.id = f.reportado_por
  LEFT JOIN inventario inv ON inv.id = f.inventario_id LEFT JOIN implementos i ON i.id = inv.implemento_id`;
const esSupervisor = (user) => !!user?.permisos?.revisiones?.modificar;
const puedeVerEstadoDotacion = (user) => !!(user?.acceso_global || esSupervisor(user));
const ESTADOS_FAENA_VALIDOS = ['En turno', 'Fuera de Faena', 'Vacaciones', 'Licencia'];
const sanitizeDotacionRow = (row, user) => {
  if (!row || puedeVerEstadoDotacion(user)) return row;
  const { estado_faena: _omit, ...rest } = row;
  return rest;
};
const scopeCuartel = (user) => user?.cuartel_restringido || null;
const applyCuartelScope = (name, user, where, params) => {
  const cid = scopeCuartel(user);
  if (!cid) return;
  if (name === 'cuarteles') { where.push('c.id = ?'); params.push(cid); }
  else if (['unidades', 'inventario'].includes(name)) { where.push('u.cuartel_id = ?'); params.push(cid); }
  else if (name === 'dotaciones') { where.push('COALESCE(d.cuartel_id, u.cuartel_id, p.cuartel_id) = ?'); params.push(cid); }
  else if (['personal', 'vestimenta'].includes(name)) { where.push('p.cuartel_id = ?'); params.push(cid); }
};
const assertGlobalAccess = (user, msg = 'Acceso restringido: solo roles con acceso global (Administrador, Supervisor o ADC) pueden gestionar esta sección.') => {
  if (scopeCuartel(user)) throw fail(403, msg);
};
const assertEppAdminAccess = (user) => {
  if (!user?.acceso_global) {
    throw fail(403, 'Acceso restringido: solo Administrador, Supervisor y ADC pueden acceder al Inventario EPP.');
  }
};
const assertUnidadInScope = async (user, unidadId) => {
  const cid = scopeCuartel(user);
  if (!cid) return;
  const u = await db.get('SELECT cuartel_id FROM unidades WHERE id = ?', unidadId);
  if (!u || Number(u.cuartel_id) !== cid) {
    throw fail(403, 'Acceso restringido: solo puedes ver o gestionar el inventario y unidades de tu cuartel asignado.');
  }
};
const assertPersonalInScope = async (user, personalId) => {
  const cid = scopeCuartel(user);
  if (!cid) return;
  const p = await db.get('SELECT cuartel_id FROM personal WHERE id = ?', personalId);
  if (!p || Number(p.cuartel_id) !== cid) {
    throw fail(403, 'Acceso restringido: solo puedes gestionar personal de tu cuartel asignado.');
  }
};
const assertNoEnRevision = async (user, modulo, id) => {
  if (esSupervisor(user)) return;
  const lock = await db.get("SELECT id FROM revisiones WHERE referencia_modulo = ? AND referencia_id = ? AND estado = 'en_revision' LIMIT 1", modulo, id);
  if (lock) throw fail(403, 'Este ítem está en revisión por el Supervisor y es de solo lectura.');
};
const ESTADO_REV_LABEL = { pendiente: 'Pendiente', en_revision: 'En revisión', revisado: 'Revisado', observado: 'Observado' };
const notificarSupervisores = async ({ revision_id = null, titulo, mensaje, estado_nuevo = 'pendiente', excludeUserId = null }) => {
  const sups = await db.all(`SELECT DISTINCT u.id FROM usuarios u
    JOIN permisos p ON p.rol_id = u.rol_id
    WHERE u.activo = 1 AND p.modulo = 'revisiones' AND p.modificar = 1`);
  const fecha = nowLocal();
  let count = 0;
  for (const s of sups) {
    if (excludeUserId && s.id === excludeUserId) continue;
    await db.run(
      'INSERT INTO notificaciones (usuario_id, revision_id, titulo, mensaje, estado_anterior, estado_nuevo, fecha) VALUES (?,?,?,?,?,?,?)',
      s.id, revision_id, titulo, mensaje, null, estado_nuevo, fecha,
    );
    count++;
  }
  return count;
};
const notificarPostura = async ({
  unidadIds = [],
  cuartelIds = [],
  revision_id = null,
  titulo,
  mensaje,
  estado_nuevo = 'pendiente',
  excludeUserId = null,
  incluirSupervisores = false,
}) => {
  const uIds = [...new Set(unidadIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const cIds = [...new Set(cuartelIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (uIds.length) {
    const ph = uIds.map(() => '?').join(',');
    const uRows = await db.all(`SELECT DISTINCT cuartel_id FROM unidades WHERE id IN (${ph}) AND cuartel_id IS NOT NULL`, ...uIds);
    for (const r of uRows) {
      const cid = Number(r.cuartel_id);
      if (cid && !cIds.includes(cid)) cIds.push(cid);
    }
  }
  const destIds = new Set();
  if (cIds.length) {
    const ph = cIds.map(() => '?').join(',');
    for (const r of await db.all(`SELECT id FROM usuarios WHERE activo = 1 AND cuartel_id IN (${ph})`, ...cIds)) {
      destIds.add(Number(r.id));
    }
    for (const r of await db.all(
      `SELECT DISTINCT u.id FROM usuarios u
       JOIN dotaciones d ON d.personal_id = u.personal_id
       LEFT JOIN unidades un ON un.id = d.unidad_id
       WHERE u.activo = 1 AND COALESCE(d.cuartel_id, un.cuartel_id) IN (${ph})`,
      ...cIds,
    )) {
      destIds.add(Number(r.id));
    }
  }
  if (uIds.length) {
    const ph = uIds.map(() => '?').join(',');
    for (const r of await db.all(
      `SELECT DISTINCT u.id FROM usuarios u
       JOIN dotaciones d ON d.personal_id = u.personal_id
       WHERE u.activo = 1 AND d.unidad_id IN (${ph})`,
      ...uIds,
    )) {
      destIds.add(Number(r.id));
    }
  }
  if (incluirSupervisores) {
    for (const s of await db.all(`SELECT DISTINCT u.id FROM usuarios u
      JOIN permisos p ON p.rol_id = u.rol_id
      WHERE u.activo = 1 AND p.modulo = 'revisiones' AND p.modificar = 1`)) {
      destIds.add(Number(s.id));
    }
  }
  if (excludeUserId) destIds.delete(Number(excludeUserId));
  const fecha = nowLocal();
  let count = 0;
  for (const uid of destIds) {
    await db.run(
      'INSERT INTO notificaciones (usuario_id, revision_id, titulo, mensaje, estado_anterior, estado_nuevo, fecha) VALUES (?,?,?,?,?,?,?)',
      uid, revision_id, titulo, mensaje, null, estado_nuevo, fecha,
    );
    count++;
  }
  return count;
};
const parseExtrasRow = (row) => {
  if (!row || !('extras_json' in row)) return row;
  let extras = {};
  if (row.extras_json) { try { extras = JSON.parse(row.extras_json) || {}; } catch { extras = {}; } }
  return { ...row, extras };
};
const normalizeExtrasBody = (body) => {
  if (!body || typeof body !== 'object') return body;
  if ('extras' in body && body.extras && typeof body.extras === 'object') {
    return { ...body, extras_json: JSON.stringify(body.extras) };
  }
  return body;
};
const slugCampo = (s) => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().trim()
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_|_$/g, '') || 'campo';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Cabeceras vigentes de seguridad HTTP (OWASP)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
    );
    next();
  });

  const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowedOrigins.length) app.use(cors({ origin: allowedOrigins }));
  else if (process.env.NODE_ENV !== 'production') app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  // ---------- Healthcheck ----------
  app.get('/api/health', async (req, res) => {
    try {
      await db.get('SELECT 1 AS ok');
      res.json({ ok: true, status: 'up', db: 'ok', db_engine: db.dialect, env: process.env.NODE_ENV || 'development', uptime: Math.round(process.uptime()) });
    } catch (e) {
      res.status(503).json({ ok: false, status: 'degraded', db_engine: db.dialect, error: e.message });
    }
  });

  // ---------- Rate-limit básico en login ----------
  const loginHits = new Map();
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const LOGIN_MAX = 20;
  const loginRateLimit = (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    if (loginHits.size > 100) {
      for (const [k, v] of loginHits) {
        if (now > v.resetAt) loginHits.delete(k);
      }
    }
    const rec = loginHits.get(ip);
    if (!rec || now > rec.resetAt) {
      loginHits.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
      return next();
    }
    rec.count += 1;
    if (rec.count > LOGIN_MAX) {
      return res.status(429).json({ error: 'Demasiados intentos de inicio de sesión. Intente nuevamente en unos minutos.' });
    }
    next();
  };

  const getEmpresaConfig = async () => {
    const row = await db.get('SELECT nombre, subtitulo, logo_data, logo_escala_web, logo_escala_pdf, actualizado FROM empresa_config WHERE id = 1');
    return row
      ? {
        ...row,
        logo_escala_web: Number(row.logo_escala_web) || 100,
        logo_escala_pdf: Number(row.logo_escala_pdf) || 100,
      }
      : { nombre: 'IUP Sistema', subtitulo: 'Sistema de Gestión de Posturas', logo_data: null, logo_escala_web: 100, logo_escala_pdf: 100, actualizado: null };
  };

  // ---------- Configuración pública de marca / logo de empresa (para pantalla de inicio) ----------
  app.get('/api/config/empresa', wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await getEmpresaConfig());
  }));

  // ---------- Auth ----------
  app.get('/api/auth/policy', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(SECURITY_POLICY);
  });

  app.post('/api/auth/login', loginRateLimit, wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const r = await login(req.body.username, req.body.password, {
      ip: req.ip || req.socket?.remoteAddress,
      userAgent: req.headers['user-agent'],
    });
    if (!r.ok) return res.status(r.status).json({ error: r.error, code: r.code });
    res.json({ token: r.token, user: r.user, policy: r.policy, clave_por_defecto: r.clave_por_defecto });
  }));

  const api = express.Router();
  api.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(authRequired);
  app.use('/api', api);

  api.get('/auth/me', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...req.user, policy: SECURITY_POLICY });
  });

  // ---------- Configuración de empresa y logo (solo Administrador, Supervisor y ADC) ----------
  api.put('/config/empresa', wrap(async (req, res) => {
    assertEppAdminAccess(req.user);
    const cur = await getEmpresaConfig();
    const nombre = req.body.nombre !== undefined ? String(req.body.nombre || '').trim() : cur.nombre;
    if (!nombre || nombre.length > 120) throw fail(400, 'Ingrese un nombre de empresa válido (máx. 120 caracteres)');
    const subtitulo = req.body.subtitulo !== undefined
      ? (String(req.body.subtitulo || '').trim().slice(0, 160) || null)
      : cur.subtitulo;

    let logoData = cur.logo_data;
    if ('logo_data' in req.body) {
      if (req.body.logo_data == null || req.body.logo_data === '') {
        logoData = null;
      } else {
        const raw = String(req.body.logo_data).trim();
        if (!/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/.test(raw)) {
          throw fail(400, 'Formato de logo no válido. Use una imagen PNG o JPG.');
        }
        if (raw.length > 750000) {
          throw fail(400, 'El logo es demasiado grande. Intente con una imagen más liviana (máx. 500 KB).');
        }
        logoData = raw;
      }
    }

    const clampScale = (val, fallback) => {
      if (val === undefined || val === null || val === '') return fallback;
      const n = Math.round(Number(val));
      if (!Number.isFinite(n) || n < 50 || n > 220) throw fail(400, 'La escala del logo debe estar entre 50% y 220%');
      return n;
    };
    const logoEscalaWeb = clampScale(req.body.logo_escala_web, cur.logo_escala_web || 100);
    const logoEscalaPdf = clampScale(req.body.logo_escala_pdf, cur.logo_escala_pdf || 100);

    const ts = nowLocal();
    await db.run(
      `INSERT INTO empresa_config (id, nombre, subtitulo, logo_data, logo_escala_web, logo_escala_pdf, actualizado) VALUES (1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET nombre = excluded.nombre, subtitulo = excluded.subtitulo, logo_data = excluded.logo_data, logo_escala_web = excluded.logo_escala_web, logo_escala_pdf = excluded.logo_escala_pdf, actualizado = excluded.actualizado`,
      nombre, subtitulo, logoData, logoEscalaWeb, logoEscalaPdf, ts,
    );
    await audit(req.user, 'modificar', 'empresa', 1, { nombre, subtitulo, tiene_logo: Boolean(logoData), logo_escala_web: logoEscalaWeb, logo_escala_pdf: logoEscalaPdf });
    res.json({ nombre, subtitulo, logo_data: logoData, logo_escala_web: logoEscalaWeb, logo_escala_pdf: logoEscalaPdf, actualizado: ts });
  }));

  api.get('/config/empresa/pdf-prueba', pdfBrandMiddleware(getEmpresaConfig), wrap(async (req, res) => {
    assertEppAdminAccess(req.user);
    const emp = await getEmpresaConfig();
    pdfResponse(res, 'vista-previa-encabezado.pdf', 'Vista Previa de Encabezado Institucional', (doc) => {
      kv(doc, [
        ['Empresa / Institución', emp.nombre],
        ['Subtítulo', emp.subtitulo || '-'],
        ['Logo configurado', emp.logo_data ? 'Sí (incrustado en encabezado)' : 'No (usando encabezado solo texto)'],
        ['Actualizado', emp.actualizado || '-'],
      ]);
      doc.font('Helvetica').fontSize(9.5).fillColor('#333')
        .text('Este documento demuestra cómo aparecerá el logotipo y el nombre de su empresa en todos los reportes PDF, actas de cuadratura, reportes de fallas y fichas de entrega firmadas emitidas por el sistema.');
      firmas(doc, ['Emitido por', 'V°B° Administración']);
    });
  }));
  api.post('/auth/logout', wrap(async (req, res) => {
    const motivo = req.body?.motivo === 'inactividad' ? 'logout_inactividad' : 'logout';
    await logoutSession(req.sessionJti, req.user, motivo);
    res.json({ ok: true });
  }));
  api.post('/auth/password', wrap(async (req, res) => {
    const u = await db.get('SELECT * FROM usuarios WHERE id = ?', req.user.id);
    if (!bcrypt.compareSync(req.body.actual || '', u.password_hash)) throw fail(400, 'Contraseña actual incorrecta');
    const pwErr = validatePasswordStrength(req.body.nueva);
    if (pwErr) throw fail(400, pwErr);
    if (req.body.actual === req.body.nueva) throw fail(400, 'La nueva contraseña debe ser distinta a la actual');
    await db.run('UPDATE usuarios SET password_hash = ? WHERE id = ?', bcrypt.hashSync(req.body.nueva, 10), u.id);
    await revokeUserSessions(u.id, req.sessionJti);
    await audit(req.user, 'cambiar_password', 'usuarios', u.id);
    res.json({ ok: true });
  }));

  // ---------- Líneas y sublíneas de prendas ----------
  const listPrendaTiposTree = async () => {
    const items = await db.all('SELECT * FROM prenda_tipos ORDER BY COALESCE(parent_id, 0) ASC, orden ASC, LOWER(nombre) ASC, id ASC');
    const lineas = items.filter((x) => !x.parent_id).map((ln) => ({
      ...ln,
      sublineas: items.filter((s) => Number(s.parent_id) === Number(ln.id)),
    }));
    return { lineas, items };
  };
  api.get('/prendas/tipos', can('prendas', 'leer'), wrap(async (req, res) => {
    res.json(await listPrendaTiposTree());
  }));
  api.post('/prendas/tipos', can('prendas', 'escribir'), wrap(async (req, res) => {
    const nombre = String(req.body.nombre || '').trim();
    const parentId = req.body.parent_id ? Number(req.body.parent_id) : null;
    if (!nombre) throw fail(400, 'Ingrese un nombre para la línea o sublínea');
    let parent = null;
    if (parentId) {
      parent = await db.get('SELECT * FROM prenda_tipos WHERE id = ?', parentId);
      if (!parent) throw fail(404, 'Línea principal no encontrada');
      if (parent.parent_id) throw fail(400, 'Solo se permiten dos niveles: línea y sublínea');
      const dup = await db.get('SELECT id FROM prenda_tipos WHERE parent_id = ? AND LOWER(nombre) = LOWER(?)', parentId, nombre);
      if (dup) throw fail(409, 'Ya existe una sublínea con ese nombre en esta línea');
    } else {
      const dup = await db.get('SELECT id FROM prenda_tipos WHERE parent_id IS NULL AND LOWER(nombre) = LOWER(?)', nombre);
      if (dup) throw fail(409, 'Ya existe una línea con ese nombre');
    }
    const maxOrdRow = parentId
      ? await db.get('SELECT COALESCE(MAX(orden), -1) AS m FROM prenda_tipos WHERE parent_id = ?', parentId)
      : await db.get('SELECT COALESCE(MAX(orden), -1) AS m FROM prenda_tipos WHERE parent_id IS NULL');
    const orden = Number(maxOrdRow?.m ?? -1) + 1;
    const { id, prendaId } = await tx(async () => {
      const r = await db.run('INSERT INTO prenda_tipos (nombre, parent_id, orden) VALUES (?,?,?)', nombre, parentId, orden);
      const newId = Number(r.lastInsertRowid);
      let newPrendaId = null;
      if (parent) {
        const existsPrenda = await db.get(
          "SELECT id FROM prendas WHERE LOWER(TRIM(COALESCE(tipo, ''))) = LOWER(TRIM(?)) AND LOWER(TRIM(nombre)) = LOWER(TRIM(?))",
          parent.nombre, nombre,
        );
        if (!existsPrenda) {
          const pr = await db.run(
            'INSERT INTO prendas (nombre, tipo, sublinea) VALUES (?,?,?)',
            nombre, parent.nombre, nombre,
          );
          newPrendaId = Number(pr.lastInsertRowid);
        }
      }
      return { id: newId, prendaId: newPrendaId };
    });
    await audit(req.user, 'crear', 'prendas', id, { tipo_catalogo: parentId ? 'sublinea' : 'linea', nombre, parent_id: parentId, prenda_creada_id: prendaId });
    res.status(201).json({ id, nombre, parent_id: parentId, orden, prenda_id: prendaId });
  }));
  api.put('/prendas/tipos/:id', can('prendas', 'modificar'), wrap(async (req, res) => {
    const cur = await db.get('SELECT * FROM prenda_tipos WHERE id = ?', req.params.id);
    if (!cur) throw fail(404, 'No encontrado');
    const nombre = String(req.body.nombre || '').trim();
    if (!nombre) throw fail(400, 'Ingrese un nombre válido');
    const dup = cur.parent_id
      ? await db.get('SELECT id FROM prenda_tipos WHERE parent_id = ? AND LOWER(nombre) = LOWER(?) AND id != ?', cur.parent_id, nombre, cur.id)
      : await db.get('SELECT id FROM prenda_tipos WHERE parent_id IS NULL AND LOWER(nombre) = LOWER(?) AND id != ?', nombre, cur.id);
    if (dup) throw fail(409, 'Ya existe otro elemento con ese nombre');
    await tx(async () => {
      await db.run('UPDATE prenda_tipos SET nombre = ? WHERE id = ?', nombre, cur.id);
      if (!cur.parent_id && cur.nombre !== nombre) {
        await db.run("UPDATE prendas SET tipo = ? WHERE LOWER(TRIM(COALESCE(tipo, ''))) = LOWER(TRIM(?))", nombre, cur.nombre);
      } else if (cur.parent_id && cur.nombre !== nombre) {
        const parent = await db.get('SELECT nombre FROM prenda_tipos WHERE id = ?', cur.parent_id);
        if (parent) {
          await db.run(
            "UPDATE prendas SET nombre = ? WHERE LOWER(TRIM(COALESCE(tipo, ''))) = LOWER(TRIM(?)) AND LOWER(TRIM(COALESCE(sublinea, ''))) = LOWER(TRIM(?)) AND LOWER(TRIM(nombre)) = LOWER(TRIM(?))",
            nombre, parent.nombre, cur.nombre, cur.nombre,
          );
          await db.run(
            "UPDATE prendas SET sublinea = ? WHERE LOWER(TRIM(COALESCE(tipo, ''))) = LOWER(TRIM(?)) AND LOWER(TRIM(COALESCE(sublinea, ''))) = LOWER(TRIM(?))",
            nombre, parent.nombre, cur.nombre,
          );
        }
      }
    });
    await audit(req.user, 'modificar', 'prendas', cur.id, { tipo_catalogo: cur.parent_id ? 'sublinea' : 'linea', antes: cur.nombre, despues: nombre });
    res.json({ ok: true, id: cur.id, nombre, parent_id: cur.parent_id });
  }));
  api.delete('/prendas/tipos/:id', can('prendas', 'borrar'), wrap(async (req, res) => {
    const cur = await db.get('SELECT * FROM prenda_tipos WHERE id = ?', req.params.id);
    if (!cur) throw fail(404, 'No encontrado');
    await tx(async () => {
      if (cur.parent_id) {
        const parent = await db.get('SELECT nombre FROM prenda_tipos WHERE id = ?', cur.parent_id);
        if (parent) {
          await db.run(
            `DELETE FROM prendas
             WHERE LOWER(TRIM(COALESCE(tipo, ''))) = LOWER(TRIM(?))
               AND LOWER(TRIM(COALESCE(sublinea, ''))) = LOWER(TRIM(?))
               AND NOT EXISTS (SELECT 1 FROM vestimenta v WHERE v.prenda_id = prendas.id)`,
            parent.nombre, cur.nombre,
          );
          await db.run(
            `UPDATE prendas SET sublinea = NULL
             WHERE LOWER(TRIM(COALESCE(tipo, ''))) = LOWER(TRIM(?))
               AND LOWER(TRIM(COALESCE(sublinea, ''))) = LOWER(TRIM(?))`,
            parent.nombre, cur.nombre,
          );
        }
      } else {
        await db.run(
          `DELETE FROM prendas
           WHERE LOWER(TRIM(COALESCE(tipo, ''))) = LOWER(TRIM(?))
             AND NOT EXISTS (SELECT 1 FROM vestimenta v WHERE v.prenda_id = prendas.id)`,
          cur.nombre,
        );
        await db.run(
          `UPDATE prendas SET tipo = NULL, sublinea = NULL
           WHERE LOWER(TRIM(COALESCE(tipo, ''))) = LOWER(TRIM(?))`,
          cur.nombre,
        );
      }
      await db.run('DELETE FROM prenda_tipos WHERE id = ?', cur.id);
    });
    await audit(req.user, 'borrar', 'prendas', cur.id, { tipo_catalogo: cur.parent_id ? 'sublinea' : 'linea', nombre: cur.nombre });
    res.json({ ok: true });
  }));

  // ---------- Categorías / Familias de Recursos de Inventario ----------
  const canInvCat = (action) => (req, res, next) => {
    const p = req.user?.permisos || {};
    if (p.implementos?.[action] || p.inventario?.[action]) return next();
    return res.status(403).json({ error: 'Sin permiso para gestionar categorías de inventario' });
  };
  api.get('/inventario-categorias', wrap(async (req, res) => {
    const rows = await db.all(
      `SELECT c.*,
              (SELECT CAST(COUNT(*) AS INTEGER) FROM implementos i WHERE LOWER(TRIM(COALESCE(i.categoria,''))) = LOWER(c.clave)) AS total_implementos
       FROM inventario_categorias c
       ORDER BY c.orden ASC, LOWER(c.nombre) ASC, c.id ASC`,
    );
    res.json(rows);
  }));
  api.post('/inventario-categorias', canInvCat('escribir'), wrap(async (req, res) => {
    const nombre = String(req.body.nombre || '').trim();
    const descripcion = String(req.body.descripcion || '').trim() || null;
    if (!nombre || nombre.length > 80) throw fail(400, 'Ingrese un nombre válido para la familia / categoría (máx. 80 caracteres)');
    const clave = slugCampo(nombre);
    if (!clave || clave === 'campo') throw fail(400, 'El nombre debe contener letras o números');
    const dup = await db.get('SELECT id FROM inventario_categorias WHERE LOWER(clave) = LOWER(?) OR LOWER(nombre) = LOWER(?)', clave, nombre);
    if (dup) throw fail(409, 'Ya existe una familia / categoría con ese nombre');
    const maxOrd = Number((await db.get('SELECT COALESCE(MAX(orden), -1) AS m FROM inventario_categorias'))?.m ?? -1);
    const r = await db.run(
      'INSERT INTO inventario_categorias (clave, nombre, descripcion, orden, sistema) VALUES (?,?,?,?,0)',
      clave, nombre, descripcion, maxOrd + 1,
    );
    const id = Number(r.lastInsertRowid);
    await audit(req.user, 'crear', 'implementos', id, { categoria_familia: true, clave, nombre, descripcion });
    res.status(201).json({ id, clave, nombre, descripcion, orden: maxOrd + 1, sistema: 0, total_implementos: 0 });
  }));
  api.put('/inventario-categorias/:id', canInvCat('modificar'), wrap(async (req, res) => {
    const cur = await db.get('SELECT * FROM inventario_categorias WHERE id = ?', req.params.id);
    if (!cur) throw fail(404, 'Categoría no encontrada');
    const nombre = String(req.body.nombre || '').trim();
    const descripcion = req.body.descripcion !== undefined ? (String(req.body.descripcion || '').trim() || null) : cur.descripcion;
    if (!nombre || nombre.length > 80) throw fail(400, 'Ingrese un nombre válido (máx. 80 caracteres)');
    const nextClave = cur.sistema ? cur.clave : slugCampo(nombre);
    const dup = await db.get(
      'SELECT id FROM inventario_categorias WHERE (LOWER(clave) = LOWER(?) OR LOWER(nombre) = LOWER(?)) AND id != ?',
      nextClave, nombre, cur.id,
    );
    if (dup) throw fail(409, 'Ya existe otra familia / categoría con ese nombre');
    await tx(async () => {
      await db.run('UPDATE inventario_categorias SET clave = ?, nombre = ?, descripcion = ? WHERE id = ?', nextClave, nombre, descripcion, cur.id);
      if (nextClave !== cur.clave) {
        await db.run('UPDATE implementos SET categoria = ? WHERE LOWER(TRIM(COALESCE(categoria, \'\'))) = LOWER(?)', nextClave, cur.clave);
        await db.run('UPDATE fallas SET categoria = ? WHERE LOWER(TRIM(COALESCE(categoria, \'\'))) = LOWER(?)', nextClave, cur.clave);
        await db.run('UPDATE reglas_medidas SET categoria = ? WHERE LOWER(TRIM(COALESCE(categoria, \'\'))) = LOWER(?)', nextClave, cur.clave);
      }
    });
    await audit(req.user, 'modificar', 'implementos', cur.id, { categoria_familia: true, antes: cur.nombre, despues: nombre, clave: nextClave });
    res.json({ ok: true, id: cur.id, clave: nextClave, nombre, descripcion });
  }));
  api.delete('/inventario-categorias/:id', canInvCat('borrar'), wrap(async (req, res) => {
    const cur = await db.get('SELECT * FROM inventario_categorias WHERE id = ?', req.params.id);
    if (!cur) throw fail(404, 'Categoría no encontrada');
    if (cur.clave === 'otro') throw fail(400, 'La familia base "Otro" no puede eliminarse');
    let reasignados = 0;
    await tx(async () => {
      const upd = await db.run("UPDATE implementos SET categoria = 'otro' WHERE LOWER(TRIM(COALESCE(categoria, ''))) = LOWER(?)", cur.clave);
      reasignados = upd.changes || 0;
      await db.run('DELETE FROM inventario_categorias WHERE id = ?', cur.id);
    });
    await audit(req.user, 'borrar', 'implementos', cur.id, { categoria_familia: true, clave: cur.clave, nombre: cur.nombre, reasignados });
    res.json({ ok: true, reasignados });
  }));

  // ---------- Entrega masiva / unitaria de vestimenta a múltiples personas ----------
  api.post('/vestimenta/masiva', can('vestimenta', 'escribir'), wrap(async (req, res) => {
    const prendaId = Number(req.body.prenda_id);
    if (!Number.isInteger(prendaId) || prendaId <= 0) throw fail(400, 'Seleccione una prenda del catálogo');
    const prenda = await db.get('SELECT * FROM prendas WHERE id = ?', prendaId);
    if (!prenda) throw fail(404, 'Prenda no encontrada');

    const rawList = Array.isArray(req.body.entregas) && req.body.entregas.length
      ? req.body.entregas
      : (Array.isArray(req.body.personal_ids) ? req.body.personal_ids.map((pid) => ({ personal_id: pid })) : []);

    const byPerson = new Map();
    for (const item of rawList) {
      const pid = Number(item?.personal_id ?? item);
      if (!Number.isInteger(pid) || pid <= 0) continue;
      if (!byPerson.has(pid)) byPerson.set(pid, typeof item === 'object' && item ? item : { personal_id: pid });
    }
    if (!byPerson.size) throw fail(400, 'Seleccione al menos una persona para asignar la prenda');

    const esEpp = isPrendaEpp(prenda.tipo);
    const defTalla = !esEpp && req.body.talla != null && String(req.body.talla).trim() !== '' ? String(req.body.talla).trim() : null;
    const rawDefMod = req.body.modelo != null && String(req.body.modelo).trim() !== '' ? String(req.body.modelo).trim() : null;
    const defModelo = esEpp
      ? (rawDefMod || (req.body.talla != null && String(req.body.talla).trim() !== '' ? String(req.body.talla).trim() : null) || (prenda.modelo ? String(prenda.modelo).trim() : null))
      : rawDefMod;
    let defCantidad = 1;
    if (req.body.cantidad != null && req.body.cantidad !== '') {
      defCantidad = Number(req.body.cantidad);
      if (!Number.isFinite(defCantidad) || !Number.isInteger(defCantidad) || defCantidad < 1) {
        throw fail(400, 'Cantidad debe ser un número entero mayor o igual a 1');
      }
    }
    const defEntrega = req.body.fecha_entrega ? String(req.body.fecha_entrega).trim() : todayDate(0);
    const defVenc = req.body.fecha_vencimiento ? String(req.body.fecha_vencimiento).trim() : null;
    const defEstado = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'].includes(req.body.estado) ? req.body.estado : 'bueno';

    for (const [pid, item] of byPerson.entries()) {
      if (item.cantidad != null && item.cantidad !== '') {
        const c = Number(item.cantidad);
        if (!Number.isFinite(c) || !Number.isInteger(c) || c < 1) {
          throw fail(400, 'Todas las cantidades individuales deben ser números enteros mayores o iguales a 1');
        }
      }
      const p = await db.get('SELECT id, cuartel_id FROM personal WHERE id = ?', pid);
      if (!p) throw fail(404, `Personal N° ${pid} no encontrado`);
      await assertPersonalInScope(req.user, pid);
    }

    const { ids, fichas } = await tx(async () => {
      const created = [];
      const createdFichas = [];
      for (const [pid, item] of byPerson.entries()) {
        const itemTallaRaw = item.talla !== undefined && String(item.talla).trim() !== '' ? String(item.talla).trim() : null;
        const itemModRaw = item.modelo !== undefined && String(item.modelo).trim() !== '' ? String(item.modelo).trim() : null;
        const talla = esEpp ? null : (itemTallaRaw ?? defTalla);
        const modelo = esEpp ? (itemModRaw ?? itemTallaRaw ?? defModelo) : (itemModRaw ?? defModelo);
        const cantidad = Math.max(1, Number(item.cantidad) || defCantidad);
        const fechaEntrega = item.fecha_entrega ? String(item.fecha_entrega).trim() : defEntrega;
        const fechaVenc = item.fecha_vencimiento !== undefined
          ? (String(item.fecha_vencimiento || '').trim() || null)
          : defVenc;
        const estado = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'].includes(item.estado) ? item.estado : defEstado;
        const r = await db.run(
          'INSERT INTO vestimenta (personal_id, prenda_id, talla, modelo, cantidad, fecha_entrega, fecha_vencimiento, estado) VALUES (?,?,?,?,?,?,?,?)',
          pid, prendaId, talla, modelo, cantidad, fechaEntrega, fechaVenc, estado,
        );
        const newVestId = Number(r.lastInsertRowid);
        await syncVestimentaCreate({
          prendaId,
          talla,
          modelo,
          cantidad,
          personalId: pid,
          vestimentaId: newVestId,
          usuarioId: req.user.id,
          motivo: 'Entrega masiva a personal',
        });
        created.push(newVestId);
        // Si entrega un Administrador, Supervisor o ADC, emite automáticamente la Ficha de Entrega firmable
        if (req.user.acceso_global && req.body.emitir_ficha !== false) {
          const fichaId = await emitirFichaEntregaParaPersona({
            personalId: pid,
            items: [{
              vestimenta_id: newVestId,
              prenda_id: prendaId,
              prenda: prenda.nombre,
              linea: prenda.tipo || null,
              marca: prenda.marca || null,
              talla,
              modelo,
              cantidad,
              fecha_vencimiento: fechaVenc,
              estado_item: estado,
            }],
            fechaEntrega,
            observaciones: req.body.observaciones || null,
            user: req.user,
          });
          createdFichas.push({ id: fichaId, personal_id: pid });
        }
      }
      return { ids: created, fichas: createdFichas };
    });

    await audit(req.user, 'crear', 'vestimenta', ids[0] || null, {
      accion_detalle: 'entrega_masiva',
      prenda_id: prendaId,
      prenda: prenda.nombre,
      personal_ids: [...byPerson.keys()],
      creados: ids.length,
      fichas_emitidas: fichas.length,
    });
    res.status(201).json({ ok: true, creados: ids.length, ids, fichas });
  }));

  // ---------- Cambio masivo de postura / edición en lote de dotaciones ----------
  api.put('/dotaciones/masivo', can('dotaciones', 'modificar'), wrap(async (req, res) => {
    const ids = Array.isArray(req.body.ids)
      ? [...new Set(req.body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
      : [];
    if (!ids.length) throw fail(400, 'Seleccione al menos una persona en dotación');

    const patch = {};
    if ('turno' in req.body) {
      const t = String(req.body.turno || '').trim();
      if (!t) throw fail(400, 'Seleccione un turno válido');
      patch.turno = t;
    }
    if ('cuartel_id' in req.body) {
      if (req.body.cuartel_id == null || req.body.cuartel_id === '') {
        patch.cuartel_id = null;
      } else {
        const cidVal = Number(req.body.cuartel_id);
        if (!Number.isInteger(cidVal) || cidVal <= 0) throw fail(400, 'Cuartel inválido');
        const cRow = await db.get('SELECT id FROM cuarteles WHERE id = ?', cidVal);
        if (!cRow) throw fail(404, 'Cuartel de destino no encontrado');
        patch.cuartel_id = cidVal;
      }
    }
    if ('unidad_id' in req.body) {
      if (req.body.unidad_id == null || req.body.unidad_id === '') {
        patch.unidad_id = null;
      } else {
        const uidVal = Number(req.body.unidad_id);
        if (!Number.isInteger(uidVal) || uidVal <= 0) throw fail(400, 'Máquina / unidad inválida');
        const uRow = await db.get('SELECT id, cuartel_id FROM unidades WHERE id = ?', uidVal);
        if (!uRow) throw fail(404, 'Máquina / unidad de destino no encontrada');
        await assertUnidadInScope(req.user, uidVal);
        patch.unidad_id = uidVal;
        if (!('cuartel_id' in patch) && uRow.cuartel_id && !scopeCuartel(req.user)) {
          patch.cuartel_id = Number(uRow.cuartel_id);
        }
      }
    }
    if ('funcion' in req.body) {
      patch.funcion = req.body.funcion == null ? null : (String(req.body.funcion).trim() || null);
    }
    if ('clave' in req.body) {
      patch.clave = req.body.clave == null ? null : (String(req.body.clave).trim() || null);
    }
    if ('estado_faena' in req.body) {
      if (!puedeVerEstadoDotacion(req.user)) {
        throw fail(403, 'Solo Administrador, Supervisor o ADC pueden modificar el estado de faena.');
      }
      const ef = String(req.body.estado_faena || '').trim();
      if (!ESTADOS_FAENA_VALIDOS.includes(ef)) throw fail(400, 'Estado de faena inválido');
      patch.estado_faena = ef;
    }

    const cid = scopeCuartel(req.user);
    if (cid) {
      if ('cuartel_id' in patch && patch.cuartel_id !== cid) {
        throw fail(403, 'Acceso restringido: solo puedes gestionar dotaciones de tu cuartel asignado.');
      }
      patch.cuartel_id = cid;
    }

    const keys = Object.keys(patch);
    if (!keys.length) throw fail(400, 'Indique al menos un cambio a aplicar');

    // Validar que todos los registros existan y pertenezcan al ámbito del usuario
    const ph = ids.map(() => '?').join(',');
    const rows = await db.all(
      `SELECT d.id, COALESCE(d.cuartel_id, u.cuartel_id, p.cuartel_id) AS cid
       FROM dotaciones d
       LEFT JOIN unidades u ON u.id = d.unidad_id
       JOIN personal p ON p.id = d.personal_id
       WHERE d.id IN (${ph})`,
      ...ids,
    );
    if (rows.length !== ids.length) throw fail(404, 'Uno o más registros de dotación no existen');
    if (cid && rows.some((r) => Number(r.cid) !== cid)) {
      throw fail(403, 'Acceso restringido: solo puedes modificar dotaciones de tu cuartel asignado.');
    }

    const setClause = keys.map((k) => `${k} = ?`).join(', ');
    const vals = Object.values(patch);
    await tx(async () => {
      await db.run(`UPDATE dotaciones SET ${setClause} WHERE id IN (${ph})`, ...vals, ...ids);
    });

    await audit(req.user, 'modificar_masivo', 'dotaciones', null, { ids, actualizados: ids.length, cambios: patch });
    res.json({ ok: true, actualizados: ids.length, cambios: patch });
  }));

  api.post('/dotaciones/eliminar-masivo', can('dotaciones', 'borrar'), wrap(async (req, res) => {
    const ids = Array.isArray(req.body.ids)
      ? [...new Set(req.body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
      : [];
    if (!ids.length) throw fail(400, 'Seleccione al menos un registro para eliminar');

    const ph = ids.map(() => '?').join(',');
    const cid = scopeCuartel(req.user);
    if (cid) {
      const rows = await db.all(
        `SELECT d.id, COALESCE(d.cuartel_id, u.cuartel_id, p.cuartel_id) AS cid
         FROM dotaciones d
         LEFT JOIN unidades u ON u.id = d.unidad_id
         JOIN personal p ON p.id = d.personal_id
         WHERE d.id IN (${ph})`,
        ...ids,
      );
      if (rows.some((r) => Number(r.cid) !== cid)) {
        throw fail(403, 'Acceso restringido: solo puedes eliminar dotaciones de tu cuartel asignado.');
      }
    }

    const deleted = await tx(async () => {
      const r = await db.run(`DELETE FROM dotaciones WHERE id IN (${ph})`, ...ids);
      return r.changes || 0;
    });
    await audit(req.user, 'borrar_masivo', 'dotaciones', null, { ids, eliminados: deleted });
    res.json({ ok: true, eliminados: deleted });
  }));

  // ---------- Consolidado de Inventario General y Cruce de Faltantes ----------
  api.get('/implementos/cruce-faltantes', can('implementos', 'leer'), wrap(async (req, res) => {
    assertGlobalAccess(req.user);
    const invRows = await db.all(
      `SELECT inv.id AS inventario_id, inv.implemento_id, inv.unidad_id,
              inv.cantidad_esperada, inv.cantidad_actual, inv.estado, inv.ubicacion, inv.numero_serie,
              i.codigo, i.nombre, i.categoria,
              u.codigo AS unidad_codigo, u.nombre AS unidad, u.cuartel_id,
              COALESCE(c.nombre, 'Sin cuartel') AS cuartel
       FROM inventario inv
       JOIN implementos i ON i.id = inv.implemento_id
       JOIN unidades u ON u.id = inv.unidad_id
       LEFT JOIN cuarteles c ON c.id = u.cuartel_id
       ORDER BY i.nombre, c.nombre, u.nombre`,
    );

    const byImp = new Map();
    for (const r of invRows) {
      if (!byImp.has(r.implemento_id)) {
        byImp.set(r.implemento_id, {
          id: r.implemento_id,
          codigo: r.codigo || null,
          nombre: r.nombre,
          categoria: r.categoria,
          total_esperado: 0,
          total_actual: 0,
          total_faltantes: 0,
          total_sobrantes: 0,
          faltantes_detalle: [],
          sobrantes_detalle: [],
          otras_ubicaciones: [],
        });
      }
      const g = byImp.get(r.implemento_id);
      const esp = Number(r.cantidad_esperada) || 0;
      const act = Number(r.cantidad_actual) || 0;
      const dif = act - esp;
      g.total_esperado += esp;
      g.total_actual += act;

      const entry = {
        inventario_id: r.inventario_id,
        unidad_id: r.unidad_id,
        unidad_codigo: r.unidad_codigo || null,
        unidad: r.unidad,
        cuartel_id: r.cuartel_id || null,
        cuartel: r.cuartel,
        ubicacion: r.ubicacion || null,
        esperado: esp,
        actual: act,
        diferencia: dif,
        estado: r.estado,
      };

      if (dif < 0 || r.estado === 'faltante') {
        const faltan = dif < 0 ? Math.abs(dif) : Math.max(esp, 1);
        g.total_faltantes += dif < 0 ? Math.abs(dif) : 0;
        g.faltantes_detalle.push({ ...entry, faltan });
      } else if (dif > 0) {
        g.total_sobrantes += dif;
        g.sobrantes_detalle.push({ ...entry, sobran: dif });
      } else if (act > 0) {
        g.otras_ubicaciones.push(entry);
      }
    }

    const items = [...byImp.values()]
      .filter((g) => g.faltantes_detalle.length > 0)
      .map((g) => {
        const cruce_posible = Math.min(g.total_faltantes, g.total_sobrantes);
        const faltante_neto = Math.max(0, g.total_faltantes - g.total_sobrantes);
        const estado_cruce = g.total_faltantes > 0 && g.total_sobrantes >= g.total_faltantes
          ? 'cubrible'
          : (cruce_posible > 0 ? 'parcial' : 'reposicion');
        return {
          ...g,
          diferencia_total: g.total_actual - g.total_esperado,
          cruce_posible,
          faltante_neto,
          estado_cruce,
        };
      })
      .sort((a, b) => (b.cruce_posible - a.cruce_posible) || (b.total_faltantes - a.total_faltantes) || a.nombre.localeCompare(b.nombre, 'es'));

    const resumen = {
      items_con_faltante: items.length,
      total_unidades_faltantes: items.reduce((s, x) => s + x.total_faltantes, 0),
      total_sobrantes_cruzables: items.reduce((s, x) => s + x.total_sobrantes, 0),
      cubribles_por_cruce: items.reduce((s, x) => s + x.cruce_posible, 0),
      faltante_neto_real: items.reduce((s, x) => s + x.faltante_neto, 0),
      items_con_cruce: items.filter((x) => x.cruce_posible > 0).length,
    };

    res.json({ resumen, items });
  }));

  api.get('/implementos/:id/distribucion', can('implementos', 'leer'), wrap(async (req, res) => {
    assertGlobalAccess(req.user);
    const imp = await db.get('SELECT * FROM implementos WHERE id = ?', req.params.id);
    if (!imp) throw fail(404, 'Implemento no encontrado');

    const rows = await db.all(
      `SELECT inv.id AS inventario_id, inv.unidad_id, inv.cantidad_esperada, inv.cantidad_actual,
              (inv.cantidad_actual - inv.cantidad_esperada) AS diferencia,
              inv.estado, inv.ubicacion, inv.numero_serie, inv.fecha_vencimiento,
              u.codigo AS unidad_codigo, u.nombre AS unidad, u.cuartel_id,
              COALESCE(c.nombre, 'Sin cuartel') AS cuartel
       FROM inventario inv
       JOIN unidades u ON u.id = inv.unidad_id
       LEFT JOIN cuarteles c ON c.id = u.cuartel_id
       WHERE inv.implemento_id = ?
       ORDER BY c.nombre, u.nombre, COALESCE(inv.ubicacion, '~')`,
      imp.id,
    );

    const cuartelMap = new Map();
    const unidades_faltantes = [];
    const unidades_sobrantes = [];
    let esperado = 0;
    let actual = 0;
    let faltantes = 0;
    let sobrantes = 0;
    const unidadIds = new Set();

    for (const r of rows) {
      const esp = Number(r.cantidad_esperada) || 0;
      const act = Number(r.cantidad_actual) || 0;
      const dif = act - esp;
      esperado += esp;
      actual += act;
      unidadIds.add(r.unidad_id);
      if (dif < 0 || r.estado === 'faltante') {
        const f = dif < 0 ? Math.abs(dif) : 0;
        faltantes += f;
        unidades_faltantes.push({ ...r, faltan: f || Math.max(esp, 1) });
      } else if (dif > 0) {
        sobrantes += dif;
        unidades_sobrantes.push({ ...r, sobran: dif });
      }
      const ck = r.cuartel_id ? String(r.cuartel_id) : '__none__';
      if (!cuartelMap.has(ck)) {
        cuartelMap.set(ck, { cuartel_id: r.cuartel_id || null, cuartel: r.cuartel, _u: new Set(), esperado: 0, actual: 0, faltantes: 0, sobrantes: 0 });
      }
      const cg = cuartelMap.get(ck);
      cg._u.add(r.unidad_id);
      cg.esperado += esp;
      cg.actual += act;
      if (dif < 0) cg.faltantes += Math.abs(dif);
      if (dif > 0) cg.sobrantes += dif;
    }

    const por_cuartel = [...cuartelMap.values()].map(({ _u, ...rest }) => ({
      ...rest,
      unidades: _u.size,
      diferencia: rest.actual - rest.esperado,
    }));

    const cruce_posible = Math.min(faltantes, sobrantes);
    res.json({
      implemento: imp,
      totales: {
        esperado,
        actual,
        diferencia: actual - esperado,
        faltantes,
        sobrantes,
        cruce_posible,
        faltante_neto: Math.max(0, faltantes - sobrantes),
        unidades: unidadIds.size,
        cuarteles: por_cuartel.length,
      },
      por_cuartel,
      por_unidad: rows,
      unidades_faltantes,
      unidades_sobrantes,
    });
  }));

  // ---------- CRUD genérico ----------
  for (const [name, cfg] of Object.entries(RESOURCES)) {
    const alias = cfg.alias;
    api.get(`/${name}`, can(name, 'leer'), wrap(async (req, res) => {
      const where = []; const params = [];
      for (const [q, col] of Object.entries(cfg.filters || {})) {
        if (name === 'dotaciones' && q === 'estado_faena' && !puedeVerEstadoDotacion(req.user)) continue;
        if (req.query[q]) { where.push(`${col} = ?`); params.push(req.query[q]); }
      }
      cfg.extraWhere?.(req.query, where, params);
      applyCuartelScope(name, req.user, where, params);
      const sql = `${cfg.list} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${cfg.order}`;
      let rows = (await db.all(sql, ...params)).map(parseExtrasRow);
      if (name === 'dotaciones') rows = rows.map((r) => sanitizeDotacionRow(r, req.user));
      res.json(rows);
    }));
    api.get(`/${name}/:id`, can(name, 'leer'), wrap(async (req, res) => {
      const where = [`${alias}.id = ?`];
      const params = [req.params.id];
      applyCuartelScope(name, req.user, where, params);
      const row = await db.get(`${cfg.list} WHERE ${where.join(' AND ')}`, ...params);
      if (!row) throw fail(404, 'No encontrado');
      res.json(name === 'dotaciones' ? sanitizeDotacionRow(parseExtrasRow(row), req.user) : parseExtrasRow(row));
    }));
    api.post(`/${name}`, can(name, 'escribir'), wrap(async (req, res) => {
      const data = pick(normalizeExtrasBody(req.body), cfg.fields);
      validateResourceData(name, data);
      if (name === 'dotaciones') {
        if (!puedeVerEstadoDotacion(req.user)) delete data.estado_faena;
        else if (data.estado_faena && !ESTADOS_FAENA_VALIDOS.includes(data.estado_faena)) {
          throw fail(400, 'Estado de faena inválido');
        }
      }
      const cid = scopeCuartel(req.user);
      if (cid) {
        if (name === 'implementos' || name === 'cuarteles') assertGlobalAccess(req.user);
        if (name === 'unidades' || name === 'personal') data.cuartel_id = cid;
        if (name === 'inventario') await assertUnidadInScope(req.user, data.unidad_id);
        if (name === 'dotaciones') {
          if (data.unidad_id) await assertUnidadInScope(req.user, data.unidad_id);
          data.cuartel_id = cid;
        }
        if (name === 'vestimenta') await assertPersonalInScope(req.user, data.personal_id);
      }
      for (const f of cfg.required) if (data[f] == null) throw fail(400, `Campo requerido: ${f}`);
      let prVest = null;
      if (name === 'vestimenta' && data.prenda_id) {
        prVest = await db.get('SELECT nombre, tipo, marca, modelo FROM prendas WHERE id = ?', data.prenda_id);
        if (prVest && isPrendaEpp(prVest.tipo)) {
          if (!data.modelo && data.talla) data.modelo = data.talla;
          if (!data.modelo && prVest.modelo) data.modelo = prVest.modelo;
          data.talla = null;
        }
      }
      const keys = Object.keys(data);
      const r = await db.run(`INSERT INTO ${cfg.table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...Object.values(data));
      const newId = Number(r.lastInsertRowid);
      let ficha_entrega_id = null;
      if (name === 'vestimenta') {
        await syncVestimentaCreate({
          prendaId: data.prenda_id,
          talla: data.talla,
          modelo: data.modelo,
          cantidad: data.cantidad ?? 1,
          personalId: data.personal_id,
          vestimentaId: newId,
          usuarioId: req.user.id,
          motivo: 'Entrega individual a personal',
        });
        if (req.user.acceso_global && req.body.emitir_ficha !== false && prVest) {
          ficha_entrega_id = await emitirFichaEntregaParaPersona({
            personalId: data.personal_id,
            items: [{
              vestimenta_id: newId,
              prenda_id: data.prenda_id,
              prenda: prVest.nombre,
              linea: prVest.tipo || null,
              marca: prVest.marca || null,
              talla: data.talla ?? null,
              modelo: data.modelo ?? null,
              cantidad: data.cantidad ?? 1,
              fecha_vencimiento: data.fecha_vencimiento ?? null,
              estado_item: data.estado || 'nuevo',
            }],
            fechaEntrega: data.fecha_entrega || todayDate(0),
            observaciones: req.body.observaciones || null,
            user: req.user,
          });
        }
      }
      let revision_id = null;
      if (name === 'inventario') {
        const inv = await db.get(`${RESOURCES.inventario.list} WHERE inv.id = ?`, newId);
        if (inv) {
          const faltante = inv.estado === 'faltante' || inv.cantidad_actual < inv.cantidad_esperada;
          revision_id = await escalarRevision({
            tipo: faltante ? 'faltante' : 'ingreso_inventario',
            prioridad: inv.estado === 'danado' || faltante ? 'alta' : 'media',
            unidad_id: inv.unidad_id,
            referencia_modulo: 'inventario',
            referencia_id: newId,
            titulo: `Ingreso inventario: ${inv.implemento} (${inv.cantidad_actual}/${inv.cantidad_esperada})`,
            resumen: `Unidad ${inv.unidad} · Estado: ${inv.estado}${inv.ubicacion ? ` · Ubicación: ${inv.ubicacion}` : ''}${inv.numero_serie ? ` · Serie: ${inv.numero_serie}` : ''}`,
            detalle: {
              inventario_id: inv.id, implemento: inv.implemento, categoria: inv.categoria,
              cantidad_esperada: inv.cantidad_esperada, cantidad_actual: inv.cantidad_actual,
              diferencia: inv.diferencia, estado: inv.estado, numero_serie: inv.numero_serie,
              fecha_vencimiento: inv.fecha_vencimiento, ubicacion: inv.ubicacion,
            },
          }, req.user);
          if (inv.ubicacion) {
            const autor = req.user.nombre || req.user.username;
            await notificarPostura({
              unidadIds: [inv.unidad_id],
              revision_id,
              titulo: `Cajonera asignada en ${inv.unidad}: ${inv.implemento}`,
              mensaje: `${autor} asignó "${inv.implemento}" a "${inv.ubicacion}" en ${inv.unidad}.`,
              estado_nuevo: 'en_revision',
              excludeUserId: req.user.id,
            });
          }
        }
      }
      await audit(req.user, 'crear', name, newId, ficha_entrega_id ? { ...data, ficha_entrega_id } : data);
      res.status(201).json({
        id: newId,
        ...(revision_id ? { revision_id } : {}),
        ...(ficha_entrega_id ? { ficha_entrega_id } : {}),
      });
    }));
    api.put(`/${name}/:id`, can(name, 'modificar'), wrap(async (req, res) => {
      if (name === 'inventario') await assertNoEnRevision(req.user, 'inventario', req.params.id);
      const data = pick(normalizeExtrasBody(req.body), cfg.fields);
      validateResourceData(name, data);
      if (name === 'dotaciones') {
        if (!puedeVerEstadoDotacion(req.user)) delete data.estado_faena;
        else if (data.estado_faena && !ESTADOS_FAENA_VALIDOS.includes(data.estado_faena)) {
          throw fail(400, 'Estado de faena inválido');
        }
      }
      const cid = scopeCuartel(req.user);
      if (cid) {
        if (name === 'implementos' || name === 'cuarteles') assertGlobalAccess(req.user);
        if (name === 'unidades') {
          await assertUnidadInScope(req.user, req.params.id);
          data.cuartel_id = cid;
        }
        if (name === 'personal') {
          await assertPersonalInScope(req.user, req.params.id);
          data.cuartel_id = cid;
        }
        if (name === 'inventario') {
          const cur = await db.get(`SELECT unidad_id FROM ${cfg.table} WHERE id = ?`, req.params.id);
          if (!cur) throw fail(404, 'No encontrado');
          await assertUnidadInScope(req.user, cur.unidad_id);
          if (data.unidad_id) await assertUnidadInScope(req.user, data.unidad_id);
        }
        if (name === 'dotaciones') {
          const cur = await db.get(`SELECT d.unidad_id, COALESCE(d.cuartel_id, u.cuartel_id, p.cuartel_id) AS cid
            FROM dotaciones d LEFT JOIN unidades u ON u.id = d.unidad_id JOIN personal p ON p.id = d.personal_id WHERE d.id = ?`, req.params.id);
          if (!cur) throw fail(404, 'No encontrado');
          if (Number(cur.cid) !== cid) throw fail(403, 'Acceso restringido a tu cuartel asignado.');
          if (data.unidad_id) await assertUnidadInScope(req.user, data.unidad_id);
          data.cuartel_id = cid;
        }
        if (name === 'vestimenta') {
          const cur = await db.get('SELECT personal_id FROM vestimenta WHERE id = ?', req.params.id);
          if (!cur) throw fail(404, 'No encontrado');
          await assertPersonalInScope(req.user, cur.personal_id);
          if (data.personal_id) await assertPersonalInScope(req.user, data.personal_id);
        }
      }
      const keys = Object.keys(data);
      if (!keys.length) throw fail(400, 'Sin datos');
      const before = name === 'inventario' ? await db.get(`${RESOURCES.inventario.list} WHERE inv.id = ?`, req.params.id) : null;
      const beforeVest = name === 'vestimenta' ? await db.get('SELECT * FROM vestimenta WHERE id = ?', req.params.id) : null;
      if (name === 'vestimenta' && beforeVest) {
        const nextPrendaId = data.prenda_id ?? beforeVest.prenda_id;
        const pr = await db.get('SELECT tipo, modelo FROM prendas WHERE id = ?', nextPrendaId);
        if (pr && isPrendaEpp(pr.tipo)) {
          if (data.modelo === undefined && data.talla) data.modelo = data.talla;
          data.talla = null;
        }
      }
      const updateKeys = Object.keys(data);
      const r = await db.run(`UPDATE ${cfg.table} SET ${updateKeys.map((k) => `${k} = ?`).join(',')} WHERE id = ?`, ...Object.values(data), req.params.id);
      if (!r.changes) throw fail(404, 'No encontrado');
      if (name === 'vestimenta' && beforeVest) {
        const afterVest = await db.get('SELECT * FROM vestimenta WHERE id = ?', req.params.id);
        await syncVestimentaUpdate({ before: beforeVest, after: afterVest, usuarioId: req.user.id });
      }
      if (name === 'inventario' && before) {
        const after = await db.get(`${RESOURCES.inventario.list} WHERE inv.id = ?`, req.params.id);
        if (after) {
          const uAnt = await db.get('SELECT u.nombre, u.cuartel_id, c.nombre AS cuartel FROM unidades u LEFT JOIN cuarteles c ON c.id = u.cuartel_id WHERE u.id = ?', before.unidad_id);
          const uDes = await db.get('SELECT u.nombre, u.cuartel_id, c.nombre AS cuartel FROM unidades u LEFT JOIN cuarteles c ON c.id = u.cuartel_id WHERE u.id = ?', after.unidad_id);
          const cambioUnidad = before.unidad_id !== after.unidad_id;
          const cambioCuartel = (uAnt?.cuartel_id ?? null) !== (uDes?.cuartel_id ?? null);
          const ubAnt = (before.ubicacion || '').trim();
          const ubDes = (after.ubicacion || '').trim();
          const cambioUbicacion = ubAnt !== ubDes;
          const faltante = after.estado === 'faltante' || after.cantidad_actual < after.cantidad_esperada;
          const revId = await escalarRevision({
            tipo: cambioUnidad ? 'traslado_inventario' : (faltante ? 'faltante' : 'ajuste_inventario'),
            prioridad: cambioUnidad || cambioCuartel || after.estado === 'danado' || faltante ? 'alta' : 'media',
            unidad_id: after.unidad_id,
            referencia_modulo: 'inventario',
            referencia_id: after.id,
            titulo: cambioUnidad
              ? `Traslado de ítem: ${after.implemento} (${before.unidad} → ${after.unidad})`
              : cambioUbicacion
                ? `Cambio de cajonera: ${after.implemento} (${ubAnt || 'Sin asignar'} → ${ubDes || 'Sin asignar'})`
                : `Ajuste inventario: ${after.implemento} (${before.cantidad_actual} → ${after.cantidad_actual})`,
            resumen: cambioUnidad
              ? `${before.unidad}${uAnt?.cuartel ? ` (${uAnt.cuartel})` : ''} → ${after.unidad}${uDes?.cuartel ? ` (${uDes.cuartel})` : ''}${after.ubicacion ? ` · Cajonera: ${after.ubicacion}` : ''}`
              : `Unidad ${after.unidad} · Cajonera: ${ubAnt || 'Sin asignar'}→${ubDes || 'Sin asignar'} · Actual: ${before.cantidad_actual}→${after.cantidad_actual} · Estado: ${before.estado}→${after.estado}`,
            detalle: cambioUnidad ? {
              cambio_unidad: true,
              cambio_cuartel: cambioCuartel,
              traslados: [{
                inventario_id: after.id,
                implemento: after.implemento,
                cantidad_actual: after.cantidad_actual,
                origen: `${uAnt?.cuartel ? uAnt.cuartel + ' · ' : ''}${before.unidad}${before.ubicacion ? ' · ' + before.ubicacion : ''}`,
                destino: `${uDes?.cuartel ? uDes.cuartel + ' · ' : ''}${after.unidad}${after.ubicacion ? ' · ' + after.ubicacion : ''}`,
              }],
            } : {
              inventario_id: after.id, implemento: after.implemento, categoria: after.categoria,
              antes: { cantidad_esperada: before.cantidad_esperada, cantidad_actual: before.cantidad_actual, estado: before.estado, ubicacion: before.ubicacion },
              despues: { cantidad_esperada: after.cantidad_esperada, cantidad_actual: after.cantidad_actual, estado: after.estado, ubicacion: after.ubicacion },
            },
          }, req.user);
          if (cambioUnidad || cambioCuartel || cambioUbicacion) {
            const autor = `${req.user.nombre || req.user.username} (${req.user.rol || 'Sin rol'})`;
            await notificarPostura({
              unidadIds: [before.unidad_id, after.unidad_id],
              cuartelIds: [uAnt?.cuartel_id, uDes?.cuartel_id],
              revision_id: revId,
              titulo: cambioUnidad
                ? `${cambioCuartel ? 'Traslado entre cuarteles' : 'Traslado entre unidades'}: ${after.implemento}`
                : `Cajonera actualizada en ${after.unidad}: ${after.implemento}`,
              mensaje: cambioUnidad
                ? `${autor} movió "${after.implemento}" desde ${before.unidad}${uAnt?.cuartel ? ` (${uAnt.cuartel})` : ''} hacia ${after.unidad}${uDes?.cuartel ? ` (${uDes.cuartel})` : ''}${ubDes ? ` · ${ubDes}` : ''}.`
                : `${autor} ubicó "${after.implemento}" en "${ubDes || 'Sin asignar'}" (antes: ${ubAnt || 'Sin asignar'}) en ${after.unidad}.`,
              estado_nuevo: cambioUnidad || cambioCuartel ? 'observado' : 'en_revision',
              excludeUserId: req.user.id,
              incluirSupervisores: cambioUnidad || cambioCuartel,
            });
          }
        }
      }
      await audit(req.user, 'modificar', name, Number(req.params.id), data);
      res.json({ ok: true });
    }));
    api.delete(`/${name}/:id`, can(name, 'borrar'), wrap(async (req, res) => {
      if (name === 'inventario') await assertNoEnRevision(req.user, 'inventario', req.params.id);
      const cid = scopeCuartel(req.user);
      if (cid) {
        if (name === 'implementos' || name === 'cuarteles') assertGlobalAccess(req.user);
        if (name === 'unidades') await assertUnidadInScope(req.user, req.params.id);
        if (name === 'personal') await assertPersonalInScope(req.user, req.params.id);
        if (name === 'inventario') {
          const cur = await db.get(`SELECT unidad_id FROM ${cfg.table} WHERE id = ?`, req.params.id);
          if (!cur) throw fail(404, 'No encontrado');
          await assertUnidadInScope(req.user, cur.unidad_id);
        }
        if (name === 'dotaciones') {
          const cur = await db.get(`SELECT COALESCE(d.cuartel_id, u.cuartel_id, p.cuartel_id) AS cid
            FROM dotaciones d LEFT JOIN unidades u ON u.id = d.unidad_id JOIN personal p ON p.id = d.personal_id WHERE d.id = ?`, req.params.id);
          if (!cur) throw fail(404, 'No encontrado');
          if (Number(cur.cid) !== cid) throw fail(403, 'Acceso restringido a tu cuartel asignado.');
        }
        if (name === 'vestimenta') {
          const cur = await db.get('SELECT personal_id FROM vestimenta WHERE id = ?', req.params.id);
          if (!cur) throw fail(404, 'No encontrado');
          await assertPersonalInScope(req.user, cur.personal_id);
        }
      }
      const beforeVestDel = name === 'vestimenta' ? await db.get('SELECT * FROM vestimenta WHERE id = ?', req.params.id) : null;
      const r = await db.run(`DELETE FROM ${cfg.table} WHERE id = ?`, req.params.id);
      if (!r.changes) throw fail(404, 'No encontrado');
      if (name === 'vestimenta' && beforeVestDel) {
        await syncVestimentaDelete({ before: beforeVestDel, usuarioId: req.user.id });
      }
      await audit(req.user, 'borrar', name, Number(req.params.id));
      res.json({ ok: true });
    }));
  }

  // ---------- Asignar o completar código de implemento (incluso después de importar Excel) ----------
  api.patch('/implementos/:id/codigo', can('implementos', 'modificar'), wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw fail(400, 'Identificador de implemento inválido');
    const imp = await db.get('SELECT id, codigo, nombre FROM implementos WHERE id = ?', id);
    if (!imp) throw fail(404, 'Implemento no encontrado');

    const raw = req.body?.codigo;
    const codigo = raw == null ? null : (String(raw).trim() || null);
    if (scopeCuartel(req.user)) {
      // Roles restringidos a cuartel solo pueden completar un código pendiente (sin sobrescribir uno ya asignado)
      if (imp.codigo && String(imp.codigo).trim()) {
        throw fail(403, 'Este implemento ya tiene un código asignado. Solo roles globales pueden modificar códigos existentes.');
      }
      if (!codigo) throw fail(400, 'Ingrese un código válido para el implemento.');
    }

    if (codigo) {
      const dup = await db.get('SELECT id, nombre FROM implementos WHERE LOWER(TRIM(codigo)) = LOWER(?) AND id != ?', codigo, id);
      if (dup) throw fail(409, `El código "${codigo}" ya está asignado a "${dup.nombre}"`);
    }

    await db.run('UPDATE implementos SET codigo = ? WHERE id = ?', codigo, id);
    await audit(req.user, 'modificar', 'implementos', id, { codigo_anterior: imp.codigo || null, codigo });
    res.json({ ok: true, id, nombre: imp.nombre, codigo });
  }));

  // ---------- Traslado masivo de inventario (cajonera / unidad / cuartel) ----------
  api.post('/inventario/traslado', can('inventario', 'modificar'), wrap(async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
    const tipoDestino = ['ubicacion', 'unidad', 'cuartel'].includes(req.body.tipo_destino) ? req.body.tipo_destino : 'ubicacion';
    const unidadDestinoId = req.body.unidad_id ? Number(req.body.unidad_id) : null;
    const ubicacionNueva = req.body.ubicacion !== undefined ? (String(req.body.ubicacion).trim() || null) : undefined;
    const motivo = String(req.body.motivo || '').trim() || null;

    if (!ids.length) throw fail(400, 'Seleccione al menos un ítem para trasladar');
    if (tipoDestino === 'ubicacion' && !ubicacionNueva) throw fail(400, 'Indique la nueva cajonera o ubicación de destino');
    if ((tipoDestino === 'unidad' || tipoDestino === 'cuartel') && !unidadDestinoId) throw fail(400, 'Seleccione la unidad o vehículo de destino');

    const uDest = unidadDestinoId
      ? await db.get('SELECT u.*, c.nombre AS cuartel FROM unidades u LEFT JOIN cuarteles c ON c.id = u.cuartel_id WHERE u.id = ?', unidadDestinoId)
      : null;
    if ((tipoDestino === 'unidad' || tipoDestino === 'cuartel') && !uDest) throw fail(404, 'Unidad de destino no encontrada');
    const cidTras = scopeCuartel(req.user);
    if (cidTras && uDest && Number(uDest.cuartel_id) !== cidTras) {
      throw fail(403, 'Acceso restringido: solo puedes trasladar ítems dentro de tu cuartel asignado.');
    }

    for (const id of ids) {
      await assertNoEnRevision(req.user, 'inventario', id);
      if (cidTras) {
        const cur = await db.get('SELECT u.cuartel_id FROM inventario inv JOIN unidades u ON u.id = inv.unidad_id WHERE inv.id = ?', id);
        if (!cur || Number(cur.cuartel_id) !== cidTras) {
          throw fail(403, 'Acceso restringido: no puedes trasladar ítems de otro cuartel.');
        }
      }
    }

    const out = await tx(async () => {
      const traslados = [];
      const unidadesAfectadas = new Set();
      const cuartelesAfectados = new Set();
      let cambioUnidad = false;
      let cambioCuartel = false;

      for (const id of ids) {
        const cur = await db.get(`SELECT inv.*, i.nombre AS implemento, u.nombre AS unidad, u.cuartel_id, c.nombre AS cuartel
          FROM inventario inv
          JOIN implementos i ON i.id = inv.implemento_id
          JOIN unidades u ON u.id = inv.unidad_id
          LEFT JOIN cuarteles c ON c.id = u.cuartel_id
          WHERE inv.id = ?`, id);
        if (!cur) continue;
        unidadesAfectadas.add(cur.unidad_id);
        if (cur.cuartel_id) cuartelesAfectados.add(cur.cuartel_id);

        if (tipoDestino === 'ubicacion') {
          await db.run('UPDATE inventario SET ubicacion = ? WHERE id = ?', ubicacionNueva, id);
          traslados.push({
            inventario_id: id,
            implemento: cur.implemento,
            cantidad_actual: cur.cantidad_actual,
            origen: `${cur.unidad}${cur.ubicacion ? ' · ' + cur.ubicacion : ' · Sin cajonera'}`,
            destino: `${cur.unidad} · ${ubicacionNueva}`,
          });
        } else {
          const nextUb = ubicacionNueva !== undefined ? ubicacionNueva : cur.ubicacion;
          await db.run('UPDATE inventario SET unidad_id = ?, ubicacion = ? WHERE id = ?', uDest.id, nextUb, id);
          if (cur.unidad_id !== uDest.id) cambioUnidad = true;
          if ((cur.cuartel_id ?? null) !== (uDest.cuartel_id ?? null)) cambioCuartel = true;
          traslados.push({
            inventario_id: id,
            implemento: cur.implemento,
            cantidad_actual: cur.cantidad_actual,
            origen: `${cur.cuartel ? cur.cuartel + ' · ' : ''}${cur.unidad}${cur.ubicacion ? ' · ' + cur.ubicacion : ''}`,
            destino: `${uDest.cuartel ? uDest.cuartel + ' · ' : ''}${uDest.nombre}${nextUb ? ' · ' + nextUb : ''}`,
          });
        }
      }

      if (!traslados.length) throw fail(404, 'No se encontraron ítems válidos para trasladar');

      const destinoLabel = tipoDestino === 'ubicacion'
        ? `cajonera "${ubicacionNueva}"`
        : `${uDest.nombre}${uDest.cuartel ? ` (${uDest.cuartel})` : ''}${ubicacionNueva ? ` · ${ubicacionNueva}` : ''}`;

      const titulo = cambioCuartel
        ? `Traslado masivo entre cuarteles (${traslados.length} ítem(s) → ${uDest.nombre})`
        : cambioUnidad
          ? `Traslado masivo de unidad (${traslados.length} ítem(s) → ${uDest.nombre})`
          : `Cambio masivo de ubicación (${traslados.length} ítem(s) → ${ubicacionNueva})`;

      const resumen = [
        `${traslados.length} ítem(s) movidos a ${destinoLabel}`,
        motivo ? `Motivo: ${motivo}` : null,
      ].filter(Boolean).join(' · ');

      const revision_id = await escalarRevision({
        tipo: 'traslado_inventario',
        prioridad: cambioCuartel || cambioUnidad ? 'alta' : 'media',
        unidad_id: uDest?.id ?? null,
        referencia_modulo: 'inventario',
        titulo,
        resumen,
        detalle: {
          tipo_destino: tipoDestino,
          cambio_unidad: cambioUnidad,
          cambio_cuartel: cambioCuartel,
          destino: destinoLabel,
          motivo,
          traslados,
        },
      }, req.user);

      if (uDest?.id) unidadesAfectadas.add(uDest.id);
      if (uDest?.cuartel_id) cuartelesAfectados.add(uDest.cuartel_id);
      const autor = `${req.user.nombre || req.user.username} (${req.user.rol || 'Sin rol'})`;
      const notificados = await notificarPostura({
        unidadIds: [...unidadesAfectadas],
        cuartelIds: [...cuartelesAfectados],
        revision_id,
        titulo,
        mensaje: `${autor} movió ${traslados.length} ítem(s) hacia ${destinoLabel}.${motivo ? ` Motivo: ${motivo}` : ''}`,
        estado_nuevo: cambioUnidad || cambioCuartel ? 'observado' : 'en_revision',
        excludeUserId: req.user.id,
        incluirSupervisores: cambioUnidad || cambioCuartel,
      });

      return { ok: true, movidos: traslados.length, cambio_unidad: cambioUnidad, cambio_cuartel: cambioCuartel, notificados, revision_id };
    });

    await audit(req.user, 'traslado_masivo', 'inventario', null, { ...out, tipo_destino: tipoDestino, unidad_id: unidadDestinoId, ubicacion: ubicacionNueva, motivo });
    res.json(out);
  }));

  // ---------- Configuración de celdas / campos dinámicos de inventario ----------
  const AMBITOS_VALIDOS = ['inventario', 'implementos'];
  const TIPOS_CAMPO = ['text', 'number', 'date', 'select', 'checkbox'];
  api.get('/campos/:ambito', wrap(async (req, res) => {
    const { ambito } = req.params;
    if (!AMBITOS_VALIDOS.includes(ambito)) throw fail(404, 'Ámbito no válido');
    if (!req.user?.permisos?.[ambito]?.leer) throw fail(403, `Sin permiso para leer en ${ambito}`);
    res.json(await db.all('SELECT * FROM inventario_campos WHERE ambito = ? ORDER BY orden ASC, id ASC', ambito));
  }));

  api.put('/campos/:ambito', wrap(async (req, res) => {
    const { ambito } = req.params;
    if (!AMBITOS_VALIDOS.includes(ambito)) throw fail(404, 'Ámbito no válido');
    if (!req.user?.permisos?.[ambito]?.modificar) throw fail(403, `Sin permiso para modificar en ${ambito}`);
    if (ambito === 'implementos') assertGlobalAccess(req.user);
    const list = Array.isArray(req.body?.campos) ? req.body.campos : null;
    if (!list) throw fail(400, 'Se requiere el arreglo campos');
    const existentes = await db.all('SELECT * FROM inventario_campos WHERE ambito = ?', ambito);
    const sysKeys = new Set((DEFAULT_CAMPOS[ambito] || []).map(([k]) => k));
    const usedKeys = new Set(sysKeys);

    const saved = await tx(async () => {
      const keepCustomKeys = new Set();

      for (let idx = 0; idx < list.length; idx++) {
        const c = list[idx];
        const etiqueta = String(c.etiqueta || '').trim();
        if (!etiqueta) throw fail(400, 'Todas las celdas deben tener un nombre');
        const visible = c.visible ? 1 : 0;
        const tipo = TIPOS_CAMPO.includes(c.tipo) ? c.tipo : 'text';
        const opciones = tipo === 'select' ? String(c.opciones || '').trim() || null : null;

        if (c.clave && sysKeys.has(c.clave)) {
          const orig = existentes.find((x) => x.clave === c.clave);
          await db.run(
            'UPDATE inventario_campos SET etiqueta = ?, tipo = ?, opciones = ?, visible = ?, orden = ? WHERE ambito = ? AND clave = ?',
            etiqueta, orig?.tipo || tipo, null, visible, idx, ambito, c.clave,
          );
        } else if (c.clave && existentes.some((x) => x.clave === c.clave && !x.sistema)) {
          keepCustomKeys.add(c.clave);
          usedKeys.add(c.clave);
          await db.run(
            'UPDATE inventario_campos SET etiqueta = ?, tipo = ?, opciones = ?, visible = ?, orden = ? WHERE ambito = ? AND clave = ?',
            etiqueta, tipo, opciones, visible, idx, ambito, c.clave,
          );
        } else {
          const base = `custom_${slugCampo(etiqueta)}`;
          let clave = base;
          let n = 2;
          while (usedKeys.has(clave)) { clave = `${base}_${n++}`; }
          usedKeys.add(clave);
          keepCustomKeys.add(clave);
          await db.run(
            'INSERT INTO inventario_campos (ambito, clave, etiqueta, tipo, opciones, visible, orden, sistema) VALUES (?,?,?,?,?,?,?,0)',
            ambito, clave, etiqueta, tipo, opciones, visible, idx,
          );
        }
      }

      // Eliminar celdas personalizadas removidas por el usuario
      for (const ex of existentes) {
        if (!ex.sistema && !keepCustomKeys.has(ex.clave)) {
          await db.run('DELETE FROM inventario_campos WHERE id = ?', ex.id);
        }
      }
      return await db.all('SELECT * FROM inventario_campos WHERE ambito = ? ORDER BY orden ASC, id ASC', ambito);
    });
    await audit(req.user, 'modificar', ambito, null, { accion_detalle: 'configurar_celdas', total: saved.length });
    res.json(saved);
  }));

  api.post('/campos/:ambito/restablecer', wrap(async (req, res) => {
    const { ambito } = req.params;
    if (!AMBITOS_VALIDOS.includes(ambito)) throw fail(404, 'Ámbito no válido');
    if (!req.user?.permisos?.[ambito]?.modificar) throw fail(403, `Sin permiso para modificar en ${ambito}`);
    if (ambito === 'implementos') assertGlobalAccess(req.user);
    await tx(async () => {
      const defaults = DEFAULT_CAMPOS[ambito] || [];
      for (let idx = 0; idx < defaults.length; idx++) {
        const [clave, etiqueta, , visible] = defaults[idx];
        await db.run(
          'UPDATE inventario_campos SET etiqueta = ?, visible = ?, orden = ? WHERE ambito = ? AND clave = ?',
          etiqueta, visible, idx, ambito, clave,
        );
      }
    });
    res.json(await db.all('SELECT * FROM inventario_campos WHERE ambito = ? ORDER BY orden ASC, id ASC', ambito));
  }));

  // ---------- Ficha consolidada de personal ----------
  api.get('/personal/:id/ficha', can('personal', 'leer'), wrap(async (req, res) => {
    await assertPersonalInScope(req.user, req.params.id);
    const persona = await db.get(`${RESOURCES.personal.list} WHERE p.id = ?`, req.params.id);
    if (!persona) throw fail(404, 'Personal no encontrado');
    const canRead = (m) => !!req.user?.permisos?.[m]?.leer;
    const vestimenta = canRead('vestimenta')
      ? await db.all(`${RESOURCES.vestimenta.list} WHERE v.personal_id = ? ORDER BY COALESCE(v.fecha_entrega, '') DESC, v.id DESC`, persona.id)
      : null;
    const dotaciones = canRead('dotaciones')
      ? (await db.all(`${RESOURCES.dotaciones.list} WHERE d.personal_id = ? ORDER BY COALESCE(d.turno, '~'), d.id DESC`, persona.id))
        .map((r) => sanitizeDotacionRow(r, req.user))
      : null;
    res.json({ persona, vestimenta, dotaciones });
  }));

  // ---------- Ficha consolidada de unidad ----------
  api.get('/unidades/:id/ficha', can('unidades', 'leer'), wrap(async (req, res) => {
    await assertUnidadInScope(req.user, req.params.id);
    const unidad = await db.get(`${RESOURCES.unidades.list} WHERE u.id = ?`, req.params.id);
    if (!unidad) throw fail(404, 'Unidad no encontrada');
    const canRead = (m) => !!req.user?.permisos?.[m]?.leer;
    const inventario = canRead('inventario')
      ? (await db.all(`${RESOURCES.inventario.list} WHERE inv.unidad_id = ? ORDER BY i.categoria, i.nombre`, unidad.id)).map(parseExtrasRow)
      : null;
    const dotaciones = canRead('dotaciones')
      ? (await db.all(`${RESOURCES.dotaciones.list} WHERE d.unidad_id = ? ORDER BY d.turno, p.apellido, p.nombre`, unidad.id))
        .map((r) => sanitizeDotacionRow(r, req.user))
      : null;
    const fallas = canRead('fallas')
      ? await db.all(`${FALLAS_SQL} WHERE f.unidad_id = ?
          ORDER BY CASE f.estado WHEN 'abierta' THEN 0 WHEN 'en_reparacion' THEN 1 ELSE 2 END,
          CASE f.severidad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END, f.fecha DESC`, unidad.id)
      : null;
    const chequeos = canRead('chequeos')
      ? await db.all(`SELECT c.*, u.nombre AS unidad, us.nombre AS responsable,
            (SELECT CAST(COUNT(*) AS INTEGER) FROM chequeo_detalle d WHERE d.chequeo_id = c.id AND d.estado != 'ok') AS observaciones_count
          FROM chequeos c JOIN unidades u ON u.id = c.unidad_id LEFT JOIN usuarios us ON us.id = c.usuario_id
          WHERE c.unidad_id = ? ORDER BY c.fecha DESC LIMIT 30`, unidad.id)
      : null;
    res.json({ unidad, inventario, dotaciones, fallas, chequeos });
  }));

  // ---------- Roles y permisos ----------
  api.get('/modulos', (req, res) => res.json(MODULOS));
  api.get('/ramas', (req, res) => res.json(RAMAS));
  const sanitizeRamas = (ramas, esSistema = false) => {
    const clean = Array.isArray(ramas) ? [...new Set(ramas.filter((x) => ALL_RAMAS.includes(x)))] : [...ALL_RAMAS];
    if (esSistema && !clean.includes('administracion')) clean.push('administracion');
    return JSON.stringify(clean);
  };
  api.get('/roles', can('roles', 'leer'), wrap(async (req, res) => {
    const roles = await db.all('SELECT r.*, (SELECT CAST(COUNT(*) AS INTEGER) FROM usuarios u WHERE u.rol_id = r.id) AS usuarios FROM roles r ORDER BY r.id');
    const perms = await db.all('SELECT * FROM permisos');
    res.json(roles.map((r) => ({
      ...r,
      usuarios: Number(r.usuarios || 0),
      acceso_global: !!(r.sistema || r.acceso_global),
      ramas: parseRamas(r.ramas_json, !!r.sistema),
      permisos: Object.fromEntries(MODULOS.map((m) => {
        const p = perms.find((x) => x.rol_id === r.id && x.modulo === m) || {};
        return [m, { leer: !!p.leer, escribir: !!p.escribir, modificar: !!p.modificar, borrar: !!p.borrar }];
      })),
    })));
  }));
  const savePermisos = async (rolId, permisos = {}) => {
    for (const m of MODULOS) {
      const p = permisos[m] || {};
      await db.run(
        `INSERT INTO permisos (rol_id, modulo, leer, escribir, modificar, borrar) VALUES (?,?,?,?,?,?)
         ON CONFLICT(rol_id, modulo) DO UPDATE SET leer=excluded.leer, escribir=excluded.escribir, modificar=excluded.modificar, borrar=excluded.borrar`,
        rolId, m, p.leer ? 1 : 0, p.escribir ? 1 : 0, p.modificar ? 1 : 0, p.borrar ? 1 : 0,
      );
    }
  };
  api.post('/roles', can('roles', 'escribir'), wrap(async (req, res) => {
    const nombre = String(req.body.nombre || '').trim();
    if (!nombre) throw fail(400, 'Nombre requerido');
    const descripcion = req.body.descripcion != null ? String(req.body.descripcion).trim() || null : null;
    const ramasJson = req.body.ramas !== undefined ? sanitizeRamas(req.body.ramas, false) : null;
    const accesoGlobal = req.body.acceso_global !== undefined
      ? (req.body.acceso_global ? 1 : 0)
      : (isGlobalRoleName(nombre) ? 1 : 0);
    const id = await tx(async () => {
      const r = await db.run('INSERT INTO roles (nombre, descripcion, ramas_json, acceso_global) VALUES (?,?,?,?)', nombre, descripcion, ramasJson, accesoGlobal);
      await savePermisos(Number(r.lastInsertRowid), req.body.permisos);
      return Number(r.lastInsertRowid);
    });
    await audit(req.user, 'crear', 'roles', id, { nombre, descripcion, ramas: req.body.ramas, acceso_global: !!accesoGlobal });
    res.status(201).json({ id, acceso_global: !!accesoGlobal });
  }));
  api.put('/roles/:id', can('roles', 'modificar'), wrap(async (req, res) => {
    const rol = await db.get('SELECT * FROM roles WHERE id = ?', req.params.id);
    if (!rol) throw fail(404, 'No encontrado');
    const nombre = req.body.nombre !== undefined ? String(req.body.nombre).trim() : rol.nombre;
    if (!nombre) throw fail(400, 'Nombre requerido');
    const descripcion = req.body.descripcion !== undefined ? (String(req.body.descripcion).trim() || null) : rol.descripcion;
    const ramasJson = req.body.ramas !== undefined ? sanitizeRamas(req.body.ramas, !!rol.sistema) : rol.ramas_json;
    const accesoGlobal = rol.sistema
      ? 1
      : (req.body.acceso_global !== undefined ? (req.body.acceso_global ? 1 : 0) : (rol.acceso_global ? 1 : 0));
    await tx(async () => {
      await db.run('UPDATE roles SET nombre = ?, descripcion = ?, ramas_json = ?, acceso_global = ? WHERE id = ?', nombre, descripcion, ramasJson, accesoGlobal, rol.id);
      if (req.body.permisos) {
        // Protección: el rol administrador del sistema no puede perder la gestión de roles
        if (rol.sistema) req.body.permisos.roles = { leer: true, escribir: true, modificar: true, borrar: true };
        await savePermisos(rol.id, req.body.permisos);
      }
    });
    await audit(req.user, 'modificar', 'roles', rol.id, { nombre, descripcion, ramas: req.body.ramas, acceso_global: !!accesoGlobal, permisos_actualizados: !!req.body.permisos });
    res.json({ ok: true, nombre, descripcion, acceso_global: !!accesoGlobal, ramas: parseRamas(ramasJson, !!rol.sistema) });
  }));
  api.delete('/roles/:id', can('roles', 'borrar'), wrap(async (req, res) => {
    const rol = await db.get('SELECT * FROM roles WHERE id = ?', req.params.id);
    if (!rol) throw fail(404, 'No encontrado');
    if (rol.sistema) throw fail(400, 'El rol de sistema no se puede eliminar');
    const used = Number((await db.get('SELECT COUNT(*) AS n FROM usuarios WHERE rol_id = ?', rol.id))?.n || 0);
    if (used) throw fail(400, 'Hay usuarios con este rol');
    await db.run('DELETE FROM roles WHERE id = ?', rol.id);
    await audit(req.user, 'borrar', 'roles', rol.id);
    res.json({ ok: true });
  }));

  // ---------- Usuarios ----------
  api.get('/usuarios', can('usuarios', 'leer'), wrap(async (req, res) => {
    const rows = await db.all(`SELECT u.id, u.username, u.nombre, u.rol_id, u.personal_id, u.cuartel_id, u.activo, u.ultimo_acceso,
      r.nombre AS rol, r.sistema AS rol_sistema, r.acceso_global AS rol_acceso_global, c.nombre AS cuartel
      FROM usuarios u
      LEFT JOIN roles r ON r.id = u.rol_id
      LEFT JOIN cuarteles c ON c.id = u.cuartel_id
      ORDER BY u.username`);
    res.json(rows.map((u) => ({ ...u, acceso_global: !!(u.rol_sistema || u.rol_acceso_global) })));
  }));
  api.post('/usuarios', can('usuarios', 'escribir'), wrap(async (req, res) => {
    const { username, password, nombre, rol_id, personal_id, cuartel_id, activo = 1 } = req.body;
    if (!username) throw fail(400, 'Usuario requerido');
    const pwErr = validatePasswordStrength(password);
    if (pwErr) throw fail(400, pwErr);
    const r = await db.run(
      'INSERT INTO usuarios (username, password_hash, nombre, rol_id, personal_id, cuartel_id, activo) VALUES (?,?,?,?,?,?,?)',
      String(username).trim(), bcrypt.hashSync(password, 10), nombre ?? null, rol_id || null, personal_id || null, cuartel_id || null, activo ? 1 : 0,
    );
    await audit(req.user, 'crear', 'usuarios', Number(r.lastInsertRowid), { username, rol_id, cuartel_id: cuartel_id || null });
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  }));
  api.put('/usuarios/:id', can('usuarios', 'modificar'), wrap(async (req, res) => {
    const u = await db.get('SELECT * FROM usuarios WHERE id = ?', req.params.id);
    if (!u) throw fail(404, 'No encontrado');
    const b = req.body;
    const nextUsername = b.username !== undefined ? String(b.username).trim() : u.username;
    if (!nextUsername) throw fail(400, 'El nombre de usuario no puede quedar vacío');
    const nextRolId = b.rol_id !== undefined ? (b.rol_id || null) : u.rol_id;
    const personalId = b.personal_id === undefined ? u.personal_id : (b.personal_id || null);
    const cuartelId = b.cuartel_id === undefined ? u.cuartel_id : (b.cuartel_id || null);
    const activo = (b.activo ?? u.activo) ? 1 : 0;
    if (u.id === req.user.id && !activo) {
      throw fail(400, 'No puedes desactivar tu propio usuario');
    }
    if (b.password) {
      const pwErr = validatePasswordStrength(b.password);
      if (pwErr) throw fail(400, pwErr);
    }
    const curRol = u.rol_id ? await db.get('SELECT sistema FROM roles WHERE id = ?', u.rol_id) : null;
    const nextRol = nextRolId ? await db.get('SELECT sistema FROM roles WHERE id = ?', nextRolId) : null;
    if (u.activo && curRol?.sistema && (!activo || !nextRol?.sistema)) {
      const otherAdmins = Number((await db.get(
        'SELECT COUNT(*) AS n FROM usuarios u JOIN roles r ON r.id = u.rol_id WHERE r.sistema = 1 AND u.activo = 1 AND u.id != ?',
        u.id,
      ))?.n || 0);
      if (otherAdmins === 0) {
        throw fail(400, 'Debe quedar al menos un usuario administrador activo en el sistema');
      }
    }
    await db.run(
      'UPDATE usuarios SET username=?, nombre=?, rol_id=?, personal_id=?, cuartel_id=?, activo=?, intentos_fallidos=0, bloqueado_hasta=NULL WHERE id=?',
      nextUsername, b.nombre ?? u.nombre, nextRolId, personalId, cuartelId, activo, u.id,
    );
    if (!activo) await revokeUserSessions(u.id);
    if (b.password) {
      await db.run('UPDATE usuarios SET password_hash=? WHERE id=?', bcrypt.hashSync(b.password, 10), u.id);
      await revokeUserSessions(u.id, u.id === req.user.id ? req.sessionJti : null);
    }
    await audit(req.user, 'modificar', 'usuarios', u.id, { ...b, username: nextUsername, password: b.password ? '***' : undefined });
    res.json({ ok: true });
  }));
  api.delete('/usuarios/:id', can('usuarios', 'borrar'), wrap(async (req, res) => {
    if (Number(req.params.id) === req.user.id) throw fail(400, 'No puedes eliminar tu propio usuario');
    const target = await db.get('SELECT u.id, u.activo, r.sistema AS rol_sistema FROM usuarios u LEFT JOIN roles r ON r.id = u.rol_id WHERE u.id = ?', req.params.id);
    if (!target) throw fail(404, 'No encontrado');
    if (target.activo && target.rol_sistema) {
      const otherAdmins = Number((await db.get(
        'SELECT COUNT(*) AS n FROM usuarios u JOIN roles r ON r.id = u.rol_id WHERE r.sistema = 1 AND u.activo = 1 AND u.id != ?',
        target.id,
      ))?.n || 0);
      if (otherAdmins === 0) throw fail(400, 'Debe quedar al menos un usuario administrador activo en el sistema');
    }
    await db.run('DELETE FROM usuarios WHERE id = ?', target.id);
    await audit(req.user, 'borrar', 'usuarios', Number(target.id));
    res.json({ ok: true });
  }));

  // ---------- Chequeos y cuadraturas ----------
  api.get('/chequeos', can('chequeos', 'leer'), wrap(async (req, res) => {
    const where = []; const p = [];
    if (req.query.unidad_id) { where.push('c.unidad_id = ?'); p.push(req.query.unidad_id); }
    if (req.query.tipo) { where.push('c.tipo = ?'); p.push(req.query.tipo); }
    if (req.query.resultado) { where.push('c.resultado = ?'); p.push(req.query.resultado); }
    if (scopeCuartel(req.user)) { where.push('u.cuartel_id = ?'); p.push(scopeCuartel(req.user)); }
    res.json(await db.all(`SELECT c.*, u.nombre AS unidad, us.nombre AS responsable,
        (SELECT CAST(COUNT(*) AS INTEGER) FROM chequeo_detalle d WHERE d.chequeo_id = c.id AND d.estado != 'ok') AS observaciones_count
      FROM chequeos c JOIN unidades u ON u.id = c.unidad_id LEFT JOIN usuarios us ON us.id = c.usuario_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.fecha DESC`, ...p));
  }));
  api.get('/chequeos/:id', can('chequeos', 'leer'), wrap(async (req, res) => {
    const c = await getChequeo(req.params.id);
    if (!c) throw fail(404, 'No encontrado');
    await assertUnidadInScope(req.user, c.unidad_id);
    res.json(c);
  }));
  /**
   * Body: { unidad_id, tipo: 'chequeo'|'cuadratura', observaciones, actualizar_inventario,
   *         detalles: [{ inventario_id, cantidad_contada, estado: 'ok'|'faltante'|'danado'|'regular', observacion }] }
   * Genera fallas automáticamente para ítems dañados o faltantes.
   */
  api.post('/chequeos', can('chequeos', 'escribir'), wrap(async (req, res) => {
    const { unidad_id, tipo = 'chequeo', observaciones, detalles = [] } = req.body;
    const actualizar = req.body.actualizar_inventario ?? tipo === 'cuadratura';
    const actualizarUbicacion = req.body.actualizar_ubicaciones ?? true;
    if (!unidad_id) throw fail(400, 'Unidad requerida');
    await assertUnidadInScope(req.user, unidad_id);
    const result = await tx(async () => {
      const ch = await db.run(
        'INSERT INTO chequeos (unidad_id, usuario_id, fecha, tipo, observaciones) VALUES (?,?,?,?,?)',
        unidad_id, req.user.id, nowLocal(), tipo, observaciones ?? null,
      );
      const chequeoId = Number(ch.lastInsertRowid);
      const fallasCreadas = [];
      const cambiosUbicacion = [];
      let conObs = false;
      for (const d of detalles) {
        const inv = await db.get(`SELECT inv.*, i.nombre, i.categoria FROM inventario inv JOIN implementos i ON i.id = inv.implemento_id
          WHERE inv.id = ? AND inv.unidad_id = ?`, d.inventario_id, unidad_id);
        if (!inv) continue;
        let contada = inv.cantidad_actual;
        if (d.cantidad_contada != null && d.cantidad_contada !== '') {
          contada = Number(d.cantidad_contada);
          if (!Number.isFinite(contada) || !Number.isInteger(contada) || contada < 0) {
            throw fail(400, `Cantidad contada inválida para "${inv.nombre}" (debe ser un entero mayor o igual a 0)`);
          }
        }
        let estado = d.estado || 'ok';
        if (estado === 'ok' && contada < inv.cantidad_esperada) estado = 'faltante';
        if (estado !== 'ok') conObs = true;
        const ubAnt = inv.ubicacion ?? null;
        const ubNueva = d.ubicacion !== undefined ? (String(d.ubicacion ?? '').trim() || null) : ubAnt;
        const cambioUb = ubNueva !== ubAnt;
        if (cambioUb) cambiosUbicacion.push({ implemento: inv.nombre, antes: ubAnt || 'Sin asignar', despues: ubNueva || 'Sin asignar' });

        await db.run(
          `INSERT INTO chequeo_detalle (chequeo_id, inventario_id, implemento, cantidad_esperada, cantidad_contada, estado, observacion, ubicacion_anterior, ubicacion_nueva)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          chequeoId, inv.id, inv.nombre, inv.cantidad_esperada, contada, estado, d.observacion ?? null, ubAnt, ubNueva,
        );
        if (actualizar) {
          const nuevoEstado = estado === 'ok' ? 'bueno' : estado;
          await db.run(
            'UPDATE inventario SET cantidad_actual = ?, estado = ?, ubicacion = ? WHERE id = ?',
            contada, nuevoEstado, actualizarUbicacion ? ubNueva : ubAnt, inv.id,
          );
        } else if (actualizarUbicacion && cambioUb) {
          await db.run('UPDATE inventario SET ubicacion = ? WHERE id = ?', ubNueva, inv.id);
        }
        if (estado === 'danado' || estado === 'faltante') {
          const falta = inv.cantidad_esperada - contada;
          const categoria = estado === 'faltante' ? 'faltante' : inv.categoria;
          const severidad = inv.categoria === 'epp' || inv.categoria === 'medico' || (estado === 'danado' && inv.categoria === 'comunicaciones')
            ? 'alta' : 'media';
          fallasCreadas.push(await crearFalla({
            unidad_id, inventario_id: inv.id, chequeo_id: chequeoId, categoria, severidad,
            titulo: estado === 'faltante' ? `Faltante: ${inv.nombre} (${falta > 0 ? falta : '?'} un.)` : `Dañado: ${inv.nombre}`,
            descripcion: d.observacion || `Detectado en ${tipo} #${chequeoId}`,
          }, req.user.id));
        }
      }
      const resultado = conObs ? 'con_observaciones' : 'conforme';
      await db.run('UPDATE chequeos SET resultado = ? WHERE id = ?', resultado, chequeoId);
      const detallesCh = await db.all('SELECT implemento, cantidad_esperada, cantidad_contada, estado, observacion, ubicacion_anterior, ubicacion_nueva FROM chequeo_detalle WHERE chequeo_id = ?', chequeoId);
      const novedades = detallesCh.filter((x) => x.estado !== 'ok' || x.cantidad_contada !== x.cantidad_esperada);
      const fallasInfo = fallasCreadas.length
        ? await db.all('SELECT id, titulo, severidad, medida_sugerida FROM fallas WHERE chequeo_id = ?', chequeoId)
        : [];
      const uNom = (await db.get('SELECT nombre FROM unidades WHERE id = ?', unidad_id))?.nombre || `Unidad #${unidad_id}`;
      const revision_id = await escalarRevision({
        tipo: tipo === 'cuadratura' ? 'cuadratura' : 'chequeo',
        prioridad: conObs ? (fallasInfo.some((x) => x.severidad === 'alta' || x.severidad === 'critica') ? 'alta' : 'media') : (tipo === 'cuadratura' || cambiosUbicacion.length ? 'media' : 'baja'),
        unidad_id: Number(unidad_id),
        referencia_modulo: 'chequeos',
        referencia_id: chequeoId,
        titulo: `${tipo === 'cuadratura' ? 'Cuadratura de inventario' : 'Chequeo de postura'} #${chequeoId} · ${uNom}`,
        resumen: [
          `${detallesCh.length} ítem(s) revisados`,
          `${novedades.length} novedad(es)`,
          `${fallasCreadas.length} falla(s)/faltante(s)`,
          cambiosUbicacion.length ? `${cambiosUbicacion.length} cambio(s) de cajonera` : null,
          observaciones ? `Obs: ${observaciones}` : null,
        ].filter(Boolean).join(' · '),
        detalle: {
          chequeo_id: chequeoId,
          tipo,
          resultado,
          observaciones: observaciones ?? null,
          total_items: detallesCh.length,
          novedades,
          cambios_ubicacion: cambiosUbicacion,
          fallas_generadas: fallasInfo,
        },
      }, req.user);
      if (cambiosUbicacion.length) {
        const autor = req.user.nombre || req.user.username;
        const resumenUb = cambiosUbicacion.slice(0, 4).map((x) => `${x.implemento} → ${x.despues}`).join(', ')
          + (cambiosUbicacion.length > 4 ? ` (+${cambiosUbicacion.length - 4} más)` : '');
        await notificarPostura({
          unidadIds: [unidad_id],
          revision_id,
          titulo: `Cajoneras actualizadas en ${uNom} (${cambiosUbicacion.length})`,
          mensaje: `${autor} actualizó ubicación en ${uNom}: ${resumenUb}.`,
          estado_nuevo: 'en_revision',
          excludeUserId: req.user.id,
        });
      }
      return { id: chequeoId, resultado, fallas: fallasCreadas, cambios_ubicacion: cambiosUbicacion.length, revision_id };
    });
    await audit(req.user, 'crear', 'chequeos', result.id, { tipo, unidad_id, fallas: result.fallas.length, cambios_ubicacion: result.cambios_ubicacion, revision_id: result.revision_id });
    res.status(201).json(result);
  }));
  api.delete('/chequeos/:id', can('chequeos', 'borrar'), wrap(async (req, res) => {
    if (scopeCuartel(req.user)) {
      const ch = await db.get('SELECT unidad_id FROM chequeos WHERE id = ?', req.params.id);
      if (!ch) throw fail(404, 'No encontrado');
      await assertUnidadInScope(req.user, ch.unidad_id);
    }
    await db.run('DELETE FROM chequeos WHERE id = ?', req.params.id);
    await audit(req.user, 'borrar', 'chequeos', Number(req.params.id));
    res.json({ ok: true });
  }));

  // ---------- Fallas ----------
  api.get('/fallas', can('fallas', 'leer'), wrap(async (req, res) => {
    const where = []; const p = [];
    if (req.query.estado === 'activas') where.push("f.estado != 'cerrada'");
    else if (req.query.estado) { where.push('f.estado = ?'); p.push(req.query.estado); }
    if (req.query.unidad_id) { where.push('f.unidad_id = ?'); p.push(req.query.unidad_id); }
    if (req.query.severidad) { where.push('f.severidad = ?'); p.push(req.query.severidad); }
    if (req.query.categoria) { where.push('f.categoria = ?'); p.push(req.query.categoria); }
    if (scopeCuartel(req.user)) { where.push('u.cuartel_id = ?'); p.push(scopeCuartel(req.user)); }
    res.json(await db.all(`${FALLAS_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY CASE f.estado WHEN 'abierta' THEN 0 WHEN 'en_reparacion' THEN 1 ELSE 2 END,
      CASE f.severidad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END, f.fecha DESC`, ...p));
  }));
  api.get('/fallas/sugerencia', can('fallas', 'leer'), wrap(async (req, res) => {
    res.json(await sugerirMedida(req.query.categoria, req.query.severidad));
  }));
  api.get('/fallas/:id', can('fallas', 'leer'), wrap(async (req, res) => {
    const f = await db.get(`${FALLAS_SQL} WHERE f.id = ?`, req.params.id);
    if (!f) throw fail(404, 'No encontrado');
    await assertUnidadInScope(req.user, f.unidad_id);
    res.json(f);
  }));
  api.post('/fallas', can('fallas', 'escribir'), wrap(async (req, res) => {
    if (!req.body.unidad_id || !req.body.titulo) throw fail(400, 'Unidad y título requeridos');
    await assertUnidadInScope(req.user, req.body.unidad_id);
    const out = await tx(async () => {
      const id = await crearFalla(req.body, req.user.id);
      const f = await db.get(`${FALLAS_SQL} WHERE f.id = ?`, id);
      const revision_id = await escalarRevision({
        tipo: f.categoria === 'faltante' ? 'faltante' : 'falla',
        prioridad: f.severidad || 'media',
        unidad_id: f.unidad_id,
        referencia_modulo: 'fallas',
        referencia_id: id,
        titulo: `${f.categoria === 'faltante' ? 'Faltante' : 'Falla'}: ${f.titulo}`,
        resumen: `${f.unidad}${f.implemento ? ` · ${f.implemento}` : ''} · Severidad ${f.severidad}. Medida: ${f.medida_sugerida}`,
        detalle: {
          falla_id: id,
          unidad: f.unidad,
          estado_unidad: f.estado_unidad,
          implemento: f.implemento,
          categoria: f.categoria,
          severidad: f.severidad,
          descripcion: f.descripcion,
          medida_sugerida: f.medida_sugerida,
        },
      }, req.user);
      return { id, medida_sugerida: f.medida_sugerida, revision_id };
    });
    await audit(req.user, 'crear', 'fallas', out.id, { ...req.body, revision_id: out.revision_id });
    res.status(201).json(out);
  }));
  api.put('/fallas/:id', can('fallas', 'modificar'), wrap(async (req, res) => {
    await assertNoEnRevision(req.user, 'fallas', req.params.id);
    const f = await db.get('SELECT * FROM fallas WHERE id = ?', req.params.id);
    if (!f) throw fail(404, 'No encontrado');
    await assertUnidadInScope(req.user, f.unidad_id);
    const data = pick(req.body, ['categoria', 'severidad', 'titulo', 'descripcion', 'medida_sugerida', 'estado', 'resolucion']);
    if (data.estado === 'cerrada' && f.estado !== 'cerrada') data.fecha_cierre = nowLocal();
    if (data.estado && data.estado !== 'cerrada') data.fecha_cierre = null;
    const keys = Object.keys(data);
    await tx(async () => {
      if (keys.length) await db.run(`UPDATE fallas SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...Object.values(data), f.id);
      await recalcularEstadoUnidad(f.unidad_id);
    });
    await audit(req.user, 'modificar', 'fallas', f.id, data);
    res.json({ ok: true });
  }));
  api.delete('/fallas/:id', can('fallas', 'borrar'), wrap(async (req, res) => {
    await assertNoEnRevision(req.user, 'fallas', req.params.id);
    const f = await db.get('SELECT * FROM fallas WHERE id = ?', req.params.id);
    if (!f) throw fail(404, 'No encontrado');
    await assertUnidadInScope(req.user, f.unidad_id);
    await tx(async () => {
      await db.run('DELETE FROM fallas WHERE id = ?', f.id);
      await recalcularEstadoUnidad(f.unidad_id);
    });
    await audit(req.user, 'borrar', 'fallas', f.id);
    res.json({ ok: true });
  }));

  // ---------- Revisiones / Escalamientos a Supervisor ----------
  const REV_ORDER = `ORDER BY CASE rv.estado WHEN 'pendiente' THEN 0 WHEN 'en_revision' THEN 1 WHEN 'observado' THEN 2 ELSE 3 END,
    CASE rv.prioridad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END, rv.fecha DESC, rv.id DESC`;

  api.get('/revisiones/resumen', wrap(async (req, res) => {
    if (!esSupervisor(req.user)) {
      const en_revision = Number((await db.get("SELECT COUNT(*) AS n FROM revisiones WHERE reportado_por = ? AND estado = 'en_revision'", req.user.id))?.n || 0);
      return res.json({ pendiente: 0, en_revision, observado: 0, revisado: 0, activas: en_revision, solo_lectura: true });
    }
    const cnt = async (sql) => Number((await db.get(sql))?.n || 0);
    const pendiente = await cnt("SELECT COUNT(*) AS n FROM revisiones WHERE estado = 'pendiente'");
    const en_revision = await cnt("SELECT COUNT(*) AS n FROM revisiones WHERE estado = 'en_revision'");
    const observado = await cnt("SELECT COUNT(*) AS n FROM revisiones WHERE estado = 'observado'");
    const revisado = await cnt("SELECT COUNT(*) AS n FROM revisiones WHERE estado = 'revisado'");
    res.json({ pendiente, en_revision, observado, revisado, activas: pendiente + en_revision, solo_lectura: false });
  }));

  // Roles operativos (Líder de Postura / Brigadista): solo lectura de sus propios ítems actualmente "en_revision"
  api.get('/revisiones/mias', wrap(async (req, res) => {
    const rows = await db.all(`${REV_SQL} WHERE rv.reportado_por = ? AND rv.estado = 'en_revision' ${REV_ORDER} LIMIT 100`, req.user.id);
    res.json(rows.map(hydrateRevision));
  }));

  api.get('/revisiones', can('revisiones', 'leer'), wrap(async (req, res) => {
    // Si el rol tiene leer pero NO modificar (rol operativo), solo puede ver sus propios ítems en revisión
    if (!esSupervisor(req.user)) {
      const rows = await db.all(`${REV_SQL} WHERE rv.reportado_por = ? AND rv.estado = 'en_revision' ${REV_ORDER} LIMIT 100`, req.user.id);
      return res.json(rows.map(hydrateRevision));
    }
    const where = []; const p = [];
    if (req.query.estado === 'pendientes') where.push("rv.estado IN ('pendiente','en_revision')");
    else if (req.query.estado) { where.push('rv.estado = ?'); p.push(req.query.estado); }
    if (req.query.tipo) { where.push('rv.tipo = ?'); p.push(req.query.tipo); }
    if (req.query.prioridad) { where.push('rv.prioridad = ?'); p.push(req.query.prioridad); }
    if (req.query.unidad_id) { where.push('rv.unidad_id = ?'); p.push(req.query.unidad_id); }
    if (req.query.rol) { where.push('LOWER(COALESCE(rv.reportado_rol,\'\')) LIKE LOWER(?)'); p.push(`%${req.query.rol}%`); }
    if (req.query.q) {
      const like = `%${req.query.q}%`;
      where.push("(LOWER(COALESCE(rv.titulo,'')) LIKE LOWER(?) OR LOWER(COALESCE(rv.resumen,'')) LIKE LOWER(?) OR LOWER(COALESCE(rv.reportado_nombre,'')) LIKE LOWER(?) OR LOWER(COALESCE(rv.reportado_rol,'')) LIKE LOWER(?))");
      p.push(like, like, like, like);
    }
    const rows = await db.all(`${REV_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ${REV_ORDER} LIMIT 300`, ...p);
    res.json(rows.map(hydrateRevision));
  }));

  api.get('/revisiones/:id', wrap(async (req, res) => {
    const row = await db.get(`${REV_SQL} WHERE rv.id = ?`, req.params.id);
    if (!row) throw fail(404, 'No encontrado');
    if (!esSupervisor(req.user) && !(row.reportado_por === req.user.id && row.estado === 'en_revision')) {
      throw fail(403, 'Solo puede ver sus propios ítems mientras se encuentran en revisión por Supervisor');
    }
    res.json(hydrateRevision(row));
  }));

  api.put('/revisiones/:id', can('revisiones', 'modificar'), wrap(async (req, res) => {
    const row = await db.get('SELECT * FROM revisiones WHERE id = ?', req.params.id);
    if (!row) throw fail(404, 'No encontrado');
    const estado = req.body.estado || row.estado;
    if (!['pendiente', 'en_revision', 'revisado', 'observado'].includes(estado)) throw fail(400, 'Estado inválido');
    const comentario = req.body.comentario_supervisor !== undefined ? (String(req.body.comentario_supervisor).trim() || null) : row.comentario_supervisor;
    const fechaRev = estado === 'pendiente' ? null : nowLocal();
    const revPor = estado === 'pendiente' ? null : req.user.id;
    await tx(async () => {
      await db.run(
        'UPDATE revisiones SET estado = ?, comentario_supervisor = ?, revisado_por = ?, fecha_revision = ? WHERE id = ?',
        estado, comentario, revPor, fechaRev, row.id,
      );
      if (estado !== row.estado && row.reportado_por) {
        const supNombre = req.user.nombre || req.user.username;
        const msg = `Tu reporte #${row.id} cambió de "${ESTADO_REV_LABEL[row.estado] || row.estado}" a "${ESTADO_REV_LABEL[estado] || estado}" por ${supNombre}.${comentario ? ` Comentario: ${comentario}` : ''}`;
        await db.run(
          'INSERT INTO notificaciones (usuario_id, revision_id, titulo, mensaje, estado_anterior, estado_nuevo, fecha) VALUES (?,?,?,?,?,?,?)',
          row.reportado_por, row.id, `Cambio de estatus: ${row.titulo}`, msg, row.estado, estado, nowLocal(),
        );
      }
    });
    await audit(req.user, 'revisar', 'revisiones', row.id, { estado_anterior: row.estado, estado, comentario_supervisor: comentario });
    res.json(hydrateRevision(await db.get(`${REV_SQL} WHERE rv.id = ?`, row.id)));
  }));

  api.delete('/revisiones/:id', can('revisiones', 'borrar'), wrap(async (req, res) => {
    const r = await db.run('DELETE FROM revisiones WHERE id = ?', req.params.id);
    if (!r.changes) throw fail(404, 'No encontrado');
    await audit(req.user, 'borrar', 'revisiones', Number(req.params.id));
    res.json({ ok: true });
  }));

  // ---------- Notificaciones informativas (solo lectura para el usuario) ----------
  api.get('/notificaciones', wrap(async (req, res) => {
    const items = await db.all('SELECT * FROM notificaciones WHERE usuario_id = ? ORDER BY leida ASC, id DESC LIMIT 60', req.user.id);
    const no_leidas = Number((await db.get('SELECT COUNT(*) AS n FROM notificaciones WHERE usuario_id = ? AND leida = 0', req.user.id))?.n || 0);
    res.json({ no_leidas, items });
  }));
  api.put('/notificaciones/leer-todas', wrap(async (req, res) => {
    await db.run('UPDATE notificaciones SET leida = 1 WHERE usuario_id = ? AND leida = 0', req.user.id);
    res.json({ ok: true });
  }));
  api.put('/notificaciones/:id/leer', wrap(async (req, res) => {
    await db.run('UPDATE notificaciones SET leida = 1 WHERE id = ? AND usuario_id = ?', req.params.id, req.user.id);
    res.json({ ok: true });
  }));

  // ---------- Dashboard / alertas ----------
  api.get('/dashboard', wrap(async (req, res) => {
    const n = async (sql, ...p) => Number((await db.get(sql, ...p))?.n || 0);
    const canRead = (m) => !!req.user?.permisos?.[m]?.leer;
    const cid = scopeCuartel(req.user);
    const alertas = [];
    const hoy = todayDate(0);
    const limite30 = todayDate(30);
    if (canRead('fallas')) {
      const fallas = cid
        ? await db.all(`${FALLAS_SQL} WHERE f.estado != 'cerrada' AND u.cuartel_id = ?
            ORDER BY CASE f.severidad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END LIMIT 50`, cid)
        : await db.all(`${FALLAS_SQL} WHERE f.estado != 'cerrada'
            ORDER BY CASE f.severidad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END LIMIT 50`);
      for (const f of fallas) alertas.push({ tipo: 'falla', nivel: f.severidad, titulo: `${f.unidad}: ${f.titulo}`, detalle: f.medida_sugerida, ref: f.id, unidad_id: f.unidad_id });
    }
    if (canRead('inventario')) {
      const vencInv = cid
        ? await db.all(`SELECT inv.id, inv.unidad_id, inv.fecha_vencimiento, u.nombre AS unidad, i.nombre AS implemento FROM inventario inv
            JOIN unidades u ON u.id = inv.unidad_id JOIN implementos i ON i.id = inv.implemento_id
            WHERE inv.fecha_vencimiento IS NOT NULL AND inv.fecha_vencimiento <= ? AND u.cuartel_id = ? ORDER BY inv.fecha_vencimiento`, limite30, cid)
        : await db.all(`SELECT inv.id, inv.unidad_id, inv.fecha_vencimiento, u.nombre AS unidad, i.nombre AS implemento FROM inventario inv
            JOIN unidades u ON u.id = inv.unidad_id JOIN implementos i ON i.id = inv.implemento_id
            WHERE inv.fecha_vencimiento IS NOT NULL AND inv.fecha_vencimiento <= ? ORDER BY inv.fecha_vencimiento`, limite30);
      for (const v of vencInv) {
        const vencido = v.fecha_vencimiento < hoy;
        alertas.push({ tipo: 'vencimiento', nivel: vencido ? 'alta' : 'media', titulo: `${v.unidad}: ${v.implemento} ${vencido ? 'VENCIDO' : 'vence'} ${v.fecha_vencimiento}`,
          detalle: 'Programar reemplazo o recertificación del implemento.', ref: v.id, unidad_id: v.unidad_id });
      }
    }
    if (canRead('vestimenta')) {
      const vencVest = cid
        ? await db.all(`SELECT v.id, v.personal_id, v.fecha_vencimiento, (p.nombre||' '||COALESCE(p.apellido,'')) AS persona, pr.nombre AS prenda FROM vestimenta v
            JOIN personal p ON p.id = v.personal_id JOIN prendas pr ON pr.id = v.prenda_id
            WHERE v.fecha_vencimiento IS NOT NULL AND v.fecha_vencimiento <= ? AND p.cuartel_id = ? ORDER BY v.fecha_vencimiento`, limite30, cid)
        : await db.all(`SELECT v.id, v.personal_id, v.fecha_vencimiento, (p.nombre||' '||COALESCE(p.apellido,'')) AS persona, pr.nombre AS prenda FROM vestimenta v
            JOIN personal p ON p.id = v.personal_id JOIN prendas pr ON pr.id = v.prenda_id
            WHERE v.fecha_vencimiento IS NOT NULL AND v.fecha_vencimiento <= ? ORDER BY v.fecha_vencimiento`, limite30);
      for (const v of vencVest) {
        const vencido = v.fecha_vencimiento < hoy;
        alertas.push({ tipo: 'vestimenta', nivel: vencido ? 'alta' : 'media', titulo: `${v.persona}: ${v.prenda} ${vencido ? 'VENCIDA' : 'vence'} ${v.fecha_vencimiento}`,
          detalle: 'Gestionar reposición de la prenda con bodega.', ref: v.id, personal_id: v.personal_id });
      }
    }
    if (canRead('inventario')) {
      const descRows = cid
        ? await db.all(`SELECT u.id AS unidad_id, u.nombre AS unidad, CAST(COUNT(*) AS INTEGER) AS n FROM inventario inv JOIN unidades u ON u.id = inv.unidad_id
            WHERE inv.cantidad_actual != inv.cantidad_esperada AND u.cuartel_id = ? GROUP BY u.id, u.nombre`, cid)
        : await db.all(`SELECT u.id AS unidad_id, u.nombre AS unidad, CAST(COUNT(*) AS INTEGER) AS n FROM inventario inv JOIN unidades u ON u.id = inv.unidad_id
            WHERE inv.cantidad_actual != inv.cantidad_esperada GROUP BY u.id, u.nombre`);
      for (const d of descRows) {
        alertas.push({ tipo: 'cuadratura', nivel: 'media', titulo: `${d.unidad}: ${d.n} ítem(s) descuadrados`,
          detalle: 'Realizar cuadratura de inventario y regularizar diferencias.', unidad_id: d.unidad_id });
      }
    }
    const isSup = esSupervisor(req.user);
    if (isSup) {
      for (const rv of await db.all(`${REV_SQL} WHERE rv.estado IN ('pendiente','en_revision')
          ORDER BY CASE rv.prioridad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END, rv.fecha DESC LIMIT 15`)) {
        alertas.unshift({
          tipo: 'revision',
          nivel: rv.prioridad,
          titulo: `[Revisión Supervisor] ${rv.titulo} (${rv.reportado_rol}: ${rv.reportado_nombre})`,
          detalle: rv.resumen || 'Pendiente de revisión por supervisor.',
          ref: rv.id,
          unidad_id: rv.unidad_id,
        });
      }
    } else {
      for (const nt of await db.all('SELECT * FROM notificaciones WHERE usuario_id = ? AND leida = 0 ORDER BY id DESC LIMIT 10', req.user.id)) {
        alertas.unshift({
          tipo: 'notificacion',
          nivel: nt.estado_nuevo === 'observado' ? 'alta' : 'baja',
          titulo: nt.titulo,
          detalle: nt.mensaje,
          ref: nt.id,
        });
      }
    }
    const canUnidades = canRead('unidades');
    res.json({
      totales: {
        cuarteles: canRead('cuarteles') ? (cid ? 1 : await n('SELECT COUNT(*) AS n FROM cuarteles')) : null,
        unidades: canUnidades ? (cid ? await n('SELECT COUNT(*) AS n FROM unidades WHERE cuartel_id = ?', cid) : await n('SELECT COUNT(*) AS n FROM unidades')) : null,
        operativas: canUnidades ? (cid ? await n("SELECT COUNT(*) AS n FROM unidades WHERE estado = 'operativa' AND cuartel_id = ?", cid) : await n("SELECT COUNT(*) AS n FROM unidades WHERE estado = 'operativa'")) : null,
        con_observaciones: canUnidades ? (cid ? await n("SELECT COUNT(*) AS n FROM unidades WHERE estado = 'con_observaciones' AND cuartel_id = ?", cid) : await n("SELECT COUNT(*) AS n FROM unidades WHERE estado = 'con_observaciones'")) : null,
        fuera_de_servicio: canUnidades ? (cid ? await n("SELECT COUNT(*) AS n FROM unidades WHERE estado = 'fuera_de_servicio' AND cuartel_id = ?", cid) : await n("SELECT COUNT(*) AS n FROM unidades WHERE estado = 'fuera_de_servicio'")) : null,
        personal: canRead('personal') ? (cid ? await n('SELECT COUNT(*) AS n FROM personal WHERE activo = 1 AND cuartel_id = ?', cid) : await n('SELECT COUNT(*) AS n FROM personal WHERE activo = 1')) : null,
        items: canRead('inventario')
          ? (cid
            ? await n('SELECT COALESCE(SUM(inv.cantidad_actual),0) AS n FROM inventario inv JOIN unidades u ON u.id = inv.unidad_id WHERE u.cuartel_id = ?', cid)
            : await n('SELECT COALESCE(SUM(cantidad_actual),0) AS n FROM inventario'))
          : null,
        fallas_abiertas: canRead('fallas')
          ? (cid
            ? await n("SELECT COUNT(*) AS n FROM fallas f JOIN unidades u ON u.id = f.unidad_id WHERE f.estado != 'cerrada' AND u.cuartel_id = ?", cid)
            : await n("SELECT COUNT(*) AS n FROM fallas WHERE estado != 'cerrada'"))
          : null,
        revisiones_pendientes: isSup
          ? await n("SELECT COUNT(*) AS n FROM revisiones WHERE estado IN ('pendiente','en_revision')")
          : await n("SELECT COUNT(*) AS n FROM revisiones WHERE reportado_por = ? AND estado = 'en_revision'", req.user.id),
      },
      alertas,
      ultimos_chequeos: canRead('chequeos')
        ? (cid
          ? await db.all(`SELECT c.id, c.unidad_id, c.fecha, c.tipo, c.resultado, u.nombre AS unidad FROM chequeos c
              JOIN unidades u ON u.id = c.unidad_id WHERE u.cuartel_id = ? ORDER BY c.fecha DESC LIMIT 8`, cid)
          : await db.all(`SELECT c.id, c.unidad_id, c.fecha, c.tipo, c.resultado, u.nombre AS unidad FROM chequeos c
              JOIN unidades u ON u.id = c.unidad_id ORDER BY c.fecha DESC LIMIT 8`))
        : [],
    });
  }));

  api.get('/auditoria', can('auditoria', 'leer'), wrap(async (req, res) => {
    const where = []; const p = [];
    if (req.query.modulo) { where.push('modulo = ?'); p.push(req.query.modulo); }
    if (req.query.accion) { where.push('accion = ?'); p.push(req.query.accion); }
    if (req.query.usuario) { where.push("LOWER(COALESCE(username,'')) LIKE LOWER(?)"); p.push(`%${req.query.usuario}%`); }
    if (req.query.desde) { where.push('SUBSTR(fecha, 1, 10) >= ?'); p.push(String(req.query.desde).slice(0, 10)); }
    if (req.query.hasta) { where.push('SUBSTR(fecha, 1, 10) <= ?'); p.push(String(req.query.hasta).slice(0, 10)); }
    if (req.query.q) {
      where.push("(LOWER(COALESCE(username,'')) LIKE LOWER(?) OR LOWER(COALESCE(modulo,'')) LIKE LOWER(?) OR LOWER(COALESCE(accion,'')) LIKE LOWER(?) OR LOWER(COALESCE(detalle,'')) LIKE LOWER(?))");
      const like = `%${req.query.q}%`;
      p.push(like, like, like, like);
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 1000);
    res.json(await db.all(`SELECT * FROM auditoria ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, ...p, limit));
  }));

  // ---------- Excel (exportación, plantillas e importación masiva) ----------
  const excel = express.Router();
  const rawUpload = express.raw({ type: '*/*', limit: '15mb' });
  const sendXlsx = (res, filename, buf) => {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  };
  const invImportOpts = (q, user) => ({
    unidad_id: q.unidad_id || null,
    cuartel_id: scopeCuartel(user),
    crear_implementos: q.crear_implementos !== '0',
    crear_unidades: q.crear_unidades === '1',
    modo: q.modo === 'insertar' ? 'insertar' : 'actualizar',
    col_nombre: q.col_nombre ? String(q.col_nombre) : '',
  });

  excel.get('/inventario/plantilla', can('inventario', 'leer'), wrap(async (req, res) => {
    sendXlsx(res, 'plantilla-inventario.xlsx', await buildInventarioExcel([], { plantilla: true }));
  }));
  excel.get('/inventario/exportar', can('inventario', 'leer'), wrap(async (req, res) => {
    const cfg = RESOURCES.inventario;
    const where = []; const params = [];
    for (const [q, col] of Object.entries(cfg.filters || {})) {
      if (req.query[q]) { where.push(`${col} = ?`); params.push(req.query[q]); }
    }
    cfg.extraWhere?.(req.query, where, params);
    applyCuartelScope('inventario', req.user, where, params);
    const rows = await db.all(`${cfg.list} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${cfg.order}`, ...params);
    const stamp = todayDate(0);
    sendXlsx(res, `inventario-${stamp}.xlsx`, await buildInventarioExcel(rows));
  }));
  excel.post('/inventario/preview', can('inventario', 'escribir'), rawUpload, wrap(async (req, res) => {
    const plan = await planInventarioImport(req.body, String(req.query.filename || ''), invImportOpts(req.query, req.user), req.user.permisos);
    res.json({ resumen: plan.resumen, columnas_detectadas: plan.columnas_detectadas, filas: plan.filas.slice(0, 250), truncado: plan.filas.length > 250 });
  }));
  excel.post('/inventario/importar', can('inventario', 'escribir'), rawUpload, wrap(async (req, res) => {
    const plan = await planInventarioImport(req.body, String(req.query.filename || ''), invImportOpts(req.query, req.user), req.user.permisos);
    res.status(201).json(await executeInventarioImport(plan, req.user));
  }));

  excel.get('/implementos/plantilla', can('implementos', 'leer'), wrap(async (req, res) => {
    assertGlobalAccess(req.user);
    sendXlsx(res, 'plantilla-implementos.xlsx', await buildImplementosExcel([], { plantilla: true }));
  }));
  excel.get('/implementos/exportar', can('implementos', 'leer'), wrap(async (req, res) => {
    assertGlobalAccess(req.user);
    const where = []; const params = [];
    if (req.query.categoria) { where.push('i.categoria = ?'); params.push(req.query.categoria); }
    RESOURCES.implementos.extraWhere?.(req.query, where, params);
    const rows = await db.all(
      `${RESOURCES.implementos.list} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${RESOURCES.implementos.order}`,
      ...params,
    );
    const stamp = todayDate(0);
    sendXlsx(res, `implementos-${stamp}.xlsx`, await buildImplementosExcel(rows));
  }));
  excel.post('/implementos/preview', can('implementos', 'escribir'), rawUpload, wrap(async (req, res) => {
    assertGlobalAccess(req.user);
    const plan = await planImplementosImport(req.body, String(req.query.filename || ''), { modo: req.query.modo, col_nombre: req.query.col_nombre ? String(req.query.col_nombre) : '' }, req.user.permisos);
    res.json({ resumen: plan.resumen, columnas_detectadas: plan.columnas_detectadas, filas: plan.filas.slice(0, 250), truncado: plan.filas.length > 250 });
  }));
  excel.post('/implementos/importar', can('implementos', 'escribir'), rawUpload, wrap(async (req, res) => {
    assertGlobalAccess(req.user);
    const plan = await planImplementosImport(req.body, String(req.query.filename || ''), { modo: req.query.modo, col_nombre: req.query.col_nombre ? String(req.query.col_nombre) : '' }, req.user.permisos);
    res.status(201).json(await executeImplementosImport(plan, req.user));
  }));
  api.use('/excel', excel);

  // ---------- PDF ----------
  const pdf = express.Router();
  pdf.use(can('reportes', 'leer'));
  pdf.use(pdfBrandMiddleware(getEmpresaConfig));
  api.use('/pdf', pdf);

  // ---------- Inventario EPP (solo Administrador, Supervisor y ADC) ----------
  mountEppRoutes(api, pdf, { wrap, fail, can, assertEppAdminAccess, pdfBrandMw: pdfBrandMiddleware(getEmpresaConfig) });

  const unidadOr404 = async (id) => {
    const u = await db.get('SELECT u.*, c.nombre AS cuartel FROM unidades u LEFT JOIN cuarteles c ON c.id = u.cuartel_id WHERE u.id = ?', id);
    if (!u) throw fail(404, 'Unidad no encontrada');
    return u;
  };
  const estadoColor = (v) => ({ nuevo: '#1d4ed8', danado: '#b91c1c', faltante: '#b91c1c', regular: '#b45309', critica: '#b91c1c', alta: '#c2410c' }[v]);

  const buildInvPdfSpec = async (includeUnidad) => {
    const campos = await db.all('SELECT * FROM inventario_campos WHERE ambito = ? ORDER BY orden ASC, id ASC', 'inventario');
    const lbl = (k, fb) => campos.find((c) => c.clave === k)?.etiqueta || fb;
    const customs = campos.filter((c) => !c.sistema);
    const cols = [
      ...(includeUnidad ? [{ header: lbl('unidad', 'Unidad'), key: 'unidad', width: 78 }] : []),
      { header: lbl('ubicacion', 'Cajonera / Ubic.'), key: 'ubicacion', width: 82 },
      { header: 'Cód.', key: 'implemento_codigo', width: 46 },
      { header: lbl('implemento', 'Implemento'), key: 'implemento', width: 125 },
      { header: lbl('categoria', 'Categoría'), key: 'categoria', width: 64 },
      { header: lbl('cantidad_esperada', 'Esp.'), key: 'cantidad_esperada', width: 34 },
      { header: lbl('cantidad_actual', 'Act.'), key: 'cantidad_actual', width: 34 },
      { header: lbl('diferencia', 'Dif.'), key: 'diferencia', width: 32, color: (v) => (v ? '#b91c1c' : '#15803d') },
      { header: lbl('estado', 'Estado'), key: 'estado', width: 52, color: estadoColor },
      { header: lbl('numero_serie', 'Serie'), key: 'numero_serie', width: 64 },
      { header: lbl('fecha_vencimiento', 'Vence'), key: 'fecha_vencimiento', width: 58 },
      ...customs.map((c) => ({ header: c.etiqueta, key: c.clave, width: 68 })),
    ];
    const mapRow = (raw) => {
      const r = parseExtrasRow(raw);
      const exVals = Object.fromEntries(customs.map((c) => [c.clave, c.tipo === 'checkbox' ? (r.extras?.[c.clave] ? 'Sí' : 'No') : (r.extras?.[c.clave] ?? '-')]));
      return { ...r, ...exVals };
    };
    return { cols, mapRow };
  };

  pdf.get('/inventario', wrap(async (req, res) => {
    const cfg = RESOURCES.inventario;
    const where = []; const params = [];
    for (const [q, col] of Object.entries(cfg.filters || {})) {
      if (req.query[q]) { where.push(`${col} = ?`); params.push(req.query[q]); }
    }
    cfg.extraWhere?.(req.query, where, params);
    applyCuartelScope('inventario', req.user, where, params);
    const items = await db.all(`${cfg.list} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.nombre, COALESCE(inv.ubicacion, '~'), i.nombre`, ...params);
    const { cols, mapRow } = await buildInvPdfSpec(!req.query.unidad_id);
    const totalEsp = items.reduce((a, x) => a + (Number(x.cantidad_esperada) || 0), 0);
    const totalAct = items.reduce((a, x) => a + (Number(x.cantidad_actual) || 0), 0);
    const desc = items.filter((x) => x.diferencia !== 0).length;
    const uFiltro = req.query.unidad_id ? await db.get('SELECT nombre, codigo FROM unidades WHERE id = ?', req.query.unidad_id) : null;
    const titulo = uFiltro ? `Inventario Completo · ${uFiltro.nombre}` : 'Inventario Completo por Unidad';
    pdfResponse(res, `inventario-${todayDate(0)}.pdf`, titulo, (doc) => {
      kv(doc, [
        ...(uFiltro ? [['Unidad', `${uFiltro.nombre} (${uFiltro.codigo || '-'})`]] : [['Alcance', 'Todas las unidades']]),
        ...(req.query.ubicacion ? [['Cajonera / Ubicación', req.query.ubicacion]] : []),
        ...(req.query.categoria ? [['Categoría', req.query.categoria]] : []),
        ...(req.query.estado ? [['Estado', req.query.estado]] : []),
        ['Resumen', `${items.length} registro(s) · Esperado: ${totalEsp} · Actual: ${totalAct} · Descuadrados: ${desc}`],
      ]);
      table(doc, cols, items.map(mapRow));
      firmas(doc, ['Encargado de Unidad', 'Supervisor']);
    }, { landscape: true });
  }));

  pdf.get('/inventario/:unidadId', wrap(async (req, res) => {
    await assertUnidadInScope(req.user, req.params.unidadId);
    const u = await unidadOr404(req.params.unidadId);
    const items = await db.all(`${RESOURCES.inventario.list} WHERE inv.unidad_id = ? ORDER BY COALESCE(inv.ubicacion, '~'), i.categoria, i.nombre`, u.id);
    const { cols, mapRow } = await buildInvPdfSpec(false);
    const totalEsp = items.reduce((a, x) => a + (Number(x.cantidad_esperada) || 0), 0);
    const totalAct = items.reduce((a, x) => a + (Number(x.cantidad_actual) || 0), 0);
    const desc = items.filter((x) => x.diferencia !== 0).length;
    pdfResponse(res, `inventario-${u.codigo || u.id}.pdf`, `Inventario Completo de Unidad ${u.nombre}`, (doc) => {
      kv(doc, [
        ['Unidad', `${u.nombre} (${u.codigo || '-'}) · Patente: ${u.patente || '-'}`],
        ['Cuartel / Tipo / Estado', `${u.cuartel || '-'} · ${u.tipo || '-'} · ${u.estado || '-'}`],
        ['Resumen', `${items.length} ítem(s) · Esperado: ${totalEsp} · Actual: ${totalAct} · Descuadrados: ${desc}`],
      ]);
      table(doc, cols, items.map(mapRow));
      firmas(doc, ['Encargado de Unidad', 'Supervisor']);
    }, { landscape: true });
  }));

  pdf.get('/implementos', wrap(async (req, res) => {
    assertGlobalAccess(req.user);
    const where = []; const params = [];
    if (req.query.categoria) { where.push('i.categoria = ?'); params.push(req.query.categoria); }
    RESOURCES.implementos.extraWhere?.(req.query, where, params);
    const items = await db.all(
      `${RESOURCES.implementos.list} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.categoria, i.nombre`,
      ...params,
    );
    const campos = await db.all('SELECT * FROM inventario_campos WHERE ambito = ? ORDER BY orden ASC, id ASC', 'implementos');
    const lbl = (k, fb) => campos.find((c) => c.clave === k)?.etiqueta || fb;
    const customs = campos.filter((c) => !c.sistema);
    const cols = [
      { header: lbl('codigo', 'Código'), key: 'codigo', width: 58 },
      { header: lbl('nombre', 'Nombre'), key: 'nombre', width: 140 },
      { header: lbl('categoria', 'Categoría'), key: 'categoria', width: 76 },
      { header: lbl('total_esperado', 'Esperado'), key: 'total_esperado', width: 48 },
      { header: lbl('total_actual', 'Existencia'), key: 'total_actual', width: 52 },
      { header: lbl('total_faltantes', 'Faltantes'), key: 'total_faltantes', width: 50, color: (v) => (Number(v) > 0 ? '#b91c1c' : '#15803d') },
      { header: lbl('total_unidades', 'Unid.'), key: 'total_unidades', width: 38 },
      { header: lbl('vida_util_meses', 'Vida útil'), key: 'vida_util_meses', width: 48 },
      { header: lbl('descripcion', 'Descripción'), key: 'descripcion', width: 130 },
      ...customs.map((c) => ({ header: c.etiqueta, key: c.clave, width: 72 })),
    ];
    const sumEsp = items.reduce((a, x) => a + (Number(x.total_esperado) || 0), 0);
    const sumAct = items.reduce((a, x) => a + (Number(x.total_actual) || 0), 0);
    const sumFal = items.reduce((a, x) => a + (Number(x.total_faltantes) || 0), 0);
    const sumCru = items.reduce((a, x) => a + Math.min(Number(x.total_faltantes) || 0, Number(x.total_sobrantes) || 0), 0);
    pdfResponse(res, `inventario-general-${todayDate(0)}.pdf`, 'Inventario General Consolidado', (doc) => {
      kv(doc, [
        ...(req.query.categoria ? [['Categoría', req.query.categoria]] : [['Categoría', 'Todas']]),
        ['Recursos registrados', String(items.length)],
        ['Consolidado global', `Esperado: ${sumEsp} · Existencia Total: ${sumAct} · Faltantes: ${sumFal} · Cubrible por cruce: ${sumCru}`],
      ]);
      table(doc, cols, items.map((raw) => {
        const r = parseExtrasRow(raw);
        const exVals = Object.fromEntries(customs.map((c) => [c.clave, c.tipo === 'checkbox' ? (r.extras?.[c.clave] ? 'Sí' : 'No') : (r.extras?.[c.clave] ?? '-')]));
        return { ...r, ...exVals };
      }));
    }, { landscape: true });
  }));

  pdf.get('/chequeo/:id', wrap(async (req, res) => {
    const c = await getChequeo(req.params.id);
    if (!c) throw fail(404, 'No encontrado');
    await assertUnidadInScope(req.user, c.unidad_id);
    const titulo = c.tipo === 'cuadratura' ? 'Acta de Cuadratura de Inventario' : 'Informe de Revisión y Chequeo';
    const cambiosUb = c.detalles.filter((d) => (d.ubicacion_nueva || null) !== (d.ubicacion_anterior || null));
    pdfResponse(res, `${c.tipo}-${c.id}.pdf`, titulo, (doc) => {
      kv(doc, [['N°', String(c.id)], ['Unidad', c.unidad], ['Fecha', c.fecha], ['Responsable', c.responsable],
        ['Resultado', c.resultado === 'conforme' ? 'CONFORME' : 'CON OBSERVACIONES'], ['Observaciones', c.observaciones]]);
      table(doc, [
        { header: 'Cajonera / Ubic.', key: 'ubic_txt', width: 120, color: (v, r) => (r.cambio_ub ? '#1d4ed8' : null) },
        { header: 'Implemento', key: 'implemento', width: 190 },
        { header: 'Esperado', key: 'cantidad_esperada', width: 55 },
        { header: 'Contado', key: 'cantidad_contada', width: 55 },
        { header: 'Dif.', key: 'dif', width: 42, color: (v) => (v ? '#b91c1c' : '#15803d') },
        { header: 'Estado', key: 'estado', width: 65, color: estadoColor },
        { header: 'Observación', key: 'observacion', width: 160 },
      ], c.detalles.map((d) => {
        const cambio_ub = (d.ubicacion_nueva || null) !== (d.ubicacion_anterior || null);
        const ubic_txt = cambio_ub
          ? `${d.ubicacion_anterior || 'Sin asignar'} → ${d.ubicacion_nueva || 'Sin asignar'}`
          : (d.ubicacion_nueva || d.ubicacion_anterior || '-');
        return { ...d, dif: d.cantidad_contada - d.cantidad_esperada, cambio_ub, ubic_txt };
      }));
      if (cambiosUb.length) {
        doc.font('Helvetica-Bold').fontSize(10.5).text('Cambios de cajonera / ubicación registrados').font('Helvetica').fontSize(9).moveDown(0.25);
        for (const d of cambiosUb) doc.text(`• ${d.implemento}: ${d.ubicacion_anterior || 'Sin asignar'} → ${d.ubicacion_nueva || 'Sin asignar'}`).moveDown(0.15);
        doc.moveDown(0.4);
      }
      if (c.fallas.length) {
        doc.font('Helvetica-Bold').fontSize(10.5).text('Fallas generadas y medidas sugeridas').font('Helvetica').fontSize(9).moveDown(0.25);
        for (const f of c.fallas) doc.text(`• [${f.severidad.toUpperCase()}] ${f.titulo} → ${f.medida_sugerida}`).moveDown(0.15);
      }
      firmas(doc, ['Revisado por', 'Encargado de Unidad', 'V°B° Supervisor']);
    }, { landscape: true });
  }));

  pdf.get('/falla/:id', wrap(async (req, res) => {
    const f = await db.get(`${FALLAS_SQL} WHERE f.id = ?`, req.params.id);
    if (!f) throw fail(404, 'No encontrado');
    await assertUnidadInScope(req.user, f.unidad_id);
    pdfResponse(res, `falla-${f.id}.pdf`, `Reporte de Falla N° ${f.id}`, (doc) => {
      kv(doc, [['Unidad', f.unidad], ['Implemento', f.implemento], ['Categoría', f.categoria], ['Severidad', f.severidad.toUpperCase()],
        ['Estado', f.estado], ['Fecha reporte', f.fecha], ['Reportado por', f.reportado], ['Fecha cierre', f.fecha_cierre]]);
      doc.font('Helvetica-Bold').text('Título').font('Helvetica').text(f.titulo).moveDown(0.5);
      doc.font('Helvetica-Bold').text('Descripción').font('Helvetica').text(f.descripcion || '-').moveDown(0.5);
      doc.font('Helvetica-Bold').fillColor('#b91c1c').text('Medida sugerida').fillColor('#000').font('Helvetica').text(f.medida_sugerida || '-').moveDown(0.5);
      doc.font('Helvetica-Bold').text('Resolución').font('Helvetica').text(f.resolucion || '-');
      firmas(doc, ['Reportado por', 'Responsable de reparación']);
    });
  }));

  pdf.get('/fallas', wrap(async (req, res) => {
    const where = []; const p = [];
    if (!req.query.todas) where.push("f.estado != 'cerrada'");
    if (scopeCuartel(req.user)) { where.push('u.cuartel_id = ?'); p.push(scopeCuartel(req.user)); }
    const rows = await db.all(`${FALLAS_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY f.fecha DESC`, ...p);
    pdfResponse(res, 'fallas.pdf', req.query.todas ? 'Historial de Fallas' : 'Fallas Activas', (doc) => {
      table(doc, [
        { header: 'N°', key: 'id', width: 30 }, { header: 'Fecha', key: 'fecha', width: 70 }, { header: 'Unidad', key: 'unidad', width: 75 },
        { header: 'Falla', key: 'titulo', width: 120 }, { header: 'Sev.', key: 'severidad', width: 45, color: estadoColor },
        { header: 'Estado', key: 'estado', width: 55 }, { header: 'Medida sugerida', key: 'medida_sugerida', width: 120 },
      ], rows);
    });
  }));

  pdf.get('/dotacion/:unidadId', wrap(async (req, res) => {
    await assertUnidadInScope(req.user, req.params.unidadId);
    const u = await unidadOr404(req.params.unidadId);
    const verEstado = puedeVerEstadoDotacion(req.user);
    const rows = await db.all(`SELECT d.*, p.rut, p.rango, (p.nombre||' '||COALESCE(p.apellido,'')) AS persona, p.telefono
      FROM dotaciones d JOIN personal p ON p.id = d.personal_id WHERE d.unidad_id = ? ORDER BY d.turno, p.apellido, p.nombre`, u.id);
    pdfResponse(res, `dotacion-${u.codigo || u.id}.pdf`, `Dotación de ${u.nombre}`, (doc) => {
      kv(doc, [['Unidad', u.nombre], ['Cuartel', u.cuartel], ['Estado', u.estado]]);
      table(doc, [
        { header: 'Turno', key: 'turno', width: 55 },
        { header: 'Bravo', key: 'clave', width: 60 },
        { header: 'Nombre', key: 'persona', width: 135 },
        { header: 'Función', key: 'funcion', width: 105 },
        ...(verEstado ? [{ header: 'Estado', key: 'estado_faena', width: 75 }] : []),
        { header: 'Teléfono', key: 'telefono', width: 85 },
      ], rows);
    });
  }));

  pdf.get('/vestimenta/:personalId', wrap(async (req, res) => {
    await assertPersonalInScope(req.user, req.params.personalId);
    const p = await db.get('SELECT p.*, c.nombre AS cuartel FROM personal p LEFT JOIN cuarteles c ON c.id = p.cuartel_id WHERE p.id = ?', req.params.personalId);
    if (!p) throw fail(404, 'No encontrado');
    const rows = await db.all('SELECT v.*, pr.nombre AS prenda, pr.tipo, pr.sublinea, pr.marca, pr.modelo AS prenda_modelo FROM vestimenta v JOIN prendas pr ON pr.id = v.prenda_id WHERE v.personal_id = ? ORDER BY COALESCE(v.fecha_entrega, \'\') DESC, v.id DESC', p.id);
    const pdfRows = rows.map((r) => {
      const esEpp = isPrendaEpp(r.tipo);
      const modeloVal = r.modelo || r.prenda_modelo || null;
      return {
        ...r,
        prenda_detalle: esEpp
          ? [r.prenda, r.marca].filter(Boolean).join(' · ')
          : [r.prenda, [r.marca, r.prenda_modelo].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
        linea: r.tipo || '-',
        talla_modelo: esEpp ? (modeloVal || '-') : (r.talla || '-'),
        fecha_vencimiento: r.fecha_vencimiento || 'No aplica',
      };
    });
    pdfResponse(res, `vestimenta-${p.id}.pdf`, 'Ficha de Vestimenta Personal', (doc) => {
      kv(doc, [['Nombre', `${p.nombre} ${p.apellido || ''}`], ['RUT', p.rut], ['Rango / Cargo', `${p.rango || '-'} / ${p.cargo || '-'}`], ['Cuartel', p.cuartel]]);
      table(doc, [
        { header: 'Prenda / Marca', key: 'prenda_detalle', width: 130 }, { header: 'Línea', key: 'linea', width: 70 }, { header: 'Talla / Modelo', key: 'talla_modelo', width: 80 },
        { header: 'Cant.', key: 'cantidad', width: 35 }, { header: 'Entrega', key: 'fecha_entrega', width: 65 },
        { header: 'Vence', key: 'fecha_vencimiento', width: 65 }, { header: 'Estado', key: 'estado', width: 70, color: estadoColor },
      ], pdfRows);
      firmas(doc, ['Recibe conforme', 'Entrega']);
    });
  }));

  pdf.get('/revision/:id', wrap(async (req, res) => {
    const rv = hydrateRevision(await db.get(`${REV_SQL} WHERE rv.id = ?`, req.params.id));
    if (!rv) throw fail(404, 'No encontrado');
    if (!esSupervisor(req.user) && !(rv.reportado_por === req.user.id && rv.estado === 'en_revision')) {
      throw fail(403, 'Sin permiso para exportar esta revisión');
    }
    pdfResponse(res, `revision-${rv.id}.pdf`, `Acta de Escalamiento y Revisión N° ${rv.id}`, (doc) => {
      kv(doc, [
        ['Tipo', rv.tipo.replaceAll('_', ' ')],
        ['Prioridad', String(rv.prioridad || 'media').toUpperCase()],
        ['Estado revisión', rv.estado.replaceAll('_', ' ')],
        ['Unidad', rv.unidad || 'General / Múltiples unidades'],
        ['Reportado por', `${rv.reportado_nombre || '-'} (${rv.reportado_rol || '-'})`],
        ['Fecha evento', rv.fecha],
        ['Revisado por', rv.revisado_nombre || 'Pendiente'],
        ['Fecha revisión', rv.fecha_revision || '-'],
      ]);
      doc.font('Helvetica-Bold').text('Evento reportado').font('Helvetica').text(rv.titulo).moveDown(0.5);
      doc.font('Helvetica-Bold').text('Resumen de lo ocurrido').font('Helvetica').text(rv.resumen || '-').moveDown(0.5);
      if (rv.detalle) {
        doc.font('Helvetica-Bold').text('Detalle registrado').font('Helvetica').fontSize(9);
        if (Array.isArray(rv.detalle.novedades) && rv.detalle.novedades.length) {
          for (const n of rv.detalle.novedades) {
            doc.text(`• ${n.implemento}: esperado ${n.cantidad_esperada}, contado ${n.cantidad_contada} (${n.estado})${n.observacion ? ' — ' + n.observacion : ''}`);
          }
        } else if (Array.isArray(rv.detalle.traslados) && rv.detalle.traslados.length) {
          if (rv.detalle.motivo) doc.text(`Motivo: ${rv.detalle.motivo}`).moveDown(0.2);
          for (const t of rv.detalle.traslados) {
            doc.text(`• ${t.implemento} (x${t.cantidad_actual ?? 1}): ${t.origen} → ${t.destino}`);
          }
        } else if (rv.detalle.antes && rv.detalle.despues) {
          doc.text(`Antes: esperado ${rv.detalle.antes.cantidad_esperada}, actual ${rv.detalle.antes.cantidad_actual}, estado ${rv.detalle.antes.estado}`);
          doc.text(`Después: esperado ${rv.detalle.despues.cantidad_esperada}, actual ${rv.detalle.despues.cantidad_actual}, estado ${rv.detalle.despues.estado}`);
        } else if (rv.detalle.medida_sugerida) {
          doc.text(`Descripción: ${rv.detalle.descripcion || '-'}`);
          doc.text(`Medida sugerida: ${rv.detalle.medida_sugerida}`);
        } else {
          doc.text(JSON.stringify(rv.detalle, null, 2).slice(0, 1500));
        }
        doc.fontSize(10).moveDown(0.5);
      }
      doc.font('Helvetica-Bold').text('Comentario / Resolución del Supervisor').font('Helvetica').text(rv.comentario_supervisor || 'Sin comentarios aún.');
      firmas(doc, ['Reportado por', 'Supervisor Revisor']);
    });
  }));

  pdf.get('/unidades', wrap(async (req, res) => {
    const cid = scopeCuartel(req.user);
    const rows = cid
      ? await db.all(`${RESOURCES.unidades.list} WHERE u.cuartel_id = ? ORDER BY c.nombre, u.nombre`, cid)
      : await db.all(`${RESOURCES.unidades.list} ORDER BY c.nombre, u.nombre`);
    pdfResponse(res, 'unidades.pdf', 'Estado de Unidades', (doc) => {
      table(doc, [
        { header: 'Código', key: 'codigo', width: 60 }, { header: 'Unidad', key: 'nombre', width: 120 }, { header: 'Cuartel', key: 'cuartel', width: 100 },
        { header: 'Tipo', key: 'tipo', width: 60 }, { header: 'Estado', key: 'estado', width: 105, color: (v) => (v === 'fuera_de_servicio' ? '#b91c1c' : v === 'con_observaciones' ? '#b45309' : '#15803d') },
        { header: 'Fallas', key: 'fallas_abiertas', width: 70 },
      ], rows);
    });
  }));

  // ---------- Frontend estático (producción local / Docker; en Vercel lo sirve el CDN) ----------
  const dist = path.join(__dirname, '..', '..', 'frontend', 'dist');
  if (!process.env.VERCEL && fs.existsSync(dist)) {
    app.use('/assets', express.static(path.join(dist, 'assets'), { maxAge: '1y', immutable: true }));
    app.use(express.static(dist, { index: false }));
    app.get(/^\/(?!api).*/, (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
  }
  return app;
}

async function getChequeo(id) {
  const c = await db.get(`SELECT c.*, u.nombre AS unidad, us.nombre AS responsable FROM chequeos c JOIN unidades u ON u.id = c.unidad_id
    LEFT JOIN usuarios us ON us.id = c.usuario_id WHERE c.id = ?`, id);
  if (!c) return null;
  c.detalles = await db.all("SELECT * FROM chequeo_detalle WHERE chequeo_id = ? ORDER BY COALESCE(ubicacion_nueva, ubicacion_anterior, '~'), implemento", id);
  c.fallas = await db.all('SELECT * FROM fallas WHERE chequeo_id = ?', id);
  return c;
}
