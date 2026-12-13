import { Fragment, useEffect, useState } from 'react';
import { api, openPdf, notifyFallasChanged, notifyRevisionesChanged } from '../api.js';
import { Badge, Modal, useOptions, FormModal, useUi } from './ui.jsx';
import { useAuth } from '../auth.jsx';

export const CATEGORIAS = ['herramienta', 'epp', 'comunicaciones', 'medico', 'vehiculo', 'mobiliario', 'otro'];
export const SEVERIDADES = ['baja', 'media', 'alta', 'critica'];

const ESTADO_IMPACTO = {
  fuera_de_servicio: 'Esta falla dejará la unidad FUERA DE SERVICIO.',
  con_observaciones: 'Esta falla dejará la unidad CON OBSERVACIONES.',
};

export function NuevaFallaModal({ onClose, onSaved, initialUnidadId = '', initialInventarioId = '', initialCategoria = 'vehiculo' }) {
  const { can } = useAuth();
  const { toast } = useUi();
  const unidades = useOptions('unidades', (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}`);
  const [f, setF] = useState({
    unidad_id: initialUnidadId ? String(initialUnidadId) : '',
    inventario_id: initialInventarioId ? String(initialInventarioId) : '',
    titulo: '',
    categoria: initialCategoria || 'vehiculo',
    severidad: 'media',
    descripcion: '',
    medida_sugerida: '',
  });
  const [invItems, setInvItems] = useState([]);
  const [sugerencia, setSugerencia] = useState(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!f.unidad_id || !can('inventario', 'leer')) { setInvItems([]); return; }
    api(`/inventario?unidad_id=${f.unidad_id}`).then(setInvItems).catch(() => setInvItems([]));
  }, [f.unidad_id]); // eslint-disable-line

  useEffect(() => {
    api(`/fallas/sugerencia?categoria=${encodeURIComponent(f.categoria)}&severidad=${encodeURIComponent(f.severidad)}`)
      .then(setSugerencia)
      .catch(() => setSugerencia(null));
  }, [f.categoria, f.severidad]);

  const setUnidad = (val) => setF((s) => ({ ...s, unidad_id: val, inventario_id: '' }));
  const setInventario = (val) => {
    const item = invItems.find((x) => String(x.id) === String(val));
    setF((s) => ({ ...s, inventario_id: val, categoria: item?.categoria || s.categoria }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!f.unidad_id || !f.titulo.trim()) return setErr('Unidad y título son requeridos.');
    setSaving(true); setErr('');
    try {
      const payload = { ...f, inventario_id: f.inventario_id || null };
      const r = await api('/fallas', { method: 'POST', body: payload });
      notifyFallasChanged();
      notifyRevisionesChanged();
      toast.success(`Falla #${r.id} registrada y escalada a Supervisor.\nMedida: ${r.medida_sugerida}`, 6500);
      onSaved?.(r);
      onClose();
    } catch (ex) {
      setErr(ex.message);
      setSaving(false);
    }
  };

  const impactoEstado = sugerencia?.estado_unidad || (['media', 'alta', 'critica'].includes(f.severidad) ? 'con_observaciones' : null);

  return (
    <Modal title="Reportar falla" onClose={onClose}>
      <form onSubmit={submit}>
        {err && <div className="error">{err}</div>}
        <div className="form-grid">
          <div>
            <label>Unidad *</label>
            <select required value={f.unidad_id} onChange={(e) => setUnidad(e.target.value)}>
              <option value="">— Seleccionar —</option>
              {unidades.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
            </select>
          </div>
          {can('inventario', 'leer') && (
            <div>
              <label>Implemento afectado (opcional)</label>
              <select value={f.inventario_id} disabled={!f.unidad_id} onChange={(e) => setInventario(e.target.value)}>
                <option value="">— Ninguno / General de la unidad —</option>
                {invItems.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.implemento}{it.numero_serie ? ` (${it.numero_serie})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label>Categoría</label>
            <select value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value })}>
              {[...CATEGORIAS, 'faltante', 'infraestructura'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label>Severidad</label>
            <select value={f.severidad} onChange={(e) => setF({ ...f, severidad: e.target.value })}>
              {SEVERIDADES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="full">
            <label>Título *</label>
            <input required placeholder="Ej: Fuga en válvula de equipo ERA" value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} />
          </div>
          <div className="full">
            <label>Descripción del desperfecto</label>
            <textarea value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} />
          </div>
          {sugerencia && (
            <div className="full">
              <div className={`sugerencia-box ${impactoEstado || ''}`}>
                <div className="sug-head">
                  <span>💡 Medida sugerida automática</span>
                  {impactoEstado && <Badge v={impactoEstado} />}
                </div>
                <div>{sugerencia.medida}</div>
                {impactoEstado && ESTADO_IMPACTO[impactoEstado] && (
                  <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{ESTADO_IMPACTO[impactoEstado]}</div>
                )}
              </div>
            </div>
          )}
          <div className="full">
            <label>Medida personalizada (opcional — dejar vacío para usar la sugerencia automática)</label>
            <textarea value={f.medida_sugerida} onChange={(e) => setF({ ...f, medida_sugerida: e.target.value })} />
          </div>
        </div>
        <div className="foot">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={saving}>{saving ? 'Registrando…' : 'Registrar falla'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function GestionarFallaModal({ falla, onClose, onSaved }) {
  const { toast } = useUi();
  const actualizar = async (data) => {
    await api(`/fallas/${falla.id}`, { method: 'PUT', body: data });
    notifyFallasChanged();
    toast.success(`Falla #${falla.id} actualizada`);
    onSaved?.();
  };
  return (
    <FormModal title={`Gestionar falla N° ${falla.id}`} initial={falla} onSave={actualizar} onClose={onClose}
      fields={[
        { name: 'titulo', label: 'Título' },
        { name: 'estado', label: 'Estado', type: 'select', options: ['abierta', 'en_reparacion', 'cerrada'] },
        { name: 'severidad', label: 'Severidad', type: 'select', options: SEVERIDADES },
        { name: 'categoria', label: 'Categoría', type: 'select', options: [...CATEGORIAS, 'faltante', 'infraestructura'] },
        { name: 'medida_sugerida', label: 'Medida', type: 'textarea' },
        { name: 'resolucion', label: 'Resolución / trabajo realizado', type: 'textarea' },
      ]} />
  );
}

export function NuevoChequeoModal({ tipo, initialUnidadId = '', onClose, onDone }) {
  const { toast } = useUi();
  const unidades = useOptions('unidades', (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}`);
  const [unidad, setUnidad] = useState(initialUnidadId ? String(initialUnidadId) : '');
  const [items, setItems] = useState([]);
  const [orden, setOrden] = useState('ubicacion'); // ubicacion | implemento | categoria
  const [agruparCaj, setAgruparCaj] = useState(true);
  const [obs, setObs] = useState('');
  const [actualizar, setActualizar] = useState(tipo === 'cuadratura');
  const [actualizarUb, setActualizarUb] = useState(true);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!unidad) return setItems([]);
    api(`/inventario?unidad_id=${unidad}`).then((rows) => setItems(rows.map((r) => ({
      inventario_id: r.id, implemento: r.implemento, categoria: r.categoria, esperada: r.cantidad_esperada,
      cantidad_contada: tipo === 'cuadratura' ? '' : r.cantidad_actual, estado: 'ok', observacion: '',
      ubicacion_anterior: r.ubicacion || '', ubicacion: r.ubicacion || '',
    }))));
  }, [unidad, tipo]);

  const updById = (invId, k, v) => setItems((s) => s.map((x) => (x.inventario_id === invId ? { ...x, [k]: v } : x)));
  const stepQtyById = (invId, delta) => setItems((s) => s.map((x) => {
    if (x.inventario_id !== invId) return x;
    const cur = x.cantidad_contada === '' ? x.esperada : Number(x.cantidad_contada);
    return { ...x, cantidad_contada: String(Math.max(0, (Number.isNaN(cur) ? 0 : cur) + delta)) };
  }));
  const marcarTodoOk = () => setItems((s) => s.map((x) => ({ ...x, cantidad_contada: x.esperada, estado: 'ok' })));

  const cajonerasSugeridas = [...new Set(items.map((x) => (x.ubicacion || x.ubicacion_anterior || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));

  const orderedItems = [...items].sort((a, b) => {
    if (orden === 'ubicacion') {
      const ua = (a.ubicacion_anterior || '~~~').toLowerCase();
      const ub = (b.ubicacion_anterior || '~~~').toLowerCase();
      const cmp = ua.localeCompare(ub, 'es', { numeric: true });
      if (cmp !== 0) return cmp;
    } else if (orden === 'categoria') {
      const cmp = String(a.categoria || '').localeCompare(String(b.categoria || ''), 'es');
      if (cmp !== 0) return cmp;
    }
    return String(a.implemento).localeCompare(String(b.implemento), 'es', { numeric: true });
  });

  const cambiosUbCount = items.filter((x) => (x.ubicacion || '').trim() !== (x.ubicacion_anterior || '').trim()).length;

  const submit = async () => {
    if (tipo === 'cuadratura' && items.some((i) => i.cantidad_contada === '')) return setErr('Ingrese la cantidad contada de todos los ítems.');
    setSaving(true); setErr('');
    try {
      const r = await api('/chequeos', {
        method: 'POST',
        body: {
          unidad_id: unidad, tipo, observaciones: obs,
          actualizar_inventario: actualizar,
          actualizar_ubicaciones: actualizarUb,
          detalles: items,
        },
      });
      notifyRevisionesChanged();
      const ubMsg = r.cambios_ubicacion ? ` (${r.cambios_ubicacion} cambio(s) de cajonera actualizados)` : '';
      if (r.fallas.length) {
        notifyFallasChanged();
        toast.warn(`Registrado con ${r.fallas.length} reporte(s) de falla${ubMsg} y escalado a Supervisor.`, 6000);
      } else {
        toast.success(`${tipo === 'cuadratura' ? 'Cuadratura' : 'Chequeo'} #${r.id} registrado${ubMsg} y escalado a Supervisor.`);
      }
      onDone?.(r);
    } catch (e) { setErr(e.message); setSaving(false); }
  };

  let lastGroup = null;

  return (
    <Modal title={tipo === 'cuadratura' ? 'Nueva cuadratura de inventario' : 'Nueva revisión / chequeo'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={!unidad || !items.length || saving} onClick={submit}>{saving ? 'Registrando…' : 'Registrar'}</button></>}>
      {err && <div className="error">{err}</div>}
      <div className="form-grid">
        <div><label>Unidad *</label>
          <select value={unidad} onChange={(e) => setUnidad(e.target.value)}>
            <option value="">— Seleccionar —</option>{unidades.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
          </select></div>
        <div>
          <label>Ordenar ítems por</label>
          <select value={orden} onChange={(e) => setOrden(e.target.value)}>
            <option value="ubicacion">Cajonera / Ubicación</option>
            <option value="implemento">Implemento (A-Z)</option>
            <option value="categoria">Categoría</option>
          </select>
        </div>
        <div className="full" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontWeight: 400, display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 0 }}>
            <input type="checkbox" checked={actualizar} onChange={(e) => setActualizar(e.target.checked)} /> Actualizar cantidades en inventario
          </label>
          <label style={{ fontWeight: 400, display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 0 }}>
            <input type="checkbox" checked={actualizarUb} onChange={(e) => setActualizarUb(e.target.checked)} /> Actualizar nueva cajonera si cambia de lugar
          </label>
          {orden === 'ubicacion' && (
            <label style={{ fontWeight: 400, display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 0 }}>
              <input type="checkbox" checked={agruparCaj} onChange={(e) => setAgruparCaj(e.target.checked)} /> Agrupar por cajonera
            </label>
          )}
        </div>
      </div>
      {!!items.length && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: '0.8rem' }}>
            {tipo === 'cuadratura' ? 'Cuente físicamente cada implemento y verifique su cajonera.' : 'Verifique estado y cajonera de cada implemento.'}
            {cambiosUbCount > 0 && <> · <b style={{ color: 'var(--info)' }}>{cambiosUbCount} cambio(s) de cajonera</b></>}
          </span>
          <button type="button" className="btn sm" onClick={marcarTodoOk}>Completar todo conforme</button>
        </div>
      )}
      <datalist id="cajoneras-list">
        {cajonerasSugeridas.map((c) => <option key={c} value={c} />)}
      </datalist>
      {!!items.length && (
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="responsive">
            <thead><tr><th>Cajonera / Ubic.</th><th>Implemento</th><th>Esp.</th><th>Contado</th><th>Estado</th><th>Obs.</th></tr></thead>
            <tbody>{orderedItems.map((it) => {
              const dif = it.cantidad_contada === '' ? null : Number(it.cantidad_contada) - it.esperada;
              const cambioUb = (it.ubicacion || '').trim() !== (it.ubicacion_anterior || '').trim();
              const grpName = it.ubicacion_anterior || 'Sin cajonera asignada';
              const showGrp = orden === 'ubicacion' && agruparCaj && grpName !== lastGroup;
              if (showGrp) lastGroup = grpName;
              return (
                <Fragment key={it.inventario_id}>
                  {showGrp && (
                    <tr style={{ background: 'var(--panel-2)' }}>
                      <td colSpan={6} style={{ fontWeight: 700, fontSize: '0.78rem', color: 'var(--texto-2)', padding: '0.35rem 0.65rem' }}>
                        📦 {grpName}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td data-label="Cajonera / Ubic." style={{ minWidth: 130 }}>
                      <input
                        list="cajoneras-list"
                        placeholder="Ej: Cajonera 1"
                        value={it.ubicacion}
                        onChange={(e) => updById(it.inventario_id, 'ubicacion', e.target.value)}
                      />
                      {cambioUb && (
                        <div style={{ color: 'var(--info)', fontSize: '0.72rem', marginTop: 2 }}>
                          Antes: {it.ubicacion_anterior || 'Sin asignar'}
                        </div>
                      )}
                    </td>
                    <td data-label="Implemento"><div><b>{it.implemento}</b><div className="muted" style={{ fontSize: '0.75rem' }}>{it.categoria}</div></div></td>
                    <td data-label="Esperado">{it.esperada}</td>
                    <td data-label="Contado">
                      <div>
                        <div className="stepper">
                          <button type="button" onClick={() => stepQtyById(it.inventario_id, -1)} aria-label="Restar 1">−</button>
                          <input type="number" inputMode="numeric" min="0" value={it.cantidad_contada} onChange={(e) => updById(it.inventario_id, 'cantidad_contada', e.target.value)} />
                          <button type="button" onClick={() => stepQtyById(it.inventario_id, 1)} aria-label="Sumar 1">+</button>
                        </div>
                        {dif ? <div style={{ color: 'var(--danger)', fontSize: '0.75rem', marginTop: 2 }}>{dif > 0 ? '+' : ''}{dif}</div> : null}
                      </div>
                    </td>
                    <td data-label="Estado"><select value={it.estado} onChange={(e) => updById(it.inventario_id, 'estado', e.target.value)}>
                      <option value="ok">OK</option><option value="regular">Regular</option><option value="danado">Dañado</option><option value="faltante">Faltante</option></select></td>
                    <td data-label="Obs."><input value={it.observacion} onChange={(e) => updById(it.inventario_id, 'observacion', e.target.value)} /></td>
                  </tr>
                </Fragment>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {unidad && !items.length && <p className="muted">La unidad no tiene inventario registrado.</p>}
      <div style={{ marginTop: 10 }}><label>Observaciones generales</label><textarea value={obs} onChange={(e) => setObs(e.target.value)} /></div>
    </Modal>
  );
}

export function VerChequeoModal({ c, onClose }) {
  const { can } = useAuth();
  return (
    <Modal title={`${c.tipo === 'cuadratura' ? 'Cuadratura' : 'Chequeo'} N° ${c.id} · ${c.unidad}`} onClose={onClose}
      footer={<>{can('reportes') && <button className="btn" onClick={() => openPdf(`/chequeo/${c.id}`)}>Exportar PDF</button>}
        <button className="btn primary" onClick={onClose}>Cerrar</button></>}>
      <p><b>Fecha:</b> {c.fecha} · <b>Responsable:</b> {c.responsable || '-'} · <Badge v={c.resultado} /></p>
      {c.observaciones && <p><b>Observaciones:</b> {c.observaciones}</p>}
      <div className="table-wrap"><table className="responsive">
        <thead><tr><th>Cajonera / Ubic.</th><th>Implemento</th><th>Esp.</th><th>Cont.</th><th>Dif.</th><th>Estado</th><th>Obs.</th></tr></thead>
        <tbody>{c.detalles.map((d) => {
          const dif = d.cantidad_contada - d.cantidad_esperada;
          const cambioUb = (d.ubicacion_nueva || null) !== (d.ubicacion_anterior || null);
          return <tr key={d.id}>
            <td data-label="Cajonera / Ubic.">
              {cambioUb
                ? <span style={{ color: 'var(--info)', fontWeight: 600 }}>{d.ubicacion_anterior || 'Sin asignar'} → {d.ubicacion_nueva || 'Sin asignar'}</span>
                : (d.ubicacion_nueva || d.ubicacion_anterior || '-')}
            </td>
            <td data-label="Implemento">{d.implemento}</td><td data-label="Esperado">{d.cantidad_esperada}</td><td data-label="Contado">{d.cantidad_contada}</td>
            <td data-label="Dif." style={{ color: dif ? 'var(--danger)' : undefined }}>{dif}</td><td data-label="Estado"><Badge v={d.estado} /></td><td data-label="Obs.">{d.observacion || '-'}</td></tr>;
        })}</tbody>
      </table></div>
      {!!c.fallas.length && <><h3>Fallas detectadas</h3>{c.fallas.map((f) => (
        <div key={f.id} className={`alert ${f.severidad}`}><div className="t"><Badge v={f.severidad} /> {f.titulo}</div><div className="d">👉 {f.medida_sugerida}</div></div>))}</>}
    </Modal>
  );
}
