import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, openPdf, notifyFallasChanged } from '../api.js';
import { Badge, Modal, SearchInput, useOptions, FormModal, useUi, formatLabel } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { SEVERIDADES, NuevaFallaModal, GestionarFallaModal, NuevoChequeoModal, VerChequeoModal } from '../components/modals.jsx';
import { PersonalizarPanel } from '../theme.jsx';
import { useBrand, BrandLogo } from '../brand.jsx';
import { useAuth } from '../auth.jsx';

// ===================== Dashboard =====================
export function Dashboard() {
  const { can } = useAuth();
  const { brand } = useBrand();
  const [d, setD] = useState(null);
  const [verChequeo, setVerChequeo] = useState(null);
  useEffect(() => { api('/dashboard').then(setD); }, []);
  if (!d) return <p>Cargando…</p>;
  const t = d.totales;
  const stats = [
    ['Cuarteles', t.cuarteles, null, can('cuarteles') && '/cuarteles'],
    ['Unidades', t.unidades, null, can('unidades') && '/unidades'],
    ['Operativas', t.operativas, 'var(--verde)', can('unidades') && '/unidades?estado=operativa'],
    ['Observaciones', t.con_observaciones, 'var(--ambar)', can('unidades') && '/unidades?estado=con_observaciones'],
    ['Fuera serv.', t.fuera_de_servicio, 'var(--danger)', can('unidades') && '/unidades?estado=fuera_de_servicio'],
    ['Personal', t.personal, null, can('personal') && '/personal'],
    ['Implementos', t.items, null, can('inventario') && '/inventario'],
    ['Fallas', t.fallas_abiertas, 'var(--danger)', can('fallas') && '/fallas'],
    ...(can('revisiones', 'modificar')
      ? [['Por revisar', t.revisiones_pendientes, t.revisiones_pendientes ? 'var(--danger)' : 'var(--verde)', '/revisiones']]
      : (t.revisiones_pendientes > 0 ? [['En revisión', t.revisiones_pendientes, 'var(--info)', '/revisiones']] : [])),
  ].filter(([, n]) => n != null);

  const alertTarget = (a) => {
    if (a.tipo === 'revision' && can('revisiones', 'modificar')) {
      return a.ref ? `/revisiones?abrir=${a.ref}` : '/revisiones';
    }
    if (a.tipo === 'notificacion') {
      return '/revisiones';
    }
    if (a.tipo === 'falla') {
      if (a.unidad_id && can('unidades')) return `/unidades/${a.unidad_id}?tab=fallas`;
      if (can('fallas')) return '/fallas';
    }
    if (a.tipo === 'vencimiento' && can('inventario')) {
      return a.unidad_id ? `/inventario?unidad_id=${a.unidad_id}&por_vencer=1` : '/inventario?por_vencer=1';
    }
    if (a.tipo === 'vestimenta' && can('vestimenta')) {
      return a.personal_id ? `/vestimenta?personal_id=${a.personal_id}` : '/vestimenta';
    }
    if (a.tipo === 'cuadratura' && can('inventario')) {
      return a.unidad_id ? `/inventario?unidad_id=${a.unidad_id}&descuadrados=1` : '/inventario?descuadrados=1';
    }
    return null;
  };

  return (
    <>
      <div className="page-head" style={{ marginBottom: 12 }}>
        <div className="dash-brand-head">
          {brand?.logo_data && <BrandLogo size={34} maxWidth={140} />}
          <div>
            <h1 style={{ margin: 0 }}>Panel de Control</h1>
            {brand?.nombre && brand.nombre.toLowerCase() !== 'iup sistema' && (
              <div className="muted" style={{ fontSize: '0.8rem' }}>{brand.nombre}</div>
            )}
          </div>
        </div>
      </div>
      <div className="grid stats-compact" style={{ marginBottom: 14 }}>
        {stats.map(([l, n, c, to]) => (to
          ? <Link to={to} className="stat link" key={l}><div className="n" style={{ color: c || undefined }}>{n}</div><div className="l" title={l}>{l}</div></Link>
          : <div className="stat" key={l}><div className="n" style={{ color: c || undefined }}>{n}</div><div className="l" title={l}>{l}</div></div>))}
      </div>
      <div className="dash-grid">
        <div className="card">
          <h3 style={{ marginTop: 0 }} className="heading-ico"><Icon name="alert" size={16} /> Alertas y Medidas Sugeridas ({d.alertas.length})</h3>
          {!d.alertas.length && <p className="muted">Sin alertas. Todo en orden.</p>}
          {d.alertas.map((a, i) => {
            const to = alertTarget(a);
            const inner = <>
              <div className="t"><Badge v={a.nivel} /> {a.titulo}</div>
              <div className="d">{a.detalle}</div>
            </>;
            return to
              ? <Link key={i} to={to} className={`alert ${a.nivel} clickable`}>{inner}</Link>
              : <div key={i} className={`alert ${a.nivel}`}>{inner}</div>;
          })}
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Últimos Chequeos</h3>
          {d.ultimos_chequeos.map((c) => (
            <div key={c.id} className="check-row">
              <div>
                {can('unidades')
                  ? <Link to={`/unidades/${c.unidad_id}?tab=chequeos`} className="link-primary">{c.unidad}</Link>
                  : <b>{c.unidad}</b>} · {formatLabel(c.tipo)} <Badge v={c.resultado} />
                <div className="muted" style={{ fontSize: 12 }}>{c.fecha}</div>
              </div>
              {can('chequeos') && <button className="btn sm" onClick={() => api(`/chequeos/${c.id}`).then(setVerChequeo)}>Ver</button>}
            </div>
          ))}
          {!d.ultimos_chequeos.length && <p className="muted">Aún no hay chequeos.</p>}
          {can('chequeos') && <p style={{ marginBottom: 0 }}><Link to="/chequeos" className="btn" style={{ marginTop: 8 }}>Ir a Chequeos →</Link></p>}
        </div>
      </div>
      {verChequeo && <VerChequeoModal c={verChequeo} onClose={() => setVerChequeo(null)} />}
    </>
  );
}

// ===================== Chequeos / Cuadraturas =====================
export function Chequeos() {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const unidades = useOptions('unidades', (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}`);
  const [rows, setRows] = useState([]);
  const [nuevo, setNuevo] = useState(null);
  const [ver, setVer] = useState(null);

  const unidadId = searchParams.get('unidad_id') || '';
  const tipo = searchParams.get('tipo') || '';
  const resultado = searchParams.get('resultado') || '';
  const setFilter = (k, v) => {
    const next = new URLSearchParams(searchParams);
    if (v) next.set(k, v); else next.delete(k);
    setSearchParams(next, { replace: true });
  };
  const hasFilters = !!(unidadId || tipo || resultado);

  const load = useCallback(() => {
    const qs = new URLSearchParams(Object.entries({ unidad_id: unidadId, tipo, resultado }).filter(([, v]) => v)).toString();
    api(`/chequeos${qs ? '?' + qs : ''}`).then(setRows);
  }, [unidadId, tipo, resultado]);
  useEffect(() => { load(); }, [load]);

  const del = async (id) => {
    if (!(await confirm('¿Eliminar este chequeo? Esta acción no se puede deshacer.', { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/chequeos/${id}`, { method: 'DELETE' });
      toast.success('Chequeo eliminado');
      load();
    } catch (e) { toast.error(e.message); }
  };

  return (
    <>
      <div className="page-head">
        <h1>Revisión, Chequeo y Cuadratura <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>({rows.length})</span></h1>
        {can('chequeos', 'escribir') && <div className="actions">
          <button className="btn" onClick={() => setNuevo('chequeo')}>+ Chequeo</button>
          <button className="btn primary" onClick={() => setNuevo('cuadratura')}>+ Cuadratura</button>
        </div>}
      </div>
      <div className="filters">
        <select value={unidadId} onChange={(e) => setFilter('unidad_id', e.target.value)}>
          <option value="">Unidad: todas</option>
          {unidades.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
        </select>
        <select value={tipo} onChange={(e) => setFilter('tipo', e.target.value)}>
          <option value="">Tipo: todos</option>
          <option value="chequeo">Chequeo</option>
          <option value="cuadratura">Cuadratura</option>
        </select>
        <select value={resultado} onChange={(e) => setFilter('resultado', e.target.value)}>
          <option value="">Resultado: todos</option>
          <option value="conforme">Conforme</option>
          <option value="con_observaciones">Con observaciones</option>
        </select>
        {hasFilters && <button className="btn sm" onClick={() => setSearchParams({}, { replace: true })}>× Limpiar</button>}
      </div>
      <div className="table-wrap">
        <table className="responsive">
          <thead><tr><th>N°</th><th>Fecha</th><th>Tipo</th><th>Unidad</th><th>Responsable</th><th>Resultado</th><th>Obs.</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="N°">{r.id}</td><td data-label="Fecha">{r.fecha}</td><td data-label="Tipo">{formatLabel(r.tipo)}</td>
                <td data-label="Unidad">{can('unidades') ? <Link to={`/unidades/${r.unidad_id}`} className="link-primary">{r.unidad}</Link> : r.unidad}</td>
                <td data-label="Responsable">{r.responsable || '-'}</td>
                <td data-label="Resultado"><Badge v={r.resultado} /></td><td data-label="Obs.">{r.observaciones_count}</td>
                <td className="actions-cell"><div className="actions" style={{ justifyContent: 'flex-end' }}>
                  <button className="btn sm" onClick={() => api(`/chequeos/${r.id}`).then(setVer)}>Ver</button>
                  {can('reportes') && <button className="btn sm" onClick={() => openPdf(`/chequeo/${r.id}`)}>PDF</button>}
                  {can('chequeos', 'borrar') && <button className="btn sm danger" onClick={() => del(r.id)}>× Borrar</button>}
                </div></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={8} className="empty-cell muted">Sin chequeos registrados</td></tr>}
          </tbody>
        </table>
      </div>
      {nuevo && <NuevoChequeoModal tipo={nuevo} initialUnidadId={unidadId} onClose={() => setNuevo(null)} onDone={(r) => { setNuevo(null); load(); api(`/chequeos/${r.id}`).then(setVer); }} />}
      {ver && <VerChequeoModal c={ver} onClose={() => setVer(null)} />}
    </>
  );
}

// ===================== Fallas =====================
export function Fallas() {
  const { can } = useAuth();
  const { toast, confirm } = useUi();
  const [searchParams, setSearchParams] = useSearchParams();
  const unidades = useOptions('unidades', (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}`);
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [nueva, setNueva] = useState(false);
  const [gestion, setGestion] = useState(null);

  const estado = searchParams.get('estado') ?? 'activas';
  const unidadId = searchParams.get('unidad_id') || '';
  const severidad = searchParams.get('severidad') || '';

  const setFilter = (k, v) => {
    const next = new URLSearchParams(searchParams);
    if (k === 'estado') next.set('estado', v);
    else if (v) next.set(k, v); else next.delete(k);
    setSearchParams(next, { replace: true });
  };
  const hasFilters = !!(q || unidadId || severidad || estado !== 'activas');

  const load = useCallback(() => {
    const qs = new URLSearchParams(Object.entries({ estado, unidad_id: unidadId, severidad }).filter(([, v]) => v)).toString();
    api(`/fallas${qs ? '?' + qs : ''}`).then(setRows);
  }, [estado, unidadId, severidad]);
  useEffect(() => { load(); }, [load]);

  const del = async (id) => {
    if (!(await confirm('¿Eliminar esta falla? Se recalculará el estado de la unidad.', { confirmText: 'Eliminar' }))) return;
    try {
      await api(`/fallas/${id}`, { method: 'DELETE' });
      notifyFallasChanged();
      toast.success('Falla eliminada');
      load();
    } catch (e) { toast.error(e.message); }
  };

  const filtered = q ? rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q.toLowerCase())) : rows;

  return (
    <>
      <div className="page-head">
        <h1>Reportes de Falla <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>({filtered.length})</span></h1>
        <div className="actions">
          {can('reportes') && <button className="btn" onClick={() => openPdf(`/fallas${estado === 'activas' ? '' : '?todas=1'}`)}>PDF</button>}
          {can('fallas', 'escribir') && <button className="btn primary" onClick={() => setNueva(true)}>+ Falla</button>}
        </div>
      </div>
      <div className="filters">
        <SearchInput placeholder="Buscar falla…" value={q} onChange={setQ} />
        <select value={estado} onChange={(e) => setFilter('estado', e.target.value)}>
          <option value="activas">Activas</option><option value="abierta">Abiertas</option>
          <option value="en_reparacion">En reparación</option><option value="cerrada">Cerradas</option><option value="">Todas</option>
        </select>
        <select value={unidadId} onChange={(e) => setFilter('unidad_id', e.target.value)}>
          <option value="">Unidad: todas</option>
          {unidades.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
        </select>
        <select value={severidad} onChange={(e) => setFilter('severidad', e.target.value)}>
          <option value="">Severidad: todas</option>
          {SEVERIDADES.map((s) => <option key={s} value={s}>{formatLabel(s)}</option>)}
        </select>
        {hasFilters && <button className="btn sm" onClick={() => { setQ(''); setSearchParams({}, { replace: true }); }}>× Limpiar</button>}
      </div>
      <div className="table-wrap"><table className="responsive">
        <thead><tr><th>N°</th><th>Fecha</th><th>Unidad</th><th>Falla</th><th>Severidad</th><th>Estado</th><th>Medida sugerida</th><th /></tr></thead>
        <tbody>
          {filtered.map((f) => (
            <tr key={f.id}>
              <td data-label="N°">{f.id}</td><td data-label="Fecha">{f.fecha}</td>
              <td data-label="Unidad">
                <div>
                  {can('unidades') ? <Link to={`/unidades/${f.unidad_id}`} className="link-primary">{f.unidad}</Link> : f.unidad}
                  <div><Badge v={f.estado_unidad} /></div>
                </div>
              </td>
              <td data-label="Falla"><div><b>{f.titulo}</b><div className="muted">{formatLabel(f.categoria)}{f.implemento ? ` · ${f.implemento}` : ''}</div></div></td>
              <td data-label="Severidad"><Badge v={f.severidad} /></td><td data-label="Estado"><Badge v={f.estado} /></td>
              <td data-label="Medida sugerida" style={{ maxWidth: 320 }}>{f.medida_sugerida}</td>
              <td className="actions-cell"><div className="actions" style={{ justifyContent: 'flex-end' }}>
                {can('reportes') && <button className="btn sm" onClick={() => openPdf(`/falla/${f.id}`)}>PDF</button>}
                {!can('revisiones', 'modificar') && f.en_revision_supervisor ? (
                  <span className="badge b-en_revision"><Icon name="lock" size={12} /> En Revisión</span>
                ) : (
                  <>
                    {can('fallas', 'modificar') && <button className="btn sm" onClick={() => setGestion(f)}>Gestionar</button>}
                    {can('fallas', 'borrar') && <button className="btn sm danger" onClick={() => del(f.id)}>× Borrar</button>}
                  </>
                )}
              </div></td>
            </tr>
          ))}
          {!filtered.length && <tr><td colSpan={8} className="empty-cell muted">Sin fallas</td></tr>}
        </tbody>
      </table></div>
      {nueva && <NuevaFallaModal initialUnidadId={unidadId} onClose={() => setNueva(false)} onSaved={load} />}
      {gestion && <GestionarFallaModal falla={gestion} onClose={() => setGestion(null)} onSaved={load} />}
    </>
  );
}

// ===================== Roles y permisos =====================
const ACCIONES = ['leer', 'escribir', 'modificar', 'borrar'];
export function Roles() {
  const { can, refresh } = useAuth();
  const { toast, confirm } = useUi();
  const [roles, setRoles] = useState([]);
  const [modulos, setModulos] = useState([]);
  const [ramas, setRamas] = useState([]);
  const [edit, setEdit] = useState(null);
  const [renombrar, setRenombrar] = useState(null);
  const [err, setErr] = useState('');
  const load = () => api('/roles').then(setRoles);
  useEffect(() => {
    load();
    api('/modulos').then(setModulos);
    api('/ramas').then(setRamas).catch(() => {});
  }, []);

  const nuevo = () => setEdit({
    nombre: '',
    descripcion: '',
    acceso_global: false,
    _globalTouched: false,
    ramas: ramas.map((x) => x.id),
    permisos: Object.fromEntries(modulos.map((m) => [m, { leer: true }])),
  });
  const onChangeNombreRol = (val) => setEdit((e) => {
    const autoGlobal = !e.id && !e._globalTouched && /\b(adc|supervisor|admin|administrador)\b/i.test(val);
    return { ...e, nombre: val, ...(autoGlobal ? { acceso_global: true } : {}) };
  });
  const toggleRama = (ramaId) => setEdit((e) => {
    if (e.sistema && ramaId === 'administracion') return e;
    const cur = Array.isArray(e.ramas) ? e.ramas : ramas.map((x) => x.id);
    const next = cur.includes(ramaId) ? cur.filter((x) => x !== ramaId) : [...cur, ramaId];
    return { ...e, ramas: next };
  });
  const setAllRamas = (val) => setEdit((e) => ({
    ...e,
    ramas: val ? ramas.map((x) => x.id) : (e.sistema ? ['administracion'] : []),
  }));
  const toggle = (m, a) => setEdit((e) => ({ ...e, permisos: { ...e.permisos, [m]: { ...e.permisos[m], [a]: !e.permisos[m]?.[a] } } }));
  const toggleCol = (a) => setEdit((e) => {
    const all = modulos.every((m) => e.permisos[m]?.[a]);
    return { ...e, permisos: Object.fromEntries(modulos.map((m) => [m, { ...e.permisos[m], [a]: !all }])) };
  });
  const toggleRow = (m) => setEdit((e) => {
    const all = ACCIONES.every((a) => e.permisos[m]?.[a]);
    return { ...e, permisos: { ...e.permisos, [m]: Object.fromEntries(ACCIONES.map((a) => [a, !all])) } };
  });
  const setAllPerms = (val) => setEdit((e) => ({
    ...e,
    permisos: Object.fromEntries(modulos.map((m) => [
      m,
      Object.fromEntries(ACCIONES.map((a) => [a, e.sistema && m === 'roles' ? true : val])),
    ])),
  }));
  const setSoloLectura = () => setEdit((e) => ({
    ...e,
    permisos: Object.fromEntries(modulos.map((m) => [
      m,
      e.sistema && m === 'roles'
        ? { leer: true, escribir: true, modificar: true, borrar: true }
        : { leer: true, escribir: false, modificar: false, borrar: false },
    ])),
  }));
  const save = async () => {
    if (!edit.nombre?.trim()) return setErr('Ingrese un nombre para el rol.');
    try {
      if (edit.id) await api(`/roles/${edit.id}`, { method: 'PUT', body: edit });
      else await api('/roles', { method: 'POST', body: edit });
      toast.success(edit.id ? 'Rol actualizado' : 'Rol creado');
      setEdit(null); setErr(''); load(); refresh();
    } catch (e) { setErr(e.message); }
  };
  const saveRename = async (data) => {
    await api(`/roles/${renombrar.id}`, { method: 'PUT', body: { nombre: data.nombre, descripcion: data.descripcion } });
    toast.success(`Rol renombrado a "${data.nombre.trim()}"`);
    load();
    refresh();
  };
  const del = async (r) => {
    if (!(await confirm(`¿Eliminar el rol "${r.nombre}"?`, { confirmText: 'Eliminar' }))) return;
    try { await api(`/roles/${r.id}`, { method: 'DELETE' }); toast.success('Rol eliminado'); load(); }
    catch (e) { toast.error(e.message); }
  };
  const readOnly = edit && !(edit.id ? can('roles', 'modificar') : can('roles', 'escribir'));

  return (
    <>
      <div className="page-head"><h1>Roles y Permisos</h1>
        {can('roles', 'escribir') && <button className="btn primary" onClick={nuevo}>+ Nuevo Rol</button>}</div>
      {can('roles', 'modificar') && (
        <div className="info-banner">
          Puedes <b>renombrar libremente cualquier rol</b> (incluidos los predefinidos y el rol principal de administración) para adaptarlos a los cargos de tu organización.
        </div>
      )}
      <div className="table-wrap"><table className="responsive">
        <thead><tr><th>Rol</th><th>Descripción</th><th>Alcance</th><th>Usuarios</th><th>Ramas visibles</th><th>Módulos</th><th /></tr></thead>
        <tbody>{roles.map((r) => {
          const rList = Array.isArray(r.ramas) ? r.ramas : [];
          return (
            <tr key={r.id}>
              <td data-label="Rol"><b>{r.nombre}</b>{r.sistema ? <span className="badge" style={{ marginLeft: 6 }}>Principal</span> : null}</td>
              <td data-label="Descripción">{r.descripcion || '-'}</td>
              <td data-label="Alcance">
                {r.acceso_global
                  ? <span className="badge b-operativa"><Icon name="globe" size={12} /> Todos los Cuarteles</span>
                  : <span className="badge"><Icon name="building" size={12} /> Cuartel Asignado</span>}
              </td>
              <td data-label="Usuarios">{r.usuarios}</td>
              <td data-label="Ramas">
                <div className="summary-chips">
                  {rList.length === ramas.length && ramas.length > 0
                    ? <span className="badge b-operativa">Todas ({rList.length})</span>
                    : (rList.length
                      ? rList.map((id) => <span key={id} className="badge">{ramas.find((x) => x.id === id)?.label || id}</span>)
                      : <span className="muted">Ninguna</span>)}
                </div>
              </td>
              <td data-label="Módulos">{Object.values(r.permisos).filter((p) => p.leer).length} / {modulos.length}</td>
              <td className="actions-cell"><div className="actions" style={{ justifyContent: 'flex-end' }}>
                {can('roles', 'modificar') && <button className="btn sm" onClick={() => setRenombrar({ id: r.id, nombre: r.nombre, descripcion: r.descripcion || '' })}>Renombrar</button>}
                <button className="btn sm" onClick={() => setEdit(structuredClone(r))}>{can('roles', 'modificar') ? 'Permisos' : 'Ver'}</button>
                {can('roles', 'borrar') && !r.sistema && <button className="btn sm danger" onClick={() => del(r)}>× Borrar</button>}
              </div></td>
            </tr>
          );
        })}</tbody>
      </table></div>

      {renombrar && (
        <FormModal title={`Renombrar rol: ${renombrar.nombre}`} initial={renombrar} onSave={saveRename} onClose={() => setRenombrar(null)}
          fields={[
            { name: 'nombre', label: 'Nuevo nombre del rol', required: true },
            { name: 'descripcion', label: 'Descripción', type: 'textarea' },
          ]} />
      )}

      {edit && (
        <Modal title={edit.id ? `Editar Rol: ${edit.nombre || '(sin nombre)'}` : 'Nuevo Rol'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cerrar</button>
            {!readOnly && <button className="btn primary" onClick={save}>Guardar</button>}</>}>
          {err && <div className="error">{err}</div>}
          <div className="form-grid">
            <div><label>Nombre del rol *</label><input disabled={readOnly} value={edit.nombre} onChange={(e) => onChangeNombreRol(e.target.value)} placeholder="Ej: ADC, Jefe de Turno, Supervisor…" /></div>
            <div><label>Descripción</label><input disabled={readOnly} value={edit.descripcion || ''} onChange={(e) => setEdit({ ...edit, descripcion: e.target.value })} /></div>
          </div>
          <div className="ramas-box" style={{ marginTop: 8 }}>
            <label className="chk-opt" style={{ fontSize: '0.82rem', color: 'var(--texto)' }}>
              <input
                type="checkbox"
                disabled={readOnly || !!edit.sistema}
                checked={!!(edit.sistema || edit.acceso_global)}
                onChange={(e) => setEdit({ ...edit, acceso_global: e.target.checked, _globalTouched: true })}
              />
              <span><b>Acceso global a todos los cuarteles e Inventario General</b> (sin restricción por cuartel — ej. Administrador, Supervisor, ADC)</span>
            </label>
          </div>
          {edit.sistema ? <p className="muted" style={{ fontSize: '0.8rem', marginBottom: 4 }}>El nombre y descripción de este rol principal se pueden cambiar libremente; la rama Administración, el acceso global y permisos sobre "roles" se mantienen protegidos para evitar bloqueos.</p> : null}

          {ramas.length > 0 && (
            <div className="ramas-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <label style={{ margin: 0 }}>Ramas visibles del menú lateral</label>
                {!readOnly && (
                  <div className="actions">
                    <button type="button" className="btn sm" onClick={() => setAllRamas(true)}>Todas</button>
                    <button type="button" className="btn sm" onClick={() => setAllRamas(false)}>Ninguna</button>
                  </div>
                )}
              </div>
              <div className="ramas-chips">
                {ramas.map((rm) => {
                  const active = (edit.ramas || []).includes(rm.id);
                  const locked = readOnly || (edit.sistema && rm.id === 'administracion');
                  return (
                    <label key={rm.id} className={`rama-chip${active ? ' active' : ''}${locked ? ' locked' : ''}`}>
                      <input type="checkbox" disabled={locked} checked={active} onChange={() => toggleRama(rm.id)} />
                      <span>{rm.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {!readOnly && (
            <div className="actions" style={{ marginTop: 10 }}>
              <button type="button" className="btn sm" onClick={() => setAllPerms(true)}><Icon name="checkSquare" size={13} /> Marcar Todas</button>
              <button type="button" className="btn sm" onClick={() => setAllPerms(false)}><Icon name="square" size={13} /> Desmarcar Todas</button>
              <button type="button" className="btn sm" onClick={setSoloLectura}><Icon name="eye" size={13} /> Solo Lectura</button>
            </div>
          )}
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table className="perm-table">
              <thead><tr><th>Módulo</th>{ACCIONES.map((a) => <th key={a} style={{ cursor: readOnly ? 'default' : 'pointer' }} title={readOnly ? undefined : `Marcar/desmarcar columna ${formatLabel(a)}`} onClick={() => !readOnly && toggleCol(a)}>{formatLabel(a)}</th>)}</tr></thead>
              <tbody>{modulos.map((m) => (
                <tr key={m}>
                  <td style={{ cursor: readOnly ? 'default' : 'pointer' }} title={readOnly ? undefined : `Marcar/desmarcar todo en ${formatLabel(m)}`} onClick={() => !readOnly && toggleRow(m)}>{formatLabel(m)}</td>
                  {ACCIONES.map((a) => (
                    <td key={a}><input type="checkbox" disabled={readOnly} checked={!!edit.permisos[m]?.[a]} onChange={() => toggle(m, a)} /></td>
                  ))}
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: '0.78rem', marginBottom: 0 }}>También puedes tocar el nombre de un módulo (fila) o de una acción (columna) para marcar o desmarcar ese bloque.</p>
        </Modal>
      )}
    </>
  );
}

// ===================== Usuarios =====================
export function Usuarios() {
  const { can, user } = useAuth();
  const { toast, confirm } = useUi();
  const [rows, setRows] = useState([]);
  const [edit, setEdit] = useState(null);
  const load = () => api('/usuarios').then(setRows);
  useEffect(() => { load(); }, []);
  const save = async (data) => {
    if (edit.id) {
      await api(`/usuarios/${edit.id}`, { method: 'PUT', body: data });
      toast.success('Usuario actualizado');
    } else {
      await api('/usuarios', { method: 'POST', body: data });
      toast.success('Usuario creado');
    }
    load();
  };
  const del = async (r) => {
    if (!(await confirm(`¿Eliminar el usuario "${r.username}"?`, { confirmText: 'Eliminar' }))) return;
    try { await api(`/usuarios/${r.id}`, { method: 'DELETE' }); toast.success('Usuario eliminado'); load(); }
    catch (e) { toast.error(e.message); }
  };
  return (
    <>
      <div className="page-head"><h1>Usuarios</h1>
        {can('usuarios', 'escribir') && <button className="btn primary" onClick={() => setEdit({ activo: 1 })}>+ Nuevo Usuario</button>}</div>
      <div className="table-wrap"><table className="responsive">
        <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Cuartel / Alcance</th><th>Activo</th><th>Último acceso</th><th /></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td data-label="Usuario"><b>{r.username}</b></td>
            <td data-label="Nombre">{r.nombre || '-'}</td>
            <td data-label="Rol">{r.rol || '-'}</td>
            <td data-label="Cuartel">
              {r.acceso_global
                ? <span className="badge b-operativa"><Icon name="globe" size={12} /> Global{r.cuartel ? ` · ${r.cuartel}` : ''}</span>
                : r.cuartel
                  ? <span className="badge b-en_revision"><Icon name="building" size={12} /> {r.cuartel}</span>
                  : <span className="muted">Sin asignar</span>}
            </td>
            <td data-label="Activo">{r.activo ? 'Sí' : 'No'}</td>
            <td data-label="Último acceso">{r.ultimo_acceso || '-'}</td>
            <td className="actions-cell"><div className="actions" style={{ justifyContent: 'flex-end' }}>
              {can('usuarios', 'modificar') && <button className="btn sm" onClick={() => setEdit({ ...r, password: '' })}>Editar</button>}
              {can('usuarios', 'borrar') && r.id !== user.id && <button className="btn sm danger" onClick={() => del(r)}>× Borrar</button>}
            </div></td></tr>))}</tbody>
      </table></div>
      {edit && <FormModal title={edit.id ? `Editar ${edit.username}` : 'Nuevo Usuario'} initial={edit} onSave={save} onClose={() => setEdit(null)}
        fields={[{ name: 'username', label: 'Usuario (login)', required: true }, { name: 'nombre', label: 'Nombre' },
          { name: 'password', label: edit.id ? 'Nueva contraseña (opcional · mín. 8, Mayús/minús/núm.)' : 'Contraseña (mín. 8, Mayús/minús/núm.)', type: 'password', required: !edit.id },
          { name: 'rol_id', label: 'Rol', required: true, optionsFrom: { resource: 'roles' } },
          { name: 'cuartel_id', label: 'Cuartel predeterminado (restringe inventario si el rol no es global)', optionsFrom: { resource: 'cuarteles', label: (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}` } },
          { name: 'personal_id', label: 'Vincular a personal', optionsFrom: { resource: 'personal', label: (r) => `${r.nombre || ''} ${r.apellido || ''}`.trim() } },
          { name: 'activo', label: 'Activo', type: 'checkbox' }]} />}
    </>
  );
}

// ===================== Auditoría =====================
const ACCIONES_AUD = ['login', 'logout', 'logout_inactividad', 'login_bloqueado', 'crear', 'modificar', 'borrar', 'revisar', 'traslado_masivo', 'importar_excel', 'cambiar_password'];
export function Auditoria() {
  const [rows, setRows] = useState([]);
  const [modulos, setModulos] = useState([]);
  const [fv, setFv] = useState({ q: '', modulo: '', accion: '', desde: '', hasta: '' });

  useEffect(() => { api('/modulos').then(setModulos).catch(() => {}); }, []);
  useEffect(() => {
    const qs = new URLSearchParams(Object.entries(fv).filter(([, v]) => v)).toString();
    const t = setTimeout(() => { api(`/auditoria${qs ? '?' + qs : ''}`).then(setRows); }, 180);
    return () => clearTimeout(t);
  }, [fv]);

  const hasFilters = Object.values(fv).some(Boolean);
  return (
    <>
      <div className="page-head">
        <h1>Auditoría <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>({rows.length})</span></h1>
      </div>
      <div className="filters">
        <SearchInput placeholder="Buscar usuario o detalle…" value={fv.q} onChange={(v) => setFv({ ...fv, q: v })} />
        <select value={fv.modulo} onChange={(e) => setFv({ ...fv, modulo: e.target.value })}>
          <option value="">Módulo: todos</option>
          {modulos.map((m) => <option key={m} value={m}>{formatLabel(m)}</option>)}
        </select>
        <select value={fv.accion} onChange={(e) => setFv({ ...fv, accion: e.target.value })}>
          <option value="">Acción: todas</option>
          {ACCIONES_AUD.map((a) => <option key={a} value={a}>{formatLabel(a)}</option>)}
        </select>
        <input type="date" title="Desde" value={fv.desde} onChange={(e) => setFv({ ...fv, desde: e.target.value })} />
        <input type="date" title="Hasta" value={fv.hasta} onChange={(e) => setFv({ ...fv, hasta: e.target.value })} />
        {hasFilters && <button className="btn sm" onClick={() => setFv({ q: '', modulo: '', accion: '', desde: '', hasta: '' })}>× Limpiar</button>}
      </div>
      <div className="table-wrap"><table className="responsive">
        <thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Módulo</th><th>ID</th><th>Detalle</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td data-label="Fecha">{r.fecha}</td><td data-label="Usuario">{r.username || '-'}</td><td data-label="Acción"><Badge v={r.accion} /></td><td data-label="Módulo">{formatLabel(r.modulo)}</td><td data-label="ID">{r.registro_id ?? '-'}</td>
              <td data-label="Detalle" style={{ maxWidth: 400, fontSize: '0.8rem', wordBreak: 'break-all' }} className="muted">{r.detalle || '-'}</td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={6} className="empty-cell muted">Sin registros de auditoría</td></tr>}
        </tbody>
      </table></div>
    </>
  );
}

// ===================== Perfil =====================
export function Perfil() {
  const { user, setClavePorDefecto } = useAuth();
  const { toast } = useUi();
  const [f, setF] = useState({ actual: '', nueva: '' });
  const checks = [
    [f.nueva.length >= 8, 'Mínimo 8 caracteres'],
    [/[A-Z]/.test(f.nueva), 'Al menos 1 mayúscula'],
    [/[a-z]/.test(f.nueva), 'Al menos 1 minúscula'],
    [/\d/.test(f.nueva), 'Al menos 1 número'],
  ];
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api('/auth/password', { method: 'POST', body: f });
      setClavePorDefecto(false);
      toast.success('Contraseña actualizada correctamente');
      setF({ actual: '', nueva: '' });
    } catch (ex) { toast.error(ex.message); }
  };
  return (
    <>
      <h1>Mi Perfil</h1>
      <div className="form-grid" style={{ alignItems: 'start' }}>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Cuenta y Contraseña</h3>
          <p>
            <b>Usuario:</b> {user.username}<br />
            <b>Rol:</b> {user.rol}<br />
            <b>Alcance:</b> {user.acceso_global ? 'Global (todos los cuarteles)' : (user.cuartel ? `Cuartel ${user.cuartel}` : 'Sin cuartel restringido')}
          </p>
          <form onSubmit={submit}>
            <label>Contraseña Actual</label><input type="password" autoComplete="current-password" value={f.actual} onChange={(e) => setF({ ...f, actual: e.target.value })} />
            <label style={{ marginTop: 10 }}>Nueva Contraseña</label><input type="password" autoComplete="new-password" value={f.nueva} onChange={(e) => setF({ ...f, nueva: e.target.value })} />
            <div className="pw-checks">
              {checks.map(([ok, lbl]) => (
                <span key={lbl} style={{ color: ok ? 'var(--verde)' : 'var(--gris)' }}>{ok ? '✓' : '○'} {lbl}</span>
              ))}
            </div>
            <button className="btn primary" style={{ marginTop: 12 }}>Cambiar Contraseña</button>
          </form>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }} className="heading-ico"><Icon name="sliders" size={16} /> Apariencia y Personalización</h3>
          <PersonalizarPanel />
        </div>
      </div>
    </>
  );
}
