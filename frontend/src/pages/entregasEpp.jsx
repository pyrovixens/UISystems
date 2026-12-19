import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, fetchApiPdfBlob, downloadApiPdf, openApiPdf, notifyEntregasChanged, notifyRevisionesChanged } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Badge, Modal, SearchInput, SearchSelect, useModalClose, useOptions, useUi, formatLabel } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { isPrendaEpp } from './prendas.jsx';

const ESTADOS_ITEM = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'];
const nombrePersona = (r) => `${r.nombre || ''} ${r.apellido || ''}`.trim();
const normText = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const formatPrendaOpt = (p) => [p.nombre, [p.marca, p.modelo].filter(Boolean).join(' ')].filter(Boolean).join(' · ');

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

function ModalCancelBtn({ label = 'Cancelar' }) {
  const close = useModalClose();
  return <button type="button" className="btn" onClick={() => close?.()}>{label}</button>;
}

// ===================== Pad de Firma Digital (Canvas táctil + ratón) =====================
export function SignaturePad({ onChange }) {
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef(null);
  const [hasStroke, setHasStroke] = useState(false);

  const setupCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(280, Math.round(rect.width || 460));
    const h = Math.max(130, Math.round(rect.height || 150));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
  }, []);

  useEffect(() => {
    setupCanvas();
  }, [setupCanvas]);

  const getPoint = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture?.(e.pointerId);
    const pt = getPoint(e);
    drawingRef.current = true;
    lastPtRef.current = pt;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    setHasStroke(true);
  };

  const onPointerMove = (e) => {
    if (!drawingRef.current) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pt = getPoint(e);
    const prev = lastPtRef.current || pt;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
  };

  const endStroke = (e) => {
    if (!drawingRef.current) return;
    e.preventDefault();
    drawingRef.current = false;
    lastPtRef.current = null;
    if (canvasRef.current) {
      onChange?.(canvasRef.current.toDataURL('image/png'));
    }
  };

  const clear = () => {
    setupCanvas();
    setHasStroke(false);
    onChange?.('');
  };

  return (
    <div className="sig-pad-wrap">
      <div className="sig-pad-head">
        <span className="muted" style={{ fontSize: '0.78rem' }}>Dibuje su firma con mouse, panel táctil o dedo</span>
        <button type="button" className="btn sm" onClick={clear} disabled={!hasStroke}>Limpiar Firma</button>
      </div>
      <div className="sig-canvas-box">
        <canvas
          ref={canvasRef}
          className="sig-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
        />
        {!hasStroke && <div className="sig-placeholder" aria-hidden="true">Firme aquí</div>}
      </div>
    </div>
  );
}

// ===================== Modal Ver y Firmar Ficha de Entrega =====================
export function FichaEntregaModal({ entregaId, initialView = 'detalle', onSigned, onClose }) {
  const { user, can } = useAuth();
  const { toast } = useUi();
  const [ficha, setFicha] = useState(null);
  const [view, setView] = useState(initialView === 'pdf' ? 'pdf' : 'detalle');
  const [pdfUrl, setPdfUrl] = useState('');
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfErr, setPdfErr] = useState('');
  const [pdfRev, setPdfRev] = useState(0);
  const [err, setErr] = useState('');
  const [signErr, setSignErr] = useState('');
  const [firmaNombre, setFirmaNombre] = useState('');
  const [firmaRut, setFirmaRut] = useState('');
  const [firmaImg, setFirmaImg] = useState('');
  const [comentarioPersonal, setComentarioPersonal] = useState('');
  const [saving, setSaving] = useState(false);

  // Revisión de encargado (Supervisor / ADC / Admin)
  const [showDevForm, setShowDevForm] = useState(false);
  const [obsRevision, setObsRevision] = useState('');
  const [revSaving, setRevSaving] = useState(false);
  const [revErr, setRevErr] = useState('');

  const load = useCallback(() => {
    api(`/entregas-epp/${entregaId}`)
      .then((r) => {
        setFicha(r);
        setFirmaNombre((prev) => prev || r.firma_nombre || r.persona || '');
        setFirmaRut((prev) => prev || r.firma_rut || r.rut || '');
        setComentarioPersonal((prev) => prev || r.comentario_personal || '');
        setErr('');
      })
      .catch((e) => setErr(e.message));
  }, [entregaId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (view !== 'pdf') return;
    let alive = true;
    let revokeFn = null;
    setPdfLoading(true);
    setPdfErr('');
    fetchApiPdfBlob(`/entregas-epp/${entregaId}/pdf`, `ficha-entrega-epp-${entregaId}.pdf`)
      .then(({ url, revoke }) => {
        if (!alive) { revoke(); return; }
        revokeFn = revoke;
        setPdfUrl(url);
      })
      .catch((e) => { if (alive) setPdfErr(e.message); })
      .finally(() => { if (alive) setPdfLoading(false); });
    return () => {
      alive = false;
      revokeFn?.();
      setPdfUrl('');
    };
  }, [view, entregaId, pdfRev]);

  const submitFirma = async (e) => {
    e.preventDefault();
    if (firmaNombre.trim().length < 3) return setSignErr('Ingrese su nombre completo.');
    if (firmaRut.trim().length < 6) return setSignErr('Ingrese su RUT.');
    if (!firmaImg) return setSignErr('Dibuje su firma en el recuadro antes de confirmar.');

    const esReenvio = ficha?.estado === 'en_revision_firma';
    setSaving(true); setSignErr('');
    try {
      const updated = await api(`/entregas-epp/${entregaId}/firmar`, {
        method: 'POST',
        body: {
          firma_nombre: firmaNombre.trim(),
          firma_rut: firmaRut.trim(),
          firma_imagen: firmaImg,
          ...(esReenvio || comentarioPersonal.trim() ? { comentario_personal: comentarioPersonal.trim() } : {}),
        },
      });
      setFicha(updated);
      setFirmaImg('');
      setPdfRev((n) => n + 1);
      toast.success(
        esReenvio
          ? `Ficha de Entrega #${entregaId} corregida y reenviada a encargados`
          : `Ficha de Entrega #${entregaId} firmada conforme`,
      );
      notifyEntregasChanged();
      notifyRevisionesChanged();
      onSigned?.(updated);
    } catch (ex) {
      setSignErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  const enviarRevision = async (accion) => {
    if (accion === 'en_revision_firma' && obsRevision.trim().length < 3) {
      return setRevErr('Indique claramente la acción requerida para el personal.');
    }
    setRevSaving(true); setRevErr('');
    try {
      const updated = await api(`/entregas-epp/${entregaId}/revision`, {
        method: 'PUT',
        body: { accion, observacion_revision: obsRevision.trim() || undefined },
      });
      setFicha(updated);
      setShowDevForm(false);
      setObsRevision('');
      setPdfRev((n) => n + 1);
      toast.success(
        accion === 'en_revision_firma'
          ? `Ficha #${entregaId} devuelta a Revisión de Firma del personal`
          : `Ficha #${entregaId} validada conforme`,
      );
      notifyEntregasChanged();
      notifyRevisionesChanged();
      onSigned?.(updated);
    } catch (ex) {
      setRevErr(ex.message);
    } finally {
      setRevSaving(false);
    }
  };

  const esGestor = Boolean(user?.acceso_global && can('inventario_epp', 'modificar'));
  const esFirmadaOValidada = ficha && (ficha.estado === 'firmada' || ficha.estado === 'validada');
  const esEnRevision = ficha?.estado === 'en_revision_firma';

  return (
    <Modal
      title={ficha ? `Ficha de Entrega EPP N° ${ficha.id}` : `Ficha de Entrega EPP #${entregaId}`}
      large
      onClose={onClose}
      footer={(close) => (
        <>
          {ficha && (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => downloadApiPdf(`/entregas-epp/${ficha.id}/pdf`, `ficha-entrega-epp-${ficha.id}.pdf`)}
              >
                <Icon name="download" size={14} /> {esFirmadaOValidada ? 'Descargar PDF Firmado' : 'Descargar PDF'}
              </button>
              <button type="button" className="btn" onClick={() => openApiPdf(`/entregas-epp/${ficha.id}/pdf`)}>
                <Icon name="fileText" size={14} /> Abrir en Pestaña
              </button>
            </>
          )}
          <button type="button" className="btn primary" onClick={() => close()}>Cerrar</button>
        </>
      )}
    >
      {err && <div className="error">{err}</div>}
      {!ficha && !err && <p className="muted">Cargando ficha…</p>}
      {ficha && (
        <>
          <div className="tabs" style={{ marginBottom: 12 }}>
            <button type="button" className={`tab${view === 'detalle' ? ' active' : ''}`} onClick={() => setView('detalle')}>
              Detalle y Firma
            </button>
            <button type="button" className={`tab${view === 'pdf' ? ' active' : ''}`} onClick={() => setView('pdf')}>
              <Icon name="fileText" size={13} /> {esFirmadaOValidada ? 'Vista Previa PDF Firmado' : 'Vista Previa PDF'}
            </button>
          </div>

          {view === 'pdf' && (
            <div className="pdf-preview-wrap">
              {pdfLoading && <p className="muted" style={{ padding: 24, textAlign: 'center' }}>Generando documento PDF…</p>}
              {pdfErr && <div className="error">{pdfErr}</div>}
              {!pdfLoading && !pdfErr && pdfUrl && (
                <iframe
                  title={`PDF Ficha de Entrega EPP N° ${ficha.id}`}
                  src={pdfUrl}
                  className="pdf-preview-frame"
                />
              )}
            </div>
          )}

          {view === 'detalle' && (
            <>
              <div className="meta-grid" style={{ marginBottom: 12 }}>
                <div className="meta-item"><div className="k">Estado</div><div className="v"><Badge v={ficha.estado} /></div></div>
                <div className="meta-item"><div className="k">Fecha de Entrega</div><div className="v">{ficha.fecha_entrega}</div></div>
                <div className="meta-item"><div className="k">Personal Receptor</div><div className="v"><b>{ficha.persona}</b></div></div>
                <div className="meta-item"><div className="k">RUT</div><div className="v">{ficha.rut || '-'}</div></div>
                <div className="meta-item"><div className="k">Cuartel / Cargo</div><div className="v">{[ficha.cuartel, ficha.cargo].filter(Boolean).join(' · ') || '-'}</div></div>
                <div className="meta-item"><div className="k">Entregado Por</div><div className="v">{ficha.entregado_nombre || '-'}{ficha.entregado_rol ? ` (${ficha.entregado_rol})` : ''}</div></div>
              </div>

              {ficha.observaciones && (
                <div className="info-banner" style={{ marginBottom: 12, fontSize: '0.84rem' }}>
                  <b>Observaciones:</b> {ficha.observaciones}
                </div>
              )}

              {esEnRevision && ficha.observacion_revision && (
                <div className="sig-revision-alert" role="alert">
                  <div className="sig-revision-alert-head">
                    <Icon name="alert" size={16} />
                    <b>Acción Requerida — En Revisión de Firma</b>
                    {ficha.revisado_nombre && <span className="muted" style={{ fontSize: '0.78rem' }}>· Solicitado por {ficha.revisado_nombre}{ficha.fecha_revision ? ` (${ficha.fecha_revision})` : ''}</span>}
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: '0.86rem' }}>{ficha.observacion_revision}</p>
                </div>
              )}

              <div className="table-wrap" style={{ marginBottom: 14 }}>
                <table className="responsive">
                  <thead>
                    <tr>
                      <th>Prenda / EPP</th>
                      <th>Línea</th>
                      <th>Talla / Modelo</th>
                      <th style={{ textAlign: 'right' }}>Cant.</th>
                      <th>Vencimiento</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(ficha.items || []).map((it) => {
                      const esEpp = isPrendaEpp(it.linea);
                      return (
                        <tr key={it.id}>
                          <td data-label="Prenda">
                            <b>{it.prenda}</b>
                            {it.marca && <div className="muted" style={{ fontSize: '0.75rem' }}>{it.marca}</div>}
                          </td>
                          <td data-label="Línea">{it.linea ? <span className="badge">{it.linea}</span> : '-'}</td>
                          <td data-label={esEpp ? 'Modelo' : 'Talla'}>
                            {esEpp
                              ? (it.modelo ? <span><span className="muted" style={{ fontSize: '0.73rem' }}>Mod. </span>{it.modelo}</span> : <span className="muted">-</span>)
                              : (it.talla || <span className="muted">-</span>)}
                          </td>
                          <td data-label="Cant." style={{ textAlign: 'right' }}><b>{it.cantidad}</b></td>
                          <td data-label="Vencimiento">{it.fecha_vencimiento || <span className="muted">No aplica</span>}</td>
                          <td data-label="Estado"><Badge v={it.estado_item} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {esFirmadaOValidada ? (
                <div className="sig-verified-box">
                  <div className="sig-verified-head">
                    <Icon name="checkCircle" size={17} />
                    <b>{ficha.estado === 'validada' ? 'Documentación Firmada y Validada Conforme' : 'Recepción Firmada Conforme'}</b>
                  </div>
                  <div className="sig-verified-body">
                    {ficha.firma_imagen && (
                      <div className="sig-preview-frame">
                        <img src={ficha.firma_imagen} alt={`Firma de ${ficha.firma_nombre}`} />
                      </div>
                    )}
                    <div className="sig-verified-meta">
                      <div><span className="muted">Nombre:</span> <b>{ficha.firma_nombre}</b></div>
                      <div><span className="muted">RUT:</span> <b>{ficha.firma_rut}</b></div>
                      <div><span className="muted">Fecha y Hora:</span> {ficha.fecha_firma}</div>
                      {ficha.comentario_personal && (
                        <div><span className="muted">Comentario del Personal:</span> {ficha.comentario_personal}</div>
                      )}
                      {ficha.estado === 'validada' && ficha.revisado_nombre && (
                        <div><span className="muted">Validado Por:</span> <b>{ficha.revisado_nombre}</b>{ficha.fecha_revision ? ` (${ficha.fecha_revision})` : ''}</div>
                      )}
                    </div>
                  </div>
                </div>
              ) : ficha.puede_firmar ? (
                <form onSubmit={submitFirma} className="sig-form-box">
                  <h3 style={{ marginTop: 0, marginBottom: 6 }} className="heading-ico">
                    <Icon name="edit" size={16} /> {esEnRevision ? 'Corregir Firma y Reenviar a Encargados' : 'Firma de Recepción Conforme'}
                  </h3>
                  <p className="muted" style={{ fontSize: '0.8rem', marginTop: 0, marginBottom: 10 }}>
                    {esEnRevision
                      ? 'Realiza la corrección solicitada en tus datos o firma y vuelve a enviar la documentación a los encargados.'
                      : 'Declaro haber recibido conforme los elementos detallados en esta ficha, comprometiéndome a su correcto uso y cuidado.'}
                  </p>
                  {signErr && <div className="error">{signErr}</div>}
                  <div className="form-grid" style={{ marginBottom: 10 }}>
                    <div>
                      <label>Nombre Completo *</label>
                      <input
                        required
                        value={firmaNombre}
                        placeholder="Ej: Juan Pérez González"
                        onChange={(e) => setFirmaNombre(e.target.value)}
                      />
                    </div>
                    <div>
                      <label>RUT *</label>
                      <input
                        required
                        value={firmaRut}
                        placeholder="Ej: 12.345.678-9"
                        onChange={(e) => setFirmaRut(e.target.value)}
                      />
                    </div>
                    {esEnRevision && (
                      <div className="full">
                        <label>Comentario / Aclaración para los Encargados (Opcional)</label>
                        <input
                          value={comentarioPersonal}
                          placeholder="Ej: RUT corregido y firma repetida conforme…"
                          onChange={(e) => setComentarioPersonal(e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                  <SignaturePad onChange={setFirmaImg} />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                    <button className="btn primary" disabled={saving}>
                      {saving
                        ? 'Enviando…'
                        : (esEnRevision
                          ? <><Icon name="check" size={14} /> Corregir y Reenviar a Encargados</>
                          : <><Icon name="check" size={14} /> Confirmar y Firmar Recepción</>)}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="info-banner">Esta ficha se encuentra pendiente de firma por parte del personal receptor.</div>
              )}
            </>
          )}

          {ficha.estado === 'firmada' && esGestor && (
            <div className="sig-manager-box">
              <div className="sig-manager-head">
                <b>Revisión y Respaldo de Encargado (ADC / Supervisor / Admin)</b>
                <div className="actions">
                  <button
                    type="button"
                    className="btn sm"
                    disabled={revSaving}
                    onClick={() => { setShowDevForm((v) => !v); setRevErr(''); }}
                  >
                    <Icon name="alert" size={13} /> Devolver a Revisión de Firma
                  </button>
                  <button
                    type="button"
                    className="btn sm primary"
                    disabled={revSaving}
                    onClick={() => enviarRevision('validada')}
                  >
                    <Icon name="check" size={13} /> Validar Conforme
                  </button>
                </div>
              </div>
              {revErr && <div className="error" style={{ marginTop: 8 }}>{revErr}</div>}
              {showDevForm && (
                <div style={{ marginTop: 10 }}>
                  <label>Acción Requerida para el Personal *</label>
                  <textarea
                    value={obsRevision}
                    placeholder="Ej: Firma poco legible, corregir RUT o completar nombre y reenviar documentación…"
                    onChange={(e) => setObsRevision(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                    <button type="button" className="btn sm" onClick={() => setShowDevForm(false)}>Cancelar</button>
                    <button
                      type="button"
                      className="btn sm danger"
                      disabled={revSaving || obsRevision.trim().length < 3}
                      onClick={() => enviarRevision('en_revision_firma')}
                    >
                      {revSaving ? 'Enviando…' : 'Enviar a Revisión del Personal'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

// ===================== Modal Emitir Nueva Ficha de Entrega (Solo Admin / Supervisor / ADC) =====================
function createEmptyItem(prendas = [], initialPrendaId = '', initialVariante = '', fechaEntrega = todayIso()) {
  const pr = initialPrendaId ? prendas.find((p) => String(p.id) === String(initialPrendaId)) : null;
  const esEpp = isPrendaEpp(pr?.tipo);
  const hasVida = Boolean(pr?.vida_util_meses);
  return {
    key: Math.random().toString(36).slice(2),
    prenda_id: initialPrendaId ? String(initialPrendaId) : '',
    talla: !esEpp ? (initialVariante || '') : '',
    modelo: esEpp ? (initialVariante || pr?.modelo || '') : '',
    cantidad: '1',
    fecha_vencimiento: hasVida ? addMonthsIso(fechaEntrega, pr.vida_util_meses) : '',
    no_aplica: pr ? !hasVida : false,
    estado: 'nuevo',
  };
}

export function EmitirFichaEntregaModal({ initialPrendaId = '', initialVariante = '', onDone, onOpenSign, onClose }) {
  const { toast } = useUi();
  const [prendas, setPrendas] = useState([]);
  const [personal, setPersonal] = useState([]);
  const [cuarteles, setCuarteles] = useState([]);

  const [fechaEntrega, setFechaEntrega] = useState(todayIso);
  const [observaciones, setObservaciones] = useState('');
  const [rows, setRows] = useState(() => [createEmptyItem([], initialPrendaId, initialVariante, todayIso())]);

  const [qPers, setQPers] = useState('');
  const [cuartelId, setCuartelId] = useState('');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [emitidaUnica, setEmitidaUnica] = useState(null);

  useEffect(() => {
    api('/prendas').then((list) => {
      setPrendas(list);
      if (initialPrendaId) {
        setRows([createEmptyItem(list, initialPrendaId, initialVariante, todayIso())]);
      }
    }).catch(() => {});
    api('/personal').then(setPersonal).catch(() => {});
    api('/cuarteles').then(setCuarteles).catch(() => {});
  }, [initialPrendaId, initialVariante]);

  const prendaOpts = useMemo(
    () => prendas.map((p) => ({ value: String(p.id), label: `${formatPrendaOpt(p)}${p.tipo ? ` (${p.tipo})` : ''}` })),
    [prendas],
  );

  const visiblePersonal = useMemo(() => {
    const qn = normText(qPers);
    return personal.filter((p) => {
      if (!p.activo) return false;
      if (cuartelId && String(p.cuartel_id || '') !== String(cuartelId)) return false;
      if (qn && !normText(`${p.nombre || ''} ${p.apellido || ''} ${p.rut || ''} ${p.cargo || ''} ${p.cuartel || ''}`).includes(qn)) return false;
      return true;
    });
  }, [personal, qPers, cuartelId]);

  const togglePersona = (id) => {
    const nid = Number(id);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nid)) next.delete(nid); else next.add(nid);
      return next;
    });
  };

  const updateRow = (key, patch) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const onSelectRowPrenda = (key, val) => {
    const pr = prendas.find((p) => String(p.id) === String(val)) || null;
    const esEpp = isPrendaEpp(pr?.tipo);
    const hasVida = Boolean(pr?.vida_util_meses);
    updateRow(key, {
      prenda_id: val,
      talla: esEpp ? '' : '',
      modelo: esEpp ? (pr?.modelo || '') : '',
      no_aplica: pr ? !hasVida : false,
      fecha_vencimiento: hasVida ? addMonthsIso(fechaEntrega, pr.vida_util_meses) : '',
    });
  };

  const addRow = () => setRows((prev) => [...prev, createEmptyItem(prendas, '', '', fechaEntrega)]);
  const removeRow = (key) => setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.key !== key) : prev));

  const submit = async (e, closeModal) => {
    e.preventDefault();
    if (!selectedIds.size) return setErr('Seleccione al menos una persona destinataria.');
    const items = [];
    for (const r of rows) {
      if (!r.prenda_id) return setErr('Seleccione una prenda en todas las filas de entrega.');
      const cant = r.cantidad === '' ? NaN : Number(r.cantidad);
      if (!Number.isInteger(cant) || cant < 1) return setErr('Todas las cantidades deben ser enteros mayores o iguales a 1.');
      const pr = prendas.find((p) => String(p.id) === String(r.prenda_id));
      const esEpp = isPrendaEpp(pr?.tipo);
      items.push({
        prenda_id: Number(r.prenda_id),
        talla: esEpp ? null : (String(r.talla || '').trim() || null),
        modelo: esEpp ? (String(r.modelo || '').trim() || pr?.modelo || null) : null,
        cantidad: cant,
        fecha_vencimiento: r.no_aplica ? null : (r.fecha_vencimiento || null),
        estado: r.estado || 'nuevo',
      });
    }

    setSaving(true); setErr('');
    try {
      const res = await api('/entregas-epp', {
        method: 'POST',
        body: {
          personal_ids: [...selectedIds],
          fecha_entrega: fechaEntrega || todayIso(),
          observaciones: observaciones.trim() || undefined,
          items,
        },
      });
      toast.success(
        res.creadas === 1
          ? `Ficha de Entrega #${res.fichas[0].id} emitida correctamente`
          : `${res.creadas} Fichas de Entrega emitidas correctamente`,
      );
      notifyEntregasChanged();
      onDone?.(res);
      if (res.creadas === 1 && res.fichas?.[0]) {
        setEmitidaUnica(res.fichas[0]);
      } else {
        closeModal();
      }
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Emitir Ficha de Entrega EPP" large onClose={onClose}>
      {(closeModal) => (
        emitidaUnica ? (
          <div>
            <div className="sig-verified-box" style={{ marginBottom: 14 }}>
              <div className="sig-verified-head">
                <Icon name="checkCircle" size={18} />
                <b>Ficha de Entrega N° {emitidaUnica.id} emitida para {emitidaUnica.persona}</b>
              </div>
              <p className="muted" style={{ margin: '6px 0 0', fontSize: '0.84rem' }}>
                El stock en bodega y la ficha de vestimenta ya fueron actualizados. Puedes solicitar la firma presencial en este momento o dejarla pendiente para que el receptor la firme desde su cuenta.
              </p>
            </div>
            <div className="foot">
              <button type="button" className="btn" onClick={() => closeModal()}>Dejar Pendiente de Firma</button>
              <button
                type="button"
                className="btn primary"
                onClick={() => closeModal(() => { onClose?.(); onOpenSign?.(emitidaUnica.id); })}
              >
                <Icon name="edit" size={14} /> Firmar Ahora (Presencial)
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => submit(e, closeModal)}>
            {err && <div className="error">{err}</div>}
            <div className="info-banner" style={{ fontSize: '0.81rem', marginBottom: 10 }}>
              Se emitirá <b>una Ficha de Entrega firmable por cada persona seleccionada</b>, descontando automáticamente del stock en bodega EPP y registrando en la ficha de vestimenta del personal.
            </div>

            <div className="epp-emit-sec-head">
              <b>1. EPP / Prendas a Entregar ({rows.length})</b>
              <button type="button" className="btn sm" onClick={addRow}>+ Agregar Otro Ítem</button>
            </div>

            <div className="epp-emit-items">
              {rows.map((r, idx) => {
                const pr = prendas.find((p) => String(p.id) === String(r.prenda_id)) || null;
                const esEpp = isPrendaEpp(pr?.tipo);
                return (
                  <div key={r.key} className="epp-item-row">
                    <div className="epp-item-col-main">
                      <label>Prenda / EPP #{idx + 1} *</label>
                      <SearchSelect
                        options={prendaOpts}
                        value={r.prenda_id}
                        onChange={(v) => onSelectRowPrenda(r.key, v)}
                        placeholder="Buscar prenda o EPP…"
                        emptyLabel="— Seleccionar —"
                        required
                      />
                    </div>
                    <div>
                      <label>{esEpp ? 'Modelo' : 'Talla'}</label>
                      <input
                        value={esEpp ? r.modelo : r.talla}
                        placeholder={esEpp ? 'Ej: Gallet F1XF…' : 'Ej: L, 42…'}
                        onChange={(e) => updateRow(r.key, esEpp ? { modelo: e.target.value } : { talla: e.target.value })}
                      />
                    </div>
                    <div style={{ maxWidth: 84 }}>
                      <label>Cant.</label>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        value={r.cantidad}
                        onChange={(e) => updateRow(r.key, { cantidad: e.target.value })}
                      />
                    </div>
                    <div>
                      <div className="field-label-row">
                        <label>Vence</label>
                        <label className="field-na-chk">
                          <input
                            type="checkbox"
                            checked={r.no_aplica}
                            onChange={(e) => updateRow(r.key, {
                              no_aplica: e.target.checked,
                              fecha_vencimiento: e.target.checked ? '' : (pr?.vida_util_meses ? addMonthsIso(fechaEntrega, pr.vida_util_meses) : ''),
                            })}
                          />
                          <span>N/A</span>
                        </label>
                      </div>
                      {r.no_aplica ? (
                        <input type="text" value="No aplica" disabled className="input-na" />
                      ) : (
                        <input
                          type="date"
                          value={r.fecha_vencimiento}
                          onChange={(e) => updateRow(r.key, { fecha_vencimiento: e.target.value })}
                        />
                      )}
                    </div>
                    <div>
                      <label>Estado</label>
                      <select value={r.estado} onChange={(e) => updateRow(r.key, { estado: e.target.value })}>
                        {ESTADOS_ITEM.map((s) => <option key={s} value={s}>{formatLabel(s)}</option>)}
                      </select>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                      {rows.length > 1 && (
                        <button type="button" className="btn sm danger" title="Quitar fila" onClick={() => removeRow(r.key)}>×</button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="form-grid" style={{ marginTop: 10, marginBottom: 12 }}>
              <div>
                <label>Fecha de Entrega</label>
                <input type="date" value={fechaEntrega} onChange={(e) => setFechaEntrega(e.target.value)} />
              </div>
              <div>
                <label>Observaciones</label>
                <input
                  value={observaciones}
                  placeholder="Ej: Recambio anual, reposición por desgaste…"
                  onChange={(e) => setObservaciones(e.target.value)}
                />
              </div>
            </div>

            <div className="bulk-pers-box">
              <div className="bulk-pers-head">
                <div>
                  <b>2. Personal Receptor</b>{' '}
                  <span className="badge b-operativa">{selectedIds.size} seleccionado{selectedIds.size === 1 ? '' : 's'}</span>
                </div>
                {selectedIds.size > 0 && (
                  <button type="button" className="btn sm" onClick={() => setSelectedIds(new Set())}>Limpiar</button>
                )}
              </div>
              <div className="bulk-pers-filters">
                <SearchInput placeholder="Buscar personal por nombre, RUT o cargo…" value={qPers} onChange={setQPers} />
                {cuarteles.length > 1 && (
                  <select value={cuartelId} onChange={(e) => setCuartelId(e.target.value)}>
                    <option value="">Cuartel: todos</option>
                    {cuarteles.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                )}
              </div>
              <div className="bulk-pers-list" style={{ maxHeight: 190 }}>
                {visiblePersonal.map((p) => {
                  const checked = selectedIds.has(Number(p.id));
                  return (
                    <div key={p.id} className={`bulk-pers-row${checked ? ' selected' : ''}`}>
                      <label className="bulk-pers-pick">
                        <input type="checkbox" checked={checked} onChange={() => togglePersona(p.id)} />
                        <div className="bulk-pers-info">
                          <div className="bulk-pers-name">{nombrePersona(p)}</div>
                          <div className="bulk-pers-meta">{[p.rut, p.rango, p.cargo, p.cuartel].filter(Boolean).join(' · ') || 'Sin detalles'}</div>
                        </div>
                      </label>
                    </div>
                  );
                })}
                {!visiblePersonal.length && <div className="chk-empty muted">No se encontró personal activo.</div>}
              </div>
            </div>

            <div className="foot">
              <span className="chk-foot-stat">
                {selectedIds.size > 0
                  ? `Se emitirá ${selectedIds.size} ficha${selectedIds.size === 1 ? '' : 's'} de entrega (${rows.length} ítem${rows.length === 1 ? '' : 's'} c/u)`
                  : 'Seleccione al menos una persona'}
              </span>
              <ModalCancelBtn />
              <button className="btn primary" disabled={saving || !selectedIds.size}>
                {saving ? 'Emitiendo…' : <><Icon name="check" size={14} /> Emitir Ficha{selectedIds.size > 1 ? 's' : ''}</>}
              </button>
            </div>
          </form>
        )
      )}
    </Modal>
  );
}

// ===================== Panel Historial de Fichas de Entrega (embebido en Inventario EPP) =====================
export function HistorialEntregasEppPanel({ onChanged, onEmitir }) {
  const { can } = useAuth();
  const cuarteles = useOptions('cuarteles', (r) => r.nombre);
  const [rows, setRows] = useState([]);
  const [allCounts, setAllCounts] = useState({ total: 0, pend: 0, rev: 0, firm: 0, val: 0 });
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState('');
  const [cuartelId, setCuartelId] = useState('');
  const [openModal, setOpenModal] = useState(null); // { id, view }

  const load = useCallback(() => {
    const qs = new URLSearchParams(
      Object.entries({ q, estado, cuartel_id: cuartelId }).filter(([, v]) => v),
    ).toString();
    api(`/entregas-epp${qs ? `?${qs}` : ''}`).then(setRows).catch(() => {});
    api('/entregas-epp').then((all) => {
      setAllCounts({
        total: all.length,
        pend: all.filter((x) => x.estado === 'pendiente_firma').length,
        rev: all.filter((x) => x.estado === 'en_revision_firma').length,
        firm: all.filter((x) => x.estado === 'firmada').length,
        val: all.filter((x) => x.estado === 'validada').length,
      });
    }).catch(() => {});
  }, [q, estado, cuartelId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onEvt = () => load();
    window.addEventListener('postura:entregas-changed', onEvt);
    return () => window.removeEventListener('postura:entregas-changed', onEvt);
  }, [load]);

  return (
    <>
      <div className="grid stats-compact" style={{ marginBottom: 12 }}>
        <button type="button" className={`stat link${estado === '' ? ' active-filter' : ''}`} onClick={() => setEstado('')}>
          <div className="n">{allCounts.total}</div><div className="l">Total Fichas</div>
        </button>
        <button type="button" className={`stat link${estado === 'firmada' ? ' active-filter' : ''}`} onClick={() => setEstado('firmada')}>
          <div className="n" style={{ color: allCounts.firm ? 'var(--info)' : undefined }}>{allCounts.firm}</div><div className="l">Firmadas · Por Revisar</div>
        </button>
        <button type="button" className={`stat link${estado === 'validada' ? ' active-filter' : ''}`} onClick={() => setEstado('validada')}>
          <div className="n" style={{ color: 'var(--verde)' }}>{allCounts.val}</div><div className="l">Validadas · Respaldo</div>
        </button>
        <button type="button" className={`stat link${estado === 'pendiente_firma' ? ' active-filter' : ''}`} onClick={() => setEstado('pendiente_firma')}>
          <div className="n" style={{ color: allCounts.pend ? 'var(--ambar)' : undefined }}>{allCounts.pend}</div><div className="l">Pendientes Firma</div>
        </button>
        <button type="button" className={`stat link${estado === 'en_revision_firma' ? ' active-filter' : ''}`} onClick={() => setEstado('en_revision_firma')}>
          <div className="n" style={{ color: allCounts.rev ? 'var(--danger)' : undefined }}>{allCounts.rev}</div><div className="l">En Revisión Firma</div>
        </button>
      </div>

      <div className="filters">
        <SearchInput placeholder="Buscar folio, receptor, RUT o emisor…" value={q} onChange={setQ} />
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Estado: todos</option>
          <option value="pendiente_firma">Pendiente de Firma</option>
          <option value="en_revision_firma">En Revisión de Firma</option>
          <option value="firmada">Firmada (Por Revisar)</option>
          <option value="validada">Validada (Respaldo)</option>
        </select>
        {cuarteles.length > 1 && (
          <select value={cuartelId} onChange={(e) => setCuartelId(e.target.value)}>
            <option value="">Cuartel: todos</option>
            {cuarteles.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        )}
        {(q || estado || cuartelId) && (
          <button type="button" className="btn sm" onClick={() => { setQ(''); setEstado(''); setCuartelId(''); }}>× Limpiar</button>
        )}
        {can('inventario_epp', 'escribir') && onEmitir && (
          <div className="actions" style={{ marginLeft: 'auto' }}>
            <button type="button" className="btn primary" onClick={onEmitir}>+ Emitir Ficha de Entrega</button>
          </div>
        )}
      </div>

      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th>Folio</th>
              <th>Fecha</th>
              <th>Personal Receptor</th>
              <th>Cuartel</th>
              <th>EPP / Prendas</th>
              <th>Entregado Por</th>
              <th>Estado</th>
              <th>Firma / Respaldo</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Folio"><b>#{r.id}</b></td>
                <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{r.fecha_entrega}</td>
                <td data-label="Receptor">
                  <b>{r.persona}</b>
                  {r.rut && <div className="muted" style={{ fontSize: '0.75rem' }}>{r.rut}</div>}
                </td>
                <td data-label="Cuartel">{r.cuartel || '-'}</td>
                <td data-label="EPP / Prendas">
                  <div>{r.resumen_items || `${r.items_count} ítem(s)`}</div>
                  <div className="muted" style={{ fontSize: '0.74rem' }}>{r.unidades_count} unidad(es)</div>
                </td>
                <td data-label="Entregado Por">
                  {r.entregado_nombre || '-'}
                  {r.entregado_rol && <div className="muted" style={{ fontSize: '0.74rem' }}>{r.entregado_rol}</div>}
                </td>
                <td data-label="Estado"><Badge v={r.estado} /></td>
                <td data-label="Firma">
                  {(r.estado === 'firmada' || r.estado === 'validada') ? (
                    <div style={{ fontSize: '0.78rem' }}>
                      <b>{r.firma_nombre}</b>
                      <div className="muted">{r.firma_rut} · {r.fecha_firma}</div>
                    </div>
                  ) : r.estado === 'en_revision_firma' ? (
                    <div style={{ fontSize: '0.76rem', color: 'var(--danger)' }}>
                      <b>Acción solicitada:</b> {r.observacion_revision || 'Corregir firma'}
                    </div>
                  ) : <span className="muted">Sin firmar</span>}
                </td>
                <td className="actions-cell">
                  <div className="actions" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className={`btn sm${r.estado === 'firmada' || r.estado === 'pendiente_firma' || r.estado === 'en_revision_firma' ? ' primary' : ''}`}
                      onClick={() => setOpenModal({ id: r.id, view: 'detalle' })}
                    >
                      {r.estado === 'firmada' ? 'Revisar / Validar' : (r.estado === 'validada' ? 'Ver' : 'Ver / Firmar')}
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      title="Ver PDF firmado en pantalla"
                      onClick={() => setOpenModal({ id: r.id, view: 'pdf' })}
                    >
                      <Icon name="eye" size={13} /> Ver PDF
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      title="Descargar PDF para respaldo"
                      onClick={() => downloadApiPdf(`/entregas-epp/${r.id}/pdf`, `ficha-entrega-epp-${r.id}.pdf`)}
                    >
                      <Icon name="download" size={13} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={9} className="empty-cell muted">Sin fichas de entrega emitidas con los filtros actuales.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {openModal && (
        <FichaEntregaModal
          entregaId={openModal.id}
          initialView={openModal.view}
          onSigned={() => { load(); onChanged?.(); }}
          onClose={() => setOpenModal(null)}
        />
      )}
    </>
  );
}

// ===================== Pestaña Fichas de Entrega dentro de la Ficha del Personal =====================
export function FichasPersonalTab({ personalId }) {
  const [rows, setRows] = useState([]);
  const [openModal, setOpenModal] = useState(null);

  const load = useCallback(() => {
    if (!personalId) return;
    api(`/entregas-epp?personal_id=${personalId}`).then(setRows).catch(() => setRows([]));
  }, [personalId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onEvt = () => load();
    window.addEventListener('postura:entregas-changed', onEvt);
    return () => window.removeEventListener('postura:entregas-changed', onEvt);
  }, [load]);

  return (
    <>
      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th>Folio</th>
              <th>Fecha</th>
              <th>EPP / Prendas</th>
              <th>Entregado Por</th>
              <th>Estado</th>
              <th>Firma / Respaldo</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Folio"><b>#{r.id}</b></td>
                <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{r.fecha_entrega}</td>
                <td data-label="EPP / Prendas">
                  <div><b>{r.resumen_items || `${r.items_count} ítem(s)`}</b></div>
                  <div className="muted" style={{ fontSize: '0.75rem' }}>{r.unidades_count} unidad(es)</div>
                </td>
                <td data-label="Entregado Por">{r.entregado_nombre || '-'}</td>
                <td data-label="Estado"><Badge v={r.estado} /></td>
                <td data-label="Firma">
                  {(r.estado === 'firmada' || r.estado === 'validada') ? (
                    <div style={{ fontSize: '0.78rem' }}>
                      <b>{r.firma_nombre}</b>
                      <div className="muted">{r.firma_rut} · {r.fecha_firma}</div>
                    </div>
                  ) : <span className="muted">Sin firmar</span>}
                </td>
                <td className="actions-cell">
                  <div className="actions" style={{ justifyContent: 'flex-end' }}>
                    <button type="button" className="btn sm" onClick={() => setOpenModal({ id: r.id, view: 'detalle' })}>
                      {r.estado === 'firmada' ? 'Revisar / Validar' : 'Ver'}
                    </button>
                    <button type="button" className="btn sm" onClick={() => setOpenModal({ id: r.id, view: 'pdf' })}>
                      <Icon name="eye" size={13} /> Ver PDF
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      title="Descargar PDF para respaldo"
                      onClick={() => downloadApiPdf(`/entregas-epp/${r.id}/pdf`, `ficha-entrega-epp-${r.id}.pdf`)}
                    >
                      <Icon name="download" size={13} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="empty-cell muted">Sin fichas de entrega EPP registradas para esta persona.</td></tr>}
          </tbody>
        </table>
      </div>
      {openModal && (
        <FichaEntregaModal
          entregaId={openModal.id}
          initialView={openModal.view}
          onSigned={load}
          onClose={() => setOpenModal(null)}
        />
      )}
    </>
  );
}

// ===================== Página "Mis Fichas de Entrega" (Vista personal exclusiva de cada usuario) =====================
export function MisEntregasEpp() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [estado, setEstado] = useState('');
  const [openModal, setOpenModal] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    const qs = new URLSearchParams({ solo_mias: '1', ...(estado ? { estado } : {}) }).toString();
    api(`/entregas-epp?${qs}`)
      .then(setRows)
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  }, [estado]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onEvt = () => load();
    window.addEventListener('postura:entregas-changed', onEvt);
    return () => window.removeEventListener('postura:entregas-changed', onEvt);
  }, [load]);

  const pendientes = rows.filter((r) => r.estado === 'pendiente_firma' || r.estado === 'en_revision_firma').length;
  const enRev = rows.filter((r) => r.estado === 'en_revision_firma').length;
  const firmadas = rows.filter((r) => r.estado === 'firmada' || r.estado === 'validada').length;

  return (
    <>
      <div className="page-head">
        <h1><Icon name="fileText" size={22} /> Mis Fichas de Entrega EPP</h1>
      </div>

      {!user?.personal_id && (
        <div className="info-banner" style={{ marginBottom: 14 }}>
          Tu cuenta de usuario aún no está vinculada a un registro de <b>Personal</b>. Solicita a un Administrador o Supervisor asociar tu usuario para visualizar y firmar tus fichas de entrega.
        </div>
      )}

      <div className="grid stats-compact" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="n">{rows.length}</div><div className="l">Total Fichas</div></div>
        <div className="stat"><div className="n" style={{ color: pendientes ? 'var(--ambar)' : 'var(--verde)' }}>{pendientes}</div><div className="l">Requieren Acción</div></div>
        {enRev > 0 && <div className="stat"><div className="n" style={{ color: 'var(--danger)' }}>{enRev}</div><div className="l">En Revisión de Firma</div></div>}
        <div className="stat"><div className="n" style={{ color: 'var(--verde)' }}>{firmadas}</div><div className="l">Firmadas / Validadas</div></div>
      </div>

      <div className="filters">
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Estado: todas</option>
          <option value="en_revision_firma">En Revisión de Firma</option>
          <option value="pendiente_firma">Pendientes de Firma</option>
          <option value="firmada">Firmadas</option>
          <option value="validada">Validadas</option>
        </select>
        {estado && <button type="button" className="btn sm" onClick={() => setEstado('')}>× Limpiar</button>}
      </div>

      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th>Folio</th>
              <th>Fecha</th>
              <th>EPP / Prendas Recibidas</th>
              <th>Entregado Por</th>
              <th>Estado</th>
              <th>Fecha Firma / Acción</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Folio"><b>#{r.id}</b></td>
                <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{r.fecha_entrega}</td>
                <td data-label="EPP / Prendas">
                  <div><b>{r.resumen_items || `${r.items_count} ítem(s)`}</b></div>
                  <div className="muted" style={{ fontSize: '0.75rem' }}>{r.unidades_count} unidad(es)</div>
                </td>
                <td data-label="Entregado Por">
                  {r.entregado_nombre || '-'}
                  {r.entregado_rol && <div className="muted" style={{ fontSize: '0.74rem' }}>{r.entregado_rol}</div>}
                </td>
                <td data-label="Estado"><Badge v={r.estado} /></td>
                <td data-label="Fecha Firma / Acción">
                  {r.estado === 'en_revision_firma' ? (
                    <div style={{ fontSize: '0.78rem', color: 'var(--danger)' }}>
                      <b>Acción requerida:</b> {r.observacion_revision || 'Corregir y reenviar firma'}
                    </div>
                  ) : (r.fecha_firma || <span className="muted">Pendiente</span>)}
                </td>
                <td className="actions-cell">
                  <div className="actions" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className={`btn sm${r.estado === 'pendiente_firma' || r.estado === 'en_revision_firma' ? ' primary' : ''}`}
                      onClick={() => setOpenModal({ id: r.id, view: 'detalle' })}
                    >
                      {r.estado === 'en_revision_firma'
                        ? <><Icon name="edit" size={13} /> Corregir y Reenviar</>
                        : (r.estado === 'pendiente_firma'
                          ? <><Icon name="edit" size={13} /> Firmar Ficha</>
                          : 'Ver Detalle')}
                    </button>
                    <button type="button" className="btn sm" onClick={() => setOpenModal({ id: r.id, view: 'pdf' })}>
                      <Icon name="eye" size={13} /> Ver PDF
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      title="Descargar PDF"
                      onClick={() => downloadApiPdf(`/entregas-epp/${r.id}/pdf`, `ficha-entrega-epp-${r.id}.pdf`)}
                    >
                      <Icon name="download" size={13} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!loading && !rows.length && (
              <tr><td colSpan={7} className="empty-cell muted">No tienes fichas de entrega registradas.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {openModal && (
        <FichaEntregaModal
          entregaId={openModal.id}
          initialView={openModal.view}
          onSigned={load}
          onClose={() => setOpenModal(null)}
        />
      )}
    </>
  );
}

// ===================== Helpers de Rango de Fechas =====================
const isoOffsetDays = (days) => {
  const d = new Date(Date.now() + days * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const startOfYearIso = () => `${new Date().getFullYear()}-01-01`;

// ===================== Modal Detalle de Historial de Entregas por Persona =====================
export function DetalleHistorialPersonalModal({
  personalId,
  personaNombre = '',
  initialDesde = '',
  initialHasta = '',
  onChanged,
  onClose,
}) {
  const [data, setData] = useState(null);
  const [lineas, setLineas] = useState([]);
  const [tab, setTab] = useState('cronologia'); // cronologia | acumulado
  const [desde, setDesde] = useState(initialDesde || '');
  const [hasta, setHasta] = useState(initialHasta || '');
  const [linea, setLinea] = useState('');
  const [estado, setEstado] = useState('');
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [openFicha, setOpenFicha] = useState(null); // { id, view }

  useEffect(() => {
    api('/prendas/tipos', { silent: true }).then((r) => setLineas(r.lineas || [])).catch(() => {});
  }, []);

  const buildQs = useCallback(() => {
    return new URLSearchParams(
      Object.entries({ desde, hasta, linea, estado, q }).filter(([, v]) => v),
    ).toString();
  }, [desde, hasta, linea, estado, q]);

  const load = useCallback(() => {
    const qs = buildQs();
    api(`/entregas-epp/historial-personal/${personalId}${qs ? `?${qs}` : ''}`)
      .then((res) => { setData(res); setErr(''); })
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [personalId, buildQs]);

  useEffect(() => {
    const t = setTimeout(load, q ? 180 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  useEffect(() => {
    const onEvt = () => load();
    window.addEventListener('postura:entregas-changed', onEvt);
    return () => window.removeEventListener('postura:entregas-changed', onEvt);
  }, [load]);

  const p = data?.persona;
  const t = data?.totales;
  const pdfPath = `/entregas-epp/historial-personal/${personalId}/pdf${buildQs() ? `?${buildQs()}` : ''}`;

  const setRango = (tipoRango) => {
    if (tipoRango === 'todo') { setDesde(''); setHasta(''); }
    else if (tipoRango === '30d') { setDesde(isoOffsetDays(-30)); setHasta(todayIso()); }
    else if (tipoRango === '6m') { setDesde(isoOffsetDays(-180)); setHasta(todayIso()); }
    else if (tipoRango === 'anio') { setDesde(startOfYearIso()); setHasta(todayIso()); }
  };

  return (
    <>
      <Modal
        title={`Historial de Entregas · ${p?.nombre_completo || personaNombre || 'Personal'}`}
        large
        onClose={onClose}
        footer={(close) => (
          <>
            <button
              type="button"
              className="btn"
              onClick={() => openApiPdf(pdfPath, `historial-entregas-${personalId}.pdf`)}
            >
              <Icon name="fileText" size={14} /> Ver PDF Historial
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => downloadApiPdf(pdfPath, `historial-entregas-${personalId}.pdf`)}
            >
              <Icon name="download" size={14} /> Descargar PDF
            </button>
            <button type="button" className="btn primary" onClick={() => close()}>Cerrar</button>
          </>
        )}
      >
        {err && <div className="error">{err}</div>}
        {loading && !data && <p className="muted">Cargando historial de entregas…</p>}

        {data && p && t && (
          <>
            <div className="card" style={{ marginBottom: 12, padding: '10px 14px' }}>
              <div className="meta-grid">
                <div className="meta-item"><div className="k">Personal</div><div className="v"><b>{p.nombre_completo}</b></div></div>
                <div className="meta-item"><div className="k">RUT</div><div className="v">{p.rut || '-'}</div></div>
                <div className="meta-item"><div className="k">Rango / Cargo</div><div className="v">{[p.rango, p.cargo].filter(Boolean).join(' · ') || '-'}</div></div>
                <div className="meta-item"><div className="k">Cuartel</div><div className="v">{p.cuartel || '-'}</div></div>
              </div>
            </div>

            <div className="grid stats-compact" style={{ marginBottom: 12 }}>
              <div className="stat"><div className="n">{t.total_unidades}</div><div className="l">Unidades Entregadas</div></div>
              <div className="stat"><div className="n">{t.total_fichas}</div><div className="l">Fichas Emitidas</div></div>
              <div className="stat"><div className="n" style={{ color: 'var(--verde)' }}>{t.validadas}</div><div className="l">Validadas</div></div>
              <div className="stat"><div className="n" style={{ color: t.firmadas_por_revisar ? 'var(--info)' : undefined }}>{t.firmadas_por_revisar}</div><div className="l">Firmadas · Por Revisar</div></div>
              <div className="stat"><div className="n" style={{ color: (t.pendientes_firma + t.en_revision_firma) ? 'var(--ambar)' : undefined }}>{t.pendientes_firma + t.en_revision_firma}</div><div className="l">Pend. / En Revisión</div></div>
            </div>

            <div className="quick-strip" style={{ marginBottom: 10 }}>
              <button type="button" className={`quick-chip${!desde && !hasta ? ' active' : ''}`} onClick={() => setRango('todo')}>Todo el tiempo</button>
              <button type="button" className={`quick-chip${desde === startOfYearIso() ? ' active' : ''}`} onClick={() => setRango('anio')}>Este año</button>
              <button type="button" className={`quick-chip${desde === isoOffsetDays(-180) ? ' active' : ''}`} onClick={() => setRango('6m')}>Últimos 6 meses</button>
              <button type="button" className={`quick-chip${desde === isoOffsetDays(-30) ? ' active' : ''}`} onClick={() => setRango('30d')}>Últimos 30 días</button>
            </div>

            <div className="filters" style={{ marginBottom: 10 }}>
              <SearchInput placeholder="Buscar prenda, modelo, folio o revisor…" value={q} onChange={setQ} />
              <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} title="Desde" aria-label="Desde" />
              <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} title="Hasta" aria-label="Hasta" />
              {lineas.length > 0 && (
                <select value={linea} onChange={(e) => setLinea(e.target.value)}>
                  <option value="">Línea: todas</option>
                  {lineas.map((l) => <option key={l.id} value={l.nombre}>{l.nombre}</option>)}
                </select>
              )}
              <select value={estado} onChange={(e) => setEstado(e.target.value)}>
                <option value="">Estado: todos</option>
                <option value="firmada">Firmada (Por Revisar)</option>
                <option value="validada">Validada</option>
                <option value="pendiente_firma">Pendiente de Firma</option>
                <option value="en_revision_firma">En Revisión de Firma</option>
                <option value="registro_historico">Registro Histórico</option>
              </select>
              {(desde || hasta || linea || estado || q) && (
                <button type="button" className="btn sm" onClick={() => { setDesde(''); setHasta(''); setLinea(''); setEstado(''); setQ(''); }}>× Limpiar</button>
              )}
            </div>

            <div className="tabs" style={{ marginBottom: 10 }}>
              <button type="button" className={`tab${tab === 'cronologia' ? ' active' : ''}`} onClick={() => setTab('cronologia')}>
                Línea de Tiempo ({data.cronologia.length})
              </button>
              <button type="button" className={`tab${tab === 'acumulado' ? ' active' : ''}`} onClick={() => setTab('acumulado')}>
                Acumulado por Prenda / EPP ({data.resumen_por_prenda.length})
              </button>
            </div>

            {tab === 'cronologia' && (
              <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
                <table className="responsive">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Folio</th>
                      <th>Prenda / EPP</th>
                      <th>Mod. / Talla</th>
                      <th>Cant.</th>
                      <th>Entregado Por</th>
                      <th>Estado / Revisión</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.cronologia.map((ev) => {
                      const esEpp = isPrendaEpp(ev.linea);
                      return (
                        <tr key={ev.key}>
                          <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{ev.fecha_entrega || '-'}</td>
                          <td data-label="Folio">
                            {ev.entrega_id ? <b>#{ev.entrega_id}</b> : <span className="muted">Hist.</span>}
                          </td>
                          <td data-label="Prenda / EPP">
                            <b>{ev.prenda}</b>
                            <div className="muted" style={{ fontSize: '0.74rem' }}>
                              {[ev.linea, ev.marca, ev.fecha_vencimiento ? `Vence ${ev.fecha_vencimiento}` : null].filter(Boolean).join(' · ') || '-'}
                            </div>
                          </td>
                          <td data-label="Mod. / Talla">{esEpp ? (ev.modelo || '-') : (ev.talla || '-')}</td>
                          <td data-label="Cant."><b>{ev.cantidad}</b></td>
                          <td data-label="Entregado Por">
                            {ev.entregado_nombre || <span className="muted">-</span>}
                            {ev.entregado_rol && <div className="muted" style={{ fontSize: '0.73rem' }}>{ev.entregado_rol}</div>}
                          </td>
                          <td data-label="Estado / Revisión">
                            <Badge v={ev.estado_entrega} />
                            {ev.revisado_nombre && (
                              <div className="muted" style={{ fontSize: '0.73rem', marginTop: 2 }}>
                                Rev: {ev.revisado_nombre}{ev.fecha_revision ? ` (${ev.fecha_revision.slice(0, 10)})` : ''}
                              </div>
                            )}
                            {ev.observacion_revision && (
                              <div style={{ fontSize: '0.73rem', color: 'var(--danger)', marginTop: 2 }}>
                                Obs: {ev.observacion_revision}
                              </div>
                            )}
                          </td>
                          <td className="actions-cell">
                            {ev.entrega_id && (
                              <div className="actions" style={{ justifyContent: 'flex-end' }}>
                                <button
                                  type="button"
                                  className="btn sm"
                                  onClick={() => setOpenFicha({ id: ev.entrega_id, view: 'detalle' })}
                                >
                                  {ev.estado_entrega === 'firmada' ? 'Revisar' : 'Ficha'}
                                </button>
                                <button
                                  type="button"
                                  className="btn sm"
                                  title="Ver PDF firmado"
                                  onClick={() => setOpenFicha({ id: ev.entrega_id, view: 'pdf' })}
                                >
                                  <Icon name="eye" size={13} />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {!data.cronologia.length && (
                      <tr><td colSpan={8} className="empty-cell muted">No se registran entregas para los filtros seleccionados.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'acumulado' && (
              <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
                <table className="responsive">
                  <thead>
                    <tr>
                      <th>Prenda / EPP</th>
                      <th>Línea</th>
                      <th>Modelo / Talla</th>
                      <th>Entregas</th>
                      <th>Total Unidades</th>
                      <th>Primera Entrega</th>
                      <th>Última Entrega</th>
                      <th>Último Venc.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.resumen_por_prenda.map((it) => (
                      <tr key={`${it.prenda}-${it.linea}-${it.detalle}`}>
                        <td data-label="Prenda / EPP">
                          <b>{it.prenda}</b>
                          {it.marca && <div className="muted" style={{ fontSize: '0.74rem' }}>{it.marca}</div>}
                        </td>
                        <td data-label="Línea">{it.linea || '-'}</td>
                        <td data-label="Modelo / Talla">{it.detalle || '-'}</td>
                        <td data-label="Entregas">{it.entregas_count}</td>
                        <td data-label="Total Unidades"><b>{it.unidades_total}</b></td>
                        <td data-label="Primera">{it.primera_entrega || '-'}</td>
                        <td data-label="Última"><b>{it.ultima_entrega || '-'}</b></td>
                        <td data-label="Último Venc.">{it.ultimo_vencimiento || <span className="muted">No aplica</span>}</td>
                      </tr>
                    ))}
                    {!data.resumen_por_prenda.length && (
                      <tr><td colSpan={8} className="empty-cell muted">Sin prendas entregadas en el período consultado.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Modal>

      {openFicha && (
        <FichaEntregaModal
          entregaId={openFicha.id}
          initialView={openFicha.view}
          onSigned={() => { load(); onChanged?.(); }}
          onClose={() => setOpenFicha(null)}
        />
      )}
    </>
  );
}

// ===================== Panel Historial de Revisión de Entregas por Personal =====================
export function HistorialRevisionPersonalPanel({ onChanged }) {
  const cuarteles = useOptions('cuarteles', (r) => r.nombre);
  const [lineas, setLineas] = useState([]);
  const [data, setData] = useState({ resumen: null, personas: [] });
  const [q, setQ] = useState('');
  const [cuartelId, setCuartelId] = useState('');
  const [linea, setLinea] = useState('');
  const [estado, setEstado] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [selPersona, setSelPersona] = useState(null); // { id, nombre }

  useEffect(() => {
    api('/prendas/tipos', { silent: true }).then((r) => setLineas(r.lineas || [])).catch(() => {});
  }, []);

  const buildQs = useCallback(() => {
    return new URLSearchParams(
      Object.entries({ q, cuartel_id: cuartelId, linea, estado, desde, hasta }).filter(([, v]) => v),
    ).toString();
  }, [q, cuartelId, linea, estado, desde, hasta]);

  const load = useCallback(() => {
    const qs = buildQs();
    api(`/entregas-epp/historial-personal${qs ? `?${qs}` : ''}`)
      .then((res) => { setData(res); setErr(''); })
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [buildQs]);

  useEffect(() => {
    const t = setTimeout(load, q ? 180 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  useEffect(() => {
    const onEvt = () => load();
    window.addEventListener('postura:entregas-changed', onEvt);
    return () => window.removeEventListener('postura:entregas-changed', onEvt);
  }, [load]);

  const setRango = (tipoRango) => {
    if (tipoRango === 'todo') { setDesde(''); setHasta(''); }
    else if (tipoRango === '30d') { setDesde(isoOffsetDays(-30)); setHasta(todayIso()); }
    else if (tipoRango === '6m') { setDesde(isoOffsetDays(-180)); setHasta(todayIso()); }
    else if (tipoRango === 'anio') { setDesde(startOfYearIso()); setHasta(todayIso()); }
  };

  const r = data.resumen;
  const personas = data.personas || [];
  const hasFilters = !!(q || cuartelId || linea || estado || desde || hasta);

  return (
    <>
      <div className="info-banner" style={{ marginBottom: 12 }}>
        Consulta consolidada por integrante del personal para auditar <b>qué prendas y EPP se han entregado durante el tiempo</b>, cuántas unidades acumula cada persona y el estado de firma y revisión de sus respaldos.
      </div>

      {err && <div className="error">{err}</div>}

      {r && (
        <div className="grid stats-compact" style={{ marginBottom: 12 }}>
          <div className="stat"><div className="n">{r.total_personal}</div><div className="l">Personal con Entregas</div></div>
          <div className="stat"><div className="n">{r.total_unidades_entregadas}</div><div className="l">Unidades Entregadas</div></div>
          <div className="stat"><div className="n">{r.total_fichas}</div><div className="l">Fichas Emitidas</div></div>
          <div className="stat"><div className="n" style={{ color: r.firmadas_por_revisar ? 'var(--info)' : undefined }}>{r.firmadas_por_revisar}</div><div className="l">Firmadas · Por Revisar</div></div>
          <div className="stat"><div className="n" style={{ color: 'var(--verde)' }}>{r.validadas}</div><div className="l">Validadas</div></div>
        </div>
      )}

      <div className="quick-strip" style={{ marginBottom: 10 }}>
        <button type="button" className={`quick-chip${!desde && !hasta ? ' active' : ''}`} onClick={() => setRango('todo')}>Todo el tiempo</button>
        <button type="button" className={`quick-chip${desde === startOfYearIso() ? ' active' : ''}`} onClick={() => setRango('anio')}>Este año</button>
        <button type="button" className={`quick-chip${desde === isoOffsetDays(-180) ? ' active' : ''}`} onClick={() => setRango('6m')}>Últimos 6 meses</button>
        <button type="button" className={`quick-chip${desde === isoOffsetDays(-30) ? ' active' : ''}`} onClick={() => setRango('30d')}>Últimos 30 días</button>
      </div>

      <div className="filters">
        <SearchInput placeholder="Buscar personal, RUT, cargo o prenda entregada…" value={q} onChange={setQ} />
        <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} title="Desde fecha" aria-label="Desde fecha" />
        <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} title="Hasta fecha" aria-label="Hasta fecha" />
        {cuarteles.length > 1 && (
          <select value={cuartelId} onChange={(e) => setCuartelId(e.target.value)}>
            <option value="">Cuartel: todos</option>
            {cuarteles.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        )}
        {lineas.length > 0 && (
          <select value={linea} onChange={(e) => setLinea(e.target.value)}>
            <option value="">Línea: todas</option>
            {lineas.map((l) => <option key={l.id} value={l.nombre}>{l.nombre}</option>)}
          </select>
        )}
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Estado revisión: todos</option>
          <option value="firmada">Firmada (Por Revisar)</option>
          <option value="validada">Validada</option>
          <option value="pendiente_firma">Pendiente de Firma</option>
          <option value="en_revision_firma">En Revisión de Firma</option>
        </select>
        {hasFilters && (
          <button type="button" className="btn sm" onClick={() => { setQ(''); setCuartelId(''); setLinea(''); setEstado(''); setDesde(''); setHasta(''); }}>
            × Limpiar
          </button>
        )}
      </div>

      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th>Personal</th>
              <th>Cuartel</th>
              <th>Período de Entregas</th>
              <th>Qué se Ha Entregado (Acumulado)</th>
              <th>Estado de Revisión</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {personas.map((p) => {
              const pdfQs = new URLSearchParams(Object.entries({ desde, hasta, linea, estado }).filter(([, v]) => v)).toString();
              const pdfPath = `/entregas-epp/historial-personal/${p.personal_id}/pdf${pdfQs ? `?${pdfQs}` : ''}`;
              return (
                <tr key={p.personal_id}>
                  <td data-label="Personal">
                    <b>{p.persona}</b>
                    <div className="muted" style={{ fontSize: '0.75rem' }}>
                      {[p.rut, p.rango, p.cargo].filter(Boolean).join(' · ') || '-'}
                    </div>
                  </td>
                  <td data-label="Cuartel">{p.cuartel || '-'}</td>
                  <td data-label="Período" style={{ whiteSpace: 'nowrap' }}>
                    {p.ultima_entrega ? (
                      <>
                        <div><b>Última:</b> {p.ultima_entrega}</div>
                        {p.primera_entrega && p.primera_entrega !== p.ultima_entrega && (
                          <div className="muted" style={{ fontSize: '0.74rem' }}>Desde: {p.primera_entrega}</div>
                        )}
                      </>
                    ) : <span className="muted">-</span>}
                  </td>
                  <td data-label="Entregado">
                    <div>{p.prendas_resumen || '-'}</div>
                    <div className="muted" style={{ fontSize: '0.74rem' }}>
                      <b>{p.total_unidades}</b> unidad(es) en {p.total_registros} registro(s) · {p.total_fichas} ficha(s)
                    </div>
                  </td>
                  <td data-label="Revisión">
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {p.validadas > 0 && <span className="badge b-validada">{p.validadas} validada{p.validadas === 1 ? '' : 's'}</span>}
                      {p.firmadas_por_revisar > 0 && <span className="badge b-firmada">{p.firmadas_por_revisar} por revisar</span>}
                      {p.en_revision_firma > 0 && <span className="badge b-en_revision_firma">{p.en_revision_firma} en revisión</span>}
                      {p.pendientes_firma > 0 && <span className="badge b-pendiente_firma">{p.pendientes_firma} pend. firma</span>}
                      {p.total_fichas === 0 && <span className="badge">Registro histórico</span>}
                    </div>
                  </td>
                  <td className="actions-cell">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="btn sm primary"
                        onClick={() => setSelPersona({ id: p.personal_id, nombre: p.persona })}
                      >
                        <Icon name="clock" size={13} /> Ver Historial
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        title="Descargar PDF del historial completo"
                        onClick={() => downloadApiPdf(pdfPath, `historial-entregas-${p.personal_id}.pdf`)}
                      >
                        <Icon name="download" size={13} /> PDF
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {!loading && !personas.length && (
              <tr><td colSpan={6} className="empty-cell muted">No hay entregas registradas para los filtros seleccionados.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {selPersona && (
        <DetalleHistorialPersonalModal
          personalId={selPersona.id}
          personaNombre={selPersona.nombre}
          initialDesde={desde}
          initialHasta={hasta}
          onChanged={() => { load(); onChanged?.(); }}
          onClose={() => setSelPersona(null)}
        />
      )}
    </>
  );
}
