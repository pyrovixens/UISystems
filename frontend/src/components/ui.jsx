import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { api, notifyRevisionesChanged } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Icon } from './icons.jsx';

const UiCtx = createContext(null);
const ModalCloseCtx = createContext(null);

const LABELS_ES = {
  // Estados generales e ítems
  nuevo: 'Nuevo',
  bueno: 'Bueno',
  regular: 'Regular',
  danado: 'Dañado',
  faltante: 'Faltante',
  ok: 'OK',
  // Estados de unidad y fallas
  operativa: 'Operativa',
  con_observaciones: 'Con Observaciones',
  fuera_de_servicio: 'Fuera de Servicio',
  abierta: 'Abierta',
  en_reparacion: 'En Reparación',
  cerrada: 'Cerrada',
  // Severidades y prioridades
  baja: 'Baja',
  media: 'Media',
  alta: 'Alta',
  critica: 'Crítica',
  // Estados y tipos de revisión
  pendiente: 'Pendiente',
  pendiente_firma: 'Pendiente de Firma',
  en_revision_firma: 'En Revisión de Firma',
  firmada: 'Firmada',
  validada: 'Validada',
  registro_historico: 'Registro Histórico',
  firmar: 'Firmar',
  reenviar_firma: 'Reenviar Firma',
  revisar_firma: 'Revisar Firma',
  en_revision: 'En Revisión',
  revisado: 'Revisado',
  observado: 'Observado',
  falla: 'Falla',
  chequeo: 'Chequeo',
  cuadratura: 'Cuadratura',
  conforme: 'Conforme',
  con_diferencias: 'Con Diferencias',
  sin_stock: 'Sin Stock',
  bajo: 'Stock Bajo',
  ingreso: 'Ingreso',
  entrega: 'Entrega',
  devolucion: 'Devolución',
  ajuste: 'Ajuste',
  movimiento: 'Movimiento',
  ingreso_inventario: 'Ingreso de Inventario',
  ajuste_inventario: 'Ajuste de Inventario',
  traslado_inventario: 'Traslado de Inventario',
  importacion_inventario: 'Importación de Inventario',
  // Categorías y tipos de unidad
  herramienta: 'Herramienta',
  epp: 'EPP',
  comunicaciones: 'Comunicaciones',
  medico: 'Médico',
  vehiculo: 'Vehículo',
  mobiliario: 'Mobiliario',
  infraestructura: 'Infraestructura',
  otro: 'Otro',
  oficina: 'Oficina',
  bodega: 'Bodega',
  // Acciones de auditoría y permisos
  leer: 'Leer',
  escribir: 'Escribir',
  modificar: 'Modificar',
  borrar: 'Borrar',
  crear: 'Crear',
  actualizar: 'Actualizar',
  error: 'Error',
  revisar: 'Revisar',
  login: 'Inicio de Sesión',
  logout: 'Cierre de Sesión',
  logout_inactividad: 'Cierre por Inactividad',
  login_bloqueado: 'Acceso Bloqueado',
  traslado_masivo: 'Traslado Masivo',
  modificar_masivo: 'Modificación Masiva',
  borrar_masivo: 'Eliminación Masiva',
  importar_excel: 'Importar Excel',
  cambiar_password: 'Cambiar Contraseña',
  // Módulos
  usuarios: 'Usuarios',
  roles: 'Roles',
  cuarteles: 'Cuarteles',
  unidades: 'Unidades',
  implementos: 'Implementos',
  inventario: 'Inventario',
  inventario_epp: 'Inventario EPP',
  personal: 'Personal',
  dotaciones: 'Dotaciones',
  prendas: 'Prendas',
  vestimenta: 'Vestimenta',
  chequeos: 'Chequeos',
  fallas: 'Fallas',
  revisiones: 'Revisiones',
  reglas: 'Reglas',
  reportes: 'Reportes',
  empresa: 'Empresa',
  auditoria: 'Auditoría',
};

export function formatLabel(v) {
  if (v == null || v === '') return '';
  const raw = String(v).trim();
  const key = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '_');
  if (LABELS_ES[key]) return LABELS_ES[key];
  const spaced = raw.replaceAll('_', ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function UiProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const seq = useRef(0);
  const timersRef = useRef(new Map());

  const dismissToast = useCallback((id) => {
    const t = timersRef.current.get(id);
    if (t) { clearTimeout(t); timersRef.current.delete(id); }
    setToasts((list) => list.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    setTimeout(() => {
      setToasts((list) => list.filter((x) => x.id !== id));
    }, 280);
  }, []);

  const push = useCallback((type, msg, duration = 4500) => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, type, msg, leaving: false }]);
    if (duration > 0) {
      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        dismissToast(id);
      }, duration);
      timersRef.current.set(id, timer);
    }
  }, [dismissToast]);

  useEffect(() => {
    const onToast = (e) => push(e.detail?.type || 'info', e.detail?.msg || '');
    window.addEventListener('postura:toast', onToast);
    return () => window.removeEventListener('postura:toast', onToast);
  }, [push]);

  const toast = {
    success: (m, d) => push('success', m, d),
    error: (m, d) => push('error', m, d ?? 6000),
    warn: (m, d) => push('warn', m, d ?? 6000),
    info: (m, d) => push('info', m, d),
  };

  const confirm = useCallback((message, { title = 'Confirmar Acción', confirmText = 'Confirmar', danger = true } = {}) => new Promise((resolve) => {
    setConfirmState({ title, message, confirmText, danger, resolve });
  }), []);

  const closeConfirm = (ok) => {
    confirmState?.resolve(ok);
    setConfirmState(null);
  };

  return (
    <UiCtx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}${t.leaving ? ' toast-leaving' : ''}`}>
            <span>{t.msg}</span>
            <button onClick={() => dismissToast(t.id)} aria-label="Cerrar">×</button>
          </div>
        ))}
      </div>
      {confirmState && (
        <Modal title={confirmState.title} small onClose={() => closeConfirm(false)}
          footer={(close) => <>
            <button className="btn" onClick={() => close(() => closeConfirm(false))}>Cancelar</button>
            <button className={`btn ${confirmState.danger ? 'danger-solid' : 'primary'}`} onClick={() => close(() => closeConfirm(true))}>{confirmState.confirmText}</button>
          </>}>
          <p style={{ margin: 0 }}>{confirmState.message}</p>
        </Modal>
      )}
    </UiCtx.Provider>
  );
}

export const useUi = () => useContext(UiCtx);

export const Badge = ({ v }) => {
  if (v == null || v === '') return <span className="muted">-</span>;
  const cls = String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, '_');
  return <span className={`badge b-${cls}`}>{formatLabel(v)}</span>;
};

export function SearchInput({ value, onChange, placeholder = 'Buscar…' }) {
  return (
    <span className="search-wrap">
      <input placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      {value && (
        <button type="button" className="input-clear" onClick={() => onChange('')} title="Borrar búsqueda" aria-label="Borrar búsqueda">×</button>
      )}
    </span>
  );
}

const modalStack = [];

export function Modal({ title, onClose, children, footer, small, large }) {
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const tokenRef = useRef(null);
  if (!tokenRef.current) tokenRef.current = Symbol('modal');

  const requestClose = useCallback((after) => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    setTimeout(() => {
      if (typeof after === 'function') after();
      else onClose?.();
    }, 190);
  }, [onClose]);

  useEffect(() => {
    const token = tokenRef.current;
    modalStack.push(token);
    return () => {
      const idx = modalStack.lastIndexOf(token);
      if (idx !== -1) modalStack.splice(idx, 1);
    };
  }, []);

  useEffect(() => {
    const token = tokenRef.current;
    const onKey = (e) => {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === token) {
        requestClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);

  const cls = `modal${small ? ' sm' : large ? ' lg' : ''}${closing ? ' closing' : ''}`;
  const renderedChildren = typeof children === 'function' ? children(requestClose) : children;
  const renderedFooter = typeof footer === 'function' ? footer(requestClose) : footer;

  return (
    <ModalCloseCtx.Provider value={requestClose}>
      <div className={`modal-bg${closing ? ' closing' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && requestClose()}>
        <div className={cls}>
          <div className="modal-head">
            <h2>{title}</h2>
            <button type="button" className="icon-close" onClick={() => requestClose()} title="Cerrar" aria-label="Cerrar ventana">×</button>
          </div>
          {renderedChildren}
          {renderedFooter && <div className="foot">{renderedFooter}</div>}
        </div>
      </div>
    </ModalCloseCtx.Provider>
  );
}

export const useModalClose = () => useContext(ModalCloseCtx);

/** Carga opciones { value, label } desde un recurso de la API. */
export function useOptions(resource, labelFn) {
  const [opts, setOpts] = useState([]);
  useEffect(() => {
    if (!resource) return;
    api(`/${resource}`).then((rows) => setOpts(rows.map((r) => ({ value: r.id, label: labelFn(r) })))).catch(() => setOpts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource]);
  return opts;
}

const normSearch = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function SearchSelect({
  options = [],
  value,
  onChange,
  placeholder = 'Escribir palabra clave o elegir…',
  emptyLabel = '— Sin asignar —',
  required = false,
  allowCustom = false,
  autoFocus = false,
  openOnMount = false,
  compact = false,
  onCancel,
}) {
  const [open, setOpen] = useState(!!openOnMount);
  const [query, setQuery] = useState('');
  const [hi, setHi] = useState(0);
  const [menuStyle, setMenuStyle] = useState(null);
  const wrapRef = useRef(null);
  const menuRef = useRef(null);
  const inputRef = useRef(null);

  const selected = options.find((o) => String(o.value) === String(value ?? ''));
  const displayLabel = selected ? selected.label : (allowCustom && value ? String(value) : '');

  useEffect(() => {
    if (!open) setQuery(displayLabel);
  }, [displayLabel, open]);

  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus();
      if (openOnMount) setQuery('');
    }
  }, [autoFocus, openOnMount]);

  const updateMenuPos = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuMaxH = 240;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < Math.min(menuMaxH, 180) && rect.top > spaceBelow;
    const width = Math.max(rect.width, compact ? 210 : rect.width);
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
    setMenuStyle({
      position: 'fixed',
      left,
      width,
      ...(flipUp
        ? { bottom: window.innerHeight - rect.top + 3, top: 'auto' }
        : { top: rect.bottom + 3, bottom: 'auto' }),
      zIndex: 1200,
    });
  }, [compact]);

  useEffect(() => {
    if (!open) return;
    updateMenuPos();
    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
      onCancel?.();
    };
    const onMove = () => updateMenuPos();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, updateMenuPos, onCancel]);

  const qNorm = normSearch(query);
  const tokens = qNorm ? qNorm.split(/\s+/).filter(Boolean) : [];
  const filtered = tokens.length
    ? options.filter((o) => {
      const lbl = normSearch(o.label);
      return tokens.every((tok) => lbl.includes(tok));
    })
    : options;

  const trimmedQuery = query.trim();
  const hasExactMatch = trimmedQuery && options.some((o) => normSearch(o.label) === qNorm || normSearch(o.value) === qNorm);
  const showCustomOption = allowCustom && !!trimmedQuery && !hasExactMatch;

  const choose = (val, lbl = '') => {
    onChange(val);
    setQuery(lbl);
    setOpen(false);
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      setQuery(displayLabel);
      onCancel?.();
      return;
    }
    const totalItems = filtered.length + (showCustomOption ? 1 : 0);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) { setOpen(true); setHi(0); }
      else setHi((i) => Math.min(i + 1, Math.max(0, totalItems - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHi((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (filtered[hi]) {
        choose(filtered[hi].value, filtered[hi].label);
      } else if (showCustomOption) {
        choose(trimmedQuery, trimmedQuery);
      } else if (filtered[0]) {
        choose(filtered[0].value, filtered[0].label);
      } else if (allowCustom && !trimmedQuery && !required) {
        choose('', '');
      }
    }
  };

  const onBlurCommit = () => {
    setTimeout(() => {
      if (wrapRef.current?.contains(document.activeElement) || menuRef.current?.contains(document.activeElement)) return;
      if (onCancel) {
        setOpen(false);
        onCancel();
        return;
      }
      if (!trimmedQuery) {
        if (value !== '' && value != null && !required) onChange('');
        else setQuery(displayLabel);
      } else {
        const exact = options.find((o) => normSearch(o.label) === qNorm);
        if (exact) onChange(exact.value);
        else if (allowCustom) onChange(trimmedQuery);
        else setQuery(displayLabel);
      }
      setOpen(false);
    }, 140);
  };

  const menuEl = open && menuStyle ? createPortal(
    <div ref={menuRef} className="combo-menu combo-menu-portal" role="listbox" style={menuStyle}>
      {!required && (
        <button
          type="button"
          className={`combo-item muted${!value ? ' active' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => choose('', '')}
        >
          {emptyLabel}
        </button>
      )}
      {showCustomOption && (
        <button
          type="button"
          className={`combo-item combo-item-custom${filtered.length === 0 ? ' hi' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => choose(trimmedQuery, trimmedQuery)}
        >
          + Usar «{trimmedQuery}»
        </button>
      )}
      {filtered.map((o, idx) => (
        <button
          key={o.value}
          type="button"
          className={`combo-item${String(o.value) === String(value ?? '') ? ' active' : ''}${idx === hi ? ' hi' : ''}`}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setHi(idx)}
          onClick={() => choose(o.value, o.label)}
        >
          {o.label}
        </button>
      ))}
      {!filtered.length && !showCustomOption && <div className="combo-empty">Sin coincidencias para «{query}»</div>}
    </div>,
    document.body,
  ) : null;

  return (
    <div className={`combo-wrap${compact ? ' compact' : ''}`} ref={wrapRef}>
      <input
        ref={inputRef}
        type="text"
        value={query}
        placeholder={placeholder}
        autoComplete="off"
        onFocus={() => { setOpen(true); setHi(0); if (!allowCustom) setQuery(''); }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setHi(0); }}
        onKeyDown={onKeyDown}
        onBlur={onBlurCommit}
      />
      {(value !== '' && value != null) || query ? (
        <button
          type="button"
          className="combo-btn"
          title="Limpiar"
          aria-label="Limpiar selección"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open) { setQuery(''); inputRef.current?.focus(); }
            else choose('', '');
          }}
        >
          ×
        </button>
      ) : (
        <button
          type="button"
          className="combo-btn"
          title="Mostrar opciones"
          aria-label="Mostrar opciones"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { setOpen((v) => !v); setHi(0); inputRef.current?.focus(); }}
        >
          ▾
        </button>
      )}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value ?? ''}
          onChange={() => {}}
          className="combo-hidden-req"
        />
      )}
      {menuEl}
    </div>
  );
}

function Field({ f, value, onChange, isEdit = false }) {
  const opts = useOptions(f.optionsFrom?.resource, f.optionsFrom?.label || ((r) => r.nombre));
  const [noAplica, setNoAplica] = useState(() => !!(f.allowNoAplica && isEdit && !value));
  useEffect(() => {
    if (value) setNoAplica(false);
  }, [value]);
  const options = f.options || opts;
  const listId = f.suggestions ? `dl-${f.name}` : undefined;
  const common = {
    value: value ?? '',
    placeholder: f.placeholder,
    list: listId,
    onChange: (e) => onChange(f.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value),
    required: f.required && !noAplica,
  };
  let input;
  if (f.allowNoAplica && noAplica) {
    input = <input type="text" value="No aplica" disabled className="input-na" aria-label={`${f.label}: No aplica`} />;
  } else if (f.optionsFrom || f.searchable) {
    const normOpts = options.map((o) => (typeof o === 'string' ? { value: o, label: formatLabel(o) } : o));
    input = (
      <SearchSelect
        options={normOpts}
        value={value}
        onChange={onChange}
        placeholder={f.placeholder || 'Escribir palabra clave o elegir…'}
        emptyLabel={f.emptyLabel || '— Seleccionar —'}
        required={!!f.required}
        allowCustom={!!f.allowCustom}
      />
    );
  } else if (f.type === 'select') {
    input = (
      <select {...common}>
        <option value="">{f.emptyLabel || '— Seleccionar —'}</option>
        {options.map((o) => (typeof o === 'string'
          ? <option key={o} value={o}>{formatLabel(o)}</option>
          : <option key={o.value} value={o.value}>{o.label}</option>))}
      </select>
    );
  } else if (f.type === 'textarea') input = <textarea {...common} />;
  else if (f.type === 'checkbox') input = <input type="checkbox" checked={!!value} onChange={common.onChange} />;
  else {
    input = (
      <>
        <input type={f.type || 'text'} {...common} />
        {listId && (
          <datalist id={listId}>
            {f.suggestions.map((s) => <option key={s} value={s} />)}
          </datalist>
        )}
      </>
    );
  }
  return (
    <div className={f.type === 'textarea' ? 'full' : ''}>
      {f.allowNoAplica ? (
        <div className="field-label-row">
          <label>{f.label}{f.required && !noAplica && ' *'}</label>
          <label className="field-na-chk">
            <input
              type="checkbox"
              checked={noAplica}
              onChange={(e) => {
                const checked = e.target.checked;
                setNoAplica(checked);
                if (checked) onChange('');
              }}
            />
            <span>No aplica</span>
          </label>
        </div>
      ) : (
        <label>{f.label}{f.required && ' *'}</label>
      )}
      {input}
    </div>
  );
}

function FormModalBody({ fields, initial, onSave }) {
  const requestClose = useModalClose();
  const [data, setData] = useState(initial || {});
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true); setErr('');
    try { await onSave(data); requestClose(); } catch (ex) { setErr(ex.message); } finally { setSaving(false); }
  };
  return (
    <form onSubmit={submit}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        {fields.map((f) => <Field key={f.name} f={f} value={data[f.name]} isEdit={!!initial?.id} onChange={(v) => setData((d) => ({ ...d, [f.name]: v }))} />)}
      </div>
      <div className="foot">
        <button type="button" className="btn" onClick={() => requestClose()}>Cancelar</button>
        <button className="btn primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </form>
  );
}

export function FormModal({ title, fields, initial, onSave, onClose }) {
  return (
    <Modal title={title} onClose={onClose}>
      <FormModalBody fields={fields} initial={initial} onSave={onSave} />
    </Modal>
  );
}

/**
 * Página CRUD genérica controlada por permisos.
 * props: resource, modulo, title, columns[{key,label,render}], fields[], filters[], rowActions(row), headerActions, defaults
 */
export function CrudPage({ resource, modulo = resource, title, columns, fields, filters = [], rowActions, headerActions, defaults = {}, refreshKey = 0, isLocked, selectable = false, renderBulkBar }) {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState(() => searchParams.get('q') || '');
  const [selectedIds, setSelectedIds] = useState(() => new Set());

  const fv = Object.fromEntries(filters.map((f) => [f.name, searchParams.get(f.name) || '']));
  const fvKey = JSON.stringify(fv);

  const setFilter = (name, val) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(name, val); else next.delete(name);
    setSearchParams(next, { replace: true });
  };
  const clearFilters = () => {
    setQ('');
    setSearchParams({}, { replace: true });
  };
  const hasFilters = !!q || Object.values(fv).some(Boolean);

  const load = useCallback(() => {
    const params = JSON.parse(fvKey);
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    api(`/${resource}${qs ? '?' + qs : ''}`).then((r) => {
      setRows(r);
      setErr('');
      setSelectedIds((prev) => {
        if (!prev.size) return prev;
        const valid = new Set(r.map((x) => x.id));
        const next = new Set([...prev].filter((id) => valid.has(id)));
        return next.size === prev.size ? prev : next;
      });
    }).catch((e) => setErr(e.message));
  }, [resource, fvKey, refreshKey]);
  useEffect(load, [load]);

  const save = async (data) => {
    if (edit.id) {
      await api(`/${resource}/${edit.id}`, { method: 'PUT', body: data });
      toast.success(resource === 'inventario' ? 'Inventario actualizado y escalado a Supervisor' : 'Registro actualizado');
    } else {
      await api(`/${resource}`, { method: 'POST', body: data });
      toast.success(resource === 'inventario' ? 'Ingreso registrado y escalado a Supervisor' : 'Registro creado');
    }
    if (resource === 'inventario') notifyRevisionesChanged();
    load();
  };
  const del = async (row) => {
    if (!(await confirm('¿Eliminar este registro? Esta acción no se puede deshacer.', { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/${resource}/${row.id}`, { method: 'DELETE' });
      toast.success('Registro eliminado');
      load();
    } catch (e) { toast.error(e.message); }
  };

  const filtered = q ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q.toLowerCase())) : rows;
  const selectableRows = selectable ? filtered.filter((r) => !isLocked?.(r)) : [];
  const selectedRows = selectable ? rows.filter((r) => selectedIds.has(r.id)) : [];
  const allVisibleSelected = selectable && selectableRows.length > 0 && selectableRows.every((r) => selectedIds.has(r.id));

  const toggleSelect = (id) => setSelectedIds((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((s) => {
        const n = new Set(s);
        selectableRows.forEach((r) => n.delete(r.id));
        return n;
      });
    } else {
      setSelectedIds((s) => new Set([...s, ...selectableRows.map((r) => r.id)]));
    }
  };
  const clearSelection = () => setSelectedIds(new Set());

  return (
    <>
      <div className="page-head">
        <h1>{title} <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>({filtered.length})</span></h1>
        <div className="actions">
          {headerActions}
          {can(modulo, 'escribir') && <button className="btn primary" onClick={() => setEdit({ ...defaults })}>+ Nuevo</button>}
        </div>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="filters">
        <SearchInput value={q} onChange={setQ} />
        {filters.map((f) => (f.type === 'toggle'
          ? <button key={f.name} type="button" className={`filter-toggle${fv[f.name] === '1' ? ' active' : ''}`}
              onClick={() => setFilter(f.name, fv[f.name] === '1' ? '' : '1')}>{f.label}</button>
          : <FilterSelect key={f.name} f={f} value={fv[f.name]} onChange={(v) => setFilter(f.name, v)} />))}
        {hasFilters && <button type="button" className="btn sm" onClick={clearFilters}>× Limpiar</button>}
      </div>
      {selectable && selectedRows.length > 0 && renderBulkBar?.({
        selectedRows,
        allVisibleSelected,
        visibleCount: selectableRows.length,
        toggleSelectAll,
        clearSelection,
        reload: load,
      })}
      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              {selectable && (
                <th style={{ width: 34 }}>
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    title="Seleccionar todos los visibles"
                    aria-label="Seleccionar todos los visibles"
                  />
                </th>
              )}
              {columns.map((c) => <th key={c.key}>{c.label}</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const locked = !!isLocked?.(r);
              const checked = selectable && selectedIds.has(r.id);
              return (
                <tr key={r.id} className={checked ? 'row-selected' : undefined}>
                  {selectable && (
                    <td data-label="Sel.">
                      <input
                        type="checkbox"
                        disabled={locked}
                        checked={checked}
                        onChange={() => toggleSelect(r.id)}
                        aria-label={`Seleccionar registro ${r.id}`}
                      />
                    </td>
                  )}
                  {columns.map((c) => <td key={c.key} data-label={c.label}>{c.render ? c.render(r) : (r[c.key] ?? '-')}</td>)}
                  <td className="actions-cell">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      {rowActions?.(r, load)}
                      {locked ? (
                        <span className="badge b-en_revision"><Icon name="lock" size={12} /> En Revisión</span>
                      ) : (
                        <>
                          {can(modulo, 'modificar') && <button className="btn sm" onClick={() => setEdit(r)}>Editar</button>}
                          {can(modulo, 'borrar') && <button className="btn sm danger" onClick={() => del(r)}>× Borrar</button>}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!filtered.length && <tr><td colSpan={columns.length + 1 + (selectable ? 1 : 0)} className="empty-cell muted">Sin registros</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <FormModal title={edit.id ? `Editar ${title}` : `Nuevo Registro · ${title}`} fields={fields} initial={edit} onSave={save} onClose={() => setEdit(null)} />}
    </>
  );
}

function FilterSelect({ f, value, onChange }) {
  const opts = useOptions(f.optionsFrom?.resource, f.optionsFrom?.label || ((r) => r.nombre));
  const options = f.options || opts;
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{f.label}: todos</option>
      {options.map((o) => (typeof o === 'string'
        ? <option key={o} value={o}>{formatLabel(o)}</option>
        : <option key={o.value} value={o.value}>{o.label}</option>))}
    </select>
  );
}
