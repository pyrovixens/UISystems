import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CrudPage, Badge } from '../components/ui.jsx';
import { CATEGORIAS, NuevaFallaModal } from '../components/modals.jsx';
import { ExcelImportModal } from '../components/excelModal.jsx';
import { openPdf, downloadExcel } from '../api.js';
import { useAuth } from '../auth.jsx';

const ESTADOS_UNIDAD = ['operativa', 'con_observaciones', 'fuera_de_servicio'];
const ESTADOS_ITEM = ['bueno', 'regular', 'danado', 'faltante'];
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
      { key: 'tipo', label: 'Tipo' }, { key: 'patente', label: 'Patente' }, { key: 'cuartel', label: 'Cuartel' },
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
        <button className="btn" onClick={() => downloadExcel(`/implementos/exportar${cat ? '?categoria=' + encodeURIComponent(cat) : ''}`, 'implementos.xlsx')}>📤 Exportar Excel</button>
        {can('implementos', 'escribir') && <button className="btn" onClick={() => setImpExcel(true)}>📥 Importar Excel</button>}
      </>}
      filters={[{ name: 'categoria', label: 'Categoría', options: CATEGORIAS }]}
      columns={[{ key: 'codigo', label: 'Código' }, { key: 'nombre', label: 'Nombre' }, { key: 'categoria', label: 'Categoría' },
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
        <button className="btn" onClick={() => downloadExcel(`/inventario/exportar${qs ? '?' + qs : ''}`, 'inventario.xlsx')}>📤 Exportar Excel</button>
        {can('inventario', 'escribir') && <button className="btn" onClick={() => setImpExcel(true)}>📥 Importar Excel</button>}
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
        { key: 'implemento', label: 'Implemento' }, { key: 'categoria', label: 'Categoría' },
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
        { name: 'fecha_vencimiento', label: 'Fecha vencimiento', type: 'date' }, { name: 'ubicacion', label: 'Ubicación en unidad' }]} />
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

export function Personal() {
  const { can } = useAuth();
  return <CrudPage resource="personal" title="Personal" defaults={{ activo: 1 }}
    filters={[{ name: 'cuartel_id', label: 'Cuartel', optionsFrom: { resource: 'cuarteles' } }]}
    columns={[{ key: 'rut', label: 'RUT' }, { key: 'nombre', label: 'Nombre', render: nombrePersona }, { key: 'rango', label: 'Rango' },
      { key: 'cargo', label: 'Cargo' }, { key: 'cuartel', label: 'Cuartel' }, { key: 'telefono', label: 'Teléfono' },
      { key: 'activo', label: 'Activo', render: (r) => (r.activo ? 'Sí' : 'No') }]}
    rowActions={(r) => can('reportes') && <button className="btn sm" title="PDF vestimenta" onClick={() => openPdf(`/vestimenta/${r.id}`)}>PDF vest.</button>}
    fields={[{ name: 'rut', label: 'RUT' }, { name: 'nombre', label: 'Nombre', required: true }, { name: 'apellido', label: 'Apellido' },
      { name: 'rango', label: 'Rango' }, { name: 'cargo', label: 'Cargo' }, { name: 'cuartel_id', label: 'Cuartel', optionsFrom: { resource: 'cuarteles' } },
      { name: 'telefono', label: 'Teléfono' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'activo', label: 'Activo', type: 'checkbox' }]} />;
}

const ESTADOS_FAENA = ['En turno', 'Fuera de Faena', 'Vacaciones', 'Licencia'];
const TURNOS_OPT = ['Turno A', 'Turno B'];
const FUNCIONES_OPT = ['Brigadista', 'Brigadista Maquinista', 'Brigadista Paramédico', 'Supervisor'];

export function Dotaciones() {
  const { can, user } = useAuth();
  const canEstadoFaena = !!(user?.acceso_global || can('revisiones', 'modificar'));
  return <CrudPage resource="dotaciones" title="Dotaciones" defaults={{ turno: 'Turno B', ...(canEstadoFaena ? { estado_faena: 'En turno' } : {}) }}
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
    ]} />;
}

export function Prendas() {
  return <CrudPage resource="prendas" title="Catálogo de Prendas"
    columns={[{ key: 'nombre', label: 'Nombre' }, { key: 'tipo', label: 'Tipo' }, { key: 'vida_util_meses', label: 'Vida útil (meses)' }, { key: 'descripcion', label: 'Descripción' }]}
    fields={[{ name: 'nombre', label: 'Nombre', required: true }, { name: 'tipo', label: 'Tipo' },
      { name: 'vida_util_meses', label: 'Vida útil (meses)', type: 'number' }, { name: 'descripcion', label: 'Descripción', type: 'textarea' }]} />;
}

export function Vestimenta() {
  return <CrudPage resource="vestimenta" title="Vestimenta del Personal" defaults={{ cantidad: 1, estado: 'bueno' }}
    filters={[{ name: 'personal_id', label: 'Personal', optionsFrom: { resource: 'personal', label: nombrePersona } }]}
    columns={[{ key: 'persona', label: 'Personal' }, { key: 'prenda', label: 'Prenda' }, { key: 'talla', label: 'Talla' },
      { key: 'cantidad', label: 'Cant.' }, { key: 'fecha_entrega', label: 'Entrega' }, { key: 'fecha_vencimiento', label: 'Vence' },
      { key: 'estado', label: 'Estado', render: (r) => <Badge v={r.estado} /> }]}
    fields={[{ name: 'personal_id', label: 'Personal', required: true, optionsFrom: { resource: 'personal', label: nombrePersona } },
      { name: 'prenda_id', label: 'Prenda', required: true, optionsFrom: { resource: 'prendas' } },
      { name: 'talla', label: 'Talla' }, { name: 'cantidad', label: 'Cantidad', type: 'number' },
      { name: 'fecha_entrega', label: 'Fecha entrega', type: 'date' }, { name: 'fecha_vencimiento', label: 'Fecha vencimiento', type: 'date' },
      { name: 'estado', label: 'Estado', type: 'select', options: ESTADOS_ITEM }]} />;
}

export function Reglas() {
  return <CrudPage resource="reglas" title="Reglas de Medidas Sugeridas" defaults={{ categoria: '*', severidad: '*' }}
    columns={[{ key: 'categoria', label: 'Categoría' }, { key: 'severidad', label: 'Severidad', render: (r) => <Badge v={r.severidad} /> },
      { key: 'medida', label: 'Medida sugerida' }, { key: 'estado_unidad', label: 'Estado unidad', render: (r) => <Badge v={r.estado_unidad} /> }]}
    fields={[{ name: 'categoria', label: 'Categoría (* = todas)', type: 'select', options: ['*', ...CATEGORIAS, 'faltante', 'infraestructura'] },
      { name: 'severidad', label: 'Severidad (* = todas)', type: 'select', options: ['*', 'baja', 'media', 'alta', 'critica'] },
      { name: 'estado_unidad', label: 'Cambiar estado de unidad a', type: 'select', options: ['con_observaciones', 'fuera_de_servicio'] },
      { name: 'medida', label: 'Medida sugerida', type: 'textarea', required: true }]} />;
}

export { CATEGORIAS };
