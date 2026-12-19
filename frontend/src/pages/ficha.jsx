import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, openPdf, downloadExcel, notifyRevisionesChanged } from '../api.js';
import { Badge, useUi, formatLabel } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { NuevaFallaModal, GestionarFallaModal, NuevoChequeoModal, VerChequeoModal } from '../components/modals.jsx';
import { ExcelImportModal } from '../components/excelModal.jsx';
import { AsignarCodigoModal, InlineComboCell } from './inventario.jsx';
import { useCategoriasInventario } from '../components/categorias.jsx';
import { useAuth } from '../auth.jsx';

const ESTADOS_ITEM_OPTS = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'].map((e) => ({ value: e, label: formatLabel(e) }));

export function UnidadFicha() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const { can } = useAuth();
  const { toast } = useUi();
  const { labelOf: catLabel } = useCategoriasInventario();
  const [data, setData] = useState(null);
  const [allUbicaciones, setAllUbicaciones] = useState([]);
  const [camposInv, setCamposInv] = useState([]);
  const [err, setErr] = useState('');
  const [nuevaFalla, setNuevaFalla] = useState(null);
  const [gestionFalla, setGestionFalla] = useState(null);
  const [nuevoChequeo, setNuevoChequeo] = useState(null);
  const [verChequeo, setVerChequeo] = useState(null);
  const [impExcel, setImpExcel] = useState(false);
  const [codigoTarget, setCodigoTarget] = useState(null);

  const load = useCallback((silent = false) => {
    api(`/unidades/${id}/ficha`, { silent }).then((r) => { setData(r); setErr(''); }).catch((e) => { if (!silent) setErr(e.message); });
  }, [id]);

  useEffect(() => {
    load(false);
    const onRefresh = () => load(true);
    const onVis = () => { if (document.visibilityState === 'visible') load(true); };
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 15000);
    window.addEventListener('postura:inventario-changed', onRefresh);
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      window.removeEventListener('postura:inventario-changed', onRefresh);
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);
  useEffect(() => {
    if (can('inventario', 'leer')) {
      api('/campos/inventario').then(setCamposInv).catch(() => {});
      api('/inventario', { silent: true })
        .then((all) => {
          const list = [...new Set((all || []).map((x) => (x.ubicacion || '').trim()).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
          setAllUbicaciones(list);
        })
        .catch(() => {});
    }
  }, []); // eslint-disable-line

  if (err) return <><p><Link to="/unidades" className="btn sm">← Volver a unidades</Link></p><div className="error">{err}</div></>;
  if (!data) return <p>Cargando ficha…</p>;

  const { unidad: u, inventario, dotaciones, fallas, chequeos } = data;
  const fallasActivas = (fallas || []).filter((f) => f.estado !== 'cerrada');
  const descuadrados = (inventario || []).filter((i) => i.diferencia !== 0).length;

  const availableTabs = [
    inventario !== null && { id: 'inventario', label: `Inventario (${inventario.length})` },
    fallas !== null && { id: 'fallas', label: 'Fallas', badge: fallasActivas.length },
    dotaciones !== null && { id: 'dotaciones', label: `Dotación (${dotaciones.length})` },
    chequeos !== null && { id: 'chequeos', label: `Chequeos (${chequeos.length})` },
  ].filter(Boolean);

  const requestedTab = searchParams.get('tab');
  const activeTab = availableTabs.some((t) => t.id === requestedTab) ? requestedTab : (availableTabs[0]?.id || '');
  const setTab = (t) => setSearchParams({ tab: t }, { replace: true });

  return (
    <>
      <div style={{ marginBottom: 10 }}>
        <Link to="/unidades" className="muted" style={{ fontSize: 13 }}>← Unidades / Oficinas</Link>
      </div>
      <div className="page-head">
        <h1>
          {u.codigo ? `${u.codigo} · ` : ''}{u.nombre}
          <Badge v={u.estado} />
        </h1>
        <div className="actions">
          {can('chequeos', 'escribir') && (
            <>
              <button className="btn" onClick={() => setNuevoChequeo('chequeo')}>+ Chequeo</button>
              <button className="btn" onClick={() => setNuevoChequeo('cuadratura')}>+ Cuadratura</button>
            </>
          )}
          {can('fallas', 'escribir') && (
            <button className="btn primary" title="Reportar falla" onClick={() => setNuevaFalla({ unidadId: u.id })}>+ Falla</button>
          )}
          {can('inventario', 'leer') && (
            <button className="btn" title="Exportar inventario a Excel" onClick={() => downloadExcel(`/inventario/exportar?unidad_id=${u.id}`, `inventario-${u.codigo || u.id}.xlsx`)}><Icon name="upload" size={14} /> Excel</button>
          )}
          {can('inventario', 'escribir') && (
            <button className="btn" title="Importar inventario desde Excel" onClick={() => setImpExcel(true)}><Icon name="download" size={14} /> Importar</button>
          )}
          {can('reportes') && (
            <>
              <button className="btn" title="PDF inventario" onClick={() => openPdf(`/inventario/${u.id}`)}>PDF inv.</button>
              <button className="btn" title="PDF dotación" onClick={() => openPdf(`/dotacion/${u.id}`)}>PDF dot.</button>
            </>
          )}
        </div>
      </div>

      <div className="card">
        <div className="meta-grid">
          <div className="meta-item"><div className="k">Cuartel</div><div className="v">{u.cuartel || '-'}</div></div>
          <div className="meta-item"><div className="k">Tipo</div><div className="v">{formatLabel(u.tipo) || '-'}</div></div>
          <div className="meta-item"><div className="k">Patente</div><div className="v">{u.patente || '-'}</div></div>
          <div className="meta-item"><div className="k">Fallas activas</div><div className="v" style={{ color: u.fallas_abiertas ? 'var(--danger)' : 'var(--verde)' }}>{u.fallas_abiertas}</div></div>
          {inventario !== null && (
            <div className="meta-item"><div className="k">Ítems descuadrados</div><div className="v" style={{ color: descuadrados ? 'var(--danger)' : 'var(--verde)' }}>{descuadrados}</div></div>
          )}
        </div>
        {u.observaciones && <p style={{ marginBottom: 0, marginTop: 12 }}><span className="muted">Observaciones:</span> {u.observaciones}</p>}
      </div>

      {!!availableTabs.length && (
        <div className="tabs">
          {availableTabs.map((t) => (
            <button key={t.id} className={`tab${activeTab === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
              {t.badge > 0 && <span className="pill-count">{t.badge}</span>}
            </button>
          ))}
        </div>
      )}

      {activeTab === 'inventario' && inventario && (() => {
        const customCols = camposInv.filter((c) => !c.sistema && c.visible);
        const lbl = (k, fb) => camposInv.find((c) => c.clave === k)?.etiqueta || fb;
        const ubicOpts = [...new Set([...allUbicaciones, ...inventario.map((x) => (x.ubicacion || '').trim()).filter(Boolean)])]
          .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
          .map((x) => ({ value: x, label: x }));
        const patchInvItem = async (it, body, msg) => {
          try {
            await api(`/inventario/${it.id}`, { method: 'PUT', body });
            toast.success(msg);
            notifyRevisionesChanged();
            load(true);
          } catch (e) {
            toast.error(e.message);
          }
        };
        return (
          <div className="table-wrap">
            <table className="responsive">
              <thead><tr>
                <th>{lbl('implemento', 'Implemento')}</th>
                <th>{lbl('categoria', 'Categoría')}</th>
                <th>{lbl('cantidad_esperada', 'Esp.')}</th>
                <th>{lbl('cantidad_actual', 'Act.')}</th>
                <th>{lbl('diferencia', 'Dif.')}</th>
                <th>{lbl('estado', 'Estado')}</th>
                <th>{lbl('numero_serie', 'Serie')} / {lbl('fecha_vencimiento', 'Vence')}</th>
                <th>{lbl('ubicacion', 'Ubicación')}</th>
                {customCols.map((c) => <th key={c.clave}>{c.etiqueta}</th>)}
                <th />
              </tr></thead>
              <tbody>
                {inventario.map((it) => {
                  const canEditItem = can('inventario', 'modificar') && (can('revisiones', 'modificar') || !it.en_revision_supervisor);
                  return (
                  <tr key={it.id}>
                    <td data-label={lbl('implemento', 'Implemento')}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <b>{it.implemento}</b>
                        {!it.implemento_codigo && (
                          can('implementos', 'modificar')
                            ? <button type="button" className="badge b-media" style={{ border: 'none', cursor: 'pointer' }}
                                title="Haz clic para asignar el código del implemento"
                                onClick={() => setCodigoTarget({ implementoId: it.implemento_id, nombre: it.implemento, codigoActual: '' })}>
                                Sin código · + Asignar
                              </button>
                            : <span className="badge b-media">Sin código</span>
                        )}
                      </span>
                    </td>
                    <td data-label={lbl('categoria', 'Categoría')}>{catLabel(it.categoria)}</td>
                    <td data-label={lbl('cantidad_esperada', 'Esperado')}>{it.cantidad_esperada}</td>
                    <td data-label={lbl('cantidad_actual', 'Actual')}>{it.cantidad_actual}</td>
                    <td data-label={lbl('diferencia', 'Dif.')}><b style={{ color: it.diferencia ? 'var(--danger)' : 'var(--verde)' }}>{it.diferencia > 0 ? '+' : ''}{it.diferencia}</b></td>
                    <td data-label={lbl('estado', 'Estado')}>
                      <InlineComboCell
                        value={it.estado}
                        display={<Badge v={it.estado} />}
                        options={ESTADOS_ITEM_OPTS}
                        required
                        placeholder="Buscar estado…"
                        canEdit={canEditItem}
                        onSave={(val) => patchInvItem(it, { estado: val }, `Estado actualizado a ${formatLabel(val)}`)}
                      />
                    </td>
                    <td data-label="Serie / Venc.">{[it.numero_serie, it.fecha_vencimiento].filter(Boolean).join(' / ') || '-'}</td>
                    <td data-label={lbl('ubicacion', 'Ubicación')}>
                      <InlineComboCell
                        value={it.ubicacion || ''}
                        display={it.ubicacion || <span className="muted">Sin asignar</span>}
                        options={ubicOpts}
                        allowCustom
                        placeholder="Buscar lugar o escribir nuevo…"
                        emptyLabel="— Sin asignar —"
                        canEdit={canEditItem}
                        onSave={(val) => patchInvItem(it, { ubicacion: val || null }, val ? `Lugar actualizado a «${val}»` : 'Lugar quitado')}
                      />
                    </td>
                    {customCols.map((c) => (
                      <td key={c.clave} data-label={c.etiqueta}>
                        {c.tipo === 'checkbox' ? (it.extras?.[c.clave] ? 'Sí' : 'No') : (it.extras?.[c.clave] ?? '-')}
                      </td>
                    ))}
                    <td className="actions-cell">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {can('fallas', 'escribir') && (
                          <button className="btn sm" title="Reportar falla" onClick={() => setNuevaFalla({ unidadId: u.id, inventarioId: it.id, categoria: it.categoria })}>
                            <Icon name="alert" size={13} /> Falla
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
                {!inventario.length && <tr><td colSpan={9 + customCols.length} className="empty-cell muted">Sin inventario registrado en esta unidad.</td></tr>}
              </tbody>
            </table>
          </div>
        );
      })()}

      {activeTab === 'fallas' && fallas && (
        <div className="table-wrap">
          <table className="responsive">
            <thead><tr><th>N°</th><th>Fecha</th><th>Falla</th><th>Severidad</th><th>Estado</th><th>Medida sugerida</th><th /></tr></thead>
            <tbody>
              {fallas.map((f) => (
                <tr key={f.id}>
                  <td data-label="N°">{f.id}</td>
                  <td data-label="Fecha">{f.fecha}</td>
                  <td data-label="Falla"><div><b>{f.titulo}</b><div className="muted">{formatLabel(f.categoria)}{f.implemento ? ` · ${f.implemento}` : ''}</div></div></td>
                  <td data-label="Severidad"><Badge v={f.severidad} /></td>
                  <td data-label="Estado"><Badge v={f.estado} /></td>
                  <td data-label="Medida sugerida" style={{ maxWidth: 320 }}>{f.medida_sugerida}</td>
                  <td className="actions-cell">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      {can('reportes') && <button className="btn sm" onClick={() => openPdf(`/falla/${f.id}`)}>PDF</button>}
                      {!can('revisiones', 'modificar') && f.en_revision_supervisor ? (
                        <span className="badge b-en_revision"><Icon name="lock" size={12} /> En Revisión</span>
                      ) : (
                        can('fallas', 'modificar') && <button className="btn sm" onClick={() => setGestionFalla(f)}>Gestionar</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!fallas.length && <tr><td colSpan={7} className="empty-cell muted">Sin fallas registradas para esta unidad.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'dotaciones' && dotaciones && (
        <div className="table-wrap">
          <table className="responsive">
            <thead><tr><th>Turno</th><th>Bravo</th><th>Personal</th><th>Función</th>{dotaciones.some((x) => x.estado_faena !== undefined) && <th>Estado</th>}<th>Cuartel</th></tr></thead>
            <tbody>
              {dotaciones.map((d) => (
                <tr key={d.id}>
                  <td data-label="Turno">{d.turno || '-'}</td>
                  <td data-label="Bravo">{d.clave || '—'}</td>
                  <td data-label="Personal"><b>{d.persona}</b></td>
                  <td data-label="Función">{d.funcion || '-'}</td>
                  {dotaciones.some((x) => x.estado_faena !== undefined) && <td data-label="Estado"><Badge v={d.estado_faena} /></td>}
                  <td data-label="Cuartel">{d.cuartel || 'S/N'}</td>
                </tr>
              ))}
              {!dotaciones.length && <tr><td colSpan={6} className="empty-cell muted">Sin dotación asignada.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'chequeos' && chequeos && (
        <div className="table-wrap">
          <table className="responsive">
            <thead><tr><th>N°</th><th>Fecha</th><th>Tipo</th><th>Responsable</th><th>Resultado</th><th>Obs.</th><th /></tr></thead>
            <tbody>
              {chequeos.map((c) => (
                <tr key={c.id}>
                  <td data-label="N°">{c.id}</td>
                  <td data-label="Fecha">{c.fecha}</td>
                  <td data-label="Tipo">{formatLabel(c.tipo)}</td>
                  <td data-label="Responsable">{c.responsable || '-'}</td>
                  <td data-label="Resultado"><Badge v={c.resultado} /></td>
                  <td data-label="Obs.">{c.observaciones_count}</td>
                  <td className="actions-cell">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn sm" onClick={() => api(`/chequeos/${c.id}`).then(setVerChequeo)}>Ver</button>
                      {can('reportes') && <button className="btn sm" onClick={() => openPdf(`/chequeo/${c.id}`)}>PDF</button>}
                    </div>
                  </td>
                </tr>
              ))}
              {!chequeos.length && <tr><td colSpan={7} className="empty-cell muted">Sin chequeos registrados.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {nuevaFalla && (
        <NuevaFallaModal
          initialUnidadId={nuevaFalla.unidadId}
          initialInventarioId={nuevaFalla.inventarioId}
          initialCategoria={nuevaFalla.categoria}
          onClose={() => setNuevaFalla(null)}
          onSaved={load}
        />
      )}
      {gestionFalla && <GestionarFallaModal falla={gestionFalla} onClose={() => setGestionFalla(null)} onSaved={load} />}
      {nuevoChequeo && (
        <NuevoChequeoModal
          tipo={nuevoChequeo}
          initialUnidadId={u.id}
          onClose={() => setNuevoChequeo(null)}
          onDone={(r) => { setNuevoChequeo(null); load(); api(`/chequeos/${r.id}`).then(setVerChequeo); }}
        />
      )}
      {verChequeo && <VerChequeoModal c={verChequeo} onClose={() => setVerChequeo(null)} />}
      {impExcel && <ExcelImportModal tipo="inventario" initialUnidadId={u.id} onClose={() => setImpExcel(false)} onDone={load} />}
      {codigoTarget && (
        <AsignarCodigoModal
          implementoId={codigoTarget.implementoId}
          nombre={codigoTarget.nombre}
          codigoActual={codigoTarget.codigoActual}
          onClose={() => setCodigoTarget(null)}
          onSaved={load}
        />
      )}
    </>
  );
}
