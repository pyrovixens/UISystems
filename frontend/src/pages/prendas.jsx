import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, openPdf } from '../api.js';
import { Badge, FormModal, Modal, SearchInput, SearchSelect, useModalClose, useOptions, useUi, formatLabel } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { FichasPersonalTab, DetalleHistorialPersonalModal } from './entregasEpp.jsx';

function ModalCancelBtn({ label = 'Cancelar' }) {
  const close = useModalClose();
  return <button type="button" className="btn" onClick={() => close?.()}>{label}</button>;
}
import { useAuth } from '../auth.jsx';

const ESTADOS_ITEM = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'];
const nombrePersona = (r) => `${r.nombre || ''} ${r.apellido || ''}`.trim();
const normText = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const isPrendaEpp = (tipo) => normText(tipo) === 'epp';

function renderTallaOModelo(v) {
  if (isPrendaEpp(v.prenda_tipo || v.linea)) {
    const mod = v.modelo || v.prenda_modelo;
    return mod
      ? <span><span className="muted" style={{ fontSize: '0.73rem' }}>Mod. </span>{mod}</span>
      : <span className="muted">-</span>;
  }
  return v.talla || <span className="muted">-</span>;
}

const todayIso = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const addMonthsIso = (isoDate, months) => {
  if (!isoDate || !months || Number(months) <= 0) return '';
  const parts = String(isoDate).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setMonth(d.getMonth() + Number(months));
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const formatTipoPath = (tipo, sublinea) => {
  if (tipo && sublinea) return `${tipo} › ${sublinea}`;
  return tipo || sublinea || '';
};

const formatPrendaOption = (p) => {
  const mm = [p.marca, p.modelo].filter(Boolean).join(' ');
  return mm ? `${p.nombre} · ${mm}` : p.nombre;
};

// ===================== Selector expandible de Línea / Sublínea =====================
export function TipoPrendaTreeSelect({
  lineas = [],
  tipo = '',
  sublinea = '',
  onChange,
  placeholder = 'Seleccionar Línea Principal › Sublínea…',
  emptyLabel = '— Sin tipo asignado —',
  onManage = null,
  canManage = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());
  const wrapRef = useRef(null);
  const searchRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      // Auto-expandir la línea actualmente seleccionada al abrir
      if (tipo) {
        const ln = lineas.find((l) => normText(l.nombre) === normText(tipo));
        if (ln) setExpanded((prev) => new Set(prev).add(ln.id));
      }
      setTimeout(() => searchRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [open, tipo, lineas]);

  const toggleExpand = (id, e) => {
    e.stopPropagation();
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const qNorm = normText(query);
  const visibleLineas = useMemo(() => {
    if (!qNorm) return lineas;
    return lineas
      .map((ln) => {
        const lineMatch = normText(ln.nombre).includes(qNorm);
        const matchingSubs = (ln.sublineas || []).filter((s) => normText(s.nombre).includes(qNorm));
        if (lineMatch) return ln;
        if (matchingSubs.length) return { ...ln, sublineas: matchingSubs };
        return null;
      })
      .filter(Boolean);
  }, [lineas, qNorm]);

  const choose = (nextTipo, nextSub = '') => {
    onChange({ tipo: nextTipo, sublinea: nextSub });
    setOpen(false);
  };

  const label = formatTipoPath(tipo, sublinea);

  return (
    <div className="tree-select" ref={wrapRef}>
      <button
        type="button"
        className={`tree-trigger${open ? ' open' : ''}${!label ? ' placeholder' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="tree-trigger-text">{label || placeholder}</span>
        <span className="tree-trigger-actions">
          {label && (
            <span
              role="button"
              tabIndex={-1}
              className="tree-clear"
              title="Limpiar tipo"
              onClick={(e) => { e.stopPropagation(); choose('', ''); }}
            >
              ×
            </span>
          )}
          <span className="tree-caret">{open ? '▴' : '▾'}</span>
        </span>
      </button>

      {open && (
        <div className="tree-menu" role="listbox">
          <div className="tree-search">
            <input
              ref={searchRef}
              type="text"
              placeholder="Buscar línea o sublínea…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="tree-list">
            <button
              type="button"
              className={`tree-node-btn muted${!tipo && !sublinea ? ' active' : ''}`}
              onClick={() => choose('', '')}
            >
              {emptyLabel}
            </button>

            {visibleLineas.map((ln) => {
              const subs = ln.sublineas || [];
              const hasSubs = subs.length > 0;
              const isOpen = !!qNorm || expanded.has(ln.id);
              const lineSelected = normText(tipo) === normText(ln.nombre) && !sublinea;
              return (
                <div key={ln.id} className="tree-group">
                  <div className={`tree-line-row${lineSelected ? ' active' : ''}`}>
                    <button
                      type="button"
                      className={`tree-exp-btn${hasSubs ? '' : ' empty'}`}
                      onClick={(e) => hasSubs && toggleExpand(ln.id, e)}
                      aria-label={isOpen ? `Contraer ${ln.nombre}` : `Expandir ${ln.nombre}`}
                      title={hasSubs ? (isOpen ? 'Contraer sublíneas' : 'Expandir sublíneas') : 'Sin sublíneas'}
                    >
                      {hasSubs ? (isOpen ? '▾' : '▸') : '•'}
                    </button>
                    <button
                      type="button"
                      className="tree-line-pick"
                      onClick={(e) => (hasSubs ? toggleExpand(ln.id, e) : choose(ln.nombre, ''))}
                    >
                      <span>{ln.nombre}</span>
                      {hasSubs && <span className="tree-count">{subs.length}</span>}
                    </button>
                    {hasSubs && (
                      <button
                        type="button"
                        className="tree-line-only"
                        title={`Elegir solo la línea principal "${ln.nombre}"`}
                        onClick={() => choose(ln.nombre, '')}
                      >
                        Elegir
                      </button>
                    )}
                  </div>

                  {hasSubs && isOpen && (
                    <div className="tree-subs">
                      {subs.map((sub) => {
                        const subSelected = normText(tipo) === normText(ln.nombre) && normText(sublinea) === normText(sub.nombre);
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            className={`tree-sub-btn${subSelected ? ' active' : ''}`}
                            onClick={() => choose(ln.nombre, sub.nombre)}
                          >
                            <span className="tree-branch">└</span>
                            <span>{sub.nombre}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {!visibleLineas.length && (
              <div className="combo-empty">Sin coincidencias para "{query}"</div>
            )}
          </div>
          {canManage && onManage && (
            <div className="tree-foot">
              <button
                type="button"
                className="btn sm"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => { setOpen(false); onManage(); }}
              >
                <Icon name="layers" size={13} /> Gestionar Líneas y Sublíneas
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ===================== Gestor de Líneas y Sublíneas =====================
export function GestionTiposPrendaModal({ onClose, onChanged }) {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [lineas, setLineas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(() => new Set());
  const [newLinea, setNewLinea] = useState('');
  const [newSubByLine, setNewSubByLine] = useState({});
  const [editing, setEditing] = useState(null); // { id, nombre }
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const canWrite = can('prendas', 'escribir');
  const canMod = can('prendas', 'modificar');
  const canDel = can('prendas', 'borrar');

  const load = useCallback(async (expandAllOnFirst = false) => {
    try {
      const r = await api('/prendas/tipos');
      const list = r.lineas || [];
      setLineas(list);
      if (expandAllOnFirst) setExpanded(new Set(list.map((l) => l.id)));
      setErr('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(true); }, [load]);

  const toggle = (id) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const notifyChanged = () => {
    window.dispatchEvent(new Event('postura:prendas-changed'));
    onChanged?.();
  };

  const addLinea = async (e) => {
    e.preventDefault();
    const nombre = newLinea.trim();
    if (!nombre) return;
    setBusy(true); setErr('');
    try {
      const created = await api('/prendas/tipos', { method: 'POST', body: { nombre } });
      setNewLinea('');
      setExpanded((prev) => new Set(prev).add(created.id));
      toast.success(`Línea "${nombre}" creada`);
      await load(false);
      notifyChanged();
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  const addSublinea = async (lineaId, lineaNombre) => {
    const nombre = (newSubByLine[lineaId] || '').trim();
    if (!nombre) return;
    setBusy(true); setErr('');
    try {
      await api('/prendas/tipos', { method: 'POST', body: { nombre, parent_id: lineaId } });
      setNewSubByLine((prev) => ({ ...prev, [lineaId]: '' }));
      setExpanded((prev) => new Set(prev).add(lineaId));
      toast.success(`Sublínea "${nombre}" agregada en ${lineaNombre} y reflejada en el catálogo`);
      await load(false);
      notifyChanged();
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  const saveRename = async (id) => {
    const nombre = (editing?.nombre || '').trim();
    if (!nombre) return;
    setBusy(true); setErr('');
    try {
      await api(`/prendas/tipos/${id}`, { method: 'PUT', body: { nombre } });
      setEditing(null);
      toast.success('Actualizado en base de datos y catálogo de prendas');
      await load(false);
      notifyChanged();
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  const remove = async (item, isLinea) => {
    const msg = isLinea
      ? `¿Eliminar la línea "${item.nombre}" y sus sublíneas? Las prendas del catálogo sin entregas registradas también se eliminarán.`
      : `¿Eliminar la sublínea "${item.nombre}"? Si no tiene entregas registradas en vestimenta, también se eliminará del catálogo.`;
    if (!(await confirm(msg, { confirmText: 'Eliminar' }))) return;
    setBusy(true); setErr('');
    try {
      await api(`/prendas/tipos/${item.id}`, { method: 'DELETE' });
      toast.success(isLinea ? 'Línea eliminada y catálogo actualizado' : 'Sublínea eliminada y catálogo actualizado');
      await load(false);
      notifyChanged();
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  return (
    <Modal
      title="Líneas y Sublíneas de Prendas"
      large
      onClose={onClose}
      footer={(close) => <button type="button" className="btn primary" onClick={() => close()}>Listo</button>}
    >
      <p className="muted" style={{ marginTop: 0, fontSize: '0.84rem' }}>
        Las <b>Líneas Principales</b> agrupan el equipamiento (ej. Calzado, EPP, Estructural, Uniforme) y las <b>Sublíneas</b> detallan cada tipo (ej. Botas, Guantes, Casco, Chaqueta…). Marca y modelo se registran en cada prenda.
      </p>
      {err && <div className="error">{err}</div>}

      {canWrite && (
        <form onSubmit={addLinea} className="tipo-add-row">
          <input
            placeholder="Nueva Línea Principal (ej: EPP, Calzado, Estructural, Uniforme…)"
            value={newLinea}
            onChange={(e) => setNewLinea(e.target.value)}
            disabled={busy}
          />
          <button className="btn primary" disabled={busy || !newLinea.trim()}>+ Agregar Línea</button>
        </form>
      )}

      {lineas.length > 0 && (
        <div className="actions" style={{ marginBottom: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn sm" onClick={() => setExpanded(new Set(lineas.map((l) => l.id)))}>Expandir todo</button>
          <button type="button" className="btn sm" onClick={() => setExpanded(new Set())}>Contraer todo</button>
        </div>
      )}

      {loading ? <p className="muted">Cargando líneas…</p> : (
        <div className="tipo-tree-mgr">
          {!lineas.length && <p className="muted" style={{ textAlign: 'center', margin: '1rem 0' }}>Aún no hay líneas configuradas. Agrega la primera arriba.</p>}
          {lineas.map((ln) => {
            const isOpen = expanded.has(ln.id);
            const subs = ln.sublineas || [];
            const isEditingLine = editing?.id === ln.id;
            return (
              <div key={ln.id} className="tipo-mgr-card">
                <div className="tipo-mgr-head">
                  <button
                    type="button"
                    className="tree-exp-btn"
                    onClick={() => toggle(ln.id)}
                    aria-label={isOpen ? 'Contraer' : 'Expandir'}
                  >
                    {isOpen ? '▾' : '▸'}
                  </button>

                  {isEditingLine ? (
                    <div className="tipo-edit-inline">
                      <input
                        autoFocus
                        value={editing.nombre}
                        onChange={(e) => setEditing({ ...editing, nombre: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { e.preventDefault(); saveRename(ln.id); }
                          if (e.key === 'Escape') setEditing(null);
                        }}
                      />
                      <button type="button" className="btn sm primary" disabled={busy} onClick={() => saveRename(ln.id)}>Guardar</button>
                      <button type="button" className="btn sm" onClick={() => setEditing(null)}>Cancelar</button>
                    </div>
                  ) : (
                    <>
                      <button type="button" className="tipo-mgr-title" onClick={() => toggle(ln.id)}>
                        <b>{ln.nombre}</b>
                        <span className="tree-count">{subs.length} sublínea{subs.length === 1 ? '' : 's'}</span>
                      </button>
                      <div className="actions">
                        {canMod && <button type="button" className="btn sm" onClick={() => setEditing({ id: ln.id, nombre: ln.nombre })}>Renombrar</button>}
                        {canDel && <button type="button" className="btn sm danger" onClick={() => remove(ln, true)}>× Borrar</button>}
                      </div>
                    </>
                  )}
                </div>

                {isOpen && (
                  <div className="tipo-mgr-body">
                    {subs.map((sub) => {
                      const isEditingSub = editing?.id === sub.id;
                      return (
                        <div key={sub.id} className="tipo-sub-row">
                          <span className="tree-branch">└</span>
                          {isEditingSub ? (
                            <div className="tipo-edit-inline">
                              <input
                                autoFocus
                                value={editing.nombre}
                                onChange={(e) => setEditing({ ...editing, nombre: e.target.value })}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') { e.preventDefault(); saveRename(sub.id); }
                                  if (e.key === 'Escape') setEditing(null);
                                }}
                              />
                              <button type="button" className="btn sm primary" disabled={busy} onClick={() => saveRename(sub.id)}>Guardar</button>
                              <button type="button" className="btn sm" onClick={() => setEditing(null)}>Cancelar</button>
                            </div>
                          ) : (
                            <>
                              <span style={{ flex: 1 }}>{sub.nombre}</span>
                              <div className="actions">
                                {canMod && <button type="button" className="btn sm" onClick={() => setEditing({ id: sub.id, nombre: sub.nombre })}>Renombrar</button>}
                                {canDel && <button type="button" className="btn sm danger" onClick={() => remove(sub, false)}>×</button>}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                    {!subs.length && <div className="muted" style={{ fontSize: '0.78rem', padding: '0.2rem 0 0.35rem 1.2rem' }}>Sin sublíneas todavía.</div>}
                    {canWrite && (
                      <div className="tipo-sub-add">
                        <input
                          placeholder={`Agregar sublínea en ${ln.nombre} (ej: Botas, Guantes, Casco…)`}
                          value={newSubByLine[ln.id] || ''}
                          onChange={(e) => setNewSubByLine((prev) => ({ ...prev, [ln.id]: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSublinea(ln.id, ln.nombre); } }}
                          disabled={busy}
                        />
                        <button
                          type="button"
                          className="btn sm"
                          disabled={busy || !(newSubByLine[ln.id] || '').trim()}
                          onClick={() => addSublinea(ln.id, ln.nombre)}
                        >
                          + Sublínea
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

// ===================== Modal Crear / Editar Prenda =====================
function PrendaFormModal({ initial, lineas, onSave, onClose, onManageTipos, canManageTipos }) {
  const [data, setData] = useState(() => ({
    nombre: '',
    tipo: '',
    sublinea: '',
    marca: '',
    modelo: '',
    vida_util_meses: '',
    descripcion: '',
    ...initial,
  }));
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e, closeModal) => {
    e.preventDefault();
    if (!String(data.nombre || '').trim()) return setErr('Ingrese el nombre de la prenda.');
    setSaving(true); setErr('');
    try {
      await onSave({
        nombre: String(data.nombre).trim(),
        tipo: data.tipo || null,
        sublinea: data.sublinea || null,
        marca: String(data.marca || '').trim() || null,
        modelo: String(data.modelo || '').trim() || null,
        vida_util_meses: data.vida_util_meses === '' || data.vida_util_meses == null ? null : Number(data.vida_util_meses),
        descripcion: data.descripcion || null,
      });
      closeModal();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={initial?.id ? 'Editar Prenda' : 'Nueva Prenda · Catálogo'} onClose={onClose}>
      {(closeModal) => (
      <form onSubmit={(e) => submit(e, closeModal)}>
        {err && <div className="error">{err}</div>}
        <div className="form-grid">
          <div>
            <label>Línea Principal / Sublínea</label>
            <TipoPrendaTreeSelect
              lineas={lineas}
              tipo={data.tipo || ''}
              sublinea={data.sublinea || ''}
              onChange={({ tipo, sublinea }) => setData((d) => ({ ...d, tipo, sublinea }))}
              onManage={onManageTipos}
              canManage={canManageTipos}
            />
          </div>
          <div>
            <label>Nombre *</label>
            <input
              required
              autoFocus
              value={data.nombre ?? ''}
              placeholder="Ej: Botas Estructurales"
              onChange={(e) => setData((d) => ({ ...d, nombre: e.target.value }))}
            />
          </div>
          <div>
            <label>Marca</label>
            <input
              value={data.marca ?? ''}
              placeholder="Ej: Haix, MSA, Dräger, 3M…"
              onChange={(e) => setData((d) => ({ ...d, marca: e.target.value }))}
            />
          </div>
          <div>
            <label>Modelo</label>
            <input
              value={data.modelo ?? ''}
              placeholder="Ej: Fire Hero 2, Gallet F1XF…"
              onChange={(e) => setData((d) => ({ ...d, modelo: e.target.value }))}
            />
          </div>
          <div>
            <label>Vida Útil (Meses)</label>
            <input
              type="number"
              min="1"
              placeholder="Ej: 36 (vacío si no aplica)"
              value={data.vida_util_meses ?? ''}
              onChange={(e) => setData((d) => ({ ...d, vida_util_meses: e.target.value }))}
            />
          </div>
          <div className="full">
            <label>Descripción</label>
            <textarea
              value={data.descripcion ?? ''}
              placeholder="Especificaciones, norma técnica u observaciones…"
              onChange={(e) => setData((d) => ({ ...d, descripcion: e.target.value }))}
            />
          </div>
        </div>
        <div className="foot">
          <ModalCancelBtn />
          <button className="btn primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
      )}
    </Modal>
  );
}

// ===================== Modal Entrega Múltiple (Unitaria por Ficha) =====================
export function EntregaMasivaModal({ initialPrendaId = '', initialTalla = '', initialPersonalIds = [], onClose, onDone }) {
  const { toast } = useUi();
  const [prendas, setPrendas] = useState([]);
  const [lineas, setLineas] = useState([]);
  const [personal, setPersonal] = useState([]);
  const [cuarteles, setCuarteles] = useState([]);

  const [lineaFiltro, setLineaFiltro] = useState('');
  const [prendaId, setPrendaId] = useState(initialPrendaId ? String(initialPrendaId) : '');
  const [tallaDefault, setTallaDefault] = useState(initialTalla || '');
  const [cantidad, setCantidad] = useState('1');
  const [fechaEntrega, setFechaEntrega] = useState(todayIso);
  const [fechaVenc, setFechaVenc] = useState('');
  const [noAplicaVenc, setNoAplicaVenc] = useState(false);
  const [vencTouched, setVencTouched] = useState(false);
  const [estado, setEstado] = useState('nuevo');

  const [qPers, setQPers] = useState('');
  const [cuartelId, setCuartelId] = useState('');
  const [soloActivos, setSoloActivos] = useState(true);
  const [selectedIds, setSelectedIds] = useState(() => new Set((initialPersonalIds || []).map(Number).filter(Boolean)));
  const [tallaPorPersona, setTallaPorPersona] = useState({});
  const [cantPorPersona, setCantPorPersona] = useState({});

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api('/prendas').then(setPrendas).catch(() => {});
    api('/prendas/tipos').then((r) => setLineas(r.lineas || [])).catch(() => {});
    api('/personal').then(setPersonal).catch(() => {});
    api('/cuarteles').then(setCuarteles).catch(() => {});
  }, []);

  const prendaSel = useMemo(
    () => prendas.find((p) => String(p.id) === String(prendaId)) || null,
    [prendas, prendaId],
  );
  const esEpp = isPrendaEpp(prendaSel?.tipo);

  // Al cambiar prenda a un EPP con modelo en catálogo, sugiere ese modelo automáticamente
  const onSelectPrenda = (v) => {
    const nextPrenda = prendas.find((p) => String(p.id) === String(v)) || null;
    const prevWasEpp = isPrendaEpp(prendaSel?.tipo);
    const nextIsEpp = isPrendaEpp(nextPrenda?.tipo);
    setPrendaId(v);
    setVencTouched(false);
    if (nextIsEpp) {
      setTallaDefault(nextPrenda?.modelo || '');
      setTallaPorPersona({});
    } else if (prevWasEpp) {
      setTallaDefault('');
      setTallaPorPersona({});
    }
  };

  // Calcula fecha de vencimiento sugerida según vida útil de la prenda (o marca "No aplica" si no tiene vida útil)
  useEffect(() => {
    if (vencTouched) return;
    if (!prendaSel) {
      setFechaVenc('');
      setNoAplicaVenc(false);
      return;
    }
    if (prendaSel.vida_util_meses && fechaEntrega) {
      setNoAplicaVenc(false);
      setFechaVenc(addMonthsIso(fechaEntrega, prendaSel.vida_util_meses));
    } else if (!prendaSel.vida_util_meses) {
      setFechaVenc('');
      setNoAplicaVenc(true);
    }
  }, [prendaSel, fechaEntrega, vencTouched]);

  const prendasFiltradas = useMemo(() => prendas.filter((p) => {
    if (lineaFiltro && normText(p.tipo) !== normText(lineaFiltro)) return false;
    return true;
  }), [prendas, lineaFiltro]);

  const prendaOpts = useMemo(() => prendasFiltradas.map((p) => ({
    value: String(p.id),
    label: formatPrendaOption(p),
  })), [prendasFiltradas]);

  const visiblePersonal = useMemo(() => {
    const qn = normText(qPers);
    return personal.filter((p) => {
      if (soloActivos && !p.activo) return false;
      if (cuartelId && String(p.cuartel_id || '') !== String(cuartelId)) return false;
      if (qn) {
        const hay = normText(`${p.nombre || ''} ${p.apellido || ''} ${p.rut || ''} ${p.cargo || ''} ${p.rango || ''} ${p.cuartel || ''}`);
        if (!hay.includes(qn)) return false;
      }
      return true;
    });
  }, [personal, qPers, cuartelId, soloActivos]);

  const togglePersona = (id) => {
    const nid = Number(id);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nid)) next.delete(nid); else next.add(nid);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      visiblePersonal.forEach((p) => next.add(Number(p.id)));
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const submit = async (e, closeModal) => {
    e.preventDefault();
    if (!prendaId) return setErr('Seleccione la prenda a entregar.');
    if (!selectedIds.size) return setErr('Marque al menos una persona para asignar la prenda.');
    const cantDef = Number(cantidad);
    if (String(cantidad).trim() === '' || !Number.isInteger(cantDef) || cantDef < 1) {
      return setErr('Ingrese una cantidad válida (mínimo 1).');
    }
    const entregas = [];
    for (const pid of selectedIds) {
      const rawIndiv = String(cantPorPersona[pid] ?? '').trim();
      let cantIndiv = cantDef;
      if (rawIndiv !== '') {
        cantIndiv = Number(rawIndiv);
        if (!Number.isInteger(cantIndiv) || cantIndiv < 1) {
          return setErr('Todas las cantidades individuales deben ser números enteros mayores o iguales a 1.');
        }
      }
      const indivVal = (tallaPorPersona[pid] || '').trim() || tallaDefault.trim() || null;
      entregas.push({
        personal_id: pid,
        ...(esEpp ? { talla: null, modelo: indivVal } : { talla: indivVal, modelo: null }),
        cantidad: cantIndiv,
      });
    }
    setSaving(true); setErr('');
    try {
      const r = await api('/vestimenta/masiva', {
        method: 'POST',
        body: {
          prenda_id: Number(prendaId),
          ...(esEpp
            ? { talla: null, modelo: tallaDefault.trim() || null }
            : { talla: tallaDefault.trim() || null, modelo: null }),
          cantidad: cantDef,
          fecha_entrega: fechaEntrega || null,
          fecha_vencimiento: noAplicaVenc ? null : (fechaVenc || null),
          estado,
          entregas,
        },
      });
      toast.success(`Prenda entregada unitariamente en ${r.creados} ficha${r.creados === 1 ? '' : 's'} de personal`);
      onDone?.(r);
      closeModal();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  const selCount = selectedIds.size;

  return (
    <Modal title="Entregar Prenda a Personal (Unitaria por Ficha)" large onClose={onClose}>
      {(closeModal) => (
      <form onSubmit={(e) => submit(e, closeModal)}>
        {err && <div className="error">{err}</div>}
        <div className="info-banner" style={{ fontSize: '0.8rem', marginBottom: 10 }}>
          Se creará <b>un registro individual (unitario)</b> en la ficha de vestimenta de cada persona seleccionada. Puedes definir {esEpp ? 'un modelo general o ajustarlo por persona' : 'una talla general o ajustarla por persona'}.
        </div>

        <div className="form-grid">
          <div>
            <label>Filtrar por Línea (Opcional)</label>
            <select
              value={lineaFiltro}
              onChange={(e) => {
                const val = e.target.value;
                setLineaFiltro(val);
                if (prendaSel && val && normText(prendaSel.tipo) !== normText(val)) {
                  setPrendaId('');
                  setVencTouched(false);
                }
              }}
            >
              <option value="">Todas las líneas</option>
              {lineas.map((l) => <option key={l.id} value={l.nombre}>{l.nombre}</option>)}
            </select>
          </div>
          <div>
            <label>Prenda a entregar *</label>
            <SearchSelect
              options={prendaOpts}
              value={prendaId}
              onChange={onSelectPrenda}
              placeholder="Buscar prenda del catálogo…"
              emptyLabel="— Seleccionar prenda —"
              required
            />
          </div>
          <div>
            <label>{esEpp ? 'Modelo por defecto' : 'Talla por defecto'}</label>
            <input
              value={tallaDefault}
              placeholder={esEpp ? 'Ej: Gallet F1XF, 3M SecureFit… (opcional)' : 'Ej: L, 42, U (opcional)'}
              onChange={(e) => setTallaDefault(e.target.value)}
            />
          </div>
          <div>
            <label>Cantidad por persona</label>
            <input
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              placeholder="Ej: 1"
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
            />
          </div>
          <div>
            <label>Fecha de entrega</label>
            <input type="date" value={fechaEntrega} onChange={(e) => setFechaEntrega(e.target.value)} />
          </div>
          <div>
            <div className="field-label-row">
              <label>
                Fecha de vencimiento
                {!noAplicaVenc && prendaSel?.vida_util_meses ? <span className="muted"> ({prendaSel.vida_util_meses}m)</span> : null}
              </label>
              <label className="field-na-chk">
                <input
                  type="checkbox"
                  checked={noAplicaVenc}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setVencTouched(true);
                    setNoAplicaVenc(checked);
                    if (checked) setFechaVenc('');
                    else if (prendaSel?.vida_util_meses && fechaEntrega) {
                      setFechaVenc(addMonthsIso(fechaEntrega, prendaSel.vida_util_meses));
                    }
                  }}
                />
                <span>No aplica</span>
              </label>
            </div>
            {noAplicaVenc ? (
              <input type="text" value="No aplica" disabled className="input-na" aria-label="Fecha de vencimiento: No aplica" />
            ) : (
              <input
                type="date"
                value={fechaVenc}
                onChange={(e) => { setVencTouched(true); setFechaVenc(e.target.value); }}
              />
            )}
          </div>
          <div>
            <label>Estado Inicial</label>
            <select value={estado} onChange={(e) => setEstado(e.target.value)}>
              {ESTADOS_ITEM.map((s) => <option key={s} value={s}>{formatLabel(s)}</option>)}
            </select>
          </div>
        </div>

        <div className="bulk-pers-box">
          <div className="bulk-pers-head">
            <div>
              <b>Personal destinatario</b>{' '}
              <span className="badge b-operativa">{selCount} seleccionado{selCount === 1 ? '' : 's'}</span>
            </div>
            <div className="actions">
              <button type="button" className="btn sm" onClick={selectAllVisible}><Icon name="checkSquare" size={13} /> Marcar Visibles ({visiblePersonal.length})</button>
              {selCount > 0 && <button type="button" className="btn sm" onClick={clearSelection}><Icon name="square" size={13} /> Limpiar</button>}
            </div>
          </div>

          <div className="bulk-pers-filters">
            <SearchInput placeholder="Buscar personal por nombre, RUT o cargo…" value={qPers} onChange={setQPers} />
            {cuarteles.length > 1 && (
              <select value={cuartelId} onChange={(e) => setCuartelId(e.target.value)}>
                <option value="">Cuartel: todos</option>
                {cuarteles.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            )}
            <label className="chk-opt" style={{ fontSize: '0.78rem' }}>
              <input type="checkbox" checked={soloActivos} onChange={(e) => setSoloActivos(e.target.checked)} />
              <span>Solo activos</span>
            </label>
          </div>

          <div className="bulk-pers-list">
            {visiblePersonal.map((p) => {
              const checked = selectedIds.has(Number(p.id));
              return (
                <div key={p.id} className={`bulk-pers-row${checked ? ' selected' : ''}`}>
                  <label className="bulk-pers-pick">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePersona(p.id)}
                    />
                    <div className="bulk-pers-info">
                      <div className="bulk-pers-name">{nombrePersona(p)}</div>
                      <div className="bulk-pers-meta">
                        {[p.rut, p.rango, p.cargo, p.cuartel].filter(Boolean).join(' · ') || 'Sin detalles'}
                      </div>
                    </div>
                  </label>
                  {checked && (
                    <div className="bulk-pers-inputs">
                      <input
                        type="text"
                        className="bulk-pers-talla-in"
                        aria-label={`${esEpp ? 'Modelo' : 'Talla'} para ${nombrePersona(p)}`}
                        placeholder={esEpp
                          ? (tallaDefault ? `Modelo (${tallaDefault})` : 'Modelo indiv.')
                          : (tallaDefault ? `Talla (${tallaDefault})` : 'Talla indiv.')}
                        value={tallaPorPersona[p.id] || ''}
                        onChange={(e) => setTallaPorPersona((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      />
                      <input
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        className="bulk-pers-cant-in"
                        aria-label={`Cantidad para ${nombrePersona(p)}`}
                        placeholder={`Cant. (${cantidad || 1})`}
                        value={cantPorPersona[p.id] ?? ''}
                        onChange={(e) => setCantPorPersona((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      />
                    </div>
                  )}
                </div>
              );
            })}
            {!visiblePersonal.length && (
              <div className="chk-empty muted">No se encontró personal con los filtros actuales.</div>
            )}
          </div>
        </div>

        <div className="foot">
          <span className="chk-foot-stat">
            {selCount > 0
              ? `Se registrará 1 ficha unitaria por persona (${selCount} en total)`
              : 'Marca una o más personas de la lista'}
          </span>
          <ModalCancelBtn />
          <button className="btn primary" disabled={saving || !prendaId || selCount === 0}>
            {saving ? 'Entregando…' : <><Icon name="check" size={14} /> Entregar a {selCount} persona{selCount === 1 ? '' : 's'}</>}
          </button>
        </div>
      </form>
      )}
    </Modal>
  );
}

// ===================== Página Catálogo de Prendas =====================
export function Prendas({ embedded = false, onCatalogChanged = null } = {}) {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [lineas, setLineas] = useState([]);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [localTipo, setLocalTipo] = useState('');
  const [localSub, setLocalSub] = useState('');
  const [edit, setEdit] = useState(null);
  const [manageTipos, setManageTipos] = useState(false);
  const [entregarPrenda, setEntregarPrenda] = useState(null);

  const tipoFiltro = embedded ? localTipo : (searchParams.get('tipo') || '');
  const subFiltro = embedded ? localSub : (searchParams.get('sublinea') || '');

  const setFilter = (k, v) => {
    if (embedded) {
      if (k === 'tipo') { setLocalTipo(v); setLocalSub(''); }
      else if (k === 'sublinea') setLocalSub(v);
      return;
    }
    const next = new URLSearchParams(searchParams);
    if (v) next.set(k, v); else next.delete(k);
    if (k === 'tipo') next.delete('sublinea');
    setSearchParams(next, { replace: true });
  };

  const clearFilters = () => {
    setQ('');
    if (embedded) { setLocalTipo(''); setLocalSub(''); }
    else setSearchParams({}, { replace: true });
  };

  const loadTipos = useCallback(() => {
    api('/prendas/tipos').then((r) => {
      const list = r.lineas || [];
      setLineas(list);
      if (tipoFiltro && !list.some((l) => normText(l.nombre) === normText(tipoFiltro))) {
        if (embedded) { setLocalTipo(''); setLocalSub(''); }
        else {
          const next = new URLSearchParams(searchParams);
          next.delete('tipo');
          next.delete('sublinea');
          setSearchParams(next, { replace: true });
        }
      } else if (subFiltro) {
        const allSubs = list.flatMap((l) => l.sublineas || []);
        if (!allSubs.some((s) => normText(s.nombre) === normText(subFiltro))) {
          if (embedded) setLocalSub('');
          else {
            const next = new URLSearchParams(searchParams);
            next.delete('sublinea');
            setSearchParams(next, { replace: true });
          }
        }
      }
    }).catch(() => {});
  }, [embedded, tipoFiltro, subFiltro, searchParams, setSearchParams]);

  const loadRows = useCallback(() => {
    const qs = new URLSearchParams(Object.entries({ tipo: tipoFiltro, sublinea: subFiltro }).filter(([, v]) => v)).toString();
    api(`/prendas${qs ? '?' + qs : ''}`).then((r) => { setRows(r); setErr(''); }).catch((e) => setErr(e.message));
  }, [tipoFiltro, subFiltro]);

  useEffect(() => { loadTipos(); }, [loadTipos]);
  useEffect(() => { loadRows(); }, [loadRows]);
  useEffect(() => {
    const onSync = () => { loadTipos(); loadRows(); };
    window.addEventListener('postura:prendas-changed', onSync);
    return () => window.removeEventListener('postura:prendas-changed', onSync);
  }, [loadTipos, loadRows]);

  const save = async (data) => {
    if (edit?.id) {
      await api(`/prendas/${edit.id}`, { method: 'PUT', body: data });
      toast.success('Prenda actualizada');
    } else {
      await api('/prendas', { method: 'POST', body: data });
      toast.success('Prenda creada');
    }
    loadRows();
    window.dispatchEvent(new Event('postura:prendas-changed'));
    onCatalogChanged?.();
  };

  const del = async (row) => {
    if (!(await confirm(`¿Eliminar "${row.nombre}" del catálogo?`, { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/prendas/${row.id}`, { method: 'DELETE' });
      toast.success('Prenda eliminada');
      loadRows();
      window.dispatchEvent(new Event('postura:prendas-changed'));
      onCatalogChanged?.();
    } catch (e) { toast.error(e.message); }
  };

  const lineaOpciones = useMemo(() => {
    const names = lineas.map((l) => l.nombre);
    const seen = new Set(names.map((n) => normText(n)));
    for (const r of rows) {
      if (r.tipo && !seen.has(normText(r.tipo))) {
        seen.add(normText(r.tipo));
        names.push(r.tipo);
      }
    }
    return names;
  }, [lineas, rows]);

  const subOpciones = useMemo(() => {
    const subs = tipoFiltro
      ? (lineas.find((l) => l.nombre === tipoFiltro)?.sublineas || []).map((s) => s.nombre)
      : lineas.flatMap((l) => (l.sublineas || []).map((s) => s.nombre));
    const seen = new Set(subs.map((s) => normText(s)));
    for (const r of rows) {
      if (r.sublinea && (!tipoFiltro || normText(r.tipo) === normText(tipoFiltro)) && !seen.has(normText(r.sublinea))) {
        seen.add(normText(r.sublinea));
        subs.push(r.sublinea);
      }
    }
    return subs;
  }, [lineas, rows, tipoFiltro]);

  const filtered = useMemo(() => {
    if (!q.trim()) return rows;
    const qn = normText(q);
    return rows.filter((r) => normText(`${r.nombre} ${r.tipo || ''} ${r.sublinea || ''} ${r.marca || ''} ${r.modelo || ''} ${r.descripcion || ''}`).includes(qn));
  }, [rows, q]);

  const hasFilters = !!(q || tipoFiltro || subFiltro);

  return (
    <>
      {!embedded && (
        <div className="page-head">
          <h1>Catálogo de Prendas <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>({filtered.length})</span></h1>
          <div className="actions">
            <button type="button" className="btn" onClick={() => setManageTipos(true)}><Icon name="layers" size={14} /> Líneas y Sublíneas</button>
            {can('prendas', 'escribir') && (
              <button type="button" className="btn primary" onClick={() => setEdit({ tipo: tipoFiltro, sublinea: subFiltro })}>+ Nueva Prenda</button>
            )}
          </div>
        </div>
      )}
      {err && <div className="error">{err}</div>}

      <div className="filters">
        <SearchInput placeholder="Buscar prenda, línea, sublínea, marca o modelo…" value={q} onChange={setQ} />
        <select value={tipoFiltro} onChange={(e) => setFilter('tipo', e.target.value)}>
          <option value="">Línea: todas</option>
          {lineaOpciones.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        {subOpciones.length > 0 && (
          <select value={subFiltro} onChange={(e) => setFilter('sublinea', e.target.value)}>
            <option value="">Sublínea: todas</option>
            {subOpciones.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        {hasFilters && <button type="button" className="btn sm" onClick={clearFilters}>× Limpiar</button>}
        {embedded && (
          <div className="actions" style={{ marginLeft: 'auto' }}>
            <button type="button" className="btn" onClick={() => setManageTipos(true)}><Icon name="layers" size={14} /> Líneas y Sublíneas</button>
            {can('prendas', 'escribir') && (
              <button type="button" className="btn primary" onClick={() => setEdit({ tipo: tipoFiltro, sublinea: subFiltro })}>+ Nueva Prenda</button>
            )}
          </div>
        )}
      </div>

      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th>Línea</th>
              <th>Sublínea</th>
              <th>Nombre</th>
              <th>Marca</th>
              <th>Modelo</th>
              <th>Vida Útil</th>
              <th>Descripción</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id}>
                <td data-label="Línea">{r.tipo ? <span className="badge">{r.tipo}</span> : <span className="muted">-</span>}</td>
                <td data-label="Sublínea">{r.sublinea || <span className="muted">-</span>}</td>
                <td data-label="Nombre"><b>{r.nombre}</b></td>
                <td data-label="Marca">{r.marca || <span className="muted">-</span>}</td>
                <td data-label="Modelo">{r.modelo || <span className="muted">-</span>}</td>
                <td data-label="Vida Útil">{r.vida_util_meses ? `${r.vida_util_meses} m` : <span className="muted">No aplica</span>}</td>
                <td data-label="Descripción">{r.descripcion || '-'}</td>
                <td className="actions-cell">
                  <div className="actions" style={{ justifyContent: 'flex-end' }}>
                    {can('vestimenta', 'escribir') && (
                      <button type="button" className="btn sm" title="Entregar esta prenda a uno o varios integrantes del personal" onClick={() => setEntregarPrenda(r)}>
                        <Icon name="packageCheck" size={13} /> Entregar
                      </button>
                    )}
                    {can('prendas', 'modificar') && <button type="button" className="btn sm" onClick={() => setEdit(r)}>Editar</button>}
                    {can('prendas', 'borrar') && <button type="button" className="btn sm danger" onClick={() => del(r)}>× Borrar</button>}
                  </div>
                </td>
              </tr>
            ))}
            {!filtered.length && <tr><td colSpan={8} className="empty-cell muted">Sin prendas registradas</td></tr>}
          </tbody>
        </table>
      </div>

      {edit && (
        <PrendaFormModal
          initial={edit}
          lineas={lineas}
          onSave={save}
          onClose={() => setEdit(null)}
          onManageTipos={() => setManageTipos(true)}
          canManageTipos={can('prendas', 'escribir') || can('prendas', 'modificar')}
        />
      )}

      {manageTipos && (
        <GestionTiposPrendaModal
          onClose={() => setManageTipos(false)}
          onChanged={() => { loadTipos(); loadRows(); onCatalogChanged?.(); }}
        />
      )}

      {entregarPrenda && (
        <EntregaMasivaModal
          initialPrendaId={entregarPrenda.id}
          initialTalla={isPrendaEpp(entregarPrenda.tipo) ? (entregarPrenda.modelo || '') : ''}
          onClose={() => setEntregarPrenda(null)}
          onDone={() => onCatalogChanged?.()}
        />
      )}
    </>
  );
}

// ===================== Página Personal (con selección múltiple + Ficha) =====================
export function Personal() {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const cuarteles = useOptions('cuarteles', (r) => r.nombre);
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [entregarModal, setEntregarModal] = useState(false);

  const canEntregar = can('vestimenta', 'escribir');
  const cuartelId = searchParams.get('cuartel_id') || '';

  const setFilter = (name, val) => {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(name, val); else next.delete(name);
    setSearchParams(next, { replace: true });
  };

  const load = useCallback(() => {
    const qs = cuartelId ? `?cuartel_id=${encodeURIComponent(cuartelId)}` : '';
    api(`/personal${qs}`).then((r) => { setRows(r); setErr(''); }).catch((e) => setErr(e.message));
  }, [cuartelId]);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    if (!q.trim()) return rows;
    const qn = normText(q);
    return rows.filter((r) => normText(`${r.rut || ''} ${r.nombre || ''} ${r.apellido || ''} ${r.rango || ''} ${r.cargo || ''} ${r.cuartel || ''} ${r.telefono || ''}`).includes(qn));
  }, [rows, q]);

  const allVisibleSelected = filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id));

  const toggleOne = (id) => setSelectedIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const toggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) filtered.forEach((r) => next.delete(r.id));
      else filtered.forEach((r) => next.add(r.id));
      return next;
    });
  };

  const save = async (data) => {
    if (edit.id) {
      await api(`/personal/${edit.id}`, { method: 'PUT', body: data });
      toast.success('Personal actualizado');
    } else {
      await api('/personal', { method: 'POST', body: data });
      toast.success('Personal registrado');
    }
    load();
  };

  const del = async (row) => {
    if (!(await confirm(`¿Eliminar a "${nombrePersona(row)}"? Esta acción no se puede deshacer.`, { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/personal/${row.id}`, { method: 'DELETE' });
      setSelectedIds((prev) => { const next = new Set(prev); next.delete(row.id); return next; });
      toast.success('Registro eliminado');
      load();
    } catch (e) { toast.error(e.message); }
  };

  const fields = [
    { name: 'rut', label: 'RUT' },
    { name: 'nombre', label: 'Nombre', required: true },
    { name: 'apellido', label: 'Apellido' },
    { name: 'rango', label: 'Rango' },
    { name: 'cargo', label: 'Cargo' },
    { name: 'cuartel_id', label: 'Cuartel', optionsFrom: { resource: 'cuarteles' } },
    { name: 'telefono', label: 'Teléfono' },
    { name: 'email', label: 'Email', type: 'email' },
    { name: 'activo', label: 'Activo', type: 'checkbox' },
  ];

  const hasFilters = !!(q || cuartelId);

  return (
    <>
      <div className="page-head">
        <h1>Personal <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>({filtered.length})</span></h1>
        <div className="actions">
          {canEntregar && (
            <button
              type="button"
              className={`btn${selectedIds.size ? ' primary' : ''}`}
              onClick={() => setEntregarModal(true)}
            >
              <Icon name="packageCheck" size={14} /> {selectedIds.size ? `Entregar Prenda (${selectedIds.size})` : 'Entregar Prenda a Varios'}
            </button>
          )}
          {can('personal', 'escribir') && (
            <button type="button" className="btn primary" onClick={() => setEdit({ activo: 1 })}>+ Nuevo</button>
          )}
        </div>
      </div>
      {err && <div className="error">{err}</div>}

      <div className="filters">
        <SearchInput placeholder="Buscar personal…" value={q} onChange={setQ} />
        <select value={cuartelId} onChange={(e) => setFilter('cuartel_id', e.target.value)}>
          <option value="">Cuartel: todos</option>
          {cuarteles.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        {hasFilters && <button type="button" className="btn sm" onClick={() => { setQ(''); setSearchParams({}, { replace: true }); }}>× Limpiar</button>}
      </div>

      {canEntregar && selectedIds.size > 0 && (
        <div className="bulk-bar">
          <span><b>{selectedIds.size}</b> persona{selectedIds.size === 1 ? '' : 's'} marcada{selectedIds.size === 1 ? '' : 's'}</span>
          <div className="actions">
            <button type="button" className="btn sm primary" onClick={() => setEntregarModal(true)}><Icon name="packageCheck" size={13} /> Entregar Prenda (Unitaria por Ficha)</button>
            <button type="button" className="btn sm" onClick={() => setSelectedIds(new Set())}>Limpiar Selección</button>
          </div>
        </div>
      )}

      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              {canEntregar && (
                <th style={{ width: 38, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    aria-label="Seleccionar todo el personal visible"
                    checked={allVisibleSelected}
                    onChange={toggleAllVisible}
                  />
                </th>
              )}
              <th>RUT</th>
              <th>Nombre</th>
              <th>Rango</th>
              <th>Cargo</th>
              <th>Cuartel</th>
              <th>Teléfono</th>
              <th>Activo</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const checked = selectedIds.has(r.id);
              return (
                <tr key={r.id} className={checked ? 'row-selected' : undefined}>
                  {canEntregar && (
                    <td data-label="Marcar" style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        aria-label={`Marcar a ${nombrePersona(r)}`}
                        checked={checked}
                        onChange={() => toggleOne(r.id)}
                      />
                    </td>
                  )}
                  <td data-label="RUT">{r.rut || '-'}</td>
                  <td data-label="Nombre">
                    <Link to={`/personal/${r.id}`} className="link-primary">{nombrePersona(r)}</Link>
                  </td>
                  <td data-label="Rango">{r.rango || '-'}</td>
                  <td data-label="Cargo">{r.cargo || '-'}</td>
                  <td data-label="Cuartel">{r.cuartel || '-'}</td>
                  <td data-label="Teléfono">{r.telefono || '-'}</td>
                  <td data-label="Activo">{r.activo ? 'Sí' : 'No'}</td>
                  <td className="actions-cell">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      <Link to={`/personal/${r.id}`} className="btn sm">Ficha</Link>
                      {can('reportes') && <button type="button" className="btn sm" title="PDF vestimenta" onClick={() => openPdf(`/vestimenta/${r.id}`)}>PDF vest.</button>}
                      {can('personal', 'modificar') && <button type="button" className="btn sm" onClick={() => setEdit(r)}>Editar</button>}
                      {can('personal', 'borrar') && <button type="button" className="btn sm danger" onClick={() => del(r)}>× Borrar</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!filtered.length && <tr><td colSpan={canEntregar ? 9 : 8} className="empty-cell muted">Sin registros</td></tr>}
          </tbody>
        </table>
      </div>

      {edit && (
        <FormModal
          title={edit.id ? 'Editar Personal' : 'Nuevo registro · Personal'}
          fields={fields}
          initial={edit}
          onSave={save}
          onClose={() => setEdit(null)}
        />
      )}

      {entregarModal && (
        <EntregaMasivaModal
          initialPersonalIds={[...selectedIds]}
          onClose={() => setEntregarModal(false)}
          onDone={() => setSelectedIds(new Set())}
        />
      )}
    </>
  );
}

// ===================== Página Ficha de Personal =====================
export function PersonalFicha() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, can } = useAuth();
  const { toast, confirm } = useUi();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [editVest, setEditVest] = useState(null);
  const [showHistorial, setShowHistorial] = useState(false);

  const load = useCallback(() => {
    api(`/personal/${id}/ficha`).then((r) => { setData(r); setErr(''); }).catch((e) => setErr(e.message));
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (err) return <><p><Link to="/personal" className="btn sm">← Volver a personal</Link></p><div className="error">{err}</div></>;
  if (!data) return <p>Cargando ficha…</p>;

  const { persona: p, vestimenta, dotaciones } = data;
  const puedeVerFichasEntrega = Boolean(user?.acceso_global || (user?.personal_id && Number(user.personal_id) === Number(p.id)));
  const availableTabs = [
    vestimenta !== null && { id: 'vestimenta', label: `Vestimenta asignada (${vestimenta.length})` },
    puedeVerFichasEntrega && { id: 'fichas_entrega', label: 'Fichas de Entrega (PDF)' },
    dotaciones !== null && { id: 'dotaciones', label: `Dotaciones (${dotaciones.length})` },
  ].filter(Boolean);

  const requestedTab = searchParams.get('tab');
  const activeTab = availableTabs.some((t) => t.id === requestedTab) ? requestedTab : (availableTabs[0]?.id || '');
  const setTab = (t) => setSearchParams({ tab: t }, { replace: true });

  const saveVest = async (formData) => {
    const payload = { ...formData, personal_id: p.id };
    if (editVest?.id) {
      await api(`/vestimenta/${editVest.id}`, { method: 'PUT', body: payload });
      toast.success('Registro de vestimenta actualizado');
    } else {
      await api('/vestimenta', { method: 'POST', body: payload });
      toast.success('Prenda asignada en la ficha');
    }
    load();
  };

  const delVest = async (v) => {
    if (!(await confirm(`¿Eliminar "${v.prenda}" de la ficha de ${nombrePersona(p)}?`, { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/vestimenta/${v.id}`, { method: 'DELETE' });
      toast.success('Registro eliminado');
      load();
    } catch (e) { toast.error(e.message); }
  };

  return (
    <>
      <div style={{ marginBottom: 10 }}>
        <Link to="/personal" className="muted" style={{ fontSize: 13 }}>← Personal</Link>
      </div>
      <div className="page-head">
        <h1>
          {nombrePersona(p)}{' '}
          <span className={`badge ${p.activo ? 'b-operativa' : 'b-fuera_de_servicio'}`}>
            {p.activo ? 'Activo' : 'Inactivo'}
          </span>
        </h1>
        <div className="actions">
          {can('vestimenta', 'escribir') && (
            <button
              type="button"
              className="btn primary"
              onClick={() => setEditVest({ cantidad: 1, estado: 'nuevo', fecha_entrega: todayIso() })}
            >
              + Entregar Prenda
            </button>
          )}
          {puedeVerFichasEntrega && (
            <button type="button" className="btn" onClick={() => setShowHistorial(true)}>
              <Icon name="clock" size={14} /> Historial de Entregas
            </button>
          )}
          {can('reportes') && (
            <button type="button" className="btn" onClick={() => openPdf(`/vestimenta/${p.id}`)}>PDF Vestimenta</button>
          )}
        </div>
      </div>

      <div className="card">
        <div className="meta-grid">
          <div className="meta-item"><div className="k">RUT</div><div className="v">{p.rut || '-'}</div></div>
          <div className="meta-item"><div className="k">Rango</div><div className="v">{p.rango || '-'}</div></div>
          <div className="meta-item"><div className="k">Cargo</div><div className="v">{p.cargo || '-'}</div></div>
          <div className="meta-item"><div className="k">Cuartel</div><div className="v">{p.cuartel || '-'}</div></div>
          <div className="meta-item"><div className="k">Teléfono</div><div className="v">{p.telefono || '-'}</div></div>
          <div className="meta-item"><div className="k">Email</div><div className="v">{p.email || '-'}</div></div>
        </div>
      </div>

      {!!availableTabs.length && (
        <div className="tabs">
          {availableTabs.map((t) => (
            <button key={t.id} className={`tab${activeTab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      )}

      {activeTab === 'vestimenta' && vestimenta && (
        <div className="table-wrap">
          <table className="responsive">
            <thead>
              <tr>
                <th>Prenda</th>
                <th>Línea</th>
                <th>Talla / Modelo</th>
                <th>Cant.</th>
                <th>Entrega</th>
                <th>Vence</th>
                <th>Estado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {vestimenta.map((v) => {
                const esEpp = isPrendaEpp(v.prenda_tipo);
                const sub = esEpp
                  ? (v.prenda_marca || '')
                  : [v.prenda_marca, v.prenda_modelo].filter(Boolean).join(' · ');
                return (
                <tr key={v.id}>
                  <td data-label="Prenda">
                    <div>
                      <b>{v.prenda}</b>
                      {sub && <div className="muted" style={{ fontSize: '0.76rem' }}>{sub}</div>}
                    </div>
                  </td>
                  <td data-label="Línea">{v.prenda_tipo ? <span className="badge">{v.prenda_tipo}</span> : <span className="muted">-</span>}</td>
                  <td data-label={esEpp ? 'Modelo' : 'Talla'}>{renderTallaOModelo(v)}</td>
                  <td data-label="Cant.">{v.cantidad ?? 1}</td>
                  <td data-label="Entrega">{v.fecha_entrega || '-'}</td>
                  <td data-label="Vence">{v.fecha_vencimiento || <span className="muted">No aplica</span>}</td>
                  <td data-label="Estado"><Badge v={v.estado} /></td>
                  <td className="actions-cell">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      {can('vestimenta', 'modificar') && <button type="button" className="btn sm" onClick={() => setEditVest(v)}>Editar</button>}
                      {can('vestimenta', 'borrar') && <button type="button" className="btn sm danger" onClick={() => delVest(v)}>× Borrar</button>}
                    </div>
                  </td>
                </tr>
                );
              })}
              {!vestimenta.length && <tr><td colSpan={8} className="empty-cell muted">Sin prendas asignadas en esta ficha.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'fichas_entrega' && puedeVerFichasEntrega && (
        <FichasPersonalTab personalId={p.id} />
      )}

      {activeTab === 'dotaciones' && dotaciones && (
        <div className="table-wrap">
          <table className="responsive">
            <thead>
              <tr>
                <th>Turno</th>
                <th>Bravo</th>
                <th>Función</th>
                <th>Máquina</th>
                <th>Cuartel</th>
                {dotaciones.some((d) => d.estado_faena !== undefined) && <th>Estado</th>}
              </tr>
            </thead>
            <tbody>
              {dotaciones.map((d) => (
                <tr key={d.id}>
                  <td data-label="Turno">{d.turno || '-'}</td>
                  <td data-label="Bravo">{d.clave || '—'}</td>
                  <td data-label="Función">{d.funcion || '-'}</td>
                  <td data-label="Máquina">
                    {d.unidad_id
                      ? (can('unidades') ? <Link to={`/unidades/${d.unidad_id}`} className="link-primary">{d.unidad}</Link> : d.unidad)
                      : <span className="muted">Sin asignar</span>}
                  </td>
                  <td data-label="Cuartel">{d.cuartel || 'S/N'}</td>
                  {dotaciones.some((x) => x.estado_faena !== undefined) && <td data-label="Estado"><Badge v={d.estado_faena} /></td>}
                </tr>
              ))}
              {!dotaciones.length && <tr><td colSpan={6} className="empty-cell muted">Sin dotaciones asignadas.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {editVest && (
        <VestimentaFormModal
          title={editVest.id ? `Editar vestimenta · ${nombrePersona(p)}` : `Asignar prenda a ${nombrePersona(p)}`}
          initial={editVest}
          showPersonal={false}
          onSave={saveVest}
          onClose={() => setEditVest(null)}
        />
      )}
      {showHistorial && (
        <DetalleHistorialPersonalModal
          personalId={p.id}
          personaNombre={nombrePersona(p)}
          onChanged={load}
          onClose={() => setShowHistorial(false)}
        />
      )}
    </>
  );
}

// ===================== Modal Individual de Vestimenta (Talla vs Modelo en EPP) =====================
function VestimentaFormModal({ title, initial, showPersonal = true, personalOpts = [], onSave, onClose }) {
  const [prendas, setPrendas] = useState([]);
  const [data, setData] = useState(() => ({
    personal_id: initial?.personal_id ? String(initial.personal_id) : '',
    prenda_id: initial?.prenda_id ? String(initial.prenda_id) : '',
    talla: initial?.talla ?? '',
    modelo: initial?.modelo ?? '',
    cantidad: initial?.cantidad != null ? String(initial.cantidad) : '1',
    fecha_entrega: initial?.fecha_entrega ?? todayIso(),
    fecha_vencimiento: initial?.fecha_vencimiento ?? '',
    estado: initial?.estado ?? 'nuevo',
  }));
  const [noAplicaVenc, setNoAplicaVenc] = useState(() => Boolean(initial?.id && !initial?.fecha_vencimiento));
  const [vencTouched, setVencTouched] = useState(() => Boolean(initial?.id));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api('/prendas').then(setPrendas).catch(() => {});
  }, []);

  const prendaSel = useMemo(
    () => prendas.find((p) => String(p.id) === String(data.prenda_id)) || null,
    [prendas, data.prenda_id],
  );
  const esEpp = isPrendaEpp(prendaSel?.tipo || initial?.prenda_tipo);

  const prendaOpts = useMemo(
    () => prendas.map((p) => ({ value: String(p.id), label: formatPrendaOption(p) })),
    [prendas],
  );

  useEffect(() => {
    if (vencTouched || !prendaSel) return;
    if (prendaSel.vida_util_meses && data.fecha_entrega) {
      setNoAplicaVenc(false);
      setData((d) => ({ ...d, fecha_vencimiento: addMonthsIso(d.fecha_entrega, prendaSel.vida_util_meses) }));
    } else if (!prendaSel.vida_util_meses) {
      setNoAplicaVenc(true);
      setData((d) => ({ ...d, fecha_vencimiento: '' }));
    }
  }, [prendaSel, data.fecha_entrega, vencTouched]);

  const onChangePrenda = (v) => {
    const nextPr = prendas.find((p) => String(p.id) === String(v)) || null;
    const nextIsEpp = isPrendaEpp(nextPr?.tipo);
    setVencTouched(false);
    setData((d) => ({
      ...d,
      prenda_id: v,
      ...(nextIsEpp
        ? { talla: '', modelo: nextPr?.modelo || '' }
        : { modelo: '' }),
    }));
  };

  const submit = async (e, closeModal) => {
    e.preventDefault();
    if (showPersonal && !data.personal_id) return setErr('Seleccione el personal destinatario.');
    if (!data.prenda_id) return setErr('Seleccione una prenda del catálogo.');
    const cant = data.cantidad === '' ? NaN : Number(data.cantidad);
    if (!Number.isInteger(cant) || cant < 1) return setErr('Ingrese una cantidad válida (mínimo 1).');

    setSaving(true); setErr('');
    try {
      await onSave({
        ...(showPersonal ? { personal_id: Number(data.personal_id) } : {}),
        prenda_id: Number(data.prenda_id),
        talla: esEpp ? null : (String(data.talla || '').trim() || null),
        modelo: esEpp ? (String(data.modelo || '').trim() || prendaSel?.modelo || null) : null,
        cantidad: cant,
        fecha_entrega: data.fecha_entrega || null,
        fecha_vencimiento: noAplicaVenc ? null : (data.fecha_vencimiento || null),
        estado: data.estado || 'nuevo',
      });
      closeModal();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose}>
      {(closeModal) => (
        <form onSubmit={(e) => submit(e, closeModal)}>
          {err && <div className="error">{err}</div>}
          <div className="form-grid">
            {showPersonal && (
              <div>
                <label>Personal *</label>
                <SearchSelect
                  options={personalOpts}
                  value={data.personal_id}
                  onChange={(v) => setData((d) => ({ ...d, personal_id: v }))}
                  placeholder="Buscar personal…"
                  emptyLabel="— Seleccionar personal —"
                  required
                />
              </div>
            )}
            <div>
              <label>Prenda *</label>
              <SearchSelect
                options={prendaOpts}
                value={data.prenda_id}
                onChange={onChangePrenda}
                placeholder="Buscar prenda del catálogo…"
                emptyLabel="— Seleccionar prenda —"
                required
              />
            </div>
            {esEpp ? (
              <div>
                <label>Modelo</label>
                <input
                  value={data.modelo}
                  placeholder="Ej: Gallet F1XF, 3M SecureFit…"
                  onChange={(e) => setData((d) => ({ ...d, modelo: e.target.value }))}
                />
              </div>
            ) : (
              <div>
                <label>Talla</label>
                <input
                  value={data.talla}
                  placeholder="Ej: M, L, 42, U…"
                  onChange={(e) => setData((d) => ({ ...d, talla: e.target.value }))}
                />
              </div>
            )}
            <div>
              <label>Cantidad</label>
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={data.cantidad}
                onChange={(e) => setData((d) => ({ ...d, cantidad: e.target.value }))}
              />
            </div>
            <div>
              <label>Fecha entrega</label>
              <input
                type="date"
                value={data.fecha_entrega}
                onChange={(e) => setData((d) => ({ ...d, fecha_entrega: e.target.value }))}
              />
            </div>
            <div>
              <div className="field-label-row">
                <label>Fecha vencimiento</label>
                <label className="field-na-chk">
                  <input
                    type="checkbox"
                    checked={noAplicaVenc}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setVencTouched(true);
                      setNoAplicaVenc(checked);
                      if (checked) setData((d) => ({ ...d, fecha_vencimiento: '' }));
                      else if (prendaSel?.vida_util_meses && data.fecha_entrega) {
                        setData((d) => ({ ...d, fecha_vencimiento: addMonthsIso(d.fecha_entrega, prendaSel.vida_util_meses) }));
                      }
                    }}
                  />
                  <span>No aplica</span>
                </label>
              </div>
              {noAplicaVenc ? (
                <input type="text" value="No aplica" disabled className="input-na" aria-label="Fecha de vencimiento: No aplica" />
              ) : (
                <input
                  type="date"
                  value={data.fecha_vencimiento}
                  onChange={(e) => { setVencTouched(true); setData((d) => ({ ...d, fecha_vencimiento: e.target.value })); }}
                />
              )}
            </div>
            <div>
              <label>Estado</label>
              <select value={data.estado} onChange={(e) => setData((d) => ({ ...d, estado: e.target.value }))}>
                {ESTADOS_ITEM.map((s) => <option key={s} value={s}>{formatLabel(s)}</option>)}
              </select>
            </div>
          </div>
          <div className="foot">
            <ModalCancelBtn />
            <button className="btn primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ===================== Página Vestimenta del Personal =====================
export function Vestimenta() {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const personalOpts = useOptions('personal', nombrePersona);
  const [lineas, setLineas] = useState([]);
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const [masivaOpen, setMasivaOpen] = useState(false);

  const personalId = searchParams.get('personal_id') || '';
  const tipo = searchParams.get('tipo') || '';
  const estado = searchParams.get('estado') || '';

  const setFilter = (k, v) => {
    const next = new URLSearchParams(searchParams);
    if (v) next.set(k, v); else next.delete(k);
    setSearchParams(next, { replace: true });
  };

  const load = useCallback(() => {
    const qs = new URLSearchParams(Object.entries({ personal_id: personalId, tipo, estado }).filter(([, v]) => v)).toString();
    api(`/vestimenta${qs ? '?' + qs : ''}`).then((r) => { setRows(r); setErr(''); }).catch((e) => setErr(e.message));
  }, [personalId, tipo, estado]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const reload = () => {
      api('/prendas/tipos').then((r) => setLineas(r.lineas || [])).catch(() => {});
      load();
    };
    api('/prendas/tipos').then((r) => setLineas(r.lineas || [])).catch(() => {});
    window.addEventListener('postura:prendas-changed', reload);
    return () => window.removeEventListener('postura:prendas-changed', reload);
  }, [load]);

  const save = async (data) => {
    if (edit.id) {
      await api(`/vestimenta/${edit.id}`, { method: 'PUT', body: data });
      toast.success('Registro actualizado');
    } else {
      await api('/vestimenta', { method: 'POST', body: data });
      toast.success('Prenda asignada');
    }
    load();
  };

  const del = async (row) => {
    if (!(await confirm('¿Eliminar este registro de vestimenta? Esta acción no se puede deshacer.', { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/vestimenta/${row.id}`, { method: 'DELETE' });
      toast.success('Registro eliminado');
      load();
    } catch (e) { toast.error(e.message); }
  };

  const filtered = useMemo(() => {
    if (!q.trim()) return rows;
    const qn = normText(q);
    return rows.filter((r) => normText(`${r.persona || ''} ${r.prenda || ''} ${r.prenda_tipo || ''} ${r.prenda_sublinea || ''} ${r.prenda_marca || ''} ${r.prenda_modelo || ''} ${r.modelo || ''} ${r.talla || ''} ${r.cuartel || ''}`).includes(qn));
  }, [rows, q]);

  const hasFilters = !!(q || personalId || tipo || estado);

  return (
    <>
      <div className="page-head">
        <h1>Vestimenta del Personal <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>({filtered.length})</span></h1>
        <div className="actions">
          {can('vestimenta', 'escribir') && (
            <>
              <button type="button" className="btn primary" onClick={() => setMasivaOpen(true)}><Icon name="packageCheck" size={14} /> Entregar a Varios</button>
              <button type="button" className="btn" onClick={() => setEdit({ cantidad: 1, estado: 'nuevo', fecha_entrega: todayIso(), ...(personalId ? { personal_id: personalId } : {}) })}>+ Individual</button>
            </>
          )}
        </div>
      </div>
      {err && <div className="error">{err}</div>}

      <div className="filters">
        <SearchInput placeholder="Buscar persona, prenda, talla…" value={q} onChange={setQ} />
        <select value={personalId} onChange={(e) => setFilter('personal_id', e.target.value)}>
          <option value="">Personal: todos</option>
          {personalOpts.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        <select value={tipo} onChange={(e) => setFilter('tipo', e.target.value)}>
          <option value="">Línea: todas</option>
          {lineas.map((l) => <option key={l.id} value={l.nombre}>{l.nombre}</option>)}
        </select>
        <select value={estado} onChange={(e) => setFilter('estado', e.target.value)}>
          <option value="">Estado: todos</option>
          {ESTADOS_ITEM.map((s) => <option key={s} value={s}>{formatLabel(s)}</option>)}
        </select>
        {hasFilters && <button type="button" className="btn sm" onClick={() => { setQ(''); setSearchParams({}, { replace: true }); }}>× Limpiar</button>}
      </div>

      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th>Personal</th>
              <th>Prenda</th>
              <th>Línea</th>
              <th>Talla / Modelo</th>
              <th>Cant.</th>
              <th>Entrega</th>
              <th>Vence</th>
              <th>Estado</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const esEpp = isPrendaEpp(r.prenda_tipo);
              const sub = esEpp
                ? (r.prenda_marca || '')
                : [r.prenda_marca, r.prenda_modelo].filter(Boolean).join(' · ');
              return (
              <tr key={r.id}>
                <td data-label="Personal">
                  {can('personal') ? <Link to={`/personal/${r.personal_id}`} className="link-primary">{r.persona}</Link> : r.persona}
                </td>
                <td data-label="Prenda">
                  <div>
                    <b>{r.prenda}</b>
                    {sub && <div className="muted" style={{ fontSize: '0.76rem' }}>{sub}</div>}
                  </div>
                </td>
                <td data-label="Línea">{r.prenda_tipo ? <span className="badge">{r.prenda_tipo}</span> : <span className="muted">-</span>}</td>
                <td data-label={esEpp ? 'Modelo' : 'Talla'}>{renderTallaOModelo(r)}</td>
                <td data-label="Cant.">{r.cantidad ?? 1}</td>
                <td data-label="Entrega">{r.fecha_entrega || '-'}</td>
                <td data-label="Vence">{r.fecha_vencimiento || <span className="muted">No aplica</span>}</td>
                <td data-label="Estado"><Badge v={r.estado} /></td>
                <td className="actions-cell">
                  <div className="actions" style={{ justifyContent: 'flex-end' }}>
                    {can('personal') && <Link to={`/personal/${r.personal_id}`} className="btn sm">Ficha</Link>}
                    {can('vestimenta', 'modificar') && <button type="button" className="btn sm" onClick={() => setEdit(r)}>Editar</button>}
                    {can('vestimenta', 'borrar') && <button type="button" className="btn sm danger" onClick={() => del(r)}>× Borrar</button>}
                  </div>
                </td>
              </tr>
              );
            })}
            {!filtered.length && <tr><td colSpan={9} className="empty-cell muted">Sin registros de vestimenta</td></tr>}
          </tbody>
        </table>
      </div>

      {edit && (
        <VestimentaFormModal
          title={edit.id ? 'Editar Vestimenta' : 'Asignar prenda individual'}
          initial={edit}
          showPersonal
          personalOpts={personalOpts}
          onSave={save}
          onClose={() => setEdit(null)}
        />
      )}

      {masivaOpen && (
        <EntregaMasivaModal
          initialPersonalIds={personalId ? [Number(personalId)] : []}
          onClose={() => setMasivaOpen(false)}
          onDone={load}
        />
      )}
    </>
  );
}
