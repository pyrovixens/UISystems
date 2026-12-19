import { Fragment, useEffect, useState } from 'react';
import { api, openPdf, notifyFallasChanged, notifyRevisionesChanged } from '../api.js';
import { Badge, Modal, useOptions, FormModal, useUi, formatLabel } from './ui.jsx';
import { Icon } from './icons.jsx';
import { useCategoriasInventario } from './categorias.jsx';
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
  const { options: catOptions } = useCategoriasInventario();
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
    <Modal title="Reportar Falla" onClose={onClose}>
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
              {[...catOptions, { value: 'faltante', label: 'Faltante' }, { value: 'infraestructura', label: 'Infraestructura' }].map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label>Severidad</label>
            <select value={f.severidad} onChange={(e) => setF({ ...f, severidad: e.target.value })}>
              {SEVERIDADES.map((s) => <option key={s} value={s}>{formatLabel(s)}</option>)}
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
                  <span className="inline-ico-text"><Icon name="info" size={14} /> Medida Sugerida Automática</span>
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
  const { options: catOptions } = useCategoriasInventario();
  const actualizar = async (data) => {
    await api(`/fallas/${falla.id}`, { method: 'PUT', body: data });
    notifyFallasChanged();
    toast.success(`Falla #${falla.id} actualizada`);
    onSaved?.();
  };
  return (
    <FormModal title={`Gestionar Falla N° ${falla.id}`} initial={falla} onSave={actualizar} onClose={onClose}
      fields={[
        { name: 'titulo', label: 'Título' },
        { name: 'estado', label: 'Estado', type: 'select', options: ['abierta', 'en_reparacion', 'cerrada'] },
        { name: 'severidad', label: 'Severidad', type: 'select', options: SEVERIDADES },
        { name: 'categoria', label: 'Categoría', type: 'select', options: [...catOptions, { value: 'faltante', label: 'Faltante' }, { value: 'infraestructura', label: 'Infraestructura' }] },
        { name: 'medida_sugerida', label: 'Medida', type: 'textarea' },
        { name: 'resolucion', label: 'Resolución / trabajo realizado', type: 'textarea' },
      ]} />
  );
}

const ESTADOS_CHK = [
  { v: 'ok', lbl: 'OK', cls: 'st-ok' },
  { v: 'regular', lbl: 'Reg', cls: 'st-reg' },
  { v: 'danado', lbl: 'Dañ', cls: 'st-err' },
  { v: 'faltante', lbl: 'Falt', cls: 'st-err' },
];

export function NuevoChequeoModal({ tipo, initialUnidadId = '', onClose, onDone }) {
  const { toast } = useUi();
  const unidades = useOptions('unidades', (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}`);
  const [unidad, setUnidad] = useState(initialUnidadId ? String(initialUnidadId) : '');
  const [items, setItems] = useState([]);
  const [orden, setOrden] = useState('ubicacion'); // ubicacion | implemento | categoria
  const [agruparCaj, setAgruparCaj] = useState(true);
  const [filtroVista, setFiltroVista] = useState('todos'); // todos | pendientes | novedades
  const [buscar, setBuscar] = useState('');
  const [expanded, setExpanded] = useState({});
  const [obs, setObs] = useState('');
  const [actualizar, setActualizar] = useState(tipo === 'cuadratura');
  const [actualizarUb, setActualizarUb] = useState(true);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setExpanded({});
    setBuscar('');
    setFiltroVista('todos');
    if (!unidad) return setItems([]);
    api(`/inventario?unidad_id=${unidad}`).then((rows) => setItems(rows.map((r) => ({
      inventario_id: r.id, implemento: r.implemento, categoria: r.categoria, esperada: r.cantidad_esperada,
      cantidad_contada: tipo === 'cuadratura' ? '' : r.cantidad_actual, estado: 'ok', observacion: '',
      ubicacion_anterior: r.ubicacion || '', ubicacion: r.ubicacion || '',
      verificado: false,
    }))));
  }, [unidad, tipo]);

  const updById = (invId, k, v, autoCheck = false) => setItems((s) => s.map((x) => {
    if (x.inventario_id !== invId) return x;
    const next = { ...x, [k]: v };
    if (autoCheck) {
      next.verificado = true;
      if (k === 'estado' && next.cantidad_contada === '') next.cantidad_contada = next.esperada;
    }
    return next;
  }));

  const toggleVerificado = (invId) => setItems((s) => s.map((x) => {
    if (x.inventario_id !== invId) return x;
    const nextCheck = !x.verificado;
    const nextQty = nextCheck && x.cantidad_contada === '' ? x.esperada : x.cantidad_contada;
    return { ...x, verificado: nextCheck, cantidad_contada: nextQty };
  }));

  const stepQtyById = (invId, delta) => setItems((s) => s.map((x) => {
    if (x.inventario_id !== invId) return x;
    const cur = x.cantidad_contada === '' ? x.esperada : Number(x.cantidad_contada);
    const val = Math.max(0, (Number.isNaN(cur) ? 0 : cur) + delta);
    return { ...x, cantidad_contada: String(val), verificado: true };
  }));

  const marcarTodoOk = () => setItems((s) => s.map((x) => ({ ...x, cantidad_contada: x.esperada, estado: 'ok', verificado: true })));
  const desmarcarTodo = () => setItems((s) => s.map((x) => ({ ...x, verificado: false })));
  const marcarGrupoOk = (grpName) => setItems((s) => s.map((x) => (
    (x.ubicacion_anterior || 'Sin cajonera asignada') === grpName
      ? { ...x, cantidad_contada: x.esperada, estado: 'ok', verificado: true }
      : x
  )));
  const toggleExpand = (invId) => setExpanded((e) => ({ ...e, [invId]: !e[invId] }));

  const cajonerasSugeridas = [...new Set(items.map((x) => (x.ubicacion || x.ubicacion_anterior || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));

  const qNorm = buscar.trim().toLowerCase();
  const isNovedad = (it) => {
    const dif = it.cantidad_contada === '' ? 0 : Number(it.cantidad_contada) - it.esperada;
    return it.estado !== 'ok' || dif !== 0;
  };

  const orderedItems = [...items]
    .filter((it) => {
      if (filtroVista === 'pendientes' && it.verificado) return false;
      if (filtroVista === 'novedades' && !isNovedad(it)) return false;
      if (qNorm) {
        const hay = `${it.implemento} ${it.categoria || ''} ${it.ubicacion || ''} ${it.ubicacion_anterior || ''}`.toLowerCase();
        if (!hay.includes(qNorm)) return false;
      }
      return true;
    })
    .sort((a, b) => {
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

  const verificadosCount = items.filter((x) => x.verificado).length;
  const novedadesCount = items.filter(isNovedad).length;
  const cambiosUbCount = items.filter((x) => (x.ubicacion || '').trim() !== (x.ubicacion_anterior || '').trim()).length;
  const pct = items.length ? Math.round((verificadosCount / items.length) * 100) : 0;

  const submit = async () => {
    if (tipo === 'cuadratura' && items.some((i) => i.cantidad_contada === '')) return setErr('Ingrese la cantidad contada de todos los ítems (o marque cada casilla).');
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
    <Modal
      large
      title={tipo === 'cuadratura' ? 'Nueva cuadratura de inventario' : 'Nuevo chequeo de material'}
      onClose={onClose}
      footer={(
        <>
          {!!items.length && (
            <span className="chk-foot-stat">
              {verificadosCount}/{items.length} revisados{novedadesCount > 0 ? ` · ${novedadesCount} nov.` : ''}
            </span>
          )}
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={!unidad || !items.length || saving} onClick={submit}>
            {saving ? 'Registrando…' : 'Registrar'}
          </button>
        </>
      )}
    >
      {err && <div className="error">{err}</div>}
      <div className="chk-top-grid">
        <div>
          <label>Unidad *</label>
          <select value={unidad} onChange={(e) => setUnidad(e.target.value)}>
            <option value="">— Seleccionar —</option>
            {unidades.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
          </select>
        </div>
        <div>
          <label>Ordenar por</label>
          <select value={orden} onChange={(e) => setOrden(e.target.value)}>
            <option value="ubicacion">Cajonera / Ubicación</option>
            <option value="implemento">Implemento (A-Z)</option>
            <option value="categoria">Categoría</option>
          </select>
        </div>
        {!!items.length && (
          <div>
            <label>Filtrar ítem</label>
            <div className="search-wrap" style={{ width: '100%', minWidth: 0 }}>
              <input placeholder="Buscar implemento o cajonera…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
              {buscar && <button type="button" className="input-clear" onClick={() => setBuscar('')} aria-label="Limpiar">×</button>}
            </div>
          </div>
        )}
      </div>

      <div className="chk-opts-bar">
        <label className="chk-opt">
          <input type="checkbox" checked={actualizar} onChange={(e) => setActualizar(e.target.checked)} />
          <span>Actualizar inventario</span>
        </label>
        <label className="chk-opt">
          <input type="checkbox" checked={actualizarUb} onChange={(e) => setActualizarUb(e.target.checked)} />
          <span>Actualizar cajonera</span>
        </label>
        {orden === 'ubicacion' && (
          <label className="chk-opt">
            <input type="checkbox" checked={agruparCaj} onChange={(e) => setAgruparCaj(e.target.checked)} />
            <span>Agrupar por cajonera</span>
          </label>
        )}
      </div>

      {!!items.length && (
        <div className="chk-toolbar">
          <div className="chk-prog-wrap">
            <div className="chk-prog-meta">
              <b>{verificadosCount}/{items.length}</b>
              <span className="muted">({pct}%)</span>
              {novedadesCount > 0 && <span className="chk-pill warn">{novedadesCount} nov.</span>}
              {cambiosUbCount > 0 && <span className="chk-pill info">{cambiosUbCount} caj.</span>}
            </div>
            <div className="chk-prog-track"><div className="chk-prog-fill" style={{ width: `${pct}%` }} /></div>
          </div>
          <div className="chk-toolbar-btns">
            <div className="chk-seg">
              <button type="button" className={filtroVista === 'todos' ? 'active' : ''} onClick={() => setFiltroVista('todos')}>Todos</button>
              <button type="button" className={filtroVista === 'pendientes' ? 'active' : ''} onClick={() => setFiltroVista('pendientes')}>Pend. ({items.length - verificadosCount})</button>
              <button type="button" className={filtroVista === 'novedades' ? 'active' : ''} onClick={() => setFiltroVista('novedades')}>Nov. ({novedadesCount})</button>
            </div>
            <button type="button" className="btn sm primary" onClick={marcarTodoOk}><Icon name="check" size={13} /> Todo OK</button>
            {verificadosCount > 0 && <button type="button" className="btn sm" onClick={desmarcarTodo}>Limpiar</button>}
          </div>
        </div>
      )}

      <datalist id="cajoneras-list">
        {cajonerasSugeridas.map((c) => <option key={c} value={c} />)}
      </datalist>

      {!!items.length && (
        <div className="chk-list">
          {!orderedItems.length && (
            <div className="chk-empty muted">No hay ítems que coincidan con el filtro actual.</div>
          )}
          {orderedItems.map((it) => {
            const dif = it.cantidad_contada === '' ? null : Number(it.cantidad_contada) - it.esperada;
            const cambioUb = (it.ubicacion || '').trim() !== (it.ubicacion_anterior || '').trim();
            const grpName = it.ubicacion_anterior || 'Sin cajonera asignada';
            const showGrp = orden === 'ubicacion' && agruparCaj && grpName !== lastGroup;
            if (showGrp) lastGroup = grpName;
            const grpItems = showGrp ? items.filter((x) => (x.ubicacion_anterior || 'Sin cajonera asignada') === grpName) : null;
            const grpDone = grpItems ? grpItems.filter((x) => x.verificado).length : 0;
            const isOpen = !!expanded[it.inventario_id];
            const hasExtra = Boolean(it.observacion?.trim() || cambioUb);
            const rowTone = it.estado === 'danado' || it.estado === 'faltante' || (dif != null && dif < 0)
              ? 'err'
              : it.estado === 'regular' || (dif != null && dif > 0)
                ? 'warn'
                : it.verificado ? 'done' : '';

            return (
              <Fragment key={it.inventario_id}>
                {showGrp && (
                  <div className="chk-group-head">
                    <span className="inline-ico-text"><Icon name="box" size={13} /> {grpName} <small className="muted">({grpDone}/{grpItems.length})</small></span>
                    <button type="button" className="chk-grp-btn" onClick={() => marcarGrupoOk(grpName)}>Grupo OK</button>
                  </div>
                )}
                <div className={`chk-item ${rowTone}`}>
                  <div className="chk-row">
                    <label className="chk-check" title={it.verificado ? 'Revisado' : 'Marcar como revisado'}>
                      <input type="checkbox" checked={!!it.verificado} onChange={() => toggleVerificado(it.inventario_id)} />
                    </label>
                    <div className="chk-info" onClick={() => toggleVerificado(it.inventario_id)}>
                      <div className="chk-name">{it.implemento}</div>
                      <div className="chk-sub">
                        <span>{formatLabel(it.categoria)}</span>
                        {(!agruparCaj || orden !== 'ubicacion' || cambioUb) && (
                          <span className={`inline-ico-text${cambioUb ? ' chk-ub-chg' : ''}`}>· <Icon name="mapPin" size={11} /> {it.ubicacion || 'Sin caj.'}</span>
                        )}
                        {it.observacion?.trim() && <span className="chk-obs-tag inline-ico-text">· <Icon name="message" size={11} /> {it.observacion.trim()}</span>}
                      </div>
                    </div>
                    <div className="chk-controls">
                      <div className="chk-qty">
                        <button type="button" onClick={() => stepQtyById(it.inventario_id, -1)} aria-label="Restar 1">−</button>
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          placeholder={String(it.esperada)}
                          value={it.cantidad_contada}
                          onChange={(e) => updById(it.inventario_id, 'cantidad_contada', e.target.value, e.target.value !== '')}
                        />
                        <button type="button" onClick={() => stepQtyById(it.inventario_id, 1)} aria-label="Sumar 1">+</button>
                        <span className="chk-exp" title="Cantidad esperada">/{it.esperada}</span>
                        {dif ? <span className={`chk-dif ${dif < 0 ? 'neg' : 'pos'}`}>{dif > 0 ? '+' : ''}{dif}</span> : null}
                      </div>
                      <div className="chk-status" role="group" aria-label="Estado">
                        {ESTADOS_CHK.map((st) => (
                          <button
                            key={st.v}
                            type="button"
                            className={`${st.cls}${it.estado === st.v ? ' active' : ''}`}
                            onClick={() => updById(it.inventario_id, 'estado', st.v, true)}
                          >
                            {st.lbl}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className={`chk-more-btn${isOpen ? ' open' : ''}${hasExtra ? ' has-data' : ''}`}
                        onClick={() => toggleExpand(it.inventario_id)}
                        title="Cajonera / Observación"
                        aria-label="Editar cajonera u observación"
                      >
                        <Icon name="edit" size={13} />
                      </button>
                    </div>
                  </div>
                  {isOpen && (
                    <div className="chk-drawer">
                      <div>
                        <label>Cajonera / Ubicación {cambioUb && <span className="chk-ub-chg">(Antes: {it.ubicacion_anterior || 'Sin asignar'})</span>}</label>
                        <input
                          list="cajoneras-list"
                          placeholder="Ej: Cajonera 1"
                          value={it.ubicacion}
                          onChange={(e) => updById(it.inventario_id, 'ubicacion', e.target.value)}
                        />
                      </div>
                      <div>
                        <label>Observación del ítem</label>
                        <input
                          placeholder="Detalle, faltante o desperfecto…"
                          value={it.observacion}
                          onChange={(e) => updById(it.inventario_id, 'observacion', e.target.value)}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </Fragment>
            );
          })}
        </div>
      )}

      {unidad && !items.length && <p className="muted" style={{ marginTop: 8 }}>La unidad no tiene inventario registrado.</p>}

      <div className="chk-obs-gen">
        <label>Observaciones generales (opcional)</label>
        <input placeholder="Resumen general del turno o novedades…" value={obs} onChange={(e) => setObs(e.target.value)} />
      </div>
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
      {!!c.fallas.length && <><h3>Fallas Detectadas</h3>{c.fallas.map((f) => (
        <div key={f.id} className={`alert ${f.severidad}`}><div className="t"><Badge v={f.severidad} /> {f.titulo}</div><div className="d">{f.medida_sugerida}</div></div>))}</>}
    </Modal>
  );
}
