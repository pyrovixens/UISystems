import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, openPdf, notifyRevisionesChanged } from '../api.js';
import { Badge, Modal, SearchInput, useOptions, useUi, formatLabel } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { HistorialRevisionPersonalPanel } from './entregasEpp.jsx';
import { useAuth } from '../auth.jsx';

const TIPOS = [
  ['falla', 'Falla'],
  ['faltante', 'Faltante'],
  ['cuadratura', 'Cuadratura'],
  ['chequeo', 'Chequeo'],
  ['ingreso_inventario', 'Ingreso de Inventario'],
  ['ajuste_inventario', 'Ajuste de Inventario'],
  ['traslado_inventario', 'Traslado de Inventario'],
  ['importacion_inventario', 'Carga Masiva Excel'],
];
const TIPO_LABEL = Object.fromEntries(TIPOS);
const PRIORIDADES = ['critica', 'alta', 'media', 'baja'];

export function Revisiones() {
  const { user, can } = useAuth();
  const { toast, confirm } = useUi();
  const isSupervisor = can('revisiones', 'modificar');
  const canReview = isSupervisor;
  const canHistorialEntregas = Boolean(user?.acceso_global);
  const [searchParams, setSearchParams] = useSearchParams();
  const vista = (canHistorialEntregas && searchParams.get('vista') === 'entregas') ? 'entregas' : 'escalamientos';
  const setVista = (v) => {
    const next = new URLSearchParams(searchParams);
    if (v === 'entregas') next.set('vista', 'entregas');
    else next.delete('vista');
    setSearchParams(next, { replace: true });
  };
  const unidades = useOptions(isSupervisor ? 'unidades' : null, (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}`);

  const [rows, setRows] = useState([]);
  const [resumen, setResumen] = useState(null);
  const [notifs, setNotifs] = useState({ no_leidas: 0, items: [] });
  const [leavingIds, setLeavingIds] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(null);

  const estado = searchParams.get('estado') ?? 'pendientes';
  const tipo = searchParams.get('tipo') || '';
  const prioridad = searchParams.get('prioridad') || '';
  const unidadId = searchParams.get('unidad_id') || '';
  const abrirId = searchParams.get('abrir') || '';

  const setFilter = (k, v) => {
    const next = new URLSearchParams(searchParams);
    next.delete('abrir');
    if (k === 'estado') next.set('estado', v);
    else if (v) next.set(k, v); else next.delete(k);
    setSearchParams(next, { replace: true });
  };
  const hasFilters = !!(q || tipo || prioridad || unidadId || estado !== 'pendientes');

  const loadNotifs = useCallback(() => {
    api('/notificaciones').then(setNotifs).catch(() => {});
  }, []);

  const load = useCallback(() => {
    if (!isSupervisor) {
      api('/revisiones/mias').then(setRows).catch((e) => toast.error(e.message));
      loadNotifs();
      return;
    }
    const qs = new URLSearchParams(Object.entries({ estado, tipo, prioridad, unidad_id: unidadId, q }).filter(([, v]) => v)).toString();
    api(`/revisiones${qs ? '?' + qs : ''}`).then(setRows).catch((e) => toast.error(e.message));
    api('/revisiones/resumen').then(setResumen).catch(() => {});
  }, [isSupervisor, estado, tipo, prioridad, unidadId, q, loadNotifs]); // eslint-disable-line

  useEffect(() => {
    const t = setTimeout(load, q ? 180 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  useEffect(() => {
    if (isSupervisor) return;
    window.addEventListener('postura:revisiones-changed', loadNotifs);
    return () => window.removeEventListener('postura:revisiones-changed', loadNotifs);
  }, [isSupervisor, loadNotifs]);

  useEffect(() => {
    if (!abrirId) return;
    api(`/revisiones/${abrirId}`).then(setSel).catch(() => {});
  }, [abrirId]);

  const unreadNotifs = notifs.items.filter((x) => !x.leida);

  const marcarUnaLeida = (id) => {
    setLeavingIds((s) => new Set(s).add(id));
    api(`/notificaciones/${id}/leer`, { method: 'PUT' }).catch(() => {});
    setTimeout(() => {
      setNotifs((s) => ({
        no_leidas: Math.max(0, s.no_leidas - 1),
        items: s.items.map((x) => (x.id === id ? { ...x, leida: 1 } : x)),
      }));
      setLeavingIds((s) => { const n = new Set(s); n.delete(id); return n; });
      notifyRevisionesChanged();
    }, 300);
  };

  const marcarLeidas = () => {
    const ids = unreadNotifs.map((x) => x.id);
    if (!ids.length) return;
    setLeavingIds((s) => new Set([...s, ...ids]));
    api('/notificaciones/leer-todas', { method: 'PUT' }).catch(() => {});
    setTimeout(() => {
      setNotifs((s) => ({ no_leidas: 0, items: s.items.map((x) => ({ ...x, leida: 1 })) }));
      setLeavingIds(new Set());
      notifyRevisionesChanged();
    }, 300);
  };

  const del = async (id) => {
    if (!(await confirm('¿Eliminar este registro de escalamiento?', { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/revisiones/${id}`, { method: 'DELETE' });
      notifyRevisionesChanged();
      toast.success('Registro eliminado');
      load();
    } catch (e) { toast.error(e.message); }
  };

  return (
    <>
      <div className="page-head">
        <h1>
          {vista === 'entregas'
            ? 'Historial de Revisión de Entregas por Personal'
            : (isSupervisor ? 'Revisión de Supervisor' : 'En Revisión por Supervisor')}
          {vista !== 'entregas' && (
            <span className="muted" style={{ fontSize: '0.9rem', fontWeight: 400 }}>({rows.length})</span>
          )}
        </h1>
      </div>

      {canHistorialEntregas && (
        <div className="tabs" style={{ marginBottom: 14 }}>
          <button type="button" className={`tab${vista === 'escalamientos' ? ' active' : ''}`} onClick={() => setVista('escalamientos')}>
            Escalamientos Operativos
          </button>
          <button type="button" className={`tab${vista === 'entregas' ? ' active' : ''}`} onClick={() => setVista('entregas')}>
            <Icon name="clock" size={14} /> Historial de Entregas por Personal
          </button>
        </div>
      )}

      {vista === 'entregas' && canHistorialEntregas ? (
        <HistorialRevisionPersonalPanel />
      ) : (
        <>
          {isSupervisor && resumen && (
        <div className="grid stats-compact" style={{ marginBottom: 14 }}>
          <button type="button" className="stat link" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setFilter('estado', 'pendiente')}>
            <div className="n" style={{ color: 'var(--danger)' }}>{resumen.pendiente}</div>
            <div className="l">Pendientes</div>
          </button>
          <button type="button" className="stat link" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setFilter('estado', 'en_revision')}>
            <div className="n" style={{ color: 'var(--info)' }}>{resumen.en_revision}</div>
            <div className="l">En revisión</div>
          </button>
          <button type="button" className="stat link" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setFilter('estado', 'observado')}>
            <div className="n" style={{ color: 'var(--ambar)' }}>{resumen.observado}</div>
            <div className="l">Observados</div>
          </button>
          <button type="button" className="stat link" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setFilter('estado', 'revisado')}>
            <div className="n" style={{ color: 'var(--verde)' }}>{resumen.revisado}</div>
            <div className="l">Revisados</div>
          </button>
        </div>
      )}

      {!isSupervisor && (
        <div className="info-banner">
          <b>Vista de solo lectura:</b> aquí puedes ver únicamente los reportes que realizaste y que actualmente están <b>En revisión</b> por un Supervisor (no se pueden modificar). Cuando un ítem cambie de estatus recibirás un aviso informativo aquí y en la campana superior.
        </div>
      )}

      {isSupervisor && (
        <div className="filters">
          <SearchInput placeholder="Buscar evento, persona o rol…" value={q} onChange={setQ} />
          <select value={estado} onChange={(e) => setFilter('estado', e.target.value)}>
            <option value="pendientes">Por revisar (Pend. + En rev.)</option>
            <option value="pendiente">Solo pendientes</option>
            <option value="en_revision">En revisión</option>
            <option value="observado">Observados</option>
            <option value="revisado">Revisados</option>
            <option value="">Todos</option>
          </select>
          <select value={tipo} onChange={(e) => setFilter('tipo', e.target.value)}>
            <option value="">Tipo: todos</option>
            {TIPOS.map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
          </select>
          <select value={prioridad} onChange={(e) => setFilter('prioridad', e.target.value)}>
            <option value="">Prioridad: todas</option>
            {PRIORIDADES.map((p) => <option key={p} value={p}>{formatLabel(p)}</option>)}
          </select>
          <select value={unidadId} onChange={(e) => setFilter('unidad_id', e.target.value)}>
            <option value="">Unidad: todas</option>
            {unidades.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
          </select>
          {hasFilters && <button className="btn sm" onClick={() => { setQ(''); setSearchParams({}, { replace: true }); }}>× Limpiar</button>}
        </div>
      )}

      <div className="table-wrap">
        <table className="responsive">
          <thead>
            <tr>
              <th>N°</th><th>Fecha</th><th>Tipo</th><th>Evento</th>
              {isSupervisor && <th>Reportado por</th>}
              <th>Unidad</th><th>Prioridad</th><th>Estatus</th>
              {isSupervisor && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="N°">{r.id}</td>
                <td data-label="Fecha">{r.fecha}</td>
                <td data-label="Tipo"><Badge v={r.tipo} /></td>
                <td data-label="Evento" style={{ maxWidth: 340 }}>
                  <div>
                    <b>{r.titulo}</b>
                    {r.resumen && <div className="muted" style={{ fontSize: '0.82rem' }}>{r.resumen}</div>}
                    {r.comentario_supervisor && <div style={{ fontSize: '0.82rem', marginTop: 3 }}><b>Supervisor:</b> {r.comentario_supervisor}</div>}
                  </div>
                </td>
                {isSupervisor && (
                  <td data-label="Reportado por">
                    <div>
                      <b>{r.reportado_nombre || '-'}</b>
                      <div><span className="badge">{r.reportado_rol || 'Sin rol'}</span></div>
                    </div>
                  </td>
                )}
                <td data-label="Unidad">
                  {r.unidad_id && can('unidades')
                    ? <Link to={`/unidades/${r.unidad_id}`} className="link-primary">{r.unidad}</Link>
                    : (r.unidad || 'General')}
                </td>
                <td data-label="Prioridad"><Badge v={r.prioridad} /></td>
                <td data-label="Estatus"><Badge v={r.estado} /></td>
                {isSupervisor && (
                  <td className="actions-cell">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      <button className={`btn sm${r.estado === 'pendiente' || r.estado === 'en_revision' ? ' primary' : ''}`} onClick={() => setSel(r)}>
                        Revisar
                      </button>
                      {can('reportes') && <button className="btn sm" onClick={() => openPdf(`/revision/${r.id}`)}>PDF</button>}
                      {can('revisiones', 'borrar') && <button className="btn sm danger" onClick={() => del(r.id)}>× Borrar</button>}
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={isSupervisor ? 9 : 7} className="empty-cell muted">
              {isSupervisor ? 'Sin escalamientos para mostrar' : 'No tienes ítems en revisión por el Supervisor en este momento.'}
            </td></tr>}
          </tbody>
        </table>
      </div>

      {!isSupervisor && (
        <div className="card" style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
            <h3 style={{ margin: 0 }} className="heading-ico"><Icon name="bell" size={15} /> Avisos de Cambio de Estatus ({unreadNotifs.length})</h3>
            {unreadNotifs.length > 0 && (
              <button className="btn sm" onClick={marcarLeidas}>Marcar Todos como Leídos ({unreadNotifs.length})</button>
            )}
          </div>
          {!unreadNotifs.length && <p className="muted" style={{ margin: 0 }}>Sin avisos nuevos por el momento.</p>}
          {unreadNotifs.map((n) => (
            <div key={n.id} className={`alert anim-item ${n.estado_nuevo === 'observado' ? 'alta' : n.estado_nuevo === 'revisado' ? 'baja' : 'media'}${leavingIds.has(n.id) ? ' notif-leaving' : ''}`}>
              <div className="t">
                <Badge v={n.estado_nuevo} />
                <span>{n.titulo}</span>
                <span className="muted" style={{ fontSize: '0.78rem', fontWeight: 400, marginLeft: 'auto' }}>{n.fecha}</span>
                <button type="button" className="notif-check" title="Descartar / marcar como leída" aria-label="Descartar aviso" onClick={() => marcarUnaLeida(n.id)}>×</button>
              </div>
              <div className="d">{n.mensaje}</div>
            </div>
          ))}
        </div>
      )}
        </>
      )}

      {sel && (
        <RevisionDetalleModal
          rv={sel}
          canReview={canReview}
          onClose={() => {
            setSel(null);
            if (abrirId) {
              const next = new URLSearchParams(searchParams);
              next.delete('abrir');
              setSearchParams(next, { replace: true });
            }
          }}
          onUpdated={() => { load(); notifyRevisionesChanged(); }}
        />
      )}
    </>
  );
}

function RevisionDetalleModal({ rv, canReview, onClose, onUpdated }) {
  const { can } = useAuth();
  const { toast } = useUi();
  const [comentario, setComentario] = useState(rv.comentario_supervisor || '');
  const [saving, setSaving] = useState(false);

  const marcar = async (estado) => {
    if (estado === 'observado' && !comentario.trim()) {
      toast.warn('Ingrese un comentario explicando la observación.');
      return;
    }
    setSaving(true);
    try {
      await api(`/revisiones/${rv.id}`, { method: 'PUT', body: { estado, comentario_supervisor: comentario } });
      toast.success(`Escalamiento #${rv.id} marcado como "${formatLabel(estado)}"`);
      onUpdated();
      onClose();
    } catch (e) {
      toast.error(e.message);
      setSaving(false);
    }
  };

  const d = rv.detalle || {};

  return (
    <Modal title={`Escalamiento N° ${rv.id} · ${TIPO_LABEL[rv.tipo] || rv.tipo}`} onClose={onClose}
      footer={(close) => <>
        {can('reportes') && <button className="btn" onClick={() => openPdf(`/revision/${rv.id}`)}>Exportar PDF</button>}
        <button className="btn" onClick={() => close()}>Cerrar</button>
        {canReview && (
          <>
            <button className="btn" disabled={saving} onClick={() => marcar('en_revision')}><Icon name="eye" size={14} /> En Revisión</button>
            <button className="btn danger" disabled={saving} onClick={() => marcar('observado')}><Icon name="alert" size={14} /> Observar</button>
            <button className="btn primary" disabled={saving} onClick={() => marcar('revisado')}><Icon name="checkCircle" size={14} /> Aprobar / Revisado</button>
          </>
        )}
      </>}>
      <div className="meta-grid" style={{ marginBottom: 14 }}>
        <div className="meta-item"><div className="k">Estado</div><div className="v"><Badge v={rv.estado} /></div></div>
        <div className="meta-item"><div className="k">Prioridad</div><div className="v"><Badge v={rv.prioridad} /></div></div>
        <div className="meta-item"><div className="k">Reportado por</div><div className="v">{rv.reportado_nombre} <span className="badge">{rv.reportado_rol}</span></div></div>
        <div className="meta-item"><div className="k">Fecha evento</div><div className="v">{rv.fecha}</div></div>
        <div className="meta-item">
          <div className="k">Unidad</div>
          <div className="v">
            {rv.unidad_id && can('unidades')
              ? <Link to={`/unidades/${rv.unidad_id}`} className="link-primary" onClick={onClose}>{rv.unidad}</Link>
              : (rv.unidad || 'General / Múltiples')}
          </div>
        </div>
        {rv.revisado_nombre && (
          <div className="meta-item"><div className="k">Revisado por</div><div className="v">{rv.revisado_nombre} · <span className="muted" style={{ fontWeight: 400 }}>{rv.fecha_revision}</span></div></div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ fontWeight: 700, fontSize: '1.02rem', marginBottom: 4 }}>{rv.titulo}</div>
        {rv.resumen && <div className="muted">{rv.resumen}</div>}

        {/* Detalle estructurado según tipo */}
        {d.medida_sugerida && (
          <div className={`sugerencia-box ${d.estado_unidad || ''}`} style={{ marginTop: 10 }}>
            <div className="sug-head">
              <span>Medida sugerida</span>
              {d.estado_unidad && <Badge v={d.estado_unidad} />}
            </div>
            {d.descripcion && <div style={{ marginBottom: 6 }}><b>Descripción:</b> {d.descripcion}</div>}
            <div>{d.medida_sugerida}</div>
          </div>
        )}

        {d.antes && d.despues && (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table>
              <thead><tr><th>Campo</th><th>Antes</th><th>Después</th></tr></thead>
              <tbody>
                <tr><td>Cantidad esperada</td><td>{d.antes.cantidad_esperada}</td><td><b>{d.despues.cantidad_esperada}</b></td></tr>
                <tr><td>Cantidad actual</td><td>{d.antes.cantidad_actual}</td><td><b>{d.despues.cantidad_actual}</b></td></tr>
                <tr><td>Estado</td><td><Badge v={d.antes.estado} /></td><td><Badge v={d.despues.estado} /></td></tr>
                {(d.antes.ubicacion || d.despues.ubicacion) && <tr><td>Ubicación</td><td>{d.antes.ubicacion || '-'}</td><td>{d.despues.ubicacion || '-'}</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {Array.isArray(d.novedades) && d.novedades.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <label>Novedades detectadas ({d.novedades.length})</label>
            <div className="table-wrap">
              <table className="responsive">
                <thead><tr><th>Implemento</th><th>Esperado</th><th>Contado</th><th>Estado</th><th>Obs.</th></tr></thead>
                <tbody>
                  {d.novedades.map((n, i) => (
                    <tr key={i}>
                      <td data-label="Implemento">{n.implemento}</td>
                      <td data-label="Esperado">{n.cantidad_esperada}</td>
                      <td data-label="Contado">{n.cantidad_contada}</td>
                      <td data-label="Estado"><Badge v={n.estado} /></td>
                      <td data-label="Obs.">{n.observacion || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {Array.isArray(d.traslados) && d.traslados.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <label>Ítems trasladados ({d.traslados.length}){d.motivo ? ` · Motivo: ${d.motivo}` : ''}</label>
            <div className="table-wrap">
              <table className="responsive">
                <thead><tr><th>Implemento</th><th>Cant.</th><th>Origen</th><th>Destino</th></tr></thead>
                <tbody>
                  {d.traslados.map((t, i) => (
                    <tr key={i}>
                      <td data-label="Implemento"><b>{t.implemento}</b></td>
                      <td data-label="Cant.">{t.cantidad_actual ?? 1}</td>
                      <td data-label="Origen">{t.origen}</td>
                      <td data-label="Destino" style={{ color: 'var(--info)', fontWeight: 600 }}>{t.destino}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {Array.isArray(d.cambios_ubicacion) && d.cambios_ubicacion.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <label>Cambios de cajonera / ubicación ({d.cambios_ubicacion.length})</label>
            <div className="table-wrap">
              <table className="responsive">
                <thead><tr><th>Implemento</th><th>Ubicación anterior</th><th>Nueva ubicación</th></tr></thead>
                <tbody>
                  {d.cambios_ubicacion.map((c, i) => (
                    <tr key={i}>
                      <td data-label="Implemento"><b>{c.implemento}</b></td>
                      <td data-label="Anterior">{c.antes}</td>
                      <td data-label="Nueva" style={{ color: 'var(--info)', fontWeight: 600 }}>{c.despues}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {Array.isArray(d.muestra) && d.muestra.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <label>Muestra de registros cargados ({d.muestra.length})</label>
            <div className="table-wrap">
              <table className="responsive">
                <thead><tr><th>Unidad</th><th>Implemento</th><th>Acción</th><th>Esp. / Act.</th><th>Estado</th></tr></thead>
                <tbody>
                  {d.muestra.map((m, i) => (
                    <tr key={i}>
                      <td data-label="Unidad">{m.unidad}</td>
                      <td data-label="Implemento">{m.implemento}</td>
                      <td data-label="Acción"><Badge v={m.accion} /></td>
                      <td data-label="Esp. / Act.">{m.cantidad_esperada} / {m.cantidad_actual}</td>
                      <td data-label="Estado"><Badge v={m.estado} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {canReview ? (
        <div>
          <label>Comentario / Resolución del Supervisor</label>
          <textarea
            placeholder="Registre instrucciones, toma de conocimiento o acciones correctivas…"
            value={comentario}
            onChange={(e) => setComentario(e.target.value)}
          />
        </div>
      ) : (
        rv.comentario_supervisor && (
          <div className="info-banner" style={{ marginBottom: 0 }}>
            <b>Comentario del Supervisor ({rv.revisado_nombre || 'Supervisor'}):</b><br />
            {rv.comentario_supervisor}
          </div>
        )
      )}
    </Modal>
  );
}
