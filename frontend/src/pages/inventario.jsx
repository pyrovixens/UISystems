import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, downloadExcel, openPdf, notifyRevisionesChanged } from '../api.js';
import { Badge, FormModal, Modal, SearchInput, SearchSelect, useOptions, useUi, formatLabel } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { NuevaFallaModal } from '../components/modals.jsx';
import { CategoriasModal, useCategoriasInventario } from '../components/categorias.jsx';
import { ExcelImportModal } from '../components/excelModal.jsx';
import { useAuth } from '../auth.jsx';

const ESTADOS_ITEM = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'];
const TIPOS_CAMPO = [
  ['text', 'Texto'],
  ['number', 'Número'],
  ['date', 'Fecha'],
  ['select', 'Lista desplegable'],
  ['checkbox', 'Sí / No'],
];

const getVal = (row, campo) => {
  if (campo.sistema) return row[campo.clave];
  return row.extras?.[campo.clave];
};

const formatPlainVal = (val, campo) => {
  if (campo.tipo === 'checkbox') return val ? 'Sí' : 'No';
  if (val == null || val === '') return campo.clave === 'fecha_vencimiento' ? 'No aplica' : '-';
  if (campo.clave === 'categoria' || campo.clave === 'estado') return formatLabel(val);
  return String(val);
};

function compareRows(a, b, campo, dir) {
  const va = getVal(a, campo);
  const vb = getVal(b, campo);
  const mult = dir === 'desc' ? -1 : 1;
  if (va == null || va === '') return (vb == null || vb === '') ? 0 : 1;
  if (vb == null || vb === '') return -1;
  if (campo.tipo === 'number' || (typeof va === 'number' && typeof vb === 'number')) {
    return (Number(va) - Number(vb)) * mult;
  }
  return String(va).localeCompare(String(vb), 'es', { numeric: true, sensitivity: 'base' }) * mult;
}

function ConfigurarCeldasModal({ ambito, camposIniciales, onClose, onSaved }) {
  const { toast } = useUi();
  const [list, setList] = useState(() => camposIniciales.map((c) => ({ ...c, visible: !!c.visible })));
  const [nuevo, setNuevo] = useState({ etiqueta: '', tipo: 'text', opciones: '' });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const upd = (idx, patch) => setList((s) => s.map((x, i) => (i === idx ? { ...x, ...patch } : x)));
  const move = (idx, delta) => setList((s) => {
    const j = idx + delta;
    if (j < 0 || j >= s.length) return s;
    const copy = [...s];
    [copy[idx], copy[j]] = [copy[j], copy[idx]];
    return copy;
  });
  const remove = (idx) => setList((s) => s.filter((_, i) => i !== idx));

  const addCampo = () => {
    const et = nuevo.etiqueta.trim();
    if (!et) return setErr('Ingrese un nombre para la nueva celda.');
    setErr('');
    setList((s) => [...s, {
      clave: '',
      etiqueta: et,
      tipo: nuevo.tipo,
      opciones: nuevo.tipo === 'select' ? nuevo.opciones : '',
      visible: true,
      sistema: 0,
    }]);
    setNuevo({ etiqueta: '', tipo: 'text', opciones: '' });
  };

  const guardar = async () => {
    if (list.some((c) => !c.etiqueta.trim())) return setErr('Todas las celdas deben tener un nombre.');
    setSaving(true); setErr('');
    try {
      const saved = await api(`/campos/${ambito}`, { method: 'PUT', body: { campos: list } });
      toast.success('Configuración de celdas guardada');
      onSaved(saved);
      onClose();
    } catch (e) {
      setErr(e.message);
      setSaving(false);
    }
  };

  const restablecer = async () => {
    try {
      const saved = await api(`/campos/${ambito}/restablecer`, { method: 'POST' });
      setList(saved.map((c) => ({ ...c, visible: !!c.visible })));
      toast.info('Nombres y orden base restablecidos');
      onSaved(saved);
    } catch (e) { setErr(e.message); }
  };

  return (
    <Modal title={`Configurar celdas · ${ambito === 'inventario' ? 'Inventario por Unidad' : 'Inventario General'}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn sm" onClick={restablecer} style={{ marginRight: 'auto' }}>Restablecer base</button>
        <button type="button" className="btn" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={saving} onClick={guardar}>{saving ? 'Guardando…' : 'Guardar celdas'}</button>
      </>}>
      <div className="info-banner">
        Cambia el nombre de cualquier celda, reordena con <b>▲ / ▼</b>, oculta columnas o agrega nuevas celdas personalizadas (también se incluirán al exportar e importar Excel).
      </div>
      {err && <div className="error">{err}</div>}

      <div className="campos-list">
        {list.map((c, idx) => (
          <div key={c.clave || `new-${idx}`} className="campo-row">
            <div className="campo-order">
              <button type="button" className="btn sm icon-btn" disabled={idx === 0} onClick={() => move(idx, -1)} title="Subir">▲</button>
              <button type="button" className="btn sm icon-btn" disabled={idx === list.length - 1} onClick={() => move(idx, 1)} title="Bajar">▼</button>
            </div>
            <label className="campo-vis" title="Mostrar en tabla / casillas">
              <input type="checkbox" checked={!!c.visible} onChange={(e) => upd(idx, { visible: e.target.checked })} />
            </label>
            <div className="campo-inputs">
              <input value={c.etiqueta} onChange={(e) => upd(idx, { etiqueta: e.target.value })} placeholder="Nombre de la celda" />
              {!c.sistema ? (
                <div className="campo-sub">
                  <select value={c.tipo} onChange={(e) => upd(idx, { tipo: e.target.value })}>
                    {TIPOS_CAMPO.map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
                  </select>
                  {c.tipo === 'select' && (
                    <input value={c.opciones || ''} onChange={(e) => upd(idx, { opciones: e.target.value })} placeholder="Opciones separadas por coma (ej: Alta, Media, Baja)" />
                  )}
                </div>
              ) : (
                <span className="muted" style={{ fontSize: '0.74rem' }}>Celda base ({c.clave})</span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              {!c.sistema
                ? <button type="button" className="icon-close sm" title="Eliminar celda personalizada" onClick={() => remove(idx)}>×</button>
                : <span className="badge" style={{ fontSize: '0.68rem' }}>base</span>}
            </div>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 12, marginBottom: 0 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>+ Agregar nueva celda personalizada</div>
        <div className="form-grid">
          <div>
            <label>Nombre de la celda *</label>
            <input value={nuevo.etiqueta} onChange={(e) => setNuevo({ ...nuevo, etiqueta: e.target.value })}
              placeholder="Ej: Código SAP, Marca, Lote, Sector…"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCampo(); } }} />
          </div>
          <div>
            <label>Tipo de dato</label>
            <select value={nuevo.tipo} onChange={(e) => setNuevo({ ...nuevo, tipo: e.target.value })}>
              {TIPOS_CAMPO.map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
            </select>
          </div>
          {nuevo.tipo === 'select' && (
            <div className="full">
              <label>Opciones (separadas por coma)</label>
              <input value={nuevo.opciones} onChange={(e) => setNuevo({ ...nuevo, opciones: e.target.value })} placeholder="Ej: Nuevo, Reacondicionado, Reserva" />
            </div>
          )}
        </div>
        <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={addCampo}>+ Agregar celda</button>
        </div>
      </div>
    </Modal>
  );
}

function TrasladoMasivoModal({ selectedRows, cajonerasSugeridas, onClose, onDone }) {
  const { toast } = useUi();
  const [cuarteles, setCuarteles] = useState([]);
  const [unidades, setUnidades] = useState([]);
  const [tipoDestino, setTipoDestino] = useState('ubicacion'); // ubicacion | unidad | cuartel
  const [cuartelId, setCuartelId] = useState('');
  const [unidadId, setUnidadId] = useState('');
  const [ubicacion, setUbicacion] = useState('');
  const [motivo, setMotivo] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    api('/cuarteles').then(setCuarteles).catch(() => {});
    api('/unidades').then(setUnidades).catch(() => {});
  }, []);

  const unidadesFiltradas = tipoDestino === 'cuartel'
    ? unidades.filter((u) => String(u.cuartel_id || '') === String(cuartelId))
    : unidades;

  const changeTipo = (t) => {
    setTipoDestino(t);
    setErr('');
    if (t === 'ubicacion') { setCuartelId(''); setUnidadId(''); }
    if (t === 'unidad') { setCuartelId(''); }
    if (t === 'cuartel') { setUnidadId(''); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (tipoDestino === 'ubicacion' && !ubicacion.trim()) return setErr('Ingrese la nueva cajonera o ubicación.');
    if (tipoDestino === 'cuartel' && !cuartelId) return setErr('Seleccione el cuartel de destino.');
    if ((tipoDestino === 'unidad' || tipoDestino === 'cuartel') && !unidadId) return setErr('Seleccione la unidad o vehículo de destino.');
    setSaving(true); setErr('');
    try {
      const payload = {
        ids: selectedRows.map((r) => r.id),
        tipo_destino: tipoDestino,
        unidad_id: tipoDestino === 'ubicacion' ? null : Number(unidadId),
        ubicacion: tipoDestino === 'ubicacion' ? ubicacion.trim() : (ubicacion.trim() || undefined),
        motivo: motivo.trim() || null,
      };
      const r = await api('/inventario/traslado', { method: 'POST', body: payload });
      notifyRevisionesChanged();
      const aviso = (r.cambio_unidad || r.cambio_cuartel)
        ? ` Se notificó automáticamente a Supervisores para toma de conocimiento.`
        : ' Escalado a Revisión Supervisor.';
      toast.success(`${r.movidos} ítem(s) trasladados correctamente.${aviso}`, 6000);
      onDone();
      onClose();
    } catch (ex) {
      setErr(ex.message);
      setSaving(false);
    }
  };

  return (
    <Modal title={`Traslado masivo (${selectedRows.length} ítem${selectedRows.length === 1 ? '' : 's'})`} onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancelar</button>
        <button type="submit" form="traslado-form" className="btn primary" disabled={saving}>
          {saving ? 'Trasladando…' : `Mover ${selectedRows.length} ítem(s)`}
        </button>
      </>}>
      <form id="traslado-form" onSubmit={submit}>
        {err && <div className="error">{err}</div>}

        <div style={{ marginBottom: 12 }}>
          <label>Tipo de movimiento masivo</label>
          <div className="radio-group" role="radiogroup" aria-label="Tipo de movimiento masivo">
            <label className={`radio-card${tipoDestino === 'ubicacion' ? ' active' : ''}`}>
              <input type="radio" name="tipo_destino" value="ubicacion" checked={tipoDestino === 'ubicacion'} onChange={() => changeTipo('ubicacion')} />
              <span><b className="inline-ico-text"><Icon name="box" size={13} /> Misma Unidad · Cajonera / Ubicación</b><small className="muted">Agrupa todos en el mismo lugar</small></span>
            </label>
            <label className={`radio-card${tipoDestino === 'unidad' ? ' active' : ''}`}>
              <input type="radio" name="tipo_destino" value="unidad" checked={tipoDestino === 'unidad'} onChange={() => changeTipo('unidad')} />
              <span><b className="inline-ico-text"><Icon name="truck" size={13} /> Otra Unidad / Vehículo</b><small className="muted">Notifica a Supervisores</small></span>
            </label>
            <label className={`radio-card${tipoDestino === 'cuartel' ? ' active' : ''}`}>
              <input type="radio" name="tipo_destino" value="cuartel" checked={tipoDestino === 'cuartel'} onChange={() => changeTipo('cuartel')} />
              <span><b className="inline-ico-text"><Icon name="building" size={13} /> Otro Cuartel</b><small className="muted">Elige cuartel y unidad destino</small></span>
            </label>
          </div>
        </div>

        {(tipoDestino === 'unidad' || tipoDestino === 'cuartel') && (
          <div className="info-banner">
            <span className="inline-ico-text"><Icon name="bell" size={14} /> Al mover ítems a <b>otra unidad o cuartel</b>, se enviará automáticamente una <b>notificación a los Supervisores</b> y se registrará en Revisión Supervisor para toma de conocimiento.</span>
          </div>
        )}

        <datalist id="cajoneras-traslado">
          {cajonerasSugeridas.map((c) => <option key={c} value={c} />)}
        </datalist>

        <div className="form-grid">
          {tipoDestino === 'cuartel' && (
            <div>
              <label>Cuartel de destino *</label>
              <select required value={cuartelId} onChange={(e) => { setCuartelId(e.target.value); setUnidadId(''); }}>
                <option value="">— Seleccionar cuartel —</option>
                {cuarteles.map((c) => <option key={c.id} value={c.id}>{c.codigo ? `${c.codigo} · ` : ''}{c.nombre}</option>)}
              </select>
            </div>
          )}

          {(tipoDestino === 'unidad' || tipoDestino === 'cuartel') && (
            <div>
              <label>Unidad / Vehículo de destino *</label>
              <select required value={unidadId} disabled={tipoDestino === 'cuartel' && !cuartelId} onChange={(e) => setUnidadId(e.target.value)}>
                <option value="">— Seleccionar unidad —</option>
                {unidadesFiltradas.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.codigo ? `${u.codigo} · ` : ''}{u.nombre}{u.cuartel && tipoDestino === 'unidad' ? ` (${u.cuartel})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className={tipoDestino === 'ubicacion' ? 'full' : ''}>
            <label>
              {tipoDestino === 'ubicacion' ? 'Nueva cajonera / ubicación *' : 'Nueva cajonera / ubicación (opcional — vacío conserva actual)'}
            </label>
            <SearchSelect
              options={cajonerasSugeridas.map((c) => ({ value: c, label: c }))}
              value={ubicacion}
              onChange={setUbicacion}
              allowCustom
              required={tipoDestino === 'ubicacion'}
              placeholder="Buscar lugar por palabra clave o escribir nuevo…"
              emptyLabel="— Conservar actual —"
            />
          </div>

          <div className="full">
            <label>Motivo / observación del traslado (opcional)</label>
            <input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej: Apoyo operativo, reordenamiento de cajoneras, mantención…" />
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <label>Ítems seleccionados ({selectedRows.length})</label>
          <div className="summary-chips" style={{ maxHeight: 110, overflowY: 'auto' }}>
            {selectedRows.map((r) => (
              <span key={r.id} className="badge">{r.implemento} ({r.unidad}{r.ubicacion ? ` · ${r.ubicacion}` : ''})</span>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function InlineComboCell({
  value,
  display,
  options = [],
  allowCustom = false,
  required = false,
  placeholder = 'Buscar por palabra clave…',
  emptyLabel = '— Sin asignar —',
  canEdit = true,
  onSave,
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!canEdit) return display;

  if (saving) {
    return <span className="muted" style={{ fontSize: '0.78rem' }}>Guardando…</span>;
  }

  if (editing) {
    return (
      <div style={{ minWidth: 155, maxWidth: 250 }} onClick={(e) => e.stopPropagation()}>
        <SearchSelect
          options={options}
          value={value ?? ''}
          allowCustom={allowCustom}
          required={required}
          autoFocus
          openOnMount
          compact
          placeholder={placeholder}
          emptyLabel={emptyLabel}
          onCancel={() => setEditing(false)}
          onChange={async (nextVal) => {
            const normPrev = String(value ?? '').trim();
            const normNext = String(nextVal ?? '').trim();
            setEditing(false);
            if (normPrev === normNext) return;
            setSaving(true);
            try {
              await onSave(nextVal === '' ? null : nextVal);
            } finally {
              setSaving(false);
            }
          }}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      className="inline-cell-btn"
      title="Clic para cambiar desde listado con búsqueda"
      onClick={(e) => { e.stopPropagation(); setEditing(true); }}
    >
      <span className="inline-cell-val">{display}</span>
      <span className="inline-cell-chev" aria-hidden="true">▾</span>
    </button>
  );
}

export function AsignarCodigoModal({ implementoId, nombre, codigoActual = '', onClose, onSaved }) {
  const { toast } = useUi();
  const [codigo, setCodigo] = useState(codigoActual || '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    const val = codigo.trim();
    if (!val) return setErr('Ingrese el código del implemento.');
    setSaving(true);
    setErr('');
    try {
      const res = await api(`/implementos/${implementoId}/codigo`, { method: 'PATCH', body: { codigo: val } });
      toast.success(`Código "${res.codigo}" asignado a ${res.nombre}`);
      window.dispatchEvent(new CustomEvent('postura:inventario-changed'));
      onSaved?.(res);
      onClose();
    } catch (ex) {
      setErr(ex.message);
      setSaving(false);
    }
  };

  return (
    <Modal title="Asignar Código de Implemento" onClose={onClose}
      footer={(close) => <>
        <button type="button" className="btn" onClick={() => close()}>Cancelar</button>
        <button type="submit" form="asignar-codigo-form" className="btn primary" disabled={saving}>
          {saving ? 'Guardando…' : 'Guardar Código'}
        </button>
      </>}>
      <form id="asignar-codigo-form" onSubmit={submit}>
        {err && <div className="error">{err}</div>}
        <div className="info-banner" style={{ marginBottom: 12 }}>
          Implemento: <b>{nombre}</b>
        </div>
        <div>
          <label>Código de implemento *</label>
          <input
            autoFocus
            required
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            placeholder="Ej: H-105, E-204, C-012…"
          />
          <small className="muted">Este código quedará vinculado al implemento en el inventario general y en todas las unidades donde figure.</small>
        </div>
      </form>
    </Modal>
  );
}

function DistribucionImplementoModal({ implementoId, nombre, onClose }) {
  const { can } = useAuth();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    api(`/implementos/${implementoId}/distribucion`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [implementoId]);

  const t = data?.totales;

  return (
    <Modal
      title={`Distribución y Cruce · ${data?.implemento?.nombre || nombre}`}
      large
      onClose={onClose}
      footer={(close) => (
        <>
          <Link to={`/inventario?q=${encodeURIComponent(data?.implemento?.nombre || nombre || '')}`} className="btn" onClick={() => close()}>
            Ver en Inventario por Unidad
          </Link>
          <button type="button" className="btn primary" onClick={() => close()}>Cerrar</button>
        </>
      )}
    >
      {err && <div className="error">{err}</div>}
      {!data && !err && <p className="muted">Calculando totales y cruce de faltantes…</p>}
      {data && t && (
        <>
          <div className="meta-grid" style={{ marginBottom: 12 }}>
            <div className="meta-item"><div className="k">Esperado Total</div><div className="v">{t.esperado}</div></div>
            <div className="meta-item"><div className="k">Existencia Total</div><div className="v"><b>{t.actual}</b></div></div>
            <div className="meta-item">
              <div className="k">Faltantes</div>
              <div className="v" style={{ color: t.faltantes > 0 ? 'var(--danger)' : 'var(--verde)' }}>{t.faltantes}</div>
            </div>
            <div className="meta-item">
              <div className="k">Sobrantes</div>
              <div className="v" style={{ color: t.sobrantes > 0 ? 'var(--verde)' : undefined }}>{t.sobrantes}</div>
            </div>
            <div className="meta-item">
              <div className="k">Cubrible por Cruce</div>
              <div className="v" style={{ color: t.cruce_posible > 0 ? 'var(--ambar)' : undefined }}>{t.cruce_posible}</div>
            </div>
            <div className="meta-item">
              <div className="k">Faltante Neto Real</div>
              <div className="v" style={{ color: t.faltante_neto > 0 ? 'var(--danger)' : 'var(--verde)' }}>{t.faltante_neto}</div>
            </div>
          </div>

          {t.cruce_posible > 0 && (
            <div className="info-banner" style={{ marginBottom: 12 }}>
              <span className="inline-ico-text">
                <Icon name="info" size={14} />
                <b>Cruce disponible:</b> se pueden cubrir <b>{t.cruce_posible}</b> unidad(es) faltante(s) trasladando sobrantes desde{' '}
                {data.unidades_sobrantes.map((u) => `${u.unidad} (+${u.sobran})`).join(', ')} hacia{' '}
                {data.unidades_faltantes.map((u) => `${u.unidad} (-${u.faltan})`).join(', ')}.
              </span>
            </div>
          )}

          {t.faltante_neto > 0 && (
            <div className="error" style={{ marginBottom: 12 }}>
              Faltante neto real de <b>{t.faltante_neto}</b> unidad(es) en el consolidado global (requiere reposición externa o bodega).
            </div>
          )}

          {data.por_cuartel.length > 0 && (
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontWeight: 600, fontSize: '0.86rem', marginBottom: 6 }}>Consolidado por Cuartel ({data.por_cuartel.length})</div>
              <div className="table-wrap">
                <table className="responsive">
                  <thead>
                    <tr><th>Cuartel</th><th>Unidades</th><th>Esperado</th><th>Existencia</th><th>Dif.</th><th>Faltantes</th></tr>
                  </thead>
                  <tbody>
                    {data.por_cuartel.map((c) => (
                      <tr key={c.cuartel}>
                        <td data-label="Cuartel"><b>{c.cuartel}</b></td>
                        <td data-label="Unidades">{c.unidades}</td>
                        <td data-label="Esperado">{c.esperado}</td>
                        <td data-label="Existencia"><b>{c.actual}</b></td>
                        <td data-label="Dif."><b style={{ color: c.diferencia ? (c.diferencia < 0 ? 'var(--danger)' : 'var(--verde)') : 'var(--verde)' }}>{c.diferencia > 0 ? '+' : ''}{c.diferencia}</b></td>
                        <td data-label="Faltantes"><b style={{ color: c.faltantes > 0 ? 'var(--danger)' : 'var(--verde)' }}>{c.faltantes}</b></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div>
            <div style={{ fontWeight: 600, fontSize: '0.86rem', marginBottom: 6 }}>Detalle por Unidad / Lugar ({data.por_unidad.length})</div>
            {data.por_unidad.length === 0 ? (
              <p className="muted">Este recurso aún no ha sido asignado a ninguna unidad o cuartel.</p>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 280, overflowY: 'auto' }}>
                <table className="responsive">
                  <thead>
                    <tr><th>Unidad</th><th>Cuartel</th><th>Ubicación</th><th>Esp.</th><th>Act.</th><th>Dif.</th><th>Estado</th></tr>
                  </thead>
                  <tbody>
                    {data.por_unidad.map((u) => (
                      <tr key={u.inventario_id}>
                        <td data-label="Unidad">
                          {can('unidades') ? <Link to={`/unidades/${u.unidad_id}`} className="link-primary" onClick={onClose}>{u.unidad}</Link> : u.unidad}
                        </td>
                        <td data-label="Cuartel">{u.cuartel}</td>
                        <td data-label="Ubicación">{u.ubicacion || <span className="muted">Sin asignar</span>}</td>
                        <td data-label="Esp.">{u.cantidad_esperada}</td>
                        <td data-label="Act."><b>{u.cantidad_actual}</b></td>
                        <td data-label="Dif."><b style={{ color: u.diferencia < 0 ? 'var(--danger)' : 'var(--verde)' }}>{u.diferencia > 0 ? '+' : ''}{u.diferencia}</b></td>
                        <td data-label="Estado"><Badge v={u.estado} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

function CruceFaltantesModal({ catLabel, onClose, onSelectImp }) {
  const { can } = useAuth();
  const [data, setData] = useState(null);
  const [filtro, setFiltro] = useState('todos'); // todos | cruce | reposicion
  const [err, setErr] = useState('');

  useEffect(() => {
    api('/implementos/cruce-faltantes')
      .then(setData)
      .catch((e) => setErr(e.message));
  }, []);

  const items = useMemo(() => {
    const list = data?.items || [];
    if (filtro === 'cruce') return list.filter((x) => x.cruce_posible > 0);
    if (filtro === 'reposicion') return list.filter((x) => x.faltante_neto > 0);
    return list;
  }, [data, filtro]);

  const r = data?.resumen;

  return (
    <Modal
      title="Cruce de Faltantes entre Unidades y Cuarteles"
      large
      onClose={onClose}
      footer={(close) => <button type="button" className="btn primary" onClick={() => close()}>Cerrar</button>}
    >
      <div className="info-banner" style={{ marginBottom: 12 }}>
        Compara automáticamente las unidades con <b>faltantes</b> frente a las unidades y cuarteles que tienen <b>sobrantes o stock disponible</b> del mismo recurso para facilitar traslados y detectar faltantes netos reales.
      </div>

      {err && <div className="error">{err}</div>}
      {!data && !err && <p className="muted">Analizando inventario global de unidades y cuarteles…</p>}

      {data && r && (
        <>
          <div className="meta-grid" style={{ marginBottom: 12 }}>
            <div className="meta-item"><div className="k">Recursos con Faltante</div><div className="v">{r.items_con_faltante}</div></div>
            <div className="meta-item"><div className="k">Unidades Faltantes</div><div className="v" style={{ color: r.total_unidades_faltantes ? 'var(--danger)' : 'var(--verde)' }}>{r.total_unidades_faltantes}</div></div>
            <div className="meta-item"><div className="k">Cubribles por Cruce</div><div className="v" style={{ color: r.cubribles_por_cruce ? 'var(--verde)' : undefined }}>{r.cubribles_por_cruce}</div></div>
            <div className="meta-item"><div className="k">Faltante Neto Real</div><div className="v" style={{ color: r.faltante_neto_real ? 'var(--danger)' : 'var(--verde)' }}>{r.faltante_neto_real}</div></div>
          </div>

          {r.items_con_faltante > 0 && (
            <div className="quick-strip" style={{ marginBottom: 10 }}>
              <button type="button" className={`quick-chip${filtro === 'todos' ? ' active' : ''}`} onClick={() => setFiltro('todos')}>
                Todos <b>{r.items_con_faltante}</b>
              </button>
              <button type="button" className={`quick-chip${filtro === 'cruce' ? ' active' : ''}`} onClick={() => setFiltro('cruce')}>
                Con cruce disponible <b>{r.items_con_cruce}</b>
              </button>
              <button type="button" className={`quick-chip${filtro === 'reposicion' ? ' active' : ''}`} onClick={() => setFiltro('reposicion')}>
                Requieren reposición <b>{data.items.filter((x) => x.faltante_neto > 0).length}</b>
              </button>
            </div>
          )}

          {!items.length ? (
            <div className="card muted" style={{ textAlign: 'center', padding: '1.5rem' }}>
              {r.items_con_faltante === 0
                ? 'No existen faltantes registrados en ninguna unidad o cuartel.'
                : 'Sin ítems para el filtro seleccionado.'}
            </div>
          ) : (
            <div style={{ maxHeight: 400, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {items.map((it) => (
                <div key={it.id} className="card" style={{ marginBottom: 0, padding: '12px 14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <b>{it.nombre}</b>
                        {it.codigo && <span className="muted" style={{ fontSize: '0.78rem' }}>{it.codigo}</span>}
                        <span className="badge" style={{ fontSize: '0.72rem' }}>{catLabel(it.categoria)}</span>
                        {it.estado_cruce === 'cubrible' && <span className="badge b-crear">Cubrible por cruce ({it.cruce_posible})</span>}
                        {it.estado_cruce === 'parcial' && <span className="badge b-media">Cruce parcial ({it.cruce_posible} de {it.total_faltantes})</span>}
                        {it.estado_cruce === 'reposicion' && <span className="badge b-error">Requiere reposición ({it.faltante_neto})</span>}
                      </div>
                      <div className="muted" style={{ fontSize: '0.78rem', marginTop: 2 }}>
                        Consolidado global: <b>{it.total_actual}</b> existentes / <b>{it.total_esperado}</b> esperados
                      </div>
                    </div>
                    <div className="actions">
                      <button type="button" className="btn sm" onClick={() => onSelectImp({ id: it.id, nombre: it.nombre })}>
                        Detalle
                      </button>
                      <Link to={`/inventario?q=${encodeURIComponent(it.nombre)}`} className="btn sm primary" onClick={onClose}>
                        Gestionar
                      </Link>
                    </div>
                  </div>

                  <div className="form-grid" style={{ gap: 10 }}>
                    <div>
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--danger)', marginBottom: 4 }}>Dónde falta</div>
                      {it.faltantes_detalle.map((f) => (
                        <div key={f.inventario_id} style={{ fontSize: '0.82rem', marginBottom: 3 }}>
                          • {can('unidades') ? <Link to={`/unidades/${f.unidad_id}`} className="link-primary" onClick={onClose}>{f.unidad}</Link> : <b>{f.unidad}</b>}
                          <span className="muted"> ({f.cuartel}{f.ubicacion ? ` · ${f.ubicacion}` : ''})</span>: {f.actual}/{f.esperado}{' '}
                          <b style={{ color: 'var(--danger)' }}>(-{f.faltan})</b>
                        </div>
                      ))}
                    </div>
                    <div>
                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: it.sobrantes_detalle.length ? 'var(--verde)' : 'var(--gris)', marginBottom: 4 }}>
                        {it.sobrantes_detalle.length ? 'Sobrantes disponibles para cruce' : 'Otras unidades con stock'}
                      </div>
                      {it.sobrantes_detalle.length > 0 ? (
                        it.sobrantes_detalle.map((s) => (
                          <div key={s.inventario_id} style={{ fontSize: '0.82rem', marginBottom: 3 }}>
                            • {can('unidades') ? <Link to={`/unidades/${s.unidad_id}`} className="link-primary" onClick={onClose}>{s.unidad}</Link> : <b>{s.unidad}</b>}
                            <span className="muted"> ({s.cuartel}{s.ubicacion ? ` · ${s.ubicacion}` : ''})</span>: {s.actual}/{s.esperado}{' '}
                            <b style={{ color: 'var(--verde)' }}>(+{s.sobran})</b>
                          </div>
                        ))
                      ) : it.otras_ubicaciones.length > 0 ? (
                        it.otras_ubicaciones.slice(0, 4).map((o) => (
                          <div key={o.inventario_id} style={{ fontSize: '0.82rem', marginBottom: 3 }}>
                            • {o.unidad} <span className="muted">({o.cuartel}{o.ubicacion ? ` · ${o.ubicacion}` : ''})</span>: {o.actual} en stock
                          </div>
                        ))
                      ) : (
                        <div className="muted" style={{ fontSize: '0.8rem' }}>Sin sobrantes ni existencias en otras unidades.</div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

function InventarioBoard({ ambito, title, defaults }) {
  const isInv = ambito === 'inventario';
  const { can, user } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const unidadesOpts = useOptions(isInv ? 'unidades' : null, (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}`);
  const { options: catOptions, labelOf: catLabel } = useCategoriasInventario();

  const [campos, setCampos] = useState([]);
  const [rows, setRows] = useState([]);
  const [allUbicaciones, setAllUbicaciones] = useState([]);
  const [err, setErr] = useState('');
  const [q, setQ] = useState(() => searchParams.get('q') || '');

  const viewKey = `iup_view_${ambito}`;
  const [vista, setVista] = useState(() => localStorage.getItem(viewKey) || 'tabla'); // tabla | casillas | extensible
  const [sortBy, setSortBy] = useState(() => (isInv ? 'unidad' : 'nombre'));
  const [sortDir, setSortDir] = useState('asc');
  const [groupBy, setGroupBy] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());
  const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());

  const [edit, setEdit] = useState(null);
  const [codigoTarget, setCodigoTarget] = useState(null);
  const [distribTarget, setDistribTarget] = useState(null);
  const [showCruce, setShowCruce] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [showCategorias, setShowCategorias] = useState(false);
  const [impExcel, setImpExcel] = useState(false);
  const [fallaItem, setFallaItem] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [showTraslado, setShowTraslado] = useState(false);

  const changeVista = (v) => {
    setVista(v);
    try { localStorage.setItem(viewKey, v); } catch { /* ignore */ }
  };

  const fv = isInv ? {
    unidad_id: searchParams.get('unidad_id') || '',
    categoria: searchParams.get('categoria') || '',
    estado: searchParams.get('estado') || '',
    ubicacion: searchParams.get('ubicacion') || '',
    descuadrados: searchParams.get('descuadrados') || '',
    por_vencer: searchParams.get('por_vencer') || '',
    sin_codigo: searchParams.get('sin_codigo') || '',
  } : {
    categoria: searchParams.get('categoria') || '',
    sin_codigo: searchParams.get('sin_codigo') || '',
    con_faltantes: searchParams.get('con_faltantes') || '',
    con_cruce: searchParams.get('con_cruce') || '',
  };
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

  const loadCampos = useCallback(() => {
    api(`/campos/${ambito}`).then(setCampos).catch(() => {});
  }, [ambito]);

  const loadRows = useCallback((silent = false) => {
    const params = JSON.parse(fvKey);
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    api(`/${ambito}${qs ? '?' + qs : ''}`, { silent }).then((r) => {
      setRows(r);
      setErr('');
      if (isInv) {
        const found = r.map((x) => (x.ubicacion || '').trim()).filter(Boolean);
        if (found.length) {
          setAllUbicaciones((prev) => [...new Set([...prev, ...found])].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })));
        }
      }
    }).catch((e) => { if (!silent) setErr(e.message); });
  }, [ambito, fvKey, isInv]);

  useEffect(() => {
    if (!isInv) return;
    api('/inventario', { silent: true })
      .then((all) => {
        const list = [...new Set((all || []).map((x) => (x.ubicacion || '').trim()).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
        setAllUbicaciones(list);
      })
      .catch(() => {});
  }, [isInv]);

  useEffect(() => { loadCampos(); }, [loadCampos]);
  useEffect(() => {
    loadRows(false);
    const onRefresh = () => loadRows(true);
    const onVis = () => { if (document.visibilityState === 'visible') loadRows(true); };
    const t = setInterval(() => { if (document.visibilityState === 'visible') loadRows(true); }, 15000);
    window.addEventListener('postura:inventario-changed', onRefresh);
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      window.removeEventListener('postura:inventario-changed', onRefresh);
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [loadRows]);

  const labelOf = useCallback((clave, fallback) => campos.find((c) => c.clave === clave)?.etiqueta || fallback, [campos]);
  const visibleCampos = useMemo(() => campos.filter((c) => c.visible), [campos]);
  const customCampos = useMemo(() => campos.filter((c) => !c.sistema), [campos]);

  const isLocked = (r) => isInv && !can('revisiones', 'modificar') && !!r.en_revision_supervisor;
  const canBulk = isInv && can('inventario', 'modificar');

  const filteredSorted = useMemo(() => {
    const base = q
      ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q.toLowerCase()))
      : rows;
    const campo = campos.find((c) => c.clave === sortBy) || campos[0];
    if (!campo) return base;
    return [...base].sort((a, b) => compareRows(a, b, campo, sortDir));
  }, [rows, q, campos, sortBy, sortDir]);

  const selectableVisible = useMemo(() => filteredSorted.filter((r) => !isLocked(r)), [filteredSorted]); // eslint-disable-line
  const selectedRows = useMemo(() => rows.filter((r) => selectedIds.has(r.id)), [rows, selectedIds]);
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((r) => selectedIds.has(r.id));

  const toggleSelect = (id) => setSelectedIds((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((s) => {
        const n = new Set(s);
        selectableVisible.forEach((r) => n.delete(r.id));
        return n;
      });
    } else {
      setSelectedIds((s) => new Set([...s, ...selectableVisible.map((r) => r.id)]));
    }
  };

  const quickCounts = useMemo(() => {
    if (!isInv) {
      let sumEsp = 0;
      let sumAct = 0;
      let sumFal = 0;
      let sumCruce = 0;
      let conFaltantes = 0;
      let conCruce = 0;
      for (const r of rows) {
        const esp = Number(r.total_esperado) || 0;
        const act = Number(r.total_actual) || 0;
        const fal = Number(r.total_faltantes) || 0;
        const sob = Number(r.total_sobrantes) || 0;
        const regFal = Number(r.registros_faltantes) || 0;
        sumEsp += esp;
        sumAct += act;
        sumFal += fal;
        const cruce = Math.min(fal, sob);
        sumCruce += cruce;
        if (fal > 0 || regFal > 0) conFaltantes++;
        if (cruce > 0) conCruce++;
      }
      return {
        total: rows.length,
        sin_codigo: rows.filter((r) => !r.codigo || !String(r.codigo).trim()).length,
        con_faltantes: conFaltantes,
        con_cruce: conCruce,
        sum_esperado: sumEsp,
        sum_actual: sumAct,
        sum_faltantes: sumFal,
        sum_cruce: sumCruce,
      };
    }
    const hoyPlus30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    return {
      total: rows.length,
      descuadrados: rows.filter((r) => r.diferencia !== 0).length,
      por_vencer: rows.filter((r) => r.fecha_vencimiento && r.fecha_vencimiento <= hoyPlus30).length,
      alertas: rows.filter((r) => r.estado === 'danado' || r.estado === 'faltante').length,
      sin_codigo: rows.filter((r) => !r.implemento_codigo || !String(r.implemento_codigo).trim()).length,
    };
  }, [isInv, rows]);

  const grouped = useMemo(() => {
    if (!groupBy) return [{ key: '__all__', label: null, items: filteredSorted }];
    const campo = campos.find((c) => c.clave === groupBy);
    const map = new Map();
    for (const r of filteredSorted) {
      const raw = campo ? getVal(r, campo) : r[groupBy];
      const lbl = raw == null || raw === ''
        ? 'Sin asignar'
        : (groupBy === 'categoria' ? catLabel(raw) : (campo?.tipo === 'checkbox' ? (raw ? 'Sí' : 'No') : String(raw)));
      if (!map.has(lbl)) map.set(lbl, []);
      map.get(lbl).push(r);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }))
      .map(([label, items]) => ({ key: label, label, items }));
  }, [filteredSorted, groupBy, campos, catLabel]);

  const toggleSort = (clave) => {
    if (sortBy === clave) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortBy(clave); setSortDir('asc'); }
  };

  const toggleExpand = (id) => setExpanded((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const toggleGroup = (k) => setCollapsedGroups((s) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k); else n.add(k);
    return n;
  });

  const ubicacionOptions = useMemo(
    () => allUbicaciones.map((u) => ({ value: u, label: u })),
    [allUbicaciones],
  );
  const estadoOptions = useMemo(
    () => ESTADOS_ITEM.map((e) => ({ value: e, label: formatLabel(e) })),
    [],
  );

  // Campos para el formulario Crear / Editar (base con etiquetas programadas + celdas personalizadas)
  const formFields = useMemo(() => {
    const base = isInv ? [
      { name: 'unidad_id', label: labelOf('unidad', 'Unidad'), required: true, optionsFrom: { resource: 'unidades' } },
      { name: 'implemento_id', label: labelOf('implemento', 'Implemento'), required: true, optionsFrom: { resource: 'implementos', label: (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}` } },
      { name: 'cantidad_esperada', label: labelOf('cantidad_esperada', 'Esperado'), type: 'number' },
      { name: 'cantidad_actual', label: labelOf('cantidad_actual', 'Actual'), type: 'number' },
      { name: 'estado', label: labelOf('estado', 'Estado'), options: estadoOptions, type: 'select', searchable: true },
      { name: 'numero_serie', label: labelOf('numero_serie', 'Serie') },
      { name: 'fecha_vencimiento', label: labelOf('fecha_vencimiento', 'Vence'), type: 'date', allowNoAplica: true },
      {
        name: 'ubicacion',
        label: labelOf('ubicacion', 'Ubicación'),
        searchable: true,
        allowCustom: true,
        options: ubicacionOptions,
        placeholder: 'Buscar lugar por palabra clave o escribir nuevo…',
        emptyLabel: '— Sin asignar —',
      },
    ] : [
      { name: 'codigo', label: labelOf('codigo', 'Código') },
      { name: 'nombre', label: labelOf('nombre', 'Nombre'), required: true },
      { name: 'categoria', label: labelOf('categoria', 'Categoría'), options: catOptions, type: 'select', searchable: true },
      { name: 'vida_util_meses', label: labelOf('vida_util_meses', 'Vida útil (meses)'), type: 'number' },
      { name: 'descripcion', label: labelOf('descripcion', 'Descripción'), type: 'textarea' },
    ];
    const extraFields = customCampos.map((c) => ({
      name: `extra__${c.clave}`,
      label: c.etiqueta,
      type: c.tipo === 'select' ? 'select' : c.tipo,
      searchable: c.tipo === 'select',
      options: c.tipo === 'select' ? String(c.opciones || '').split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    }));
    return [...base, ...extraFields];
  }, [isInv, labelOf, customCampos, catOptions, ubicacionOptions, estadoOptions]);

  const openEdit = (row) => {
    const flat = { ...row };
    for (const c of customCampos) flat[`extra__${c.clave}`] = row.extras?.[c.clave] ?? (c.tipo === 'checkbox' ? 0 : '');
    setEdit(flat);
  };

  const openNew = () => {
    const init = { ...defaults };
    if (isInv && fv.unidad_id) init.unidad_id = fv.unidad_id;
    for (const c of customCampos) init[`extra__${c.clave}`] = c.tipo === 'checkbox' ? 0 : '';
    setEdit(init);
  };

  const saveRecord = async (data) => {
    const payload = {};
    const extras = {};
    for (const [k, v] of Object.entries(data)) {
      if (k.startsWith('extra__')) extras[k.slice(7)] = v === '' ? null : v;
      else payload[k] = v;
    }
    if (customCampos.length) payload.extras = extras;

    if (edit.id) {
      await api(`/${ambito}/${edit.id}`, { method: 'PUT', body: payload });
      toast.success(isInv ? 'Inventario actualizado y escalado a Supervisor' : 'Registro actualizado');
    } else {
      await api(`/${ambito}`, { method: 'POST', body: payload });
      toast.success(isInv ? 'Ingreso registrado y escalado a Supervisor' : 'Registro creado');
    }
    if (isInv) notifyRevisionesChanged();
    loadRows();
  };

  const delRecord = async (row) => {
    if (!(await confirm('¿Eliminar este registro? Esta acción no se puede deshacer.', { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/${ambito}/${row.id}`, { method: 'DELETE' });
      toast.success('Registro eliminado');
      loadRows();
    } catch (e) { toast.error(e.message); }
  };

  const patchRowInline = async (row, body, okMsg) => {
    try {
      await api(`/${ambito}/${row.id}`, { method: 'PUT', body });
      toast.success(okMsg);
      if (isInv) notifyRevisionesChanged();
      loadRows(true);
    } catch (e) {
      toast.error(e.message);
    }
  };

  const renderCell = (r, c) => {
    const v = getVal(r, c);
    const editableRow = can(ambito, 'modificar') && !isLocked(r);
    if (isInv && c.clave === 'unidad') {
      const linkEl = can('unidades')
        ? <Link to={`/unidades/${r.unidad_id}`} className="link-primary" onClick={(e) => e.stopPropagation()}>{r.unidad}</Link>
        : r.unidad;
      if (!editableRow || !unidadesOpts.length) return linkEl;
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%' }}>
          {linkEl}
          <InlineComboCell
            value={r.unidad_id}
            display={<Icon name="edit" size={11} />}
            options={unidadesOpts}
            required
            placeholder="Buscar unidad…"
            canEdit={editableRow}
            onSave={(val) => patchRowInline(r, { unidad_id: Number(val) }, 'Unidad actualizada y escalada a Supervisor')}
          />
        </span>
      );
    }
    if (isInv && c.clave === 'ubicacion') {
      return (
        <InlineComboCell
          value={v || ''}
          display={v ? v : <span className="muted">Sin asignar</span>}
          options={ubicacionOptions}
          allowCustom
          placeholder="Buscar lugar o escribir nuevo…"
          emptyLabel="— Sin asignar —"
          canEdit={editableRow}
          onSave={(val) => patchRowInline(r, { ubicacion: val || null }, val ? `Lugar actualizado a «${val}»` : 'Lugar quitado')}
        />
      );
    }
    if (isInv && c.clave === 'diferencia') {
      return <b style={{ color: r.diferencia ? 'var(--danger)' : 'var(--verde)' }}>{r.diferencia > 0 ? '+' : ''}{r.diferencia}</b>;
    }
    if (isInv && c.clave === 'estado') {
      return (
        <InlineComboCell
          value={r.estado}
          display={<Badge v={r.estado} />}
          options={estadoOptions}
          required
          placeholder="Buscar estado…"
          canEdit={editableRow}
          onSave={(val) => patchRowInline(r, { estado: val }, `Estado actualizado a ${formatLabel(val)}`)}
        />
      );
    }
    if (c.clave === 'categoria') {
      if (!isInv && editableRow) {
        return (
          <InlineComboCell
            value={v || ''}
            display={catLabel(v)}
            options={catOptions}
            required
            placeholder="Buscar familia / categoría…"
            canEdit={editableRow}
            onSave={(val) => patchRowInline(r, { categoria: val }, `Categoría actualizada a ${catLabel(val)}`)}
          />
        );
      }
      return catLabel(v);
    }
    if (!c.sistema && c.tipo === 'select' && editableRow) {
      const selOpts = String(c.opciones || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => ({ value: s, label: s }));
      return (
        <InlineComboCell
          value={v || ''}
          display={v || <span className="muted">-</span>}
          options={selOpts}
          allowCustom
          placeholder={`Buscar ${c.etiqueta.toLowerCase()}…`}
          emptyLabel="— Sin valor —"
          canEdit={editableRow}
          onSave={(val) => patchRowInline(r, { extras: { ...(r.extras || {}), [c.clave]: val || null } }, `${c.etiqueta} actualizado`)}
        />
      );
    }
    if (isInv && c.clave === 'fecha_vencimiento' && !v) return <span className="muted">No aplica</span>;
    if (!isInv && c.clave === 'codigo') {
      if (v) return v;
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className="badge b-media">Sin código</span>
          {can('implementos', 'modificar') && (
            <button type="button" className="btn sm" onClick={(e) => { e.stopPropagation(); setCodigoTarget({ implementoId: r.id, nombre: r.nombre, codigoActual: '' }); }}>
              + Ingresar
            </button>
          )}
        </span>
      );
    }
    if (isInv && c.clave === 'implemento') {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <b>{v || '-'}</b>
          {!r.implemento_codigo && (
            can('implementos', 'modificar')
              ? <button type="button" className="badge b-media" style={{ border: 'none', cursor: 'pointer' }}
                  title="Haz clic para asignar el código del implemento"
                  onClick={(e) => { e.stopPropagation(); setCodigoTarget({ implementoId: r.implemento_id, nombre: r.implemento, codigoActual: '' }); }}>
                  Sin código · + Asignar
                </button>
              : <span className="badge b-media">Sin código</span>
          )}
        </span>
      );
    }
    if (!isInv && c.clave === 'total_actual') {
      return (
        <button
          type="button"
          className="inline-cell-btn"
          title="Ver distribución por cuartel y unidad"
          onClick={(e) => { e.stopPropagation(); setDistribTarget({ id: r.id, nombre: r.nombre }); }}
        >
          <b>{Number(r.total_actual) || 0}</b>
        </button>
      );
    }
    if (!isInv && c.clave === 'total_esperado') {
      return Number(r.total_esperado) || 0;
    }
    if (!isInv && c.clave === 'total_faltantes') {
      const fal = Number(r.total_faltantes) || 0;
      const sob = Number(r.total_sobrantes) || 0;
      const cruce = Math.min(fal, sob);
      if (fal > 0 || Number(r.registros_faltantes) > 0) {
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="badge b-error"
              style={{ border: 'none', cursor: 'pointer' }}
              title="Ver detalle de faltantes y cruce por unidad"
              onClick={(e) => { e.stopPropagation(); setDistribTarget({ id: r.id, nombre: r.nombre }); }}
            >
              -{fal || r.registros_faltantes}
            </button>
            {cruce > 0 && (
              <button
                type="button"
                className="badge b-crear"
                style={{ border: 'none', cursor: 'pointer' }}
                title={`${cruce} unidad(es) cubrible(s) por sobrantes en otras unidades`}
                onClick={(e) => { e.stopPropagation(); setDistribTarget({ id: r.id, nombre: r.nombre }); }}
              >
                Cruce +{cruce}
              </button>
            )}
          </span>
        );
      }
      return <span style={{ color: 'var(--verde)', fontWeight: 600 }}>0</span>;
    }
    if (!isInv && c.clave === 'total_unidades') {
      const uCnt = Number(r.total_unidades) || 0;
      return (
        <button
          type="button"
          className="inline-cell-btn"
          title="Ver distribución en unidades y cuarteles"
          onClick={(e) => { e.stopPropagation(); setDistribTarget({ id: r.id, nombre: r.nombre }); }}
        >
          <span className="badge">{uCnt} {uCnt === 1 ? 'unidad' : 'unidades'}</span>
        </button>
      );
    }
    if (c.clave === 'nombre') return <b>{v || '-'}</b>;
    return formatPlainVal(v, c);
  };

  const renderActions = (r) => (
    <div className="actions" style={{ justifyContent: 'flex-end' }}>
      {!isInv && (
        <button className="btn sm" title="Ver distribución por cuartel/unidad y cruce de faltantes" onClick={(e) => { e.stopPropagation(); setDistribTarget({ id: r.id, nombre: r.nombre }); }}>
          <Icon name="building" size={13} /> Detalle
        </button>
      )}
      {isInv && can('fallas', 'escribir') && (
        <button className="btn sm" title="Reportar falla" onClick={(e) => { e.stopPropagation(); setFallaItem(r); }}><Icon name="alert" size={13} /> Falla</button>
      )}
      {isLocked(r) ? (
        <span className="badge b-en_revision"><Icon name="lock" size={12} /> En Revisión</span>
      ) : (
        <>
          {can(ambito, 'modificar') && <button className="btn sm" onClick={(e) => { e.stopPropagation(); openEdit(r); }}>Editar</button>}
          {can(ambito, 'borrar') && <button className="btn sm danger" onClick={(e) => { e.stopPropagation(); delRecord(r); }}>× Borrar</button>}
        </>
      )}
    </div>
  );

  const cajonerasOpts = useMemo(() => (
    isInv
      ? [...new Set([...allUbicaciones, ...rows.map((r) => (r.ubicacion || '').trim()).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
      : []
  ), [isInv, rows, allUbicaciones]);

  const exportPath = isInv
    ? `/inventario/exportar${searchParams.toString() ? '?' + searchParams.toString() : ''}`
    : `/implementos/exportar${searchParams.toString() ? '?' + searchParams.toString() : ''}`;
  const pdfPath = isInv
    ? `/inventario${searchParams.toString() ? '?' + searchParams.toString() : ''}`
    : `/implementos${searchParams.toString() ? '?' + searchParams.toString() : ''}`;

  const groupableOptions = isInv
    ? [
        ['', 'Sin agrupar'],
        ['unidad', labelOf('unidad', 'Unidad')],
        ['categoria', labelOf('categoria', 'Categoría')],
        ['estado', labelOf('estado', 'Estado')],
        ['ubicacion', labelOf('ubicacion', 'Ubicación')],
        ...customCampos.filter((c) => c.tipo === 'select' || c.tipo === 'text').map((c) => [c.clave, c.etiqueta]),
      ]
    : [
        ['', 'Sin agrupar'],
        ['categoria', labelOf('categoria', 'Categoría')],
        ...customCampos.filter((c) => c.tipo === 'select' || c.tipo === 'text').map((c) => [c.clave, c.etiqueta]),
      ];

  return (
    <>
      <div className="page-head">
        <h1>{title} <span className="muted" style={{ fontSize: '0.85rem', fontWeight: 400 }}>({filteredSorted.length})</span></h1>
        <div className="actions">
          {!isInv && (
            <button className="btn" title="Ver cruce de faltantes entre unidades y cuarteles" onClick={() => setShowCruce(true)}>
              <Icon name="alert" size={14} /> Cruce Faltantes{quickCounts?.con_faltantes > 0 ? ` (${quickCounts.con_faltantes})` : ''}
            </button>
          )}
          <button className="btn" title="Crear y organizar familias / categorías de recursos" onClick={() => setShowCategorias(true)}><Icon name="layers" size={14} /> Categorías</button>
          {can(ambito, 'modificar') && <button className="btn" title="Configurar celdas y columnas" onClick={() => setShowConfig(true)}><Icon name="settings" size={14} /> Celdas</button>}
          {can('reportes') && <button className="btn" title="Exportar inventario completo a PDF" onClick={() => openPdf(pdfPath)}><Icon name="fileText" size={14} /> PDF</button>}
          <button className="btn" title="Exportar a Excel" onClick={() => downloadExcel(exportPath, `${ambito}.xlsx`)}><Icon name="upload" size={14} /> Excel</button>
          {can(ambito, 'escribir') && <button className="btn" title="Importar desde Excel / CSV" onClick={() => setImpExcel(true)}><Icon name="download" size={14} /> Importar</button>}
          {can(ambito, 'escribir') && <button className="btn primary" onClick={openNew}>+ Nuevo</button>}
        </div>
      </div>

      {isInv && user?.cuartel_restringido && (
        <div className="info-banner">
          <span className="inline-ico-text"><Icon name="building" size={14} /> Estás viendo exclusivamente el inventario de tu cuartel asignado: <b>{user.cuartel}</b>.</span>
        </div>
      )}

      {err && <div className="error">{err}</div>}

      {/* Accesos rápidos de estado */}
      {isInv && quickCounts && (
        <div className="quick-strip">
          <button type="button" className={`quick-chip${!fv.descuadrados && !fv.por_vencer && !fv.estado && !fv.sin_codigo ? ' active' : ''}`}
            onClick={() => { const n = new URLSearchParams(searchParams); n.delete('descuadrados'); n.delete('por_vencer'); n.delete('estado'); n.delete('sin_codigo'); setSearchParams(n, { replace: true }); }}>
            Todos <b>{quickCounts.total}</b>
          </button>
          <button type="button" className={`quick-chip${fv.descuadrados === '1' ? ' active' : ''}`}
            onClick={() => setFilter('descuadrados', fv.descuadrados === '1' ? '' : '1')}>
            Descuadrados <b style={{ color: quickCounts.descuadrados ? 'var(--danger)' : undefined }}>{quickCounts.descuadrados}</b>
          </button>
          <button type="button" className={`quick-chip${fv.por_vencer === '1' ? ' active' : ''}`}
            onClick={() => setFilter('por_vencer', fv.por_vencer === '1' ? '' : '1')}>
            Por vencer (30d) <b style={{ color: quickCounts.por_vencer ? 'var(--ambar)' : undefined }}>{quickCounts.por_vencer}</b>
          </button>
          {(quickCounts.sin_codigo > 0 || fv.sin_codigo === '1') && (
            <button type="button" className={`quick-chip${fv.sin_codigo === '1' ? ' active' : ''}`}
              onClick={() => setFilter('sin_codigo', fv.sin_codigo === '1' ? '' : '1')}>
              Sin código <b style={{ color: quickCounts.sin_codigo ? 'var(--ambar)' : undefined }}>{quickCounts.sin_codigo}</b>
            </button>
          )}
          <button type="button" className={`quick-chip${fv.estado === 'danado' ? ' active' : ''}`}
            onClick={() => setFilter('estado', fv.estado === 'danado' ? '' : 'danado')}>
            Dañados
          </button>
          <button type="button" className={`quick-chip${fv.estado === 'faltante' ? ' active' : ''}`}
            onClick={() => setFilter('estado', fv.estado === 'faltante' ? '' : 'faltante')}>
            Faltantes
          </button>
          <button type="button" className={`quick-chip${groupBy === 'ubicacion' ? ' active' : ''}`}
            onClick={() => {
              if (groupBy === 'ubicacion') { setGroupBy(''); }
              else { setSortBy('ubicacion'); setSortDir('asc'); setGroupBy('ubicacion'); }
            }}>
            <Icon name="box" size={13} /> Por {labelOf('ubicacion', 'Cajonera')}
          </button>
        </div>
      )}
      {!isInv && quickCounts && (
        <>
          <div className="stats" style={{ marginBottom: 12 }}>
            <div className="stat"><div className="k">Existencia Total</div><div className="v">{quickCounts.sum_actual}</div></div>
            <div className="stat"><div className="k">Esperado Total</div><div className="v">{quickCounts.sum_esperado}</div></div>
            <div className="stat">
              <div className="k">Faltantes en Unidades</div>
              <div className="v" style={{ color: quickCounts.sum_faltantes > 0 ? 'var(--danger)' : 'var(--verde)' }}>{quickCounts.sum_faltantes}</div>
            </div>
            <div className="stat" style={{ cursor: 'pointer' }} onClick={() => setShowCruce(true)} title="Abrir Cruce de Faltantes">
              <div className="k">Cubrible por Cruce</div>
              <div className="v" style={{ color: quickCounts.sum_cruce > 0 ? 'var(--verde)' : undefined }}>{quickCounts.sum_cruce}</div>
            </div>
          </div>

          <div className="quick-strip">
            <button type="button" className={`quick-chip${!fv.sin_codigo && !fv.con_faltantes && !fv.con_cruce ? ' active' : ''}`}
              onClick={() => { const n = new URLSearchParams(searchParams); n.delete('sin_codigo'); n.delete('con_faltantes'); n.delete('con_cruce'); setSearchParams(n, { replace: true }); }}>
              Todos <b>{quickCounts.total}</b>
            </button>
            <button type="button" className={`quick-chip${fv.con_faltantes === '1' ? ' active' : ''}`}
              onClick={() => setFilter('con_faltantes', fv.con_faltantes === '1' ? '' : '1')}>
              Con faltantes <b style={{ color: quickCounts.con_faltantes ? 'var(--danger)' : undefined }}>{quickCounts.con_faltantes}</b>
            </button>
            {(quickCounts.con_cruce > 0 || fv.con_cruce === '1') && (
              <button type="button" className={`quick-chip${fv.con_cruce === '1' ? ' active' : ''}`}
                onClick={() => setFilter('con_cruce', fv.con_cruce === '1' ? '' : '1')}>
                Cruce disponible <b style={{ color: 'var(--verde)' }}>{quickCounts.con_cruce}</b>
              </button>
            )}
            {(quickCounts.sin_codigo > 0 || fv.sin_codigo === '1') && (
              <button type="button" className={`quick-chip${fv.sin_codigo === '1' ? ' active' : ''}`}
                onClick={() => setFilter('sin_codigo', fv.sin_codigo === '1' ? '' : '1')}>
                Sin código <b style={{ color: 'var(--ambar)' }}>{quickCounts.sin_codigo}</b>
              </button>
            )}
          </div>
        </>
      )}

      {/* Barra de búsqueda, filtros, ordenamiento rápido y selector de vista */}
      <div className="inv-toolbar">
        <div className="filters" style={{ marginBottom: 0, flex: '1 1 360px' }}>
          <SearchInput placeholder="Buscar en cualquier celda…" value={q} onChange={setQ} />
          {isInv && (
            <select value={fv.unidad_id} onChange={(e) => setFilter('unidad_id', e.target.value)}>
              <option value="">{labelOf('unidad', 'Unidad')}: todas</option>
              {unidadesOpts.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
            </select>
          )}
          <select value={fv.categoria} onChange={(e) => setFilter('categoria', e.target.value)}>
            <option value="">{labelOf('categoria', 'Categoría')}: todas</option>
            {catOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          {isInv && (
            <select value={fv.estado} onChange={(e) => setFilter('estado', e.target.value)}>
              <option value="">{labelOf('estado', 'Estado')}: todos</option>
              {ESTADOS_ITEM.map((e) => <option key={e} value={e}>{formatLabel(e)}</option>)}
            </select>
          )}
          {isInv && (cajonerasOpts.length > 0 || fv.ubicacion) && (
            <select value={fv.ubicacion} onChange={(e) => setFilter('ubicacion', e.target.value)}>
              <option value="">{labelOf('ubicacion', 'Cajonera')}: todas</option>
              {cajonerasOpts.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          )}
          {hasFilters && <button type="button" className="btn sm" onClick={clearFilters}>× Limpiar</button>}
        </div>

        <div className="inv-controls">
          <div className="sort-box">
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} title="Ordenar por">
              {campos.map((c) => <option key={c.clave} value={c.clave}>Orden: {c.etiqueta}</option>)}
            </select>
            <button type="button" className="btn sm" onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))} title="Cambiar dirección de orden">
              {sortDir === 'asc' ? '↑ A-Z' : '↓ Z-A'}
            </button>
          </div>

          <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} style={{ width: 'auto', minWidth: 145 }} title="Agrupar por">
            {groupableOptions.map(([k, lbl]) => <option key={k} value={k}>{k ? `Grupo: ${lbl}` : lbl}</option>)}
          </select>

          <div className="view-switch" role="group" aria-label="Modo de visualización">
            <button type="button" className={`view-btn${vista === 'tabla' ? ' active' : ''}`} onClick={() => changeVista('tabla')} title="Vista tabla"><Icon name="table" size={13} /> Tabla</button>
            <button type="button" className={`view-btn${vista === 'casillas' ? ' active' : ''}`} onClick={() => changeVista('casillas')} title="Vista casillas"><Icon name="grid" size={13} /> Casillas</button>
            <button type="button" className={`view-btn${vista === 'extensible' ? ' active' : ''}`} onClick={() => changeVista('extensible')} title="Listado extensible"><Icon name="list" size={13} /> Extensible</button>
          </div>
        </div>
      </div>

      {vista === 'extensible' && filteredSorted.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginBottom: 8 }}>
          <button type="button" className="btn sm" onClick={() => setExpanded(new Set(filteredSorted.map((r) => r.id)))}>Expandir todo</button>
          <button type="button" className="btn sm" onClick={() => setExpanded(new Set())}>Contraer todo</button>
        </div>
      )}

      {canBulk && selectedRows.length > 0 && (
        <div className="bulk-bar">
          <span><b>{selectedRows.length}</b> ítem(s) seleccionado(s)</span>
          <div className="actions">
            {!allVisibleSelected && selectableVisible.length > selectedRows.length && (
              <button type="button" className="btn sm" onClick={toggleSelectAll}>Seleccionar todos ({selectableVisible.length})</button>
            )}
            <button type="button" className="btn sm primary" onClick={() => setShowTraslado(true)}>⇄ Mover / Trasladar</button>
            <button type="button" className="btn sm" onClick={() => setSelectedIds(new Set())}>× Quitar</button>
          </div>
        </div>
      )}

      {!filteredSorted.length && (
        <div className="card muted" style={{ textAlign: 'center', padding: '1.8rem' }}>Sin registros para los filtros seleccionados.</div>
      )}

      {/* Renderizado agrupado o plano según el modo elegido */}
      {filteredSorted.length > 0 && grouped.map((grp) => {
        const isGrpCollapsed = collapsedGroups.has(grp.key);
        return (
          <div key={grp.key} style={{ marginBottom: groupBy ? 14 : 0 }}>
            {grp.label && (
              <button type="button" className="group-bar" onClick={() => toggleGroup(grp.key)}>
                <span>{isGrpCollapsed ? '▸' : '▾'} <b>{grp.label}</b></span>
                <span className="badge">{grp.items.length}</span>
              </button>
            )}

            {!isGrpCollapsed && vista === 'tabla' && (
              <div className="table-wrap">
                <table className="responsive">
                  <thead>
                    <tr>
                      {canBulk && (
                        <th style={{ width: 34 }}>
                          <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAll} title="Seleccionar todos" aria-label="Seleccionar todos" />
                        </th>
                      )}
                      {visibleCampos.map((c) => (
                        <th key={c.clave} className="sortable-th" onClick={() => toggleSort(c.clave)}>
                          <span>{c.etiqueta}</span>
                          {sortBy === c.clave && <span className="sort-ind">{sortDir === 'asc' ? ' ▲' : ' ▼'}</span>}
                        </th>
                      ))}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {grp.items.map((r) => (
                      <tr key={r.id} className={selectedIds.has(r.id) ? 'row-selected' : undefined}>
                        {canBulk && (
                          <td data-label="Sel.">
                            <input type="checkbox" disabled={isLocked(r)} checked={selectedIds.has(r.id)} onChange={() => toggleSelect(r.id)} aria-label={`Seleccionar ${r.implemento}`} />
                          </td>
                        )}
                        {visibleCampos.map((c) => (
                          <td key={c.clave} data-label={c.etiqueta}>{renderCell(r, c)}</td>
                        ))}
                        <td className="actions-cell">{renderActions(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!isGrpCollapsed && vista === 'casillas' && (
              <div className="inv-tiles">
                {grp.items.map((r) => (
                  <div key={r.id} className={`inv-tile${selectedIds.has(r.id) ? ' selected' : ''}`}>
                    <div className="tile-head">
                      {canBulk && (
                        <input type="checkbox" disabled={isLocked(r)} checked={selectedIds.has(r.id)} onChange={() => toggleSelect(r.id)}
                          aria-label={`Seleccionar ${r.implemento}`} style={{ marginTop: 2, flexShrink: 0 }} />
                      )}
                      <div className="tile-head-text">
                        <div className="tile-title" title={isInv ? r.implemento : r.nombre}>{isInv ? r.implemento : r.nombre}</div>
                        <div className="tile-sub">
                          {isInv
                            ? <>{can('unidades') ? <Link to={`/unidades/${r.unidad_id}`} className="link-primary">{r.unidad}</Link> : r.unidad} · {catLabel(r.categoria)}{!r.implemento_codigo && <> · {can('implementos', 'modificar') ? <button type="button" className="badge b-media" style={{ border: 'none', cursor: 'pointer' }} onClick={(e) => { e.stopPropagation(); setCodigoTarget({ implementoId: r.implemento_id, nombre: r.implemento, codigoActual: '' }); }}>Sin código · + Asignar</button> : <span className="badge b-media">Sin código</span>}</>}</>
                            : <>{r.codigo ? `${r.codigo} · ` : ''}{catLabel(r.categoria)}</>}
                        </div>
                      </div>
                      {isInv && (
                        <InlineComboCell
                          value={r.estado}
                          display={<Badge v={r.estado} />}
                          options={estadoOptions}
                          required
                          placeholder="Buscar estado…"
                          canEdit={can(ambito, 'modificar') && !isLocked(r)}
                          onSave={(val) => patchRowInline(r, { estado: val }, `Estado actualizado a ${formatLabel(val)}`)}
                        />
                      )}
                    </div>

                    <div className="tile-fields">
                      {visibleCampos
                        .filter((c) => !['implemento', 'nombre', 'unidad', 'estado', 'categoria'].includes(c.clave))
                        .map((c) => {
                          const rawTxt = formatPlainVal(getVal(r, c), c);
                          return (
                            <div key={c.clave} className={`tile-kv${c.clave === 'ubicacion' ? ' tile-kv-full' : ''}`}>
                              <span className="tk" title={c.etiqueta}>{c.etiqueta}</span>
                              <span className="tv" title={rawTxt}>{renderCell(r, c)}</span>
                            </div>
                          );
                        })}
                    </div>

                    <div className="tile-foot">{renderActions(r)}</div>
                  </div>
                ))}
              </div>
            )}

            {!isGrpCollapsed && vista === 'extensible' && (
              <div className="ext-list">
                {grp.items.map((r) => {
                  const open = expanded.has(r.id);
                  return (
                    <div key={r.id} className={`ext-item${open ? ' open' : ''}${selectedIds.has(r.id) ? ' selected' : ''}`}>
                      <div className="ext-head" role="button" tabIndex={0} onClick={() => toggleExpand(r.id)}
                        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && toggleExpand(r.id)}>
                        {canBulk && (
                          <input type="checkbox" disabled={isLocked(r)} checked={selectedIds.has(r.id)}
                            onClick={(e) => e.stopPropagation()} onChange={() => toggleSelect(r.id)}
                            aria-label={`Seleccionar ${r.implemento}`} style={{ flexShrink: 0 }} />
                        )}
                        <span className="ext-chev">{open ? '▾' : '▸'}</span>
                        <div className="ext-main">
                          <b>{isInv ? r.implemento : r.nombre}</b>
                          <span className="muted" style={{ fontSize: '0.8rem' }}>
                            {isInv ? `${r.unidad} · ${catLabel(r.categoria)}${r.ubicacion ? ` · ${r.ubicacion}` : ''}` : `${r.codigo ? r.codigo + ' · ' : ''}${catLabel(r.categoria)}`}
                          </span>
                        </div>
                        <div className="ext-summary">
                          {isInv && !r.implemento_codigo && (
                            can('implementos', 'modificar')
                              ? <button type="button" className="badge b-media" style={{ border: 'none', cursor: 'pointer' }}
                                  onClick={(e) => { e.stopPropagation(); setCodigoTarget({ implementoId: r.implemento_id, nombre: r.implemento, codigoActual: '' }); }}>
                                  Sin código · + Asignar
                                </button>
                              : <span className="badge b-media">Sin código</span>
                          )}
                          {!isInv && !r.codigo && (
                            can('implementos', 'modificar')
                              ? <button type="button" className="badge b-media" style={{ border: 'none', cursor: 'pointer' }}
                                  onClick={(e) => { e.stopPropagation(); setCodigoTarget({ implementoId: r.id, nombre: r.nombre, codigoActual: '' }); }}>
                                  Sin código · + Asignar
                                </button>
                              : <span className="badge b-media">Sin código</span>
                          )}
                          {isInv && (
                            <>
                              <span className="badge">
                                {labelOf('cantidad_actual', 'Act')}: <b>{r.cantidad_actual}</b> / {r.cantidad_esperada}
                              </span>
                              {r.diferencia !== 0 && (
                                <span className="badge b-error">{r.diferencia > 0 ? '+' : ''}{r.diferencia}</span>
                              )}
                              <Badge v={r.estado} />
                            </>
                          )}
                          {!isInv && r.vida_util_meses && <span className="badge">{r.vida_util_meses} meses</span>}
                        </div>
                      </div>

                      {open && (
                        <div className="ext-body">
                          <div className="meta-grid">
                            {campos.map((c) => (
                              <div key={c.clave} className="meta-item">
                                <div className="k">{c.etiqueta}</div>
                                <div className="v">{renderCell(r, c)}</div>
                              </div>
                            ))}
                          </div>
                          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--borde)' }}>
                            {renderActions(r)}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {edit && (
        <FormModal
          title={edit.id ? `Editar · ${title}` : `Nuevo registro · ${title}`}
          fields={formFields}
          initial={edit}
          onSave={saveRecord}
          onClose={() => setEdit(null)}
        />
      )}
      {codigoTarget && (
        <AsignarCodigoModal
          implementoId={codigoTarget.implementoId}
          nombre={codigoTarget.nombre}
          codigoActual={codigoTarget.codigoActual}
          onClose={() => setCodigoTarget(null)}
          onSaved={() => loadRows()}
        />
      )}
      {showConfig && (
        <ConfigurarCeldasModal
          ambito={ambito}
          camposIniciales={campos}
          onClose={() => setShowConfig(false)}
          onSaved={(saved) => { setCampos(saved); loadRows(); }}
        />
      )}
      {showCategorias && (
        <CategoriasModal
          onClose={() => setShowCategorias(false)}
          onChanged={() => loadRows()}
        />
      )}
      {distribTarget && (
        <DistribucionImplementoModal
          implementoId={distribTarget.id}
          nombre={distribTarget.nombre}
          onClose={() => setDistribTarget(null)}
        />
      )}
      {showCruce && (
        <CruceFaltantesModal
          catLabel={catLabel}
          onClose={() => setShowCruce(false)}
          onSelectImp={(imp) => { setShowCruce(false); setDistribTarget(imp); }}
        />
      )}
      {impExcel && (
        <ExcelImportModal
          tipo={ambito}
          initialUnidadId={isInv ? (fv.unidad_id || '') : ''}
          onClose={() => setImpExcel(false)}
          onDone={() => { loadCampos(); loadRows(); }}
        />
      )}
      {fallaItem && (
        <NuevaFallaModal
          initialUnidadId={fallaItem.unidad_id}
          initialInventarioId={fallaItem.id}
          initialCategoria={fallaItem.categoria}
          onClose={() => setFallaItem(null)}
        />
      )}
      {showTraslado && selectedRows.length > 0 && (
        <TrasladoMasivoModal
          selectedRows={selectedRows}
          cajonerasSugeridas={cajonerasOpts}
          onClose={() => setShowTraslado(false)}
          onDone={() => { setSelectedIds(new Set()); loadRows(); }}
        />
      )}
    </>
  );
}

export function Inventario() {
  return <InventarioBoard ambito="inventario" title="Inventario por Unidad" defaults={{ cantidad_esperada: 1, cantidad_actual: 1, estado: 'bueno' }} />;
}

export function Implementos() {
  return <InventarioBoard ambito="implementos" title="Inventario General" defaults={{ categoria: 'herramienta' }} />;
}
