import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, notifyRevisionesChanged } from '../api.js';
import { useAuth } from '../auth.jsx';

const UiCtx = createContext(null);

export function UiProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);
  const seq = useRef(0);

  const push = useCallback((type, msg, duration = 4500) => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, type, msg }]);
    if (duration > 0) setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), duration);
  }, []);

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

  const confirm = useCallback((message, { title = 'Confirmar acción', confirmText = 'Confirmar', danger = true } = {}) => new Promise((resolve) => {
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
          <div key={t.id} className={`toast ${t.type}`}>
            <span>{t.msg}</span>
            <button onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))} aria-label="Cerrar">×</button>
          </div>
        ))}
      </div>
      {confirmState && (
        <Modal title={confirmState.title} small onClose={() => closeConfirm(false)}
          footer={<>
            <button className="btn" onClick={() => closeConfirm(false)}>Cancelar</button>
            <button className={`btn ${confirmState.danger ? 'danger-solid' : 'primary'}`} onClick={() => closeConfirm(true)}>{confirmState.confirmText}</button>
          </>}>
          <p style={{ margin: 0 }}>{confirmState.message}</p>
        </Modal>
      )}
    </UiCtx.Provider>
  );
}

export const useUi = () => useContext(UiCtx);

export const Badge = ({ v }) => (v == null || v === '' ? <span className="muted">-</span> : <span className={`badge b-${v}`}>{String(v).replaceAll('_', ' ')}</span>);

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

export function Modal({ title, onClose, children, footer, small }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${small ? ' sm' : ''}`}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-close" onClick={onClose} title="Cerrar" aria-label="Cerrar ventana">×</button>
        </div>
        {children}
        {footer && <div className="foot">{footer}</div>}
      </div>
    </div>
  );
}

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

function Field({ f, value, onChange }) {
  const opts = useOptions(f.optionsFrom?.resource, f.optionsFrom?.label || ((r) => r.nombre));
  const options = f.options || opts;
  const common = { value: value ?? '', onChange: (e) => onChange(f.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value), required: f.required };
  let input;
  if (f.type === 'select' || f.optionsFrom) {
    input = (
      <select {...common}>
        <option value="">— Seleccionar —</option>
        {options.map((o) => (typeof o === 'string'
          ? <option key={o} value={o}>{o.replaceAll('_', ' ')}</option>
          : <option key={o.value} value={o.value}>{o.label}</option>))}
      </select>
    );
  } else if (f.type === 'textarea') input = <textarea {...common} />;
  else if (f.type === 'checkbox') input = <input type="checkbox" checked={!!value} onChange={common.onChange} />;
  else input = <input type={f.type || 'text'} {...common} />;
  return <div className={f.type === 'textarea' ? 'full' : ''}><label>{f.label}{f.required && ' *'}</label>{input}</div>;
}

export function FormModal({ title, fields, initial, onSave, onClose }) {
  const [data, setData] = useState(initial || {});
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true); setErr('');
    try { await onSave(data); onClose(); } catch (ex) { setErr(ex.message); } finally { setSaving(false); }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit}>
        {err && <div className="error">{err}</div>}
        <div className="form-grid">
          {fields.map((f) => <Field key={f.name} f={f} value={data[f.name]} onChange={(v) => setData((d) => ({ ...d, [f.name]: v }))} />)}
        </div>
        <div className="foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Página CRUD genérica controlada por permisos.
 * props: resource, modulo, title, columns[{key,label,render}], fields[], filters[], rowActions(row), headerActions, defaults
 */
export function CrudPage({ resource, modulo = resource, title, columns, fields, filters = [], rowActions, headerActions, defaults = {}, refreshKey = 0, isLocked }) {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState(() => searchParams.get('q') || '');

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
    api(`/${resource}${qs ? '?' + qs : ''}`).then((r) => { setRows(r); setErr(''); }).catch((e) => setErr(e.message));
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
      <div className="table-wrap">
        <table className="responsive">
          <thead><tr>{columns.map((c) => <th key={c.key}>{c.label}</th>)}<th /></tr></thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id}>
                {columns.map((c) => <td key={c.key} data-label={c.label}>{c.render ? c.render(r) : (r[c.key] ?? '-')}</td>)}
                <td className="actions-cell">
                  <div className="actions" style={{ justifyContent: 'flex-end' }}>
                    {rowActions?.(r, load)}
                    {isLocked?.(r) ? (
                      <span className="badge b-en_revision">🔒 En revisión</span>
                    ) : (
                      <>
                        {can(modulo, 'modificar') && <button className="btn sm" onClick={() => setEdit(r)}>Editar</button>}
                        {can(modulo, 'borrar') && <button className="btn sm danger" onClick={() => del(r)}>× Borrar</button>}
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!filtered.length && <tr><td colSpan={columns.length + 1} className="empty-cell muted">Sin registros</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <FormModal title={edit.id ? `Editar ${title}` : `Nuevo registro · ${title}`} fields={fields} initial={edit} onSave={save} onClose={() => setEdit(null)} />}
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
        ? <option key={o} value={o}>{o.replaceAll('_', ' ')}</option>
        : <option key={o.value} value={o.value}>{o.label}</option>))}
    </select>
  );
}
