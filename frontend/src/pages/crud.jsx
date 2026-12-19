import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CrudPage, Badge, Modal, useUi, formatLabel } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { CATEGORIAS, NuevaFallaModal } from '../components/modals.jsx';
import { useCategoriasInventario } from '../components/categorias.jsx';
import { ExcelImportModal } from '../components/excelModal.jsx';
import { api, openPdf, downloadExcel } from '../api.js';
import { useAuth } from '../auth.jsx';

const ESTADOS_UNIDAD = ['operativa', 'con_observaciones', 'fuera_de_servicio'];
const ESTADOS_ITEM = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'];
const nombrePersona = (r) => `${r.nombre || ''} ${r.apellido || ''}`.trim();

export function Cuarteles() {
  return <CrudPage resource="cuarteles" title="Cuarteles"
    columns={[{ key: 'codigo', label: 'Código' }, { key: 'nombre', label: 'Nombre' }, { key: 'direccion', label: 'Dirección' },
      { key: 'telefono', label: 'Teléfono' }, { key: 'total_unidades', label: 'Unidades' }]}
    fields={[{ name: 'codigo', label: 'Código' }, { name: 'nombre', label: 'Nombre', required: true },
      { name: 'direccion', label: 'Dirección' }, { name: 'telefono', label: 'Teléfono' }]} />;
}

export function Unidades() {
  const { can } = useAuth();
  return <CrudPage resource="unidades" title="Unidades / Oficinas" defaults={{ tipo: 'vehiculo', estado: 'operativa' }}
    headerActions={can('reportes') && <button className="btn" onClick={() => openPdf('/unidades')}>PDF estado</button>}
    filters={[{ name: 'cuartel_id', label: 'Cuartel', optionsFrom: { resource: 'cuarteles' } },
      { name: 'estado', label: 'Estado', options: ESTADOS_UNIDAD }, { name: 'tipo', label: 'Tipo', options: ['vehiculo', 'oficina', 'bodega'] }]}
    columns={[{ key: 'codigo', label: 'Código' },
      { key: 'nombre', label: 'Nombre', render: (r) => <Link to={`/unidades/${r.id}`} className="link-primary">{r.nombre}</Link> },
      { key: 'tipo', label: 'Tipo', render: (r) => formatLabel(r.tipo) }, { key: 'patente', label: 'Patente' }, { key: 'cuartel', label: 'Cuartel' },
      { key: 'estado', label: 'Estado', render: (r) => <Badge v={r.estado} /> },
      { key: 'fallas_abiertas', label: 'Fallas', render: (r) => (r.fallas_abiertas ? <span className="pill-count">{r.fallas_abiertas}</span> : 0) }]}
    rowActions={(r) => <>
      <Link to={`/unidades/${r.id}`} className="btn sm">Ficha</Link>
      {can('reportes') && <>
        <button className="btn sm" title="PDF inventario" onClick={() => openPdf(`/inventario/${r.id}`)}>PDF inv.</button>
        <button className="btn sm" title="PDF dotación" onClick={() => openPdf(`/dotacion/${r.id}`)}>PDF dot.</button>
      </>}
    </>}
    fields={[{ name: 'codigo', label: 'Código' }, { name: 'nombre', label: 'Nombre', required: true },
      { name: 'tipo', label: 'Tipo', options: ['vehiculo', 'oficina', 'bodega'], type: 'select' },
      { name: 'patente', label: 'Patente' }, { name: 'cuartel_id', label: 'Cuartel', optionsFrom: { resource: 'cuarteles' } },
      { name: 'estado', label: 'Estado', options: ESTADOS_UNIDAD, type: 'select' },
      { name: 'observaciones', label: 'Observaciones', type: 'textarea' }]} />;
}

export function Implementos() {
  const { can } = useAuth();
  const [searchParams] = useSearchParams();
  const [impExcel, setImpExcel] = useState(false);
  const [rev, setRev] = useState(0);
  const cat = searchParams.get('categoria') || '';
  return <>
    <CrudPage resource="implementos" title="Inventario General" defaults={{ categoria: 'herramienta' }} refreshKey={rev}
      headerActions={<>
        <button className="btn" onClick={() => downloadExcel(`/implementos/exportar${cat ? '?categoria=' + encodeURIComponent(cat) : ''}`, 'implementos.xlsx')}><Icon name="upload" size={14} /> Exportar Excel</button>
        {can('implementos', 'escribir') && <button className="btn" onClick={() => setImpExcel(true)}><Icon name="download" size={14} /> Importar Excel</button>}
      </>}
      filters={[{ name: 'categoria', label: 'Categoría', options: CATEGORIAS }]}
      columns={[{ key: 'codigo', label: 'Código' }, { key: 'nombre', label: 'Nombre' }, { key: 'categoria', label: 'Categoría', render: (r) => formatLabel(r.categoria) },
        { key: 'vida_util_meses', label: 'Vida útil (meses)' }, { key: 'descripcion', label: 'Descripción' }]}
      fields={[{ name: 'codigo', label: 'Código' }, { name: 'nombre', label: 'Nombre', required: true },
        { name: 'categoria', label: 'Categoría', options: CATEGORIAS, type: 'select' },
        { name: 'vida_util_meses', label: 'Vida útil (meses)', type: 'number' },
        { name: 'descripcion', label: 'Descripción', type: 'textarea' }]} />
    {impExcel && <ExcelImportModal tipo="implementos" onClose={() => setImpExcel(false)} onDone={() => setRev((n) => n + 1)} />}
  </>;
}

export function Inventario() {
  const { can } = useAuth();
  const [searchParams] = useSearchParams();
  const [fallaItem, setFallaItem] = useState(null);
  const [impExcel, setImpExcel] = useState(false);
  const [rev, setRev] = useState(0);
  const qs = searchParams.toString();
  return <>
    <CrudPage resource="inventario" title="Inventario por Unidad" defaults={{ cantidad_esperada: 1, cantidad_actual: 1, estado: 'bueno' }} refreshKey={rev}
      isLocked={(r) => !can('revisiones', 'modificar') && !!r.en_revision_supervisor}
      headerActions={<>
        <button className="btn" onClick={() => downloadExcel(`/inventario/exportar${qs ? '?' + qs : ''}`, 'inventario.xlsx')}><Icon name="upload" size={14} /> Exportar Excel</button>
        {can('inventario', 'escribir') && <button className="btn" onClick={() => setImpExcel(true)}><Icon name="download" size={14} /> Importar Excel</button>}
      </>}
      filters={[
        { name: 'unidad_id', label: 'Unidad', optionsFrom: { resource: 'unidades' } },
        { name: 'categoria', label: 'Categoría', options: CATEGORIAS },
        { name: 'estado', label: 'Estado', options: ESTADOS_ITEM },
        { name: 'descuadrados', label: 'Solo descuadrados', type: 'toggle' },
        { name: 'por_vencer', label: 'Por vencer (30d)', type: 'toggle' },
      ]}
      columns={[
        { key: 'unidad', label: 'Unidad', render: (r) => (can('unidades') ? <Link to={`/unidades/${r.unidad_id}`} className="link-primary">{r.unidad}</Link> : r.unidad) },
        { key: 'implemento', label: 'Implemento' }, { key: 'categoria', label: 'Categoría', render: (r) => formatLabel(r.categoria) },
        { key: 'cantidad_esperada', label: 'Esperado' }, { key: 'cantidad_actual', label: 'Actual' },
        { key: 'diferencia', label: 'Dif.', render: (r) => <b style={{ color: r.diferencia ? 'var(--danger)' : 'var(--verde)' }}>{r.diferencia > 0 ? '+' : ''}{r.diferencia}</b> },
        { key: 'estado', label: 'Estado', render: (r) => <Badge v={r.estado} /> },
        { key: 'numero_serie', label: 'Serie' }, { key: 'fecha_vencimiento', label: 'Vence' },
      ]}
      rowActions={(r) => can('fallas', 'escribir') && (
        <button className="btn sm" onClick={() => setFallaItem(r)}>Reportar falla</button>
      )}
      fields={[{ name: 'unidad_id', label: 'Unidad', required: true, optionsFrom: { resource: 'unidades' } },
        { name: 'implemento_id', label: 'Implemento', required: true, optionsFrom: { resource: 'implementos', label: (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}` } },
        { name: 'cantidad_esperada', label: 'Cantidad esperada', type: 'number' }, { name: 'cantidad_actual', label: 'Cantidad actual', type: 'number' },
        { name: 'estado', label: 'Estado', options: ESTADOS_ITEM, type: 'select' }, { name: 'numero_serie', label: 'N° serie' },
        { name: 'fecha_vencimiento', label: 'Fecha vencimiento', type: 'date', allowNoAplica: true }, { name: 'ubicacion', label: 'Ubicación en unidad' }]} />
    {fallaItem && (
      <NuevaFallaModal
        initialUnidadId={fallaItem.unidad_id}
        initialInventarioId={fallaItem.id}
        initialCategoria={fallaItem.categoria}
        onClose={() => setFallaItem(null)}
      />
    )}
    {impExcel && (
      <ExcelImportModal
        tipo="inventario"
        initialUnidadId={searchParams.get('unidad_id') || ''}
        onClose={() => setImpExcel(false)}
        onDone={() => setRev((n) => n + 1)}
      />
    )}
  </>;
}

export { Personal, Prendas, Vestimenta, PersonalFicha } from './prendas.jsx';

const ESTADOS_FAENA = ['En turno', 'Fuera de Faena', 'Vacaciones', 'Licencia'];
const TURNOS_OPT = ['Turno A', 'Turno B'];
const FUNCIONES_OPT = ['Brigadista', 'Brigadista Maquinista', 'Brigadista Paramédico', 'Supervisor'];

function CambiarPosturaMasivoModal({ selectedRows, canEstadoFaena, cuartelRestringido, onClose, onDone }) {
  const { toast } = useUi();
  const [cuarteles, setCuarteles] = useState([]);
  const [unidades, setUnidades] = useState([]);
  const [turno, setTurno] = useState(''); // '' = sin cambios
  const [estadoFaena, setEstadoFaena] = useState(''); // '' = sin cambios
  const [cuartelMode, setCuartelMode] = useState(''); // '' = sin cambios | '__clear__' | '<id>'
  const [unidadMode, setUnidadMode] = useState(''); // '' = sin cambios | '__clear__' | '<id>'
  const [funcionMode, setFuncionMode] = useState(''); // '' = sin cambios | '__clear__' | '__custom__' | '<valor>'
  const [funcionCustom, setFuncionCustom] = useState('');
  const [claveMode, setClaveMode] = useState(''); // '' = sin cambios | '__clear__' | '__set__'
  const [claveVal, setClaveVal] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!cuartelRestringido) api('/cuarteles').then(setCuarteles).catch(() => {});
    api('/unidades').then(setUnidades).catch(() => {});
  }, [cuartelRestringido]);

  const unidadesFiltradas = (cuartelMode && cuartelMode !== '__clear__')
    ? unidades.filter((u) => String(u.cuartel_id || '') === String(cuartelMode))
    : unidades;

  const buildPayload = () => {
    const body = { ids: selectedRows.map((r) => r.id) };
    const cambiosLabels = [];
    if (turno) {
      body.turno = turno;
      cambiosLabels.push(`Turno → ${turno}`);
    }
    if (canEstadoFaena && estadoFaena) {
      body.estado_faena = estadoFaena;
      cambiosLabels.push(`Estado → ${estadoFaena}`);
    }
    if (!cuartelRestringido && cuartelMode) {
      if (cuartelMode === '__clear__') {
        body.cuartel_id = null;
        cambiosLabels.push('Cuartel → S/N');
      } else {
        body.cuartel_id = Number(cuartelMode);
        const c = cuarteles.find((x) => String(x.id) === String(cuartelMode));
        cambiosLabels.push(`Cuartel → ${c ? c.nombre : cuartelMode}`);
      }
    }
    if (unidadMode) {
      if (unidadMode === '__clear__') {
        body.unidad_id = null;
        cambiosLabels.push('Máquina → Sin asignar');
      } else {
        body.unidad_id = Number(unidadMode);
        const u = unidades.find((x) => String(x.id) === String(unidadMode));
        cambiosLabels.push(`Máquina → ${u ? u.nombre : unidadMode}`);
      }
    }
    if (funcionMode) {
      if (funcionMode === '__clear__') {
        body.funcion = null;
        cambiosLabels.push('Función → Sin asignar');
      } else if (funcionMode === '__custom__') {
        if (funcionCustom.trim()) {
          body.funcion = funcionCustom.trim();
          cambiosLabels.push(`Función → ${funcionCustom.trim()}`);
        }
      } else {
        body.funcion = funcionMode;
        cambiosLabels.push(`Función → ${funcionMode}`);
      }
    }
    if (claveMode) {
      if (claveMode === '__clear__') {
        body.clave = null;
        cambiosLabels.push('Bravo → Sin asignar');
      } else if (claveMode === '__set__' && claveVal.trim()) {
        body.clave = claveVal.trim();
        cambiosLabels.push(`Bravo → ${claveVal.trim()}`);
      }
    }
    return { body, cambiosLabels };
  };

  const { body, cambiosLabels } = buildPayload();
  const hasChanges = cambiosLabels.length > 0;

  const submit = async (e) => {
    e.preventDefault();
    if (!hasChanges) return setErr('Selecciona al menos un campo para actualizar.');
    if (funcionMode === '__custom__' && !funcionCustom.trim()) return setErr('Escribe la función o rol personalizado.');
    if (claveMode === '__set__' && !claveVal.trim()) return setErr('Escribe el Bravo / clave a asignar.');
    setSaving(true);
    setErr('');
    try {
      const r = await api('/dotaciones/masivo', { method: 'PUT', body });
      toast.success(`Se actualizó la postura de ${r.actualizados} persona(s): ${cambiosLabels.join(' · ')}`, 6000);
      onDone();
      onClose();
    } catch (ex) {
      setErr(ex.message);
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Cambio Masivo de Postura (${selectedRows.length} persona${selectedRows.length === 1 ? '' : 's'})`}
      large
      onClose={onClose}
      footer={(close) => (
        <>
          <button type="button" className="btn" onClick={() => close()}>Cancelar</button>
          <button type="submit" form="dotacion-masivo-form" className="btn primary" disabled={saving || !hasChanges}>
            {saving ? 'Aplicando…' : `Aplicar a ${selectedRows.length} persona(s)`}
          </button>
        </>
      )}
    >
      <form id="dotacion-masivo-form" onSubmit={submit}>
        <div className="info-banner" style={{ marginBottom: 12 }}>
          Solo se modificarán los campos que selecciones. Los campos dejados en <b>«Sin cambios»</b> mantendrán el valor actual de cada persona.
        </div>

        {err && <div className="error">{err}</div>}

        <div className="form-grid">
          <div>
            <label>Turno</label>
            <select value={turno} onChange={(e) => setTurno(e.target.value)}>
              <option value="">— Sin cambios —</option>
              {TURNOS_OPT.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>

          {canEstadoFaena && (
            <div>
              <label>Estado de Faena</label>
              <select value={estadoFaena} onChange={(e) => setEstadoFaena(e.target.value)}>
                <option value="">— Sin cambios —</option>
                {ESTADOS_FAENA.map((ef) => <option key={ef} value={ef}>{ef}</option>)}
              </select>
            </div>
          )}

          {!cuartelRestringido && (
            <div>
              <label>Cuartel / Postura</label>
              <select value={cuartelMode} onChange={(e) => { setCuartelMode(e.target.value); if (unidadMode && unidadMode !== '__clear__') setUnidadMode(''); }}>
                <option value="">— Sin cambios —</option>
                <option value="__clear__">Quitar asignación (S/N)</option>
                {cuarteles.map((c) => (
                  <option key={c.id} value={c.id}>{c.codigo ? `${c.codigo} · ` : ''}{c.nombre}</option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label>Máquina / Unidad</label>
            <select value={unidadMode} onChange={(e) => setUnidadMode(e.target.value)}>
              <option value="">— Sin cambios —</option>
              <option value="__clear__">Quitar asignación (Sin asignar)</option>
              {unidadesFiltradas.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.codigo ? `${u.codigo} · ` : ''}{u.nombre}{u.cuartel && !cuartelMode ? ` (${u.cuartel})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label>Función / Rol</label>
            <select value={funcionMode} onChange={(e) => setFuncionMode(e.target.value)}>
              <option value="">— Sin cambios —</option>
              {FUNCIONES_OPT.map((fn) => <option key={fn} value={fn}>{fn}</option>)}
              <option value="__custom__">Otra función (escribir)…</option>
              <option value="__clear__">Quitar función</option>
            </select>
          </div>

          {funcionMode === '__custom__' && (
            <div>
              <label>Función / Rol personalizado *</label>
              <input
                value={funcionCustom}
                onChange={(e) => setFuncionCustom(e.target.value)}
                placeholder="Ej: Jefe de Turno, Conductor…"
              />
            </div>
          )}

          <div>
            <label>Bravo / Clave</label>
            <select value={claveMode} onChange={(e) => setClaveMode(e.target.value)}>
              <option value="">— Sin cambios —</option>
              <option value="__set__">Asignar Bravo…</option>
              <option value="__clear__">Quitar Bravo</option>
            </select>
          </div>

          {claveMode === '__set__' && (
            <div>
              <label>Nuevo Bravo / Clave *</label>
              <input
                value={claveVal}
                onChange={(e) => setClaveVal(e.target.value)}
                placeholder="Ej: Bravo 10"
              />
            </div>
          )}
        </div>

        {hasChanges && (
          <div className="card" style={{ marginTop: 12, marginBottom: 0, padding: '10px 12px' }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 600, marginBottom: 4 }}>Resumen de cambios a aplicar:</div>
            <div style={{ fontSize: '0.84rem' }}>{cambiosLabels.join(' · ')}</div>
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          <label>Personal seleccionado ({selectedRows.length})</label>
          <div className="summary-chips" style={{ maxHeight: 120, overflowY: 'auto' }}>
            {selectedRows.map((r) => (
              <span key={r.id} className="badge">
                {r.persona} ({r.turno || 'Sin turno'}{r.unidad ? ` · ${r.unidad}` : ''})
              </span>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function Dotaciones() {
  const { can, user } = useAuth();
  const { toast, confirm } = useUi();
  const canEstadoFaena = !!(user?.acceso_global || can('revisiones', 'modificar'));
  const canBulkMod = can('dotaciones', 'modificar');
  const canBulkDel = can('dotaciones', 'borrar');
  const [bulkContext, setBulkContext] = useState(null); // { selectedRows, clearSelection, reload }

  const eliminarMasivo = async ({ selectedRows, clearSelection, reload }) => {
    if (!(await confirm(`¿Eliminar ${selectedRows.length} registro(s) de dotación seleccionados? Esta acción no se puede deshacer.`, { confirmText: 'Eliminar' }))) return;
    try {
      const r = await api('/dotaciones/eliminar-masivo', {
        method: 'POST',
        body: { ids: selectedRows.map((x) => x.id) },
      });
      toast.success(`${r.eliminados} registro(s) de dotación eliminados`);
      clearSelection();
      reload();
    } catch (e) {
      toast.error(e.message);
    }
  };

  return (
    <>
      <CrudPage
        resource="dotaciones"
        title="Dotaciones"
        defaults={{ turno: 'Turno B', ...(canEstadoFaena ? { estado_faena: 'En turno' } : {}) }}
        selectable={canBulkMod || canBulkDel}
        renderBulkBar={({ selectedRows, allVisibleSelected, visibleCount, toggleSelectAll, clearSelection, reload }) => (
          <div className="bulk-bar">
            <span><b>{selectedRows.length}</b> persona{selectedRows.length === 1 ? '' : 's'} seleccionada{selectedRows.length === 1 ? '' : 's'}</span>
            <div className="actions">
              {!allVisibleSelected && visibleCount > selectedRows.length && (
                <button type="button" className="btn sm" onClick={toggleSelectAll}>
                  Seleccionar todos ({visibleCount})
                </button>
              )}
              {canBulkMod && (
                <button
                  type="button"
                  className="btn sm primary"
                  onClick={() => setBulkContext({ selectedRows, clearSelection, reload })}
                >
                  ⇄ Cambiar Postura / Editar
                </button>
              )}
              {canBulkDel && (
                <button
                  type="button"
                  className="btn sm danger"
                  onClick={() => eliminarMasivo({ selectedRows, clearSelection, reload })}
                >
                  × Eliminar
                </button>
              )}
              <button type="button" className="btn sm" onClick={clearSelection}>× Quitar</button>
            </div>
          </div>
        )}
        filters={[
          { name: 'cuartel_id', label: 'Cuartel', optionsFrom: { resource: 'cuarteles' } },
          { name: 'unidad_id', label: 'Máquina', optionsFrom: { resource: 'unidades' } },
          { name: 'turno', label: 'Turno', options: TURNOS_OPT },
          ...(canEstadoFaena ? [{ name: 'estado_faena', label: 'Estado', options: ESTADOS_FAENA }] : []),
        ]}
        columns={[
          {
            key: 'persona',
            label: 'Personal',
            render: (r) => (
              <div>
                <b>{r.persona}</b>
                {r.telefono && <div className="muted" style={{ fontSize: '0.74rem' }}>{r.telefono}</div>}
              </div>
            ),
          },
          { key: 'clave', label: 'Bravo', render: (r) => (r.clave ? <b>{r.clave}</b> : <span className="muted">—</span>) },
          { key: 'turno', label: 'Turno' },
          { key: 'funcion', label: 'Función / Rol' },
          {
            key: 'unidad',
            label: 'Máquina',
            render: (r) => (r.unidad_id
              ? (can('unidades') ? <Link to={`/unidades/${r.unidad_id}`} className="link-primary">{r.unidad}</Link> : r.unidad)
              : <span className="muted">Sin asignar</span>),
          },
          { key: 'cuartel', label: 'Cuartel', render: (r) => r.cuartel || <span className="muted">S/N</span> },
          ...(canEstadoFaena ? [{ key: 'estado_faena', label: 'Estado', render: (r) => <Badge v={r.estado_faena} /> }] : []),
        ]}
        fields={[
          { name: 'personal_id', label: 'Personal', required: true, optionsFrom: { resource: 'personal', label: nombrePersona } },
          { name: 'clave', label: 'Bravo', placeholder: 'Ej: Bravo 10 (dejar vacío si no aplica)' },
          { name: 'turno', label: 'Turno', type: 'select', options: TURNOS_OPT, required: true },
          { name: 'funcion', label: 'Función / Rol', placeholder: 'Ej: Brigadista Maquinista', suggestions: FUNCIONES_OPT },
          { name: 'unidad_id', label: 'Máquina', emptyLabel: '— Sin asignar —', optionsFrom: { resource: 'unidades' } },
          { name: 'cuartel_id', label: 'Cuartel', emptyLabel: '— S/N —', optionsFrom: { resource: 'cuarteles' } },
          ...(canEstadoFaena ? [{ name: 'estado_faena', label: 'Estado', type: 'select', options: ESTADOS_FAENA }] : []),
        ]}
      />
      {bulkContext && (
        <CambiarPosturaMasivoModal
          selectedRows={bulkContext.selectedRows}
          canEstadoFaena={canEstadoFaena}
          cuartelRestringido={!!user?.cuartel_restringido}
          onClose={() => setBulkContext(null)}
          onDone={() => {
            bulkContext.clearSelection();
            bulkContext.reload();
          }}
        />
      )}
    </>
  );
}

export function Reglas() {
  const { options: catOptions, labelOf: catLabel } = useCategoriasInventario();
  return <CrudPage resource="reglas" title="Reglas de Medidas Sugeridas" defaults={{ categoria: '*', severidad: '*' }}
    columns={[{ key: 'categoria', label: 'Categoría', render: (r) => (r.categoria === '*' ? 'Todas (*)' : catLabel(r.categoria)) }, { key: 'severidad', label: 'Severidad', render: (r) => (r.severidad === '*' ? 'Todas (*)' : <Badge v={r.severidad} />) },
      { key: 'medida', label: 'Medida sugerida' }, { key: 'estado_unidad', label: 'Estado unidad', render: (r) => <Badge v={r.estado_unidad} /> }]}
    fields={[{ name: 'categoria', label: 'Categoría (* = todas)', type: 'select', options: [{ value: '*', label: 'Todas (*)' }, ...catOptions, { value: 'faltante', label: 'Faltante' }, { value: 'infraestructura', label: 'Infraestructura' }] },
      { name: 'severidad', label: 'Severidad (* = todas)', type: 'select', options: ['*', 'baja', 'media', 'alta', 'critica'] },
      { name: 'estado_unidad', label: 'Cambiar estado de unidad a', type: 'select', options: ['con_observaciones', 'fuera_de_servicio'] },
      { name: 'medida', label: 'Medida sugerida', type: 'textarea', required: true }]} />;
}

export { CATEGORIAS };
