import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, setToken, getToken } from './api.js';

const AuthCtx = createContext(null);
const DEFAULT_POLICY = { idle_timeout_minutes: 15, session_max_hours: 8, max_failed_attempts: 5, lockout_minutes: 15, password_min_length: 8 };
const WARN_SECONDS = 60;

export function AuthProvider({ children }) {
  const nav = useNavigate();
  const [user, setUser] = useState(null);
  const [policy, setPolicy] = useState(DEFAULT_POLICY);
  const [clavePorDefecto, setClavePorDefecto] = useState(false);
  const [idleWarning, setIdleWarning] = useState(null);
  const [loading, setLoading] = useState(!!getToken());
  const lastActivityRef = useRef(Date.now());
  const expiringRef = useRef(false);

  useEffect(() => {
    fetch('/api/auth/policy').then((r) => (r.ok ? r.json() : null)).then((p) => p && setPolicy(p)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    api('/auth/me')
      .then((u) => {
        setUser(u);
        if (u.policy) setPolicy(u.policy);
        lastActivityRef.current = Date.now();
      })
      .catch(() => { setToken(null); setUser(null); })
      .finally(() => setLoading(false));
  }, []);

  const logout = useCallback(async (motivo = 'manual') => {
    const tok = getToken();
    setIdleWarning(null);
    setClavePorDefecto(false);
    setUser(null);
    setToken(null);
    if (tok) {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ motivo }),
      }).catch(() => {});
    }
    const qs = motivo && motivo !== 'manual' ? `?razon=${encodeURIComponent(motivo)}` : '?razon=cerrada';
    nav(`/login${qs}`, { replace: true });
  }, [nav]);

  // Escucha expiración desde el backend (inactividad, reinicio del servidor o revocación)
  useEffect(() => {
    const onExpired = (e) => {
      const code = e.detail?.code;
      setIdleWarning(null);
      setClavePorDefecto(false);
      setUser(null);
      const razon = code === 'IDLE_TIMEOUT' ? 'inactividad'
        : code === 'SERVER_RESTARTED' ? 'reinicio'
          : 'expirada';
      nav(`/login?razon=${razon}`, { replace: true });
    };
    window.addEventListener('iup:session-expired', onExpired);
    return () => window.removeEventListener('iup:session-expired', onExpired);
  }, [nav]);

  // Monitor de inactividad en cliente con aviso previo de 60 segundos
  useEffect(() => {
    if (!user) { setIdleWarning(null); expiringRef.current = false; return; }
    lastActivityRef.current = Date.now();
    expiringRef.current = false;

    let throttleAt = 0;
    const touch = () => {
      const now = Date.now();
      if (now - throttleAt < 1000) return;
      throttleAt = now;
      // Si ya está el aviso final activo, exigir clic explícito en "Seguir conectado"
      if (expiringRef.current) return;
      lastActivityRef.current = now;
    };

    const events = ['mousedown', 'keydown', 'touchstart', 'click', 'scroll', 'mousemove'];
    events.forEach((ev) => window.addEventListener(ev, touch, { passive: true }));

    const idleMs = Math.max(1, policy.idle_timeout_minutes || 15) * 60 * 1000;
    const timer = setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remainingSec = Math.ceil((idleMs - elapsed) / 1000);
      if (remainingSec <= 0) {
        clearInterval(timer);
        logout('inactividad');
      } else if (remainingSec <= WARN_SECONDS) {
        expiringRef.current = true;
        setIdleWarning(remainingSec);
      }
    }, 1000);

    return () => {
      clearInterval(timer);
      events.forEach((ev) => window.removeEventListener(ev, touch));
    };
  }, [user, policy.idle_timeout_minutes, logout]);

  const keepAlive = async () => {
    try {
      const u = await api('/auth/me');
      setUser(u);
      lastActivityRef.current = Date.now();
      expiringRef.current = false;
      setIdleWarning(null);
    } catch {
      logout('inactividad');
    }
  };

  const login = async (username, password) => {
    const r = await api('/auth/login', { method: 'POST', body: { username, password } });
    setToken(r.token);
    if (r.policy) setPolicy(r.policy);
    setClavePorDefecto(!!r.clave_por_defecto);
    lastActivityRef.current = Date.now();
    expiringRef.current = false;
    setIdleWarning(null);
    setUser(r.user);
  };

  const refresh = () => api('/auth/me').then((u) => { setUser(u); if (u.policy) setPolicy(u.policy); });
  const can = (modulo, accion = 'leer') => !!user?.permisos?.[modulo]?.[accion];

  return (
    <AuthCtx.Provider value={{ user, loading, policy, clavePorDefecto, setClavePorDefecto, idleWarning, keepAlive, login, logout, can, refresh }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
