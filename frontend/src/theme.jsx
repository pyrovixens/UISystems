import { createContext, useContext, useEffect, useState } from 'react';
import { Modal } from './components/ui.jsx';
import { Icon } from './components/icons.jsx';

const STORAGE_KEY = 'iup_theme_prefs';

export const ACCENTS = [
  { id: 'rojo', label: 'Rojo', primary: '#b91c1c', dark: '#7f1d1d', soft: 'rgba(185,28,28,.12)', light: '#f87171' },
  { id: 'cobre', label: 'Cobre / Minero', primary: '#d97706', dark: '#92400e', soft: 'rgba(217,119,6,.15)', light: '#fbbf24' },
  { id: 'azul', label: 'Azul Industrial', primary: '#1d4ed8', dark: '#1e3a8a', soft: 'rgba(29,78,216,.14)', light: '#60a5fa' },
  { id: 'verde', label: 'Verde Seguridad', primary: '#15803d', dark: '#14532d', soft: 'rgba(21,128,61,.14)', light: '#4ade80' },
  { id: 'grafito', label: 'Grafito', primary: '#334155', dark: '#1e293b', soft: 'rgba(51,65,85,.15)', light: '#94a3b8' },
  { id: 'morado', label: 'Violeta', primary: '#7c3aed', dark: '#5b21b6', soft: 'rgba(124,58,237,.14)', light: '#a78bfa' },
];

export const DEFAULT_PREFS = {
  mode: 'light',       // light | dark | auto
  accent: 'rojo',      // ACCENTS[].id
  density: 'normal',   // compact | normal | touch
  scale: 1,            // 0.9 | 1 | 1.1 | 1.2
  sidebar: 'dark',     // dark | match
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFS;
  }
}

function resolveTheme(mode) {
  if (mode === 'auto') {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return mode === 'dark' ? 'dark' : 'light';
}

export function applyPrefs(prefs) {
  const root = document.documentElement;
  const resolved = resolveTheme(prefs.mode);
  const acc = ACCENTS.find((a) => a.id === prefs.accent) || ACCENTS[0];

  root.dataset.theme = resolved;
  root.dataset.density = prefs.density || 'normal';
  root.dataset.sidebar = prefs.sidebar || 'dark';
  root.style.setProperty('--rojo', acc.primary);
  root.style.setProperty('--rojo-osc', acc.dark);
  root.style.setProperty('--accent-soft', acc.soft);
  root.style.setProperty('--accent-light', acc.light);
  root.style.setProperty('--font-scale', String(prefs.scale || 1));

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0f172a' : '#111827');
}

// Aplicar de inmediato antes de montar React para evitar destello
applyPrefs(loadPrefs());

const ThemeCtx = createContext(null);

export function ThemeProvider({ children }) {
  const [prefs, setPrefs] = useState(loadPrefs);
  const [resolved, setResolved] = useState(() => resolveTheme(prefs.mode));

  useEffect(() => {
    applyPrefs(prefs);
    setResolved(resolveTheme(prefs.mode));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
  }, [prefs]);

  useEffect(() => {
    if (prefs.mode !== 'auto' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { applyPrefs(prefs); setResolved(resolveTheme('auto')); };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [prefs]);

  const update = (patch) => setPrefs((p) => ({ ...p, ...patch }));
  const toggleMode = () => update({ mode: resolved === 'dark' ? 'light' : 'dark' });
  const reset = () => setPrefs(DEFAULT_PREFS);

  return (
    <ThemeCtx.Provider value={{ prefs, resolved, update, toggleMode, reset }}>
      {children}
    </ThemeCtx.Provider>
  );
}

export const useTheme = () => useContext(ThemeCtx);

export function PersonalizarPanel() {
  const { prefs, update, reset } = useTheme();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div>
        <label>Tema de Color</label>
        <div className="seg-group">
          {[['light', 'sun', 'Claro'], ['dark', 'moon', 'Oscuro'], ['auto', 'monitor', 'Automático']].map(([v, ico, lbl]) => (
            <button key={v} type="button" className={`seg-btn${prefs.mode === v ? ' active' : ''}`} onClick={() => update({ mode: v })}>
              <Icon name={ico} size={14} /> {lbl}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label>Color Principal</label>
        <div className="swatch-grid">
          {ACCENTS.map((a) => (
            <button key={a.id} type="button" className={`swatch${prefs.accent === a.id ? ' active' : ''}`} onClick={() => update({ accent: a.id })}>
              <span className="swatch-dot" style={{ background: a.primary }} />
              <span>{a.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <label>Densidad de Interfaz</label>
        <div className="seg-group">
          {[['compact', 'Compacta'], ['normal', 'Normal'], ['touch', 'Táctil (Tablet)']].map(([v, lbl]) => (
            <button key={v} type="button" className={`seg-btn${prefs.density === v ? ' active' : ''}`} onClick={() => update({ density: v })}>{lbl}</button>
          ))}
        </div>
      </div>

      <div>
        <label>Tamaño de Texto</label>
        <div className="seg-group">
          {[[0.9, '90%'], [1, '100%'], [1.1, '110%'], [1.2, '120%']].map(([v, lbl]) => (
            <button key={v} type="button" className={`seg-btn${Number(prefs.scale) === v ? ' active' : ''}`} onClick={() => update({ scale: v })}>{lbl}</button>
          ))}
        </div>
      </div>

      <div>
        <label>Menú Lateral</label>
        <div className="seg-group">
          {[['dark', 'Oscuro clásico'], ['match', 'A juego con el tema']].map(([v, lbl]) => (
            <button key={v} type="button" className={`seg-btn${prefs.sidebar === v ? ' active' : ''}`} onClick={() => update({ sidebar: v })}>{lbl}</button>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 4 }}>
        <button type="button" className="btn sm" onClick={reset}>Restablecer valores por defecto</button>
      </div>
    </div>
  );
}

export function PersonalizarModal({ onClose }) {
  return (
    <Modal title="Personalizar Apariencia" small onClose={onClose}
      footer={(close) => <button className="btn primary" onClick={() => close()}>Listo</button>}>
      <PersonalizarPanel />
    </Modal>
  );
}
