import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { db, audit, ALL_RAMAS, nowLocal } from './db.js';

const DEFAULT_SECRET = 'cambiar-esta-clave-en-produccion';
const SECRET = process.env.JWT_SECRET || DEFAULT_SECRET;
if (process.env.NODE_ENV === 'production' && (SECRET === DEFAULT_SECRET || SECRET.startsWith('reemplazar-') || SECRET.length < 16)) {
  throw new Error('JWT_SECRET inválido para producción. Defina una clave segura (mín. 16 caracteres) en .env');
}

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
export const SERVER_BOOT_ID = process.env.SERVER_BOOT_ID || (IS_SERVERLESS ? 'serverless' : crypto.randomUUID());
export const SECURITY_POLICY = {
  idle_timeout_minutes: Math.max(1, Number(process.env.IDLE_TIMEOUT_MINUTES) || 60),
  session_max_hours: Math.max(1, Number(process.env.SESSION_MAX_HOURS) || 12),
  max_failed_attempts: Math.max(3, Number(process.env.LOGIN_MAX_ATTEMPTS) || 5),
  lockout_minutes: Math.max(1, Number(process.env.LOGIN_LOCKOUT_MINUTES) || 15),
  password_min_length: 8,
};

export function validatePasswordStrength(password) {
  const pw = String(password || '');
  if (pw.length < SECURITY_POLICY.password_min_length) {
    return `La contraseña debe tener al menos ${SECURITY_POLICY.password_min_length} caracteres`;
  }
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/\d/.test(pw)) {
    return 'La contraseña debe incluir al menos una mayúscula, una minúscula y un número';
  }
  return null;
}

export async function permisosDeRol(rolId) {
  const rows = await db.all('SELECT modulo, leer, escribir, modificar, borrar FROM permisos WHERE rol_id = ?', rolId ?? -1);
  const out = {};
  for (const r of rows) out[r.modulo] = { leer: !!r.leer, escribir: !!r.escribir, modificar: !!r.modificar, borrar: !!r.borrar };
  return out;
}

export function parseRamas(ramasJson, esSistema = false) {
  let list = [...ALL_RAMAS];
  if (ramasJson) {
    try {
      const parsed = JSON.parse(ramasJson);
      if (Array.isArray(parsed)) list = parsed.filter((x) => ALL_RAMAS.includes(x));
    } catch { /* fallback all */ }
  }
  if (esSistema && !list.includes('administracion')) list.push('administracion');
  return list;
}

export const isGlobalRoleName = (nombre) => /\b(adc|supervisor|admin|administrador)\b/i.test(String(nombre || ''));

export async function publicUser(u) {
  const acceso_global = !!(u.rol_sistema || u.rol_acceso_global);
  const cuartel_id = u.cuartel_id ? Number(u.cuartel_id) : null;
  const personal_id = u.personal_id ? Number(u.personal_id) : null;
  const cuartel_restringido = !acceso_global && cuartel_id ? cuartel_id : null;
  return {
    id: u.id, username: u.username, nombre: u.nombre, rol: u.rol, rol_id: u.rol_id,
    personal_id,
    cuartel_id,
    cuartel: u.cuartel_nombre || null,
    acceso_global,
    cuartel_restringido,
    permisos: await permisosDeRol(u.rol_id),
    ramas: parseRamas(u.rol_ramas_json, !!u.rol_sistema),
  };
}

const USER_WITH_ROLE_SQL = `SELECT u.*, r.nombre AS rol, r.ramas_json AS rol_ramas_json, r.sistema AS rol_sistema, r.acceso_global AS rol_acceso_global,
  c.nombre AS cuartel_nombre
  FROM usuarios u LEFT JOIN roles r ON r.id = u.rol_id LEFT JOIN cuarteles c ON c.id = u.cuartel_id`;

export async function login(username, password, { ip = null, userAgent = null } = {}) {
  const uname = String(username || '').trim();
  const pw = String(password || '');
  const u = await db.get(`${USER_WITH_ROLE_SQL} WHERE u.username = ?`, uname);
  if (!u || !u.activo) {
    return { ok: false, status: 401, error: 'Usuario o contraseña incorrectos' };
  }

  if (u.bloqueado_hasta) {
    const until = Date.parse(u.bloqueado_hasta);
    if (!Number.isNaN(until) && until > Date.now()) {
      return { ok: false, status: 423, code: 'ACCOUNT_LOCKED', error: 'Acceso bloqueado temporalmente. Intente más tarde.' };
    }
    await db.run('UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?', u.id);
    u.intentos_fallidos = 0;
  }

  if (!bcrypt.compareSync(pw, u.password_hash)) {
    const fails = (u.intentos_fallidos || 0) + 1;
    if (fails >= SECURITY_POLICY.max_failed_attempts) {
      const lockUntil = new Date(Date.now() + SECURITY_POLICY.lockout_minutes * 60000).toISOString();
      await db.run('UPDATE usuarios SET intentos_fallidos = ?, bloqueado_hasta = ? WHERE id = ?', fails, lockUntil, u.id);
      await audit(u, 'login_bloqueado', 'usuarios', u.id, { intentos: fails, ip });
      return { ok: false, status: 423, code: 'ACCOUNT_LOCKED', error: 'Acceso bloqueado temporalmente. Intente más tarde.' };
    }
    await db.run('UPDATE usuarios SET intentos_fallidos = ? WHERE id = ?', fails, u.id);
    return { ok: false, status: 401, error: 'Usuario o contraseña incorrectos' };
  }

  const jti = crypto.randomUUID();
  const now = Date.now();
  const ts = nowLocal();
  const maxSessionMs = Math.max(
    SECURITY_POLICY.session_max_hours * 3600 * 1000,
    SECURITY_POLICY.idle_timeout_minutes * 60 * 1000,
  );
  await db.run('UPDATE usuarios SET ultimo_acceso = ?, intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?', ts, u.id);
  await db.run('DELETE FROM sesiones WHERE revocada = 1 OR ultima_actividad < ?', now - maxSessionMs);
  await db.run('INSERT INTO sesiones (jti, usuario_id, ip, user_agent, creada, ultima_actividad, revocada) VALUES (?,?,?,?,?,?,0)',
    jti, u.id, ip ? String(ip).slice(0, 64) : null, userAgent ? String(userAgent).slice(0, 200) : null, ts, now);

  const token = jwt.sign({ id: u.id, jti, boot: SERVER_BOOT_ID }, SECRET, { expiresIn: `${SECURITY_POLICY.session_max_hours}h` });
  await audit(u, 'login', 'usuarios', u.id, { ip });
  return {
    ok: true,
    token,
    user: await publicUser(u),
    policy: SECURITY_POLICY,
    clave_por_defecto: uname === 'admin' && pw === 'admin123',
  };
}

export async function logoutSession(jti, user, motivo = 'logout') {
  if (!jti) return;
  await db.run('UPDATE sesiones SET revocada = 1 WHERE jti = ?', jti);
  if (user) await audit(user, motivo, 'usuarios', user.id);
}

export async function revokeUserSessions(userId, exceptJti = null) {
  if (exceptJti) await db.run('UPDATE sesiones SET revocada = 1 WHERE usuario_id = ? AND jti != ?', userId, exceptJti);
  else await db.run('UPDATE sesiones SET revocada = 1 WHERE usuario_id = ?', userId);
}

export async function authRequired(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  if (!token) return res.status(401).json({ error: 'No autenticado', code: 'NO_TOKEN' });

  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    return res.status(401).json({ error: 'Sesión expirada o no válida', code: 'TOKEN_INVALID' });
  }

  if (payload.boot && payload.boot !== SERVER_BOOT_ID) {
    return res.status(401).json({ error: 'El sistema se reinició. Inicie sesión nuevamente.', code: 'SERVER_RESTARTED' });
  }

  try {
    const ses = payload.jti ? await db.get('SELECT * FROM sesiones WHERE jti = ?', payload.jti) : null;
    if (!ses || ses.revocada) {
      return res.status(401).json({ error: 'Sesión cerrada o revocada. Inicie sesión nuevamente.', code: 'SESSION_REVOKED' });
    }
    const idleMs = SECURITY_POLICY.idle_timeout_minutes * 60 * 1000;
    const isSilent = req.headers['x-silent-poll'] === '1';
    const now = Date.now();
    const u = await db.get(`${USER_WITH_ROLE_SQL} WHERE u.id = ?`, payload.id);
    if (!u || !u.activo) return res.status(401).json({ error: 'Sesión inválida', code: 'USER_INACTIVE' });

    const elapsed = now - Number(ses.ultima_actividad);
    // Margen extra en polls silenciosos para no cerrar la sesión antes de que el usuario confirme la alerta
    const effectiveIdleMs = isSilent ? idleMs + 2 * 60 * 1000 : idleMs;
    if (elapsed > effectiveIdleMs) {
      await logoutSession(ses.jti, u, 'logout_inactividad');
      return res.status(401).json({ error: 'Sesión cerrada por inactividad. Inicie sesión nuevamente.', code: 'IDLE_TIMEOUT' });
    }

    if (!isSilent && elapsed >= 15000) {
      await db.run('UPDATE sesiones SET ultima_actividad = ? WHERE jti = ?', now, ses.jti);
    }

    req.user = await publicUser(u);
    req.sessionJti = ses.jti;
    next();
  } catch (err) {
    // Error transitorio de BD/red: devolver 503 para NO cerrar la sesión del usuario
    console.error('[authRequired] Error temporal de base de datos:', err?.code || err?.message || err);
    return res.status(503).json({ error: 'Conexión temporalmente ocupada. Intente nuevamente.', code: 'DB_TEMPORARY_ERROR' });
  }
}

/** Middleware: exige permiso `accion` (leer|escribir|modificar|borrar) sobre `modulo`. */
export function can(modulo, accion) {
  return (req, res, next) => {
    if (req.user?.permisos?.[modulo]?.[accion]) return next();
    res.status(403).json({ error: `Sin permiso para ${accion} en ${modulo}` });
  };
}
