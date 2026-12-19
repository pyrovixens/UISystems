import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, openPdf } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, Modal, SearchInput, SearchSelect, useUi, useModalClose, useOptions, formatLabel } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Prendas, isPrendaEpp } from './prendas.jsx';
import { EmitirFichaEntregaModal, FichaEntregaModal, HistorialEntregasEppPanel, HistorialRevisionPersonalPanel } from './entregasEpp.jsx';

const normText = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const formatPrendaOpt = (p) => [p.nombre, [p.marca, p.modelo].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
function renderEppVar(linea, valor) {
  if (isPrendaEpp(linea)) {
    return valor
      ? <span><span className="muted" style={{ fontSize: '0.73rem' }}>Mod. </span>{valor}</span>
      : <span className="muted">Sin modelo</span>;
  }
  return valor || <span className="muted">Única</span>;
}

function ModalCancelBtn({ label = 'Cancelar' }) {
  const close = useModalClose();
  return <button type="button" className="btn" onClick={() => close?.()}>{label}</button>;
}

// ===================== Modal Crear / Editar Stock EPP =====================
function EppItemModal({ initial, prendas, onSave, onClose }) {
  const isEdit = Boolean(initial?.id);
  const [data, setData] = useState(() => ({
    prenda_id: initial?.prenda_id ? String(initial.prenda_id) : '',
    talla: initial?.talla ?? '',
    stock_bodega: initial?.stock_bodega != null ? String(initial.stock_bodega) : '0',
    stock_minimo: initial?.stock_minimo != null ? String(initial.stock_minimo) : '0',
    ubicacion: initial?.ubicacion ?? '',
    observaciones: initial?.observaciones ?? '',
    motivo: '',
  }));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const prendaOpts = useMemo(
    () => prendas.map((p) => ({ value: String(p.id), label: `${formatPrendaOpt(p)}${p.tipo ? ` (${p.tipo})` : ''}` })),
    [prendas],
  );
  const selPrenda = useMemo(
    () => (isEdit ? initial : prendas.find((p) => String(p.id) === String(data.prenda_id)) || null),
    [isEdit, initial, prendas, data.prenda_id],
  );
  const esEpp = isPrendaEpp(selPrenda?.tipo || selPrenda?.linea);

  const onChangePrenda = (v) => {
    const nextPr = prendas.find((p) => String(p.id) === String(v)) || null;
    setData((d) => ({
      ...d,
      prenda_id: v,
      talla: isPrendaEpp(nextPr?.tipo) ? (nextPr?.modelo || '') : '',
    }));
  };

  const submit = async (e, closeModal) => {
    e.preventDefault();
    if (!isEdit && !data.prenda_id) return setErr('Seleccione una prenda del catálogo.');
    const sb = data.stock_bodega === '' ? NaN : Number(data.stock_bodega);
    const sm = data.stock_minimo === '' ? 0 : Number(data.stock_minimo);
    if (!Number.isFinite(sb) || !Number.isInteger(sb) || sb < 0) return setErr('El stock en bodega debe ser un entero mayor o igual a 0.');
    if (!Number.isFinite(sm) || !Number.isInteger(sm) || sm < 0) return setErr('El stock mínimo debe ser un entero mayor o igual a 0.');

    setSaving(true); setErr('');
    try {
      await onSave({
        ...(isEdit ? {} : { prenda_id: Number(data.prenda_id) }),
        talla: String(data.talla || '').trim(),
        stock_bodega: sb,
        stock_minimo: sm,
        ubicacion: String(data.ubicacion || '').trim() || null,
        observaciones: String(data.observaciones || '').trim() || null,
        ...(data.motivo.trim() ? { motivo: data.motivo.trim() } : {}),
      });
      closeModal();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={isEdit ? `Editar Stock EPP · ${initial.prenda}` : 'Ingresar Ítem a Bodega EPP'} onClose={onClose}>
      {(closeModal) => (
        <form onSubmit={(e) => submit(e, closeModal)}>
          {err && <div className="error">{err}</div>}
          <div className="form-grid">
            {!isEdit && (
              <div className="full">
                <label>Prenda / EPP del Catálogo *</label>
                <SearchSelect
                  options={prendaOpts}
                  value={data.prenda_id}
                  onChange={onChangePrenda}
                  placeholder="Buscar prenda o EPP…"
                  emptyLabel="— Seleccionar prenda —"
                  required
                />
              </div>
            )}
            <div>
              <label>{esEpp ? 'Modelo' : 'Talla'}</label>
              <input
                value={data.talla}
                placeholder={esEpp ? 'Ej: Gallet F1XF, 3M SecureFit… (vacío = Sin modelo)' : 'Ej: M, L, 42, U (vacío = Única)'}
                onChange={(e) => setData((d) => ({ ...d, talla: e.target.value }))}
              />
            </div>
            <div>
              <label>Ubicación en Bodega</label>
              <input
                value={data.ubicacion}
                placeholder="Ej: Bodega Central · Estante A2"
                onChange={(e) => setData((d) => ({ ...d, ubicacion: e.target.value }))}
              />
            </div>
            <div>
              <label>Stock en Bodega *</label>
              <input
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={data.stock_bodega}
                onChange={(e) => setData((d) => ({ ...d, stock_bodega: e.target.value }))}
              />
            </div>
            <div>
              <label>Stock Mínimo (Alerta)</label>
              <input
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={data.stock_minimo}
                onChange={(e) => setData((d) => ({ ...d, stock_minimo: e.target.value }))}
              />
            </div>
            <div className="full">
              <label>Observaciones</label>
              <textarea
                value={data.observaciones}
                placeholder="Lote, proveedor, certificación o notas internas…"
                onChange={(e) => setData((d) => ({ ...d, observaciones: e.target.value }))}
              />
            </div>
            {isEdit && Number(data.stock_bodega) !== Number(initial.stock_bodega) && (
              <div className="full">
                <label>Motivo del Ajuste de Stock</label>
                <input
                  value={data.motivo}
                  placeholder="Ej: Corrección de conteo, reposición…"
                  onChange={(e) => setData((d) => ({ ...d, motivo: e.target.value }))}
                />
              </div>
            )}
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

// ===================== Modal Movimiento de Stock (Ingreso / Devolución / Baja / Ajuste) =====================
function MovimientoEppModal({ item, personalOpts, onDone, onClose }) {
  const { toast } = useUi();
  const [tipo, setTipo] = useState('ingreso');
  const [cantidad, setCantidad] = useState('1');
  const [stockNuevo, setStockNuevo] = useState(String(item.stock_bodega ?? 0));
  const [personalId, setPersonalId] = useState('');
  const [motivo, setMotivo] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const curStock = Number(item.stock_bodega || 0);
  const previewStock = useMemo(() => {
    if (tipo === 'ajuste') {
      const v = Number(stockNuevo);
      return Number.isInteger(v) && v >= 0 ? v : null;
    }
    const q = Number(cantidad);
    if (!Number.isInteger(q) || q < 1) return null;
    if (tipo === 'baja') return curStock - q;
    return curStock + q;
  }, [tipo, cantidad, stockNuevo, curStock]);

  const submit = async (e, closeModal) => {
    e.preventDefault();
    setErr('');
    const body = { tipo, motivo: motivo.trim() || undefined };
    if (tipo === 'ajuste') {
      const sn = stockNuevo === '' ? NaN : Number(stockNuevo);
      if (!Number.isInteger(sn) || sn < 0) return setErr('Indique un stock resultante válido (entero >= 0).');
      body.stock_nuevo = sn;
    } else {
      const q = cantidad === '' ? NaN : Number(cantidad);
      if (!Number.isInteger(q) || q < 1) return setErr('Indique una cantidad entera mayor o igual a 1.');
      if (tipo === 'baja' && q > curStock) return setErr(`Solo hay ${curStock} unidad(es) disponible(s) en bodega.`);
      body.cantidad = q;
      if (tipo === 'devolucion' && personalId) body.personal_id = Number(personalId);
    }

    setSaving(true);
    try {
      await api(`/inventario-epp/${item.id}/movimiento`, { method: 'POST', body });
      toast.success('Movimiento registrado en Inventario EPP');
      onDone?.();
      closeModal();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Movimiento de Bodega · ${item.prenda}${item.talla ? ` (${item.talla})` : ''}`} small onClose={onClose}>
      {(closeModal) => (
        <form onSubmit={(e) => submit(e, closeModal)}>
          {err && <div className="error">{err}</div>}
          <div className="epp-mov-summary">
            <div><span className="muted">Stock Actual Bodega</span><b>{curStock}</b></div>
            <div><span className="muted">En Personal</span><b>{item.entregado_personal}</b></div>
            <div>
              <span className="muted">Nuevo Stock Bodega</span>
              <b style={{ color: previewStock != null && previewStock < 0 ? 'var(--danger)' : 'var(--verde)' }}>
                {previewStock != null ? previewStock : '—'}
              </b>
            </div>
          </div>

          <div className="form-grid" style={{ marginTop: 10 }}>
            <div className="full">
              <label>Tipo de Movimiento</label>
              <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
                <option value="ingreso">Ingreso a Bodega (Compra / Reposición)</option>
                <option value="devolucion">Devolución a Bodega (Desde Personal)</option>
                <option value="baja">Baja / Descarte de Bodega</option>
                <option value="ajuste">Ajuste Directo de Stock</option>
              </select>
            </div>

            {tipo === 'ajuste' ? (
              <div className="full">
                <label>Stock Resultante en Bodega *</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  value={stockNuevo}
                  onChange={(e) => setStockNuevo(e.target.value)}
                />
              </div>
            ) : (
              <div className="full">
                <label>Cantidad *</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  inputMode="numeric"
                  value={cantidad}
                  onChange={(e) => setCantidad(e.target.value)}
                />
              </div>
            )}

            {tipo === 'devolucion' && (
              <div className="full">
                <label>Personal que Devuelve (Opcional)</label>
                <SearchSelect
                  options={personalOpts}
                  value={personalId}
                  onChange={setPersonalId}
                  placeholder="Buscar personal…"
                  emptyLabel="— No especificado —"
                />
              </div>
            )}

            <div className="full">
              <label>Motivo / Referencia</label>
              <input
                value={motivo}
                placeholder="Ej: Factura compra N° 4412, recambio turno, vencimiento…"
                onChange={(e) => setMotivo(e.target.value)}
              />
            </div>
          </div>

          <div className="foot">
            <ModalCancelBtn />
            <button className="btn primary" disabled={saving || (previewStock != null && previewStock < 0)}>
              {saving ? 'Registrando…' : 'Confirmar Movimiento'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ===================== Modal Nueva Cuadratura EPP =====================
function NuevaCuadraturaEppModal({ items, onDone, onClose }) {
  const { toast } = useUi();
  const [counts, setCounts] = useState(() => Object.fromEntries(items.map((x) => [x.id, String(x.stock_bodega)])));
  const [obsMap, setObsMap] = useState({});
  const [q, setQ] = useState('');
  const [linea, setLinea] = useState('');
  const [aplicarAjuste, setAplicarAjuste] = useState(true);
  const [observaciones, setObservaciones] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const lineas = useMemo(() => [...new Set(items.map((x) => x.linea).filter(Boolean))].sort(), [items]);

  const visible = useMemo(() => {
    const qn = normText(q);
    return items.filter((x) => {
      if (linea && x.linea !== linea) return false;
      if (qn && !normText(`${x.prenda} ${x.linea || ''} ${x.talla || ''} ${x.ubicacion || ''}`).includes(qn)) return false;
      return true;
    });
  }, [items, q, linea]);

  const stats = useMemo(() => {
    let conDif = 0;
    let totalContado = 0;
    let totalEsperado = 0;
    let totalEntregado = 0;
    for (const it of items) {
      const esp = Number(it.stock_bodega || 0);
      const raw = counts[it.id];
      const cnt = raw === '' || raw == null ? esp : Number(raw);
      const safeCnt = Number.isFinite(cnt) && cnt >= 0 ? cnt : esp;
      if (safeCnt !== esp) conDif++;
      totalEsperado += esp;
      totalContado += safeCnt;
      totalEntregado += Number(it.entregado_personal || 0);
    }
    return { conDif, totalContado, totalEsperado, totalEntregado };
  }, [items, counts]);

  const submit = async (e, closeModal) => {
    e.preventDefault();
    if (!items.length) return setErr('No hay ítems registrados en Inventario EPP para cuadrar.');
    const detalles = [];
    for (const it of items) {
      const raw = String(counts[it.id] ?? '').trim();
      const val = raw === '' ? Number(it.stock_bodega || 0) : Number(raw);
      if (!Number.isFinite(val) || !Number.isInteger(val) || val < 0) {
        return setErr(`Stock contado inválido en "${it.prenda}" (debe ser un entero mayor o igual a 0).`);
      }
      detalles.push({
        inventario_epp_id: it.id,
        stock_contado: val,
        observacion: (obsMap[it.id] || '').trim() || undefined,
      });
    }

    setSaving(true); setErr('');
    try {
      const r = await api('/inventario-epp/cuadraturas', {
        method: 'POST',
        body: { observaciones: observaciones.trim() || undefined, aplicar_ajuste: aplicarAjuste, detalles },
      });
      toast.success(
        r.items_con_diferencia > 0
          ? `Cuadratura EPP #${r.id} registrada (${r.items_con_diferencia} diferencia${r.items_con_diferencia === 1 ? '' : 's'})`
          : `Cuadratura EPP #${r.id} registrada conforme`,
      );
      onDone?.(r);
      closeModal();
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Nueva Cuadratura Física · Inventario EPP" large onClose={onClose}>
      {(closeModal) => (
        <form onSubmit={(e) => submit(e, closeModal)}>
          {err && <div className="error">{err}</div>}
          <div className="info-banner" style={{ fontSize: '0.82rem', marginBottom: 10 }}>
            Ingresa el conteo físico real en bodega para cada prenda/talla. El sistema compara contra el stock registrado y suma lo <b>entregado al personal</b> para calcular el total general real.
          </div>

          <div className="filters" style={{ marginBottom: 10 }}>
            <SearchInput placeholder="Filtrar prenda, talla o ubicación…" value={q} onChange={setQ} />
            {lineas.length > 1 && (
              <select value={linea} onChange={(e) => setLinea(e.target.value)}>
                <option value="">Línea: todas</option>
                {lineas.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            )}
            <label className="chk-opt" style={{ marginLeft: 'auto', fontSize: '0.82rem' }}>
              <input type="checkbox" checked={aplicarAjuste} onChange={(e) => setAplicarAjuste(e.target.checked)} />
              <span>Aplicar diferencias al stock de bodega</span>
            </label>
          </div>

          <div className="epp-cuad-scroll">
            <table className="epp-cuad-table">
              <thead>
                <tr>
                  <th>Prenda / EPP</th>
                  <th>Talla / Modelo</th>
                  <th style={{ textAlign: 'right' }}>Esperado</th>
                  <th style={{ width: 92 }}>Contado</th>
                  <th style={{ textAlign: 'center' }}>Dif.</th>
                  <th style={{ textAlign: 'right' }}>Personal</th>
                  <th style={{ textAlign: 'right' }}>Total</th>
                  <th>Observación</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((it) => {
                  const esp = Number(it.stock_bodega || 0);
                  const raw = counts[it.id] ?? '';
                  const cnt = raw === '' ? esp : Number(raw);
                  const dif = Number.isFinite(cnt) ? cnt - esp : 0;
                  const total = (Number.isFinite(cnt) ? cnt : esp) + Number(it.entregado_personal || 0);
                  return (
                    <tr key={it.id} className={dif !== 0 ? 'epp-row-diff' : undefined}>
                      <td>
                        <b>{it.prenda}</b>
                        <div className="muted" style={{ fontSize: '0.73rem' }}>
                          {[it.linea, it.ubicacion].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td>{renderEppVar(it.linea, it.talla)}</td>
                      <td style={{ textAlign: 'right' }}>{esp}</td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          inputMode="numeric"
                          value={raw}
                          aria-label={`Conteo físico para ${it.prenda}`}
                          onChange={(e) => setCounts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                        />
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <span className={`badge ${dif === 0 ? 'b-conforme' : 'b-con_diferencias'}`}>
                          {dif > 0 ? `+${dif}` : dif}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>{it.entregado_personal}</td>
                      <td style={{ textAlign: 'right' }}><b>{total}</b></td>
                      <td>
                        <input
                          value={obsMap[it.id] || ''}
                          placeholder="Opcional…"
                          onChange={(e) => setObsMap((prev) => ({ ...prev, [it.id]: e.target.value }))}
                        />
                      </td>
                    </tr>
                  );
                })}
                {!visible.length && <tr><td colSpan={8} className="empty-cell muted">Sin ítems que coincidan con el filtro.</td></tr>}
              </tbody>
            </table>
          </div>

          <div style={{ marginTop: 10 }}>
            <label>Observaciones Generales de la Cuadratura</label>
            <textarea
              value={observaciones}
              placeholder="Notas del conteo, incidencias detectadas o acciones pendientes…"
              onChange={(e) => setObservaciones(e.target.value)}
            />
          </div>

          <div className="foot">
            <span className="chk-foot-stat">
              Bodega: <b>{stats.totalContado}</b> (esp. {stats.totalEsperado}) · Personal: <b>{stats.totalEntregado}</b> · Diferencias: <b>{stats.conDif}</b>
            </span>
            <ModalCancelBtn />
            <button className="btn primary" disabled={saving || !items.length}>
              {saving ? 'Guardando…' : <><Icon name="check" size={14} /> Guardar Cuadratura</>}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

// ===================== Modal Ver Detalle de Cuadratura EPP =====================
function VerCuadraturaEppModal({ cuadratura, canPdf, onClose }) {
  return (
    <Modal
      title={`Acta de Cuadratura EPP N° ${cuadratura.id}`}
      large
      onClose={onClose}
      footer={(close) => (
        <>
          {canPdf && (
            <button type="button" className="btn" onClick={() => openPdf(`/cuadratura-epp/${cuadratura.id}`)}>
              <Icon name="fileText" size={14} /> PDF Acta
            </button>
          )}
          <button type="button" className="btn primary" onClick={() => close()}>Cerrar</button>
        </>
      )}
    >
      <div className="meta-grid" style={{ marginBottom: 12 }}>
        <div className="meta-item"><div className="k">Fecha</div><div className="v">{cuadratura.fecha}</div></div>
        <div className="meta-item"><div className="k">Responsable</div><div className="v">{cuadratura.responsable || '-'}</div></div>
        <div className="meta-item"><div className="k">Resultado</div><div className="v"><Badge v={cuadratura.resultado} /></div></div>
        <div className="meta-item"><div className="k">Esperado / Contado Bodega</div><div className="v">{cuadratura.total_bodega_esperado} / {cuadratura.total_bodega_contado}</div></div>
        <div className="meta-item"><div className="k">Entregado a Personal</div><div className="v">{cuadratura.total_entregado_personal}</div></div>
        <div className="meta-item"><div className="k">Ítems con Diferencia</div><div className="v">{cuadratura.items_con_diferencia} de {cuadratura.total_items}</div></div>
      </div>
      {cuadratura.observaciones && (
        <div className="info-banner" style={{ marginBottom: 12, fontSize: '0.84rem' }}>
          <b>Observaciones:</b> {cuadratura.observaciones}
        </div>
      )}
      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th>Línea</th>
              <th>Prenda / EPP</th>
              <th>Talla / Modelo</th>
              <th style={{ textAlign: 'right' }}>Esperado</th>
              <th style={{ textAlign: 'right' }}>Contado</th>
              <th style={{ textAlign: 'center' }}>Dif.</th>
              <th style={{ textAlign: 'right' }}>Personal</th>
              <th style={{ textAlign: 'right' }}>Total</th>
              <th>Observación</th>
            </tr>
          </thead>
          <tbody>
            {(cuadratura.detalles || []).map((d) => (
              <tr key={d.id}>
                <td data-label="Línea">{d.tipo_linea || '-'}</td>
                <td data-label="Prenda"><b>{d.prenda}</b></td>
                <td data-label={isPrendaEpp(d.tipo_linea) ? 'Modelo' : 'Talla'}>{renderEppVar(d.tipo_linea, d.talla)}</td>
                <td data-label="Esperado" style={{ textAlign: 'right' }}>{d.stock_esperado}</td>
                <td data-label="Contado" style={{ textAlign: 'right' }}>{d.stock_contado}</td>
                <td data-label="Dif." style={{ textAlign: 'center' }}>
                  <span className={`badge ${d.diferencia === 0 ? 'b-conforme' : 'b-con_diferencias'}`}>
                    {d.diferencia > 0 ? `+${d.diferencia}` : d.diferencia}
                  </span>
                </td>
                <td data-label="Personal" style={{ textAlign: 'right' }}>{d.entregado_personal}</td>
                <td data-label="Total" style={{ textAlign: 'right' }}><b>{Number(d.stock_contado || 0) + Number(d.entregado_personal || 0)}</b></td>
                <td data-label="Observación">{d.observacion || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

// ===================== Página Principal: Inventario EPP =====================
export function InventarioEpp() {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const cuarteles = useOptions('cuarteles', (r) => r.nombre);
  const personalOpts = useOptions('personal', (p) => `${p.nombre || ''} ${p.apellido || ''}`.trim());

  const validTabs = ['stock', 'fichas', 'entregas', 'cuadraturas', 'movimientos', ...(can('prendas', 'leer') ? ['catalogo'] : [])];
  const paramTab = searchParams.get('tab') || '';
  const tab = validTabs.includes(paramTab) ? paramTab : 'stock';
  const setTab = (next) => {
    const sp = new URLSearchParams(searchParams);
    if (next === 'stock') sp.delete('tab'); else sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };
  const [resumen, setResumen] = useState(null);
  const [pendientesFirma, setPendientesFirma] = useState(0);
  const [items, setItems] = useState([]);
  const [prendas, setPrendas] = useState([]);
  const [lineas, setLineas] = useState([]);
  const [entregas, setEntregas] = useState([]);
  const [cuadraturas, setCuadraturas] = useState([]);
  const [movimientos, setMovimientos] = useState([]);
  const [err, setErr] = useState('');

  // Filtros Stock
  const [qStock, setQStock] = useState('');
  const [lineaStock, setLineaStock] = useState('');
  const [estadoStock, setEstadoStock] = useState('');

  // Filtros Entregas
  const [qEnt, setQEnt] = useState('');
  const [lineaEnt, setLineaEnt] = useState('');
  const [cuartelEnt, setCuartelEnt] = useState('');
  const [estadoEnt, setEstadoEnt] = useState('');
  const [prendaEnt, setPrendaEnt] = useState(null); // { prenda_id, talla, label }

  // Filtros Movimientos
  const [qMov, setQMov] = useState('');
  const [tipoMov, setTipoMov] = useState('');

  // Modales
  const [editItem, setEditItem] = useState(null);
  const [movItem, setMovItem] = useState(null);
  const [entregaModal, setEntregaModal] = useState(null); // null | { prenda_id, talla }
  const [signFichaId, setSignFichaId] = useState(null);
  const [cuadOpen, setCuadOpen] = useState(false);
  const [verCuad, setVerCuad] = useState(null);

  const loadStock = useCallback(() => {
    const qs = new URLSearchParams(
      Object.entries({ tipo: lineaStock, estado_stock: estadoStock, q: qStock }).filter(([, v]) => v),
    ).toString();
    api(`/inventario-epp${qs ? `?${qs}` : ''}`)
      .then((r) => {
        setResumen(r.resumen);
        setItems(r.items || []);
        setErr('');
      })
      .catch((e) => setErr(e.message));
  }, [lineaStock, estadoStock, qStock]);

  const loadEntregas = useCallback(() => {
    const qs = new URLSearchParams(
      Object.entries({
        tipo: lineaEnt,
        cuartel_id: cuartelEnt,
        estado: estadoEnt,
        q: qEnt,
        prenda_id: prendaEnt?.prenda_id || '',
        talla: prendaEnt ? prendaEnt.talla : '',
      }).filter(([, v]) => v !== '' && v != null),
    ).toString();
    api(`/inventario-epp/entregas${qs ? `?${qs}` : ''}`).then(setEntregas).catch(() => {});
  }, [lineaEnt, cuartelEnt, estadoEnt, qEnt, prendaEnt]);

  const loadCuadraturas = useCallback(() => {
    api('/inventario-epp/cuadraturas').then(setCuadraturas).catch(() => {});
  }, []);

  const loadMovimientos = useCallback(() => {
    const qs = new URLSearchParams(
      Object.entries({ tipo: tipoMov, q: qMov }).filter(([, v]) => v),
    ).toString();
    api(`/inventario-epp/movimientos${qs ? `?${qs}` : ''}`).then(setMovimientos).catch(() => {});
  }, [tipoMov, qMov]);

  const loadCatalogo = useCallback(() => {
    api('/prendas').then(setPrendas).catch(() => {});
    api('/prendas/tipos').then((r) => setLineas(r.lineas || [])).catch(() => {});
    api('/entregas-epp/resumen').then((r) => setPendientesFirma(r.por_atender_gestor ?? r.pendientes_total ?? 0)).catch(() => {});
  }, []);

  const reloadAll = useCallback(() => {
    loadCatalogo();
    loadStock();
    loadEntregas();
    loadCuadraturas();
    loadMovimientos();
  }, [loadCatalogo, loadStock, loadEntregas, loadCuadraturas, loadMovimientos]);

  useEffect(() => {
    loadCatalogo();
    const onCatalogSync = () => { loadCatalogo(); loadStock(); };
    const onEntregasSync = () => { loadCatalogo(); loadStock(); };
    window.addEventListener('postura:prendas-changed', onCatalogSync);
    window.addEventListener('postura:entregas-changed', onEntregasSync);
    return () => {
      window.removeEventListener('postura:prendas-changed', onCatalogSync);
      window.removeEventListener('postura:entregas-changed', onEntregasSync);
    };
  }, [loadCatalogo, loadStock]);

  useEffect(() => { loadStock(); }, [loadStock]);
  useEffect(() => { if (tab === 'entregas') loadEntregas(); }, [tab, loadEntregas]);
  useEffect(() => { if (tab === 'cuadraturas') loadCuadraturas(); }, [tab, loadCuadraturas]);
  useEffect(() => { if (tab === 'movimientos') loadMovimientos(); }, [tab, loadMovimientos]);

  const saveItem = async (payload) => {
    if (editItem?.id) {
      await api(`/inventario-epp/${editItem.id}`, { method: 'PUT', body: payload });
      toast.success('Stock EPP actualizado');
    } else {
      await api('/inventario-epp', { method: 'POST', body: payload });
      toast.success('Ítem registrado en Inventario EPP');
    }
    reloadAll();
  };

  const delItem = async (row) => {
    if (!(await confirm(`¿Eliminar "${row.prenda}${row.talla ? ` (${row.talla})` : ''}" del Inventario EPP?`, { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/inventario-epp/${row.id}`, { method: 'DELETE' });
      toast.success('Registro eliminado');
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const verEntregasDeItem = (row) => {
    const lblVar = row.talla ? ` · ${isPrendaEpp(row.linea) ? 'Modelo' : 'Talla'} ${row.talla}` : '';
    setPrendaEnt({ prenda_id: row.prenda_id, talla: row.talla || '', label: `${row.prenda}${lblVar}` });
    setTab('entregas');
  };

  const abrirDetalleCuadratura = async (id) => {
    try {
      setVerCuad(await api(`/inventario-epp/cuadraturas/${id}`));
    } catch (e) {
      toast.error(e.message);
    }
  };

  const filteredTotals = useMemo(() => ({
    bodega: items.reduce((a, x) => a + Number(x.stock_bodega || 0), 0),
    personal: items.reduce((a, x) => a + Number(x.entregado_personal || 0), 0),
    total: items.reduce((a, x) => a + Number(x.total_general || 0), 0),
  }), [items]);

  const r = resumen || { total_skus: 0, total_bodega: 0, total_entregado: 0, total_general: 0, stock_bajo: 0, sin_stock: 0, personas_con_epp: 0 };

  return (
    <>
      <div className="page-head">
        <h1>
          <Icon name="packageCheck" size={22} /> Inventario EPP
          <span className="badge b-operativa" style={{ fontSize: '0.7rem' }}>Control Bodega y Personal</span>
        </h1>
        <div className="actions">
          {can('inventario_epp', 'escribir') && (
            <button type="button" className="btn primary" onClick={() => setEntregaModal({ prenda_id: '', talla: '' })}>
              <Icon name="fileText" size={14} /> + Emitir Ficha de Entrega
            </button>
          )}
          {can('inventario_epp', 'escribir') && (
            <button type="button" className="btn" onClick={() => setEditItem({})}>+ Ingresar Stock</button>
          )}
          {can('inventario_epp', 'escribir') && (
            <button type="button" className="btn" onClick={() => setCuadOpen(true)} disabled={!items.length}>
              <Icon name="checkSquare" size={14} /> Nueva Cuadratura
            </button>
          )}
          {can('reportes', 'leer') && (
            <button type="button" className="btn" onClick={() => openPdf('/inventario-epp')}>
              <Icon name="fileText" size={14} /> PDF Inventario
            </button>
          )}
        </div>
      </div>

      {err && <div className="error">{err}</div>}

      <div className="grid stats-compact" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="n">{r.total_bodega}</div><div className="l">En Bodega</div></div>
        <div className="stat"><div className="n" style={{ color: 'var(--info)' }}>{r.total_entregado}</div><div className="l">En Personal</div></div>
        <div className="stat"><div className="n">{r.total_general}</div><div className="l">Total General</div></div>
        <div className="stat"><div className="n" style={{ color: r.stock_bajo ? 'var(--ambar)' : undefined }}>{r.stock_bajo}</div><div className="l">Stock Bajo</div></div>
        <div className="stat"><div className="n" style={{ color: r.sin_stock ? 'var(--danger)' : undefined }}>{r.sin_stock}</div><div className="l">Sin Stock</div></div>
        <div className="stat"><div className="n">{r.personas_con_epp}</div><div className="l">Personal con EPP</div></div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab${tab === 'stock' ? ' active' : ''}`} onClick={() => setTab('stock')}>
          Stock y Conteo ({items.length})
        </button>
        <button type="button" className={`tab${tab === 'fichas' ? ' active' : ''}`} onClick={() => setTab('fichas')}>
          Fichas de Entrega {pendientesFirma > 0 && <span className="pill-count" style={{ marginLeft: 4 }}>{pendientesFirma}</span>}
        </button>
        <button type="button" className={`tab${tab === 'historial_personal' ? ' active' : ''}`} onClick={() => setTab('historial_personal')}>
          Historial por Personal
        </button>
        <button type="button" className={`tab${tab === 'entregas' ? ' active' : ''}`} onClick={() => setTab('entregas')}>
          Entregado a Personal ({r.total_entregado})
        </button>
        <button type="button" className={`tab${tab === 'cuadraturas' ? ' active' : ''}`} onClick={() => setTab('cuadraturas')}>
          Cuadraturas ({cuadraturas.length})
        </button>
        <button type="button" className={`tab${tab === 'movimientos' ? ' active' : ''}`} onClick={() => setTab('movimientos')}>
          Kardex / Movimientos
        </button>
        {can('prendas', 'leer') && (
          <button type="button" className={`tab${tab === 'catalogo' ? ' active' : ''}`} onClick={() => setTab('catalogo')}>
            Catálogo y Líneas ({prendas.length})
          </button>
        )}
      </div>

      {tab === 'stock' && (
        <>
          <div className="filters">
            <SearchInput placeholder="Buscar prenda, marca, talla, ubicación…" value={qStock} onChange={setQStock} />
            <select value={lineaStock} onChange={(e) => setLineaStock(e.target.value)}>
              <option value="">Línea: todas</option>
              {lineas.map((l) => <option key={l.id} value={l.nombre}>{l.nombre}</option>)}
            </select>
            <select value={estadoStock} onChange={(e) => setEstadoStock(e.target.value)}>
              <option value="">Estado stock: todos</option>
              <option value="alerta">Alertas (Bajo o Sin Stock)</option>
              <option value="bajo">Stock Bajo</option>
              <option value="sin_stock">Sin Stock en Bodega</option>
              <option value="con_stock">Con Stock en Bodega</option>
              <option value="con_entregas">Con Entregas al Personal</option>
            </select>
            {(qStock || lineaStock || estadoStock) && (
              <button type="button" className="btn sm" onClick={() => { setQStock(''); setLineaStock(''); setEstadoStock(''); }}>× Limpiar</button>
            )}
          </div>

          <div className="table-wrap">
            <table className="responsive">
              <thead>
                <tr>
                  <th>Línea</th>
                  <th>Prenda / EPP</th>
                  <th>Talla / Modelo</th>
                  <th style={{ textAlign: 'right' }}>Bodega</th>
                  <th style={{ textAlign: 'right' }}>En Personal</th>
                  <th style={{ textAlign: 'right' }}>Total</th>
                  <th style={{ textAlign: 'right' }}>Mín.</th>
                  <th>Ubicación</th>
                  <th>Estado</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id}>
                    <td data-label="Línea">{row.linea ? <span className="badge">{row.linea}</span> : <span className="muted">-</span>}</td>
                    <td data-label="Prenda">
                      <div>
                        <b>{row.prenda}</b>
                        {(isPrendaEpp(row.linea) ? row.marca : [row.marca, row.modelo].filter(Boolean).join(' · ')) && (
                          <div className="muted" style={{ fontSize: '0.76rem' }}>
                            {isPrendaEpp(row.linea) ? row.marca : [row.marca, row.modelo].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </div>
                    </td>
                    <td data-label={isPrendaEpp(row.linea) ? 'Modelo' : 'Talla'}>{renderEppVar(row.linea, row.talla)}</td>
                    <td data-label="Bodega" style={{ textAlign: 'right' }}><b>{row.stock_bodega}</b></td>
                    <td data-label="En Personal" style={{ textAlign: 'right' }}>
                      {row.entregado_personal > 0 ? (
                        <button
                          type="button"
                          className="btn sm"
                          title={`Ver las ${row.personas_count} persona(s) con esta prenda`}
                          onClick={() => verEntregasDeItem(row)}
                        >
                          {row.entregado_personal} ({row.personas_count} p.)
                        </button>
                      ) : <span className="muted">0</span>}
                    </td>
                    <td data-label="Total" style={{ textAlign: 'right' }}><b>{row.total_general}</b></td>
                    <td data-label="Mín." style={{ textAlign: 'right' }}>{row.stock_minimo || <span className="muted">-</span>}</td>
                    <td data-label="Ubicación">{row.ubicacion || <span className="muted">-</span>}</td>
                    <td data-label="Estado"><Badge v={row.estado_stock} /></td>
                    <td className="actions-cell">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {can('inventario_epp', 'modificar') && (
                          <button type="button" className="btn sm" onClick={() => setMovItem(row)}>Movimiento</button>
                        )}
                        {can('vestimenta', 'escribir') && (
                          <button type="button" className="btn sm" onClick={() => setEntregaModal({ prenda_id: row.prenda_id, talla: row.talla || '' })}>
                            Entregar
                          </button>
                        )}
                        {can('inventario_epp', 'modificar') && (
                          <button type="button" className="btn sm" onClick={() => setEditItem(row)}>Editar</button>
                        )}
                        {can('inventario_epp', 'borrar') && (
                          <button type="button" className="btn sm danger" onClick={() => delItem(row)}>× Borrar</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!items.length && (
                  <tr>
                    <td colSpan={10} className="empty-cell muted">
                      Sin registros en Inventario EPP. Usa "+ Ingresar Stock" para cargar la bodega o entrega prendas al personal.
                    </td>
                  </tr>
                )}
              </tbody>
              {items.length > 0 && (
                <tfoot>
                  <tr className="epp-total-row">
                    <td colSpan={3}><b>Total Vista Actual ({items.length} ítems)</b></td>
                    <td style={{ textAlign: 'right' }}><b>{filteredTotals.bodega}</b></td>
                    <td style={{ textAlign: 'right' }}><b>{filteredTotals.personal}</b></td>
                    <td style={{ textAlign: 'right' }}><b>{filteredTotals.total}</b></td>
                    <td colSpan={4} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}

      {tab === 'fichas' && (
        <HistorialEntregasEppPanel
          onChanged={reloadAll}
          onEmitir={() => setEntregaModal({ prenda_id: '', talla: '' })}
        />
      )}

      {tab === 'historial_personal' && (
        <HistorialRevisionPersonalPanel onChanged={reloadAll} />
      )}

      {tab === 'entregas' && (
        <>
          <div className="filters">
            <SearchInput placeholder="Buscar persona, RUT, prenda o talla…" value={qEnt} onChange={setQEnt} />
            <select value={lineaEnt} onChange={(e) => setLineaEnt(e.target.value)}>
              <option value="">Línea: todas</option>
              {lineas.map((l) => <option key={l.id} value={l.nombre}>{l.nombre}</option>)}
            </select>
            <select value={cuartelEnt} onChange={(e) => setCuartelEnt(e.target.value)}>
              <option value="">Cuartel: todos</option>
              {cuarteles.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            <select value={estadoEnt} onChange={(e) => setEstadoEnt(e.target.value)}>
              <option value="">Estado: todos</option>
              {['nuevo', 'bueno', 'regular', 'danado', 'faltante'].map((s) => <option key={s} value={s}>{formatLabel(s)}</option>)}
            </select>
            {prendaEnt && (
              <span className="badge b-en_revision">
                Filtro: {prendaEnt.label}
                <button type="button" style={{ border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', marginLeft: 4 }} onClick={() => setPrendaEnt(null)}>×</button>
              </span>
            )}
            {(qEnt || lineaEnt || cuartelEnt || estadoEnt || prendaEnt) && (
              <button type="button" className="btn sm" onClick={() => { setQEnt(''); setLineaEnt(''); setCuartelEnt(''); setEstadoEnt(''); setPrendaEnt(null); }}>× Limpiar</button>
            )}
          </div>

          <div className="table-wrap">
            <table className="responsive">
              <thead>
                <tr>
                  <th>Personal</th>
                  <th>Cuartel</th>
                  <th>Prenda / EPP</th>
                  <th>Línea</th>
                  <th>Talla / Modelo</th>
                  <th style={{ textAlign: 'right' }}>Cant.</th>
                  <th>Entrega</th>
                  <th>Vence</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {entregas.map((v) => (
                  <tr key={v.id}>
                    <td data-label="Personal">
                      <Link to={`/personal/${v.personal_id}`} className="link-primary">{v.persona}</Link>
                      {v.rut && <div className="muted" style={{ fontSize: '0.75rem' }}>{v.rut}</div>}
                    </td>
                    <td data-label="Cuartel">{v.cuartel || '-'}</td>
                    <td data-label="Prenda">
                      <b>{v.prenda}</b>
                      {(isPrendaEpp(v.linea) ? v.marca : [v.marca, v.prenda_modelo].filter(Boolean).join(' · ')) && (
                        <div className="muted" style={{ fontSize: '0.75rem' }}>
                          {isPrendaEpp(v.linea) ? v.marca : [v.marca, v.prenda_modelo].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td data-label="Línea">{v.linea ? <span className="badge">{v.linea}</span> : '-'}</td>
                    <td data-label={isPrendaEpp(v.linea) ? 'Modelo' : 'Talla'}>
                      {isPrendaEpp(v.linea)
                        ? renderEppVar(v.linea, v.modelo || v.prenda_modelo)
                        : (v.talla || <span className="muted">Única</span>)}
                    </td>
                    <td data-label="Cant." style={{ textAlign: 'right' }}><b>{v.cantidad ?? 1}</b></td>
                    <td data-label="Entrega">{v.fecha_entrega || '-'}</td>
                    <td data-label="Vence">{v.fecha_vencimiento || <span className="muted">No aplica</span>}</td>
                    <td data-label="Estado"><Badge v={v.estado} /></td>
                  </tr>
                ))}
                {!entregas.length && <tr><td colSpan={9} className="empty-cell muted">Sin prendas entregadas al personal con los filtros actuales.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'cuadraturas' && (
        <div className="table-wrap">
          <table className="responsive">
            <thead>
              <tr>
                <th>Acta</th>
                <th>Fecha</th>
                <th>Responsable</th>
                <th style={{ textAlign: 'right' }}>Ítems</th>
                <th style={{ textAlign: 'right' }}>Esperado Bodega</th>
                <th style={{ textAlign: 'right' }}>Contado Bodega</th>
                <th style={{ textAlign: 'right' }}>En Personal</th>
                <th style={{ textAlign: 'center' }}>Diferencias</th>
                <th>Resultado</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cuadraturas.map((c) => (
                <tr key={c.id}>
                  <td data-label="Acta"><b>#{c.id}</b></td>
                  <td data-label="Fecha">{c.fecha}</td>
                  <td data-label="Responsable">{c.responsable || '-'}</td>
                  <td data-label="Ítems" style={{ textAlign: 'right' }}>{c.total_items}</td>
                  <td data-label="Esperado" style={{ textAlign: 'right' }}>{c.total_bodega_esperado}</td>
                  <td data-label="Contado" style={{ textAlign: 'right' }}><b>{c.total_bodega_contado}</b></td>
                  <td data-label="En Personal" style={{ textAlign: 'right' }}>{c.total_entregado_personal}</td>
                  <td data-label="Diferencias" style={{ textAlign: 'center' }}>{c.items_con_diferencia}</td>
                  <td data-label="Resultado"><Badge v={c.resultado} /></td>
                  <td className="actions-cell">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" className="btn sm" onClick={() => abrirDetalleCuadratura(c.id)}>Ver</button>
                      {can('reportes', 'leer') && (
                        <button type="button" className="btn sm" onClick={() => openPdf(`/cuadratura-epp/${c.id}`)}>PDF</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!cuadraturas.length && (
                <tr><td colSpan={10} className="empty-cell muted">Aún no se han realizado cuadraturas de Inventario EPP.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'movimientos' && (
        <>
          <div className="filters">
            <SearchInput placeholder="Buscar prenda, talla, persona o motivo…" value={qMov} onChange={setQMov} />
            <select value={tipoMov} onChange={(e) => setTipoMov(e.target.value)}>
              <option value="">Tipo: todos</option>
              <option value="ingreso">Ingreso</option>
              <option value="entrega">Entrega a Personal</option>
              <option value="devolucion">Devolución</option>
              <option value="ajuste">Ajuste / Cuadratura</option>
              <option value="baja">Baja</option>
            </select>
            {(qMov || tipoMov) && (
              <button type="button" className="btn sm" onClick={() => { setQMov(''); setTipoMov(''); }}>× Limpiar</button>
            )}
          </div>

          <div className="table-wrap">
            <table className="responsive">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Tipo</th>
                  <th>Prenda / EPP</th>
                  <th>Talla / Modelo</th>
                  <th style={{ textAlign: 'right' }}>Cant.</th>
                  <th>Stock Bodega</th>
                  <th>Personal</th>
                  <th>Responsable</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {movimientos.map((m) => (
                  <tr key={m.id}>
                    <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{m.fecha}</td>
                    <td data-label="Tipo"><Badge v={m.tipo} /></td>
                    <td data-label="Prenda"><b>{m.prenda}</b></td>
                    <td data-label={isPrendaEpp(m.linea) ? 'Modelo' : 'Talla'}>{renderEppVar(m.linea, m.talla)}</td>
                    <td data-label="Cant." style={{ textAlign: 'right', fontWeight: 700, color: m.cantidad >= 0 ? 'var(--verde)' : 'var(--danger)' }}>
                      {m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}
                    </td>
                    <td data-label="Stock Bodega">{m.stock_anterior} → <b>{m.stock_nuevo}</b></td>
                    <td data-label="Personal">
                      {m.personal_id
                        ? <Link to={`/personal/${m.personal_id}`} className="link-primary">{m.persona}</Link>
                        : <span className="muted">-</span>}
                    </td>
                    <td data-label="Responsable">{m.responsable || '-'}</td>
                    <td data-label="Motivo">{m.motivo || '-'}</td>
                  </tr>
                ))}
                {!movimientos.length && <tr><td colSpan={9} className="empty-cell muted">Sin movimientos registrados en el kardex EPP.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'catalogo' && can('prendas', 'leer') && (
        <Prendas embedded onCatalogChanged={reloadAll} />
      )}

      {editItem && (
        <EppItemModal
          initial={editItem}
          prendas={prendas}
          onSave={saveItem}
          onClose={() => setEditItem(null)}
        />
      )}

      {movItem && (
        <MovimientoEppModal
          item={movItem}
          personalOpts={personalOpts}
          onDone={reloadAll}
          onClose={() => setMovItem(null)}
        />
      )}

      {entregaModal && (
        <EmitirFichaEntregaModal
          initialPrendaId={entregaModal.prenda_id || ''}
          initialVariante={entregaModal.talla || ''}
          onClose={() => setEntregaModal(null)}
          onDone={reloadAll}
          onOpenSign={(fid) => setSignFichaId(fid)}
        />
      )}

      {signFichaId && (
        <FichaEntregaModal
          entregaId={signFichaId}
          onSigned={reloadAll}
          onClose={() => setSignFichaId(null)}
        />
      )}

      {cuadOpen && (
        <NuevaCuadraturaEppModal
          items={items}
          onDone={(r) => {
            reloadAll();
            setTab('cuadraturas');
            if (r?.id) abrirDetalleCuadratura(r.id);
          }}
          onClose={() => setCuadOpen(false)}
        />
      )}

      {verCuad && (
        <VerCuadraturaEppModal
          cuadratura={verCuad}
          canPdf={can('reportes', 'leer')}
          onClose={() => setVerCuad(null)}
        />
      )}
    </>
  );
}
