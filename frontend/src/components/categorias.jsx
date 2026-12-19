import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Modal, useUi, formatLabel } from './ui.jsx';
import { Icon } from './icons.jsx';
import { useAuth } from '../auth.jsx';

export const CATEGORIAS_BASE = [
  { clave: 'herramienta', nombre: 'Herramienta', descripcion: 'Herramientas manuales, hidráulicas y de trabajo', sistema: 1 },
  { clave: 'epp', nombre: 'EPP', descripcion: 'Equipos de protección personal', sistema: 1 },
  { clave: 'comunicaciones', nombre: 'Comunicaciones', descripcion: 'Radios, antenas y equipos de enlace', sistema: 1 },
  { clave: 'medico', nombre: 'Médico', descripcion: 'Insumos médicos, trauma y primeros auxilios', sistema: 1 },
  { clave: 'vehiculo', nombre: 'Vehículo', descripcion: 'Accesorios y equipamiento vehicular', sistema: 1 },
  { clave: 'mobiliario', nombre: 'Mobiliario', descripcion: 'Mobiliario de cuartel y oficina', sistema: 1 },
  { clave: 'otro', nombre: 'Otro', descripcion: 'Otros recursos generales', sistema: 1 },
];

export function notifyCategoriasChanged() {
  window.dispatchEvent(new Event('postura:categorias-changed'));
}

export function useCategoriasInventario() {
  const [categorias, setCategorias] = useState(CATEGORIAS_BASE);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(() => {
    api('/inventario-categorias', { silent: true })
      .then((rows) => {
        if (Array.isArray(rows) && rows.length) setCategorias(rows);
        setLoaded(true);
      })
      .catch(() => { setLoaded(true); });
  }, []);

  useEffect(() => {
    reload();
    window.addEventListener('postura:categorias-changed', reload);
    return () => window.removeEventListener('postura:categorias-changed', reload);
  }, [reload]);

  const options = useMemo(
    () => categorias.map((c) => ({ value: c.clave, label: c.nombre })),
    [categorias],
  );

  const byClave = useMemo(
    () => new Map(categorias.map((c) => [String(c.clave).toLowerCase(), c])),
    [categorias],
  );

  const labelOf = useCallback((clave) => {
    if (clave == null || clave === '') return '-';
    const found = byClave.get(String(clave).toLowerCase());
    return found ? found.nombre : formatLabel(clave);
  }, [byClave]);

  return { categorias, options, labelOf, reload, loaded };
}

export function CategoriasModal({ onClose, onChanged }) {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [nombre, setNombre] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [editing, setEditing] = useState(null); // { id, nombre, descripcion }
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const canWrite = can('implementos', 'escribir') || can('inventario', 'escribir');
  const canMod = can('implementos', 'modificar') || can('inventario', 'modificar');
  const canDel = can('implementos', 'borrar') || can('inventario', 'borrar');

  const load = useCallback(async () => {
    try {
      const rows = await api('/inventario-categorias');
      setItems(Array.isArray(rows) ? rows : []);
      setErr('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const syncAll = () => {
    notifyCategoriasChanged();
    window.dispatchEvent(new Event('postura:inventario-changed'));
    onChanged?.();
  };

  const crear = async (e) => {
    e.preventDefault();
    const n = nombre.trim();
    if (!n) return;
    setBusy(true); setErr('');
    try {
      await api('/inventario-categorias', {
        method: 'POST',
        body: { nombre: n, descripcion: descripcion.trim() || null },
      });
      setNombre('');
      setDescripcion('');
      toast.success(`Familia "${n}" creada correctamente`);
      await load();
      syncAll();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const guardarEdicion = async (e) => {
    e.preventDefault();
    const n = (editing?.nombre || '').trim();
    if (!n) return;
    setBusy(true); setErr('');
    try {
      await api(`/inventario-categorias/${editing.id}`, {
        method: 'PUT',
        body: { nombre: n, descripcion: (editing.descripcion || '').trim() || null },
      });
      setEditing(null);
      toast.success('Familia actualizada en base de datos');
      await load();
      syncAll();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  const eliminar = async (cat) => {
    const aviso = cat.total_implementos > 0
      ? ` Tiene ${cat.total_implementos} recurso(s) asociado(s), los cuales pasarán automáticamente a la familia "Otro".`
      : '';
    if (!(await confirm(`¿Eliminar la familia "${cat.nombre}"?${aviso}`, { confirmText: 'Eliminar' }))) return;
    setBusy(true); setErr('');
    try {
      await api(`/inventario-categorias/${cat.id}`, { method: 'DELETE' });
      toast.success(`Familia "${cat.nombre}" eliminada`);
      await load();
      syncAll();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Familias y Categorías de Recursos"
      large
      onClose={onClose}
      footer={(close) => <button type="button" className="btn primary" onClick={() => close()}>Listo</button>}
    >
      <div className="info-banner" style={{ marginBottom: 12 }}>
        Crea y organiza las <b>familias de recursos</b> del inventario (ej. Rescate Vehicular, Iluminación, Hidráulico, Hazmat…). Estarán disponibles de inmediato en filtros, formularios, reportes y cargas desde Excel.
      </div>

      {err && <div className="error">{err}</div>}

      {canWrite && (
        <form onSubmit={crear} className="card" style={{ marginBottom: 14, padding: '12px 14px' }}>
          <div style={{ fontWeight: 600, fontSize: '0.88rem', marginBottom: 8 }}>+ Nueva Familia / Categoría</div>
          <div className="form-grid">
            <div>
              <label>Nombre de la familia *</label>
              <input
                required
                maxLength={80}
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej: Rescate Vertical, Iluminación, Hazmat…"
                disabled={busy}
              />
            </div>
            <div>
              <label>Descripción (opcional)</label>
              <input
                maxLength={160}
                value={descripcion}
                onChange={(e) => setDescripcion(e.target.value)}
                placeholder="Breve detalle de los recursos que agrupa"
                disabled={busy}
              />
            </div>
          </div>
          <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" className="btn primary sm" disabled={busy || !nombre.trim()}>
              {busy ? 'Guardando…' : '+ Crear Familia'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="muted">Cargando familias de recursos…</p>
      ) : (
        <div className="tipo-tree-mgr" style={{ maxHeight: 360, overflowY: 'auto' }}>
          {!items.length && <p className="muted" style={{ textAlign: 'center', margin: '1rem 0' }}>Sin familias configuradas.</p>}
          {items.map((cat) => {
            const isEdit = editing && editing.id === cat.id;
            return (
              <div key={cat.id} className="tipo-node" style={{ padding: '10px 12px', marginBottom: 8 }}>
                {isEdit ? (
                  <form onSubmit={guardarEdicion} style={{ width: '100%' }}>
                    <div className="form-grid">
                      <div>
                        <label>Nombre *</label>
                        <input
                          autoFocus
                          required
                          maxLength={80}
                          value={editing.nombre}
                          onChange={(e) => setEditing((s) => ({ ...s, nombre: e.target.value }))}
                          disabled={busy}
                        />
                      </div>
                      <div>
                        <label>Descripción</label>
                        <input
                          maxLength={160}
                          value={editing.descripcion || ''}
                          onChange={(e) => setEditing((s) => ({ ...s, descripcion: e.target.value }))}
                          disabled={busy}
                        />
                      </div>
                    </div>
                    <div className="actions" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                      <button type="button" className="btn sm" onClick={() => setEditing(null)} disabled={busy}>Cancelar</button>
                      <button type="submit" className="btn sm primary" disabled={busy || !editing.nombre.trim()}>Guardar</button>
                    </div>
                  </form>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <Icon name="layers" size={14} />
                        <b>{cat.nombre}</b>
                        <span className="badge" style={{ fontSize: '0.72rem' }}>
                          {cat.total_implementos ?? 0} recurso{(cat.total_implementos ?? 0) === 1 ? '' : 's'}
                        </span>
                        {cat.sistema ? <span className="muted" style={{ fontSize: '0.72rem' }}>base</span> : null}
                      </div>
                      {cat.descripcion && (
                        <div className="muted" style={{ fontSize: '0.8rem', marginTop: 3 }}>{cat.descripcion}</div>
                      )}
                    </div>
                    <div className="actions" style={{ flexShrink: 0 }}>
                      {canMod && (
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => setEditing({ id: cat.id, nombre: cat.nombre, descripcion: cat.descripcion || '' })}
                          disabled={busy}
                        >
                          <Icon name="edit" size={13} /> Editar
                        </button>
                      )}
                      {canDel && cat.clave !== 'otro' && (
                        <button
                          type="button"
                          className="btn sm danger"
                          onClick={() => eliminar(cat)}
                          disabled={busy}
                        >
                          × Eliminar
                        </button>
                      )}
                    </div>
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
