import React, { useState, useEffect, useRef } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, NavLink, Navigate, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import './styles.css';
import { AuthProvider, useAuth } from './auth.jsx';
import { ThemeProvider, useTheme, PersonalizarModal } from './theme.jsx';
import { UiProvider, Badge, Modal } from './components/ui.jsx';
import { Icon } from './components/icons.jsx';
import { api, notifyRevisionesChanged } from './api.js';
import { Cuarteles, Unidades, Dotaciones, Reglas } from './pages/crud.jsx';
import { Personal, Prendas, Vestimenta, PersonalFicha } from './pages/prendas.jsx';
import { Inventario, Implementos } from './pages/inventario.jsx';
import { Dashboard, Chequeos, Fallas, Roles, Usuarios, Auditoria, Perfil } from './pages/main.jsx';
import { UnidadFicha } from './pages/ficha.jsx';
import { Revisiones } from './pages/revisiones.jsx';

// Menú: [ramaId, etiquetaGrupo, [[ruta, etiqueta, módulo requerido (leer), componente]]]
const MENU = [
  ['general', 'General', [
    ['/', 'Panel de Control', null, Dashboard],
    ['/revisiones', 'Revisión Supervisor', null, Revisiones],
  ]],
  ['operacion', 'Operación', [
    ['/cuarteles', 'Cuarteles', 'cuarteles', Cuarteles], ['/unidades', 'Unidades / Oficinas', 'unidades', Unidades],
    ['/dotaciones', 'Dotaciones', 'dotaciones', Dotaciones],
  ]],
  ['inventario', 'Inventario', [
    ['/inventario', 'Inventario por Unidad', 'inventario', Inventario], ['/implementos', 'Inventario General', 'implementos', Implementos],
    ['/chequeos', 'Chequeo y Cuadratura', 'chequeos', Chequeos], ['/fallas', 'Reportes de Falla', 'fallas', Fallas],
  ]],
  ['personal', 'Personal', [
    ['/personal', 'Personal', 'personal', Personal], ['/vestimenta', 'Vestimenta', 'vestimenta', Vestimenta],
    ['/prendas', 'Catálogo de Prendas', 'prendas', Prendas],
  ]],
  ['administracion', 'Administración', [
    ['/usuarios', 'Usuarios', 'usuarios', Usuarios], ['/roles', 'Roles y Permisos', 'roles', Roles],
    ['/reglas', 'Reglas de Medidas', 'reglas', Reglas], ['/auditoria', 'Auditoría', 'auditoria', Auditoria],
  ]],
];

function MiningIcon({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect width="64" height="64" rx="14" fill="#1f2937" stroke="#f59e0b" strokeWidth="2.5" />
      <path d="M19 47L43 23" stroke="#f59e0b" strokeWidth="5" strokeLinecap="round" />
      <path d="M45 47L21 23" stroke="#d97706" strokeWidth="5" strokeLinecap="round" />
      <path d="M34 14C41 16 47 22 49 29L43.5 31C41.5 25.5 37.5 21.5 32 19.5L34 14Z" fill="#f3f4f6" />
      <path d="M30 14C23 16 17 22 15 29L20.5 31C22.5 25.5 26.5 21.5 32 19.5L30 14Z" fill="#e5e7eb" />
      <circle cx="32" cy="34" r="3.2" fill="#f87171" />
    </svg>
  );
}

const RAZON_LOGIN = {
  inactividad: { cls: 'warn', msg: 'Tu sesión se cerró por inactividad. Vuelve a iniciar sesión.' },
  reinicio: { cls: 'info', msg: 'Inicia sesión nuevamente para continuar.' },
  expirada: { cls: 'warn', msg: 'Tu sesión expiró. Inicia sesión nuevamente.' },
  cerrada: { cls: 'info', msg: 'Sesión cerrada correctamente.' },
};

const LOGIN_FEATURES = [
  {
    icon: 'truck',
    title: 'Unidades e Inventario',
    desc: 'Control por cajoneras, cuadraturas y alertas preventivas en tiempo real.',
  },
  {
    icon: 'layers',
    title: 'Personal y Vestimenta',
    desc: 'Asignación unitaria por ficha, líneas de EPP y control de vencimientos.',
  },
  {
    icon: 'checkCircle',
    title: 'Supervisión y Auditoría',
    desc: 'Escalamientos operativos, trazabilidad completa y avisos por postura.',
  },
];

function Login() {
  const { login, user } = useAuth();
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const stageRef = useRef(null);
  const [f, setF] = useState({ username: '', password: '' });
  const [showPw, setShowPw] = useState(false);
  const [capsOn, setCapsOn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [err, setErr] = useState('');
  if (user) return <Navigate to="/" replace />;

  const razon = RAZON_LOGIN[searchParams.get('razon') || ''];
  const checkCaps = (e) => { if (e.getModifierState) setCapsOn(e.getModifierState('CapsLock')); };

  const onPointerMove = (e) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    el.style.setProperty('--mx', `${x.toFixed(1)}%`);
    el.style.setProperty('--my', `${y.toFixed(1)}%`);
  };

  const triggerError = (msg) => {
    setErr(msg);
    setShaking(false);
    requestAnimationFrame(() => setShaking(true));
    setTimeout(() => setShaking(false), 450);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!f.username.trim() || !f.password) return triggerError('Ingrese usuario y contraseña.');
    setSubmitting(true); setErr('');
    try {
      await login(f.username.trim(), f.password);
      nav('/', { replace: true });
    } catch (ex) {
      triggerError(ex.message);
      setSubmitting(false);
    }
  };

  return (
    <div className="login-bg" ref={stageRef} onMouseMove={onPointerMove}>
      <div className="login-ambient" aria-hidden="true">
        <span className="login-orb login-orb-1" />
        <span className="login-orb login-orb-2" />
        <span className="login-orb login-orb-3" />
        <div className="login-grid" />
        <div className="login-spotlight" />
        <div className="login-beam" />
      </div>

      <div className="login-shell">
        <section className="login-hero" aria-label="Presentación del sistema">
          <div className="login-pill">
            <span className="login-status-dot" aria-hidden="true" />
            <span>Plataforma Operativa · En Línea</span>
          </div>

          <div className="login-hero-brand">
            <div className="login-emblem">
              <MiningIcon size={44} />
            </div>
            <div>
              <h1 className="login-title">IUP <span>Sistema</span></h1>
              <p className="login-subtitle">Sistema de Gestión de Posturas</p>
            </div>
          </div>

          <p className="login-lead">
            Gestión centralizada de cuarteles, unidades, inventario por cajoneras, dotaciones y equipamiento personal con trazabilidad en vivo.
          </p>

          <div className="login-feats">
            {LOGIN_FEATURES.map((feat, idx) => (
              <div key={feat.title} className="login-feat" style={{ '--stagger': idx }}>
                <span className="login-feat-ico">
                  <Icon name={feat.icon} size={17} />
                </span>
                <div>
                  <div className="login-feat-t">{feat.title}</div>
                  <div className="login-feat-d">{feat.desc}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="login-hero-foot">
            <Icon name="lock" size={13} />
            <span>Acceso institucional restringido · Sesión protegida y auditada</span>
          </div>
        </section>

        <form
          className={`login-card${shaking ? ' shake' : ''}`}
          onSubmit={submit}
          autoComplete="on"
        >
          <div className="login-card-head">
            <div className="login-card-mobile-brand">
              <div className="login-emblem sm"><MiningIcon size={30} /></div>
              <div>
                <div className="login-title sm">IUP <span>Sistema</span></div>
                <div className="login-subtitle sm">Sistema de Gestión de Posturas</div>
              </div>
            </div>
            <h2>Iniciar Sesión</h2>
            <p>Ingresa tus credenciales para acceder al panel operativo.</p>
          </div>

          {razon && !err && (
            <div className={`login-alert ${razon.cls}`}>
              <Icon name={razon.cls === 'warn' ? 'clock' : 'info'} size={15} />
              <span>{razon.msg}</span>
            </div>
          )}
          {err && (
            <div className="login-alert err" role="alert">
              <Icon name="alert" size={15} />
              <span>{err}</span>
            </div>
          )}

          <div className="login-field">
            <label htmlFor="login-user">Usuario</label>
            <div className="login-input-wrap">
              <span className="login-input-ico"><Icon name="user" size={15} /></span>
              <input
                id="login-user"
                autoFocus
                autoComplete="username"
                placeholder="Nombre de usuario"
                value={f.username}
                onChange={(e) => setF({ ...f, username: e.target.value })}
              />
            </div>
          </div>

          <div className="login-field">
            <label htmlFor="login-pass">Contraseña</label>
            <div className="login-input-wrap">
              <span className="login-input-ico"><Icon name="lock" size={15} /></span>
              <input
                id="login-pass"
                type={showPw ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="••••••••"
                value={f.password}
                onKeyUp={checkCaps}
                onKeyDown={checkCaps}
                onChange={(e) => setF({ ...f, password: e.target.value })}
              />
              <button
                type="button"
                className="login-pw-toggle"
                onClick={() => setShowPw((v) => !v)}
                title={showPw ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                aria-label="Mostrar u ocultar contraseña"
              >
                <Icon name={showPw ? 'eyeOff' : 'eye'} size={16} />
              </button>
            </div>
            {capsOn && (
              <div className="login-caps">
                <Icon name="alert" size={13} />
                <span>Bloq Mayús (Caps Lock) activado</span>
              </div>
            )}
          </div>

          <button className="login-submit" disabled={submitting}>
            {submitting ? (
              <>
                <span className="login-spinner" aria-hidden="true" />
                <span>Verificando acceso…</span>
              </>
            ) : (
              <span>Ingresar al Sistema</span>
            )}
          </button>

          <div className="login-card-foot">
            <Icon name="lock" size={12} />
            <span>Conexión segura · Control de inactividad activo</span>
          </div>
        </form>
      </div>
    </div>
  );
}

function Layout() {
  const { user, logout, can, idleWarning, idleTotalWarn, keepingAlive, keepAlive, clavePorDefecto, setClavePorDefecto } = useAuth();
  const { resolved, toggleMode } = useTheme();
  const loc = useLocation();
  const isSup = can('revisiones', 'modificar');
  const [fallas, setFallas] = useState(0);
  const [revPend, setRevPend] = useState(0);
  const [notifs, setNotifs] = useState({ no_leidas: 0, items: [] });
  const [showNotifs, setShowNotifs] = useState(false);
  const [closingNotifs, setClosingNotifs] = useState(false);
  const [leavingClaveBanner, setLeavingClaveBanner] = useState(false);
  const [showTheme, setShowTheme] = useState(false);
  const [leavingIds, setLeavingIds] = useState(() => new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('iup_sidebar_collapsed') === '1'; } catch { return false; }
  });
  const notifRef = useRef(null);
  const lastNotifIdRef = useRef(0);

  const toggleSidebar = () => {
    if (window.innerWidth <= 1024) {
      setMenuOpen((v) => !v);
    } else {
      setCollapsed((v) => {
        const next = !v;
        try { localStorage.setItem('iup_sidebar_collapsed', next ? '1' : '0'); } catch { /* ignore */ }
        return next;
      });
    }
  };

  const closeNotifs = () => {
    if (!showNotifs || closingNotifs) return;
    setClosingNotifs(true);
    setTimeout(() => {
      setShowNotifs(false);
      setClosingNotifs(false);
    }, 180);
  };
  const toggleNotifs = () => {
    if (showNotifs) closeNotifs();
    else { setClosingNotifs(false); setShowNotifs(true); }
  };
  const dismissClaveBanner = () => {
    setLeavingClaveBanner(true);
    setTimeout(() => {
      setClavePorDefecto(false);
      setLeavingClaveBanner(false);
    }, 280);
  };

  useEffect(() => { setMenuOpen(false); setShowNotifs(false); setClosingNotifs(false); }, [loc.pathname]);

  useEffect(() => {
    if (!showNotifs) return;
    const onDown = (e) => { if (notifRef.current && !notifRef.current.contains(e.target)) closeNotifs(); };
    const onKey = (e) => { if (e.key === 'Escape') closeNotifs(); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [showNotifs, closingNotifs]); // eslint-disable-line

  useEffect(() => {
    const loadFallas = (silent = false) => can('fallas') && api('/fallas?estado=activas', { silent }).then((r) => setFallas(r.length)).catch(() => { });
    const loadRevs = (silent = false) => api('/revisiones/resumen', { silent }).then((r) => setRevPend(r.activas || 0)).catch(() => { });
    const loadNotifs = (silent = false) => api('/notificaciones', { silent }).then((res) => {
      const topId = res?.items?.[0]?.id || 0;
      if (lastNotifIdRef.current > 0 && topId > lastNotifIdRef.current) {
        window.dispatchEvent(new Event('postura:inventario-changed'));
      }
      if (topId > lastNotifIdRef.current) lastNotifIdRef.current = topId;
      setNotifs(res);
    }).catch(() => { });
    loadFallas(true);
    loadRevs(true);
    loadNotifs(true);
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      loadFallas(true);
      loadRevs(true);
      loadNotifs(true);
    }, 15000);
    const onRev = () => { loadRevs(false); loadNotifs(false); };
    const onFal = () => loadFallas(false);
    window.addEventListener('postura:fallas-changed', onFal);
    window.addEventListener('postura:revisiones-changed', onRev);
    return () => {
      clearInterval(t);
      window.removeEventListener('postura:fallas-changed', onFal);
      window.removeEventListener('postura:revisiones-changed', onRev);
    };
  }, []); // eslint-disable-line

  const unreadNotifs = notifs.items.filter((x) => !x.leida);

  const marcarUnaLeida = async (id) => {
    setLeavingIds((s) => new Set(s).add(id));
    api(`/notificaciones/${id}/leer`, { method: 'PUT' }).catch(() => { });
    setTimeout(() => {
      setNotifs((s) => ({
        no_leidas: Math.max(0, s.no_leidas - 1),
        items: s.items.map((x) => (x.id === id ? { ...x, leida: 1 } : x)),
      }));
      setLeavingIds((s) => { const n = new Set(s); n.delete(id); return n; });
      notifyRevisionesChanged();
    }, 300);
  };

  const marcarTodasLeidas = async () => {
    const ids = unreadNotifs.map((x) => x.id);
    if (!ids.length) return;
    setLeavingIds((s) => new Set([...s, ...ids]));
    api('/notificaciones/leer-todas', { method: 'PUT' }).catch(() => { });
    setTimeout(() => {
      setNotifs((s) => ({ no_leidas: 0, items: s.items.map((x) => ({ ...x, leida: 1 })) }));
      setLeavingIds(new Set());
      notifyRevisionesChanged();
    }, 300);
  };

  const visible = (mod, to) => {
    if (to === '/implementos' && user?.cuartel_restringido) return false;
    return !mod || can(mod, 'leer');
  };
  const hasRama = (ramaId) => !Array.isArray(user?.ramas) || user.ramas.includes(ramaId);
  const visibleGroups = MENU
    .filter(([ramaId]) => hasRama(ramaId))
    .map(([ramaId, group, items]) => [ramaId, group, items.filter(([to, , mod]) => visible(mod, to))])
    .filter(([, , items]) => items.length > 0);
  const visibleRoutes = visibleGroups.flatMap(([, , items]) => items);
  const hasRoot = visibleRoutes.some(([to]) => to === '/');
  const firstRoute = visibleRoutes[0]?.[0] || '/perfil';

  return (
    <div className={`layout${collapsed ? ' sidebar-collapsed' : ''}`}>
      <div className={`sidebar-backdrop${menuOpen ? ' open' : ''}`} onClick={() => setMenuOpen(false)} />
      <aside className={`sidebar${menuOpen ? ' open' : ''}`}>
        <div className="brand">
          <span className="brand-logo"><MiningIcon size={28} /><span>IUP <span>Sistema</span></span></span>
          <button className="close-btn" onClick={() => setMenuOpen(false)} aria-label="Cerrar menú">×</button>
        </div>
        {visibleGroups.map(([ramaId, group, its]) => (
          <div key={ramaId}><div className="group">{group}</div>
            {its.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === '/'}>
                <span>{to === '/revisiones' && !isSup ? 'En Revisión (Míos)' : label}</span>
                {to === '/fallas' && fallas > 0 && <span className="pill-count">{fallas}</span>}
                {to === '/revisiones' && revPend > 0 && <span className="pill-count">{revPend}</span>}
              </NavLink>
            ))}</div>
        ))}
      </aside>
      <div className="main">
        <div className="topbar">
          <div className="topbar-left">
            <button className="menu-btn" onClick={toggleSidebar} title={collapsed ? 'Mostrar menú lateral' : 'Esconder menú lateral'} aria-label="Mostrar u ocultar menú lateral">
              <Icon name="menu" size={18} />
            </button>
            <span className="topbar-brand"><MiningIcon size={24} /><span>IUP <span>Sistema</span></span></span>
          </div>
          <div className="topbar-right">
            <button type="button" className="btn sm icon-btn" onClick={toggleMode} title={resolved === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'} aria-label="Cambiar modo claro u oscuro">
              <Icon name={resolved === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
            <button type="button" className="btn sm icon-btn" onClick={() => setShowTheme(true)} title="Personalizar apariencia" aria-label="Personalizar apariencia">
              <Icon name="sliders" size={16} />
            </button>
            <div className="notif-anchor" ref={notifRef}>
              <button type="button" className="btn sm" onClick={toggleNotifs} title="Avisos de Estatus" aria-expanded={showNotifs}>
                <Icon name="bell" size={15} /> {notifs.no_leidas > 0 && <span className="pill-count">{notifs.no_leidas}</span>}
              </button>
              {showNotifs && (
                <div className={`notif-popover${closingNotifs ? ' closing' : ''}`} role="dialog" aria-label="Avisos de Estatus">
                  <div className="notif-pop-head">
                    <span>Avisos ({unreadNotifs.length})</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {unreadNotifs.length > 0 && (
                        <button type="button" className="btn sm" style={{ minHeight: '1.85rem', padding: '0.15rem 0.55rem', fontSize: '0.75rem' }} onClick={marcarTodasLeidas}>
                          Marcar Leídas
                        </button>
                      )}
                      <button type="button" className="icon-close sm" onClick={closeNotifs} title="Cerrar" aria-label="Cerrar avisos">×</button>
                    </div>
                  </div>
                  <div className="notif-pop-body">
                    {!unreadNotifs.length && <p className="muted" style={{ margin: '0.6rem', textAlign: 'center', fontSize: '0.82rem' }}>Sin avisos nuevos.</p>}
                    {unreadNotifs.map((n) => (
                      <div key={n.id} className={`notif-item ${n.estado_nuevo === 'observado' ? 'alta' : n.estado_nuevo === 'revisado' ? 'baja' : 'media'}${leavingIds.has(n.id) ? ' notif-leaving' : ''}`}>
                        <div style={{ minWidth: 0 }}>
                          <div className="nt"><Badge v={n.estado_nuevo} /> <span>{n.titulo}</span></div>
                          <div className="nm">{n.mensaje}</div>
                          <div className="nf">{n.fecha}</div>
                        </div>
                        <button type="button" className="notif-check" title="Descartar / marcar como leída" aria-label="Descartar aviso" onClick={() => marcarUnaLeida(n.id)}>×</button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {user?.cuartel_restringido && user?.cuartel && (
              <span className="badge b-en_revision" title="Tu cuenta está asignada exclusivamente a este cuartel"><Icon name="building" size={12} /> {user.cuartel}</span>
            )}
            <NavLink to="/perfil" className="topbar-user"><Icon name="user" size={15} /> {user.nombre || user.username} <span className="muted rol-tag">· {user.rol}</span></NavLink>
            <button className="btn sm" onClick={logout}>Salir</button>
          </div>
        </div>
        <div className="content">
          {clavePorDefecto && (
            <div className={`error anim-banner${leavingClaveBanner ? ' notif-leaving' : ''}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="inline-ico-text"><Icon name="alert" size={15} /> Estás usando la contraseña inicial por defecto. Por seguridad, cámbiala en <NavLink to="/perfil" className="link-primary">Mi Perfil</NavLink>.</span>
              <button type="button" className="icon-close sm" onClick={dismissClaveBanner} aria-label="Cerrar aviso">×</button>
            </div>
          )}
          <Routes>
            {visibleRoutes.map(([to, , , C]) => <Route key={to} path={to} element={<C />} />)}
            {!hasRoot && <Route path="/" element={<Navigate to={firstRoute} replace />} />}
            {visible('unidades') && <Route path="/unidades/:id" element={<UnidadFicha />} />}
            {visible('personal') && <Route path="/personal/:id" element={<PersonalFicha />} />}
            <Route path="/perfil" element={<Perfil />} />
            <Route path="*" element={<p>Página no encontrada o sin permiso.</p>} />
          </Routes>
        </div>
      </div>
      {showTheme && <PersonalizarModal onClose={() => setShowTheme(false)} />}
      {idleWarning !== null && (() => {
        const mins = Math.floor(idleWarning / 60);
        const secs = String(idleWarning % 60).padStart(2, '0');
        const pct = Math.max(0, Math.min(100, Math.round((idleWarning / Math.max(1, idleTotalWarn)) * 100)));
        const urgent = idleWarning <= 20;
        return (
          <div className="idle-overlay" role="alertdialog" aria-modal="true" aria-labelledby="idle-title">
            <div className={`idle-card${urgent ? ' urgent' : ''}`}>
              <div className="idle-head">
                <span className="idle-icon" aria-hidden="true"><Icon name="clock" size={20} /></span>
                <div>
                  <h2 id="idle-title">Tu sesión se cerrará por inactividad</h2>
                  <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.82rem' }}>
                    Si sigues trabajando en el sistema, presiona el botón para continuar.
                  </p>
                </div>
              </div>
              <div className="idle-timer-box">
                <div className={`idle-clock${urgent ? ' urgent' : ''}`}>{mins}:{secs}</div>
                <div className="idle-bar-track">
                  <div className={`idle-bar-fill${urgent ? ' urgent' : ''}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
              <div className="idle-actions">
                <button type="button" className="btn" disabled={keepingAlive} onClick={() => logout('manual')}>Cerrar Sesión</button>
                <button type="button" className="btn primary" autoFocus disabled={keepingAlive} onClick={keepAlive}>
                  {keepingAlive ? 'Manteniendo…' : <><Icon name="check" size={14} /> Mantener Sesión Abierta</>}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function Root() {
  const { user, loading } = useAuth();
  if (loading) return <p style={{ padding: 24 }}>Cargando…</p>;
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/*" element={user ? <Layout /> : <Navigate to="/login" />} />
    </Routes>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <UiProvider>
            <Root />
          </UiProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
