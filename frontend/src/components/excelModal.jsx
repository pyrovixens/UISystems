import { useEffect, useRef, useState } from 'react';
import { downloadExcel, uploadExcel, notifyRevisionesChanged } from '../api.js';
import { Badge, Modal, useOptions, useUi, formatLabel } from './ui.jsx';
import { Icon } from './icons.jsx';
import { useAuth } from '../auth.jsx';

export function ExcelImportModal({ tipo = 'inventario', initialUnidadId = '', onClose, onDone }) {
  const { can } = useAuth();
  const { toast } = useUi();
  const fileRef = useRef(null);
  const unidades = useOptions(tipo === 'inventario' ? 'unidades' : null, (r) => `${r.codigo ? r.codigo + ' · ' : ''}${r.nombre}`);

  const [file, setFile] = useState(null);
  const [drag, setDrag] = useState(false);
  const [unidadId, setUnidadId] = useState(initialUnidadId ? String(initialUnidadId) : '');
  const [modo, setModo] = useState('actualizar');
  const [crearImplementos, setCrearImplementos] = useState(can('implementos', 'escribir'));
  const [crearUnidades, setCrearUnidades] = useState(false);
  const [colNombre, setColNombre] = useState('');
  const [preview, setPreview] = useState(null);
  const [loadingPrev, setLoadingPrev] = useState(false);
  const [importing, setImporting] = useState(false);
  const [err, setErr] = useState('');

  const buildQuery = (f) => {
    const qs = new URLSearchParams({ filename: f.name, modo });
    if (colNombre) qs.set('col_nombre', colNombre);
    if (tipo === 'inventario') {
      if (unidadId) qs.set('unidad_id', unidadId);
      qs.set('crear_implementos', crearImplementos ? '1' : '0');
      qs.set('crear_unidades', crearUnidades ? '1' : '0');
    }
    return qs.toString();
  };

  useEffect(() => {
    if (!file) { setPreview(null); return; }
    let active = true;
    setLoadingPrev(true);
    setErr('');
    uploadExcel(`/${tipo}/preview?${buildQuery(file)}`, file)
      .then((res) => { if (active) setPreview(res); })
      .catch((e) => { if (active) { setPreview(null); setErr(e.message); } })
      .finally(() => { if (active) setLoadingPrev(false); });
    return () => { active = false; };
  }, [file, unidadId, modo, crearImplementos, crearUnidades, colNombre, tipo]); // eslint-disable-line

  const pickFile = (f) => {
    if (!f) return;
    setColNombre('');
    setFile(f);
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) pickFile(f);
  };

  const confirmImport = async () => {
    if (!file || !preview?.resumen?.validas) return;
    setImporting(true);
    setErr('');
    try {
      const r = await uploadExcel(`/${tipo}/importar?${buildQuery(file)}`, file);
      const parts = [];
      if (r.creados) parts.push(`${r.creados} creados`);
      if (r.actualizados) parts.push(`${r.actualizados} actualizados`);
      if (r.implementos_creados) parts.push(`${r.implementos_creados} implementos nuevos`);
      if (r.unidades_creadas) parts.push(`${r.unidades_creadas} unidades nuevas`);
      if (r.sin_codigo) parts.push(`${r.sin_codigo} sin código (ingresar después)`);
      if (r.errores) parts.push(`${r.errores} filas con error omitidas`);
      if (tipo === 'inventario') notifyRevisionesChanged();
      toast.success(`Importación completada${tipo === 'inventario' ? ' y escalada a Supervisor' : ''}: ${parts.join(', ') || 'sin cambios'}.`, 6500);
      onDone?.(r);
      onClose();
    } catch (e) {
      setErr(e.message);
      setImporting(false);
    }
  };

  const title = tipo === 'inventario' ? 'Importar Inventario desde Excel / CSV' : 'Importar Inventario General desde Excel / CSV';
  const r = preview?.resumen;

  return (
    <Modal title={title} onClose={onClose}
      footer={(close) => <>
        <button className="btn" onClick={() => close()}>Cancelar</button>
        <button className="btn primary" disabled={!file || !r?.validas || loadingPrev || importing} onClick={confirmImport}>
          {importing ? 'Importando…' : `Importar ${r?.validas || 0} registro(s)`}
        </button>
      </>}>
      <div className="info-banner" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span>Sube un archivo <b>.xlsx</b> o <b>.csv</b> para cargar o actualizar registros de una vez. El <b>código de implemento es opcional</b>: si viene vacío podrás ingresarlo después sin generar error.</span>
        <button type="button" className="btn sm" onClick={() => downloadExcel(`/${tipo}/plantilla`, `plantilla-${tipo}.xlsx`)}>
          <Icon name="download" size={14} /> Descargar Plantilla .xlsx
        </button>
      </div>

      {err && <div className="error">{err}</div>}

      <div className="form-grid" style={{ marginBottom: 12 }}>
        {tipo === 'inventario' && (
          <div>
            <label>Unidad por defecto (si el Excel no trae columna unidad)</label>
            <select value={unidadId} onChange={(e) => setUnidadId(e.target.value)}>
              <option value="">— Usar unidad indicada en cada fila —</option>
              {unidades.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
            </select>
          </div>
        )}
        <div>
          <label>Si el registro ya existe</label>
          <select value={modo} onChange={(e) => setModo(e.target.value)}>
            <option value="actualizar">Actualizar existente</option>
            <option value="insertar">{tipo === 'inventario' ? 'Insertar siempre como fila nueva' : 'Omitir duplicados (marcar error)'}</option>
          </select>
        </div>
        {tipo === 'inventario' && can('implementos', 'escribir') && (
          <div className="full" style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <label style={{ fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 0 }}>
              <input type="checkbox" checked={crearImplementos} onChange={(e) => setCrearImplementos(e.target.checked)} />
              Crear implementos nuevos en inventario general automáticamente
            </label>
            {can('unidades', 'escribir') && (
              <label style={{ fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginBottom: 0 }}>
                <input type="checkbox" checked={crearUnidades} onChange={(e) => setCrearUnidades(e.target.checked)} />
                Crear unidades faltantes automáticamente
              </label>
            )}
          </div>
        )}
      </div>

      <input ref={fileRef} type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        style={{ display: 'none' }} onChange={(e) => pickFile(e.target.files?.[0])} />
      <div
        className={`dropzone${drag ? ' drag' : ''}${file ? ' has-file' : ''}`}
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
      >
        <div className="muted" style={{ display: 'inline-flex', padding: 6 }}><Icon name="fileSheet" size={26} /></div>
        {file
          ? <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              <span><b>{file.name}</b> <span className="muted">({(file.size / 1024).toFixed(1)} KB)</span></span>
              <button type="button" className="btn sm danger" onClick={(e) => { e.stopPropagation(); setFile(null); setPreview(null); setErr(''); if (fileRef.current) fileRef.current.value = ''; }}>× Quitar archivo</button>
            </div>
          : <div><b>Toca para elegir un archivo Excel (.xlsx) o CSV</b><div className="muted">o arrastra y suelta el archivo aquí</div></div>}
      </div>

      {loadingPrev && <p className="muted" style={{ marginTop: 10 }}>Analizando archivo y validando filas…</p>}

      {preview && !loadingPrev && (
        <div style={{ marginTop: 14 }}>
          <div className="summary-chips">
            <span className="badge">Total: {r.total}</span>
            <span className="badge b-crear">Nuevos: {r.a_crear}</span>
            <span className="badge b-actualizar">Actualizar: {r.a_actualizar}</span>
            {r.nuevos_implementos > 0 && <span className="badge b-media">+{r.nuevos_implementos} implemento(s) al inventario general</span>}
            {r.nuevas_unidades > 0 && <span className="badge b-media">+{r.nuevas_unidades} unidad(es) nuevas</span>}
            {r.sin_codigo > 0 && <span className="badge b-media">Sin código: {r.sin_codigo} (ingresar después)</span>}
            {r.errores > 0 && <span className="badge b-error">Errores: {r.errores}</span>}
          </div>
          {(r.errores > 0 || colNombre) && preview.columnas_detectadas?.length > 0 && (
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <label style={{ marginBottom: 0, fontSize: '0.8rem' }}>
                Columna con el nombre del implemento:
              </label>
              <select
                value={colNombre}
                onChange={(e) => setColNombre(e.target.value)}
                style={{ width: 'auto', minWidth: 210, padding: '5px 8px', fontSize: '0.84rem' }}
              >
                <option value="">— Detección automática —</option>
                {preview.columnas_detectadas.map((col) => (
                  <option key={col} value={col}>{col}</option>
                ))}
              </select>
              <span className="muted" style={{ fontSize: '0.76rem' }}>
                Columnas detectadas: {preview.columnas_detectadas.join(' · ')}
              </span>
            </div>
          )}

          <div className="table-wrap" style={{ maxHeight: 310, overflowY: 'auto', marginTop: 10 }}>
            <table className="responsive">
              <thead>
                {tipo === 'inventario'
                  ? <tr><th>Fila</th><th>Acción</th><th>Unidad</th><th>Código</th><th>Implemento</th><th>Esp. / Act.</th><th>Estado</th><th>Detalle</th></tr>
                  : <tr><th>Fila</th><th>Acción</th><th>Código</th><th>Nombre</th><th>Categoría</th><th>Vida útil</th><th>Detalle</th></tr>}
              </thead>
              <tbody>
                {preview.filas.map((f) => (
                  <tr key={`${f.fila}-${f.implemento_label || f.nombre}`}>
                    <td data-label="Fila">{f.fila}</td>
                    <td data-label="Acción"><Badge v={f.accion} /></td>
                    {tipo === 'inventario' ? (
                      <>
                        <td data-label="Unidad">{f.unidad_label}{f.unidad_nueva_key ? <span className="muted"> (nueva)</span> : null}</td>
                        <td data-label="Código">
                          {f.implemento_codigo
                            ? f.implemento_codigo
                            : (f.codigo_pendiente ? <span className="badge b-media">Pendiente</span> : '-')}
                        </td>
                        <td data-label="Implemento">{f.implemento_label}{f.implemento_nuevo_key ? <span className="muted"> (nuevo)</span> : null}</td>
                        <td data-label="Esp. / Act.">{f.cantidad_esperada} / {f.cantidad_actual}</td>
                        <td data-label="Estado"><Badge v={f.estado} /></td>
                      </>
                    ) : (
                      <>
                        <td data-label="Código">
                          {f.codigo
                            ? f.codigo
                            : (f.codigo_pendiente ? <span className="badge b-media">Pendiente</span> : '-')}
                        </td>
                        <td data-label="Nombre">{f.nombre}</td>
                        <td data-label="Categoría">{formatLabel(f.categoria)}</td>
                        <td data-label="Vida útil">{f.vida_util_meses ?? '-'}</td>
                      </>
                    )}
                    <td data-label="Detalle" style={{ color: f.accion === 'error' ? '#b91c1c' : undefined }}>
                      {f.motivo || (f.ubicacion || f.numero_serie || f.fecha_vencimiento
                        ? [f.numero_serie, f.fecha_vencimiento, f.ubicacion].filter(Boolean).join(' · ')
                        : (f.codigo_pendiente ? 'Listo (código pendiente)' : 'Listo'))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.truncado && <p className="muted" style={{ fontSize: '0.8rem' }}>Mostrando las primeras 250 filas; al confirmar se importarán todas las filas válidas ({r.validas}).</p>}
        </div>
      )}
    </Modal>
  );
}
