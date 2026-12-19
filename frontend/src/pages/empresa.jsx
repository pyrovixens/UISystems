import { useEffect, useRef, useState } from 'react';
import { api, fetchApiPdfBlob, downloadApiPdf, openApiPdf } from '../api.js';
import { useBrand, MiningIcon } from '../brand.jsx';
import { Modal, useUi } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';

/** Convierte cualquier imagen (PNG, JPG, WebP, SVG) a PNG optimizado (máx 520x220) compatible con Web y PDFKit. */
function normalizeLogoFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      return reject(new Error('Seleccione un archivo de imagen válido (PNG, JPG, WebP o SVG).'));
    }
    if (file.size > 8 * 1024 * 1024) {
      return reject(new Error('La imagen supera el máximo permitido (8 MB).'));
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('No se pudo procesar la imagen. Intente con formato PNG o JPG.'));
      img.onload = () => {
        const maxW = 720;
        const maxH = 320;
        const scale = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.length > 700000) {
          // Si sigue siendo muy grande (fotografía compleja), re-escala ligeramente
          const canvas2 = document.createElement('canvas');
          canvas2.width = Math.max(1, Math.round(w * 0.7));
          canvas2.height = Math.max(1, Math.round(h * 0.7));
          canvas2.getContext('2d').drawImage(img, 0, 0, canvas2.width, canvas2.height);
          dataUrl = canvas2.toDataURL('image/png');
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function PdfLogoPreviewModal({ onClose }) {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    let revokeFn = null;
    fetchApiPdfBlob('/config/empresa/pdf-prueba', 'vista-previa-encabezado.pdf')
      .then(({ url: blobUrl, revoke }) => {
        if (!alive) { revoke(); return; }
        revokeFn = revoke;
        setUrl(blobUrl);
      })
      .catch((e) => { if (alive) setErr(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; revokeFn?.(); };
  }, []);

  return (
    <Modal
      title="Vista Previa en PDF · Logo y Encabezado"
      large
      onClose={onClose}
      footer={(close) => (
        <>
          <button type="button" className="btn" onClick={() => downloadApiPdf('/config/empresa/pdf-prueba', 'vista-previa-encabezado.pdf')}>
            <Icon name="download" size={14} /> Descargar PDF
          </button>
          <button type="button" className="btn" onClick={() => openApiPdf('/config/empresa/pdf-prueba')}>
            <Icon name="fileText" size={14} /> Abrir en Pestaña
          </button>
          <button type="button" className="btn primary" onClick={() => close()}>Cerrar</button>
        </>
      )}
    >
      <div className="pdf-preview-wrap">
        {loading && <p className="muted" style={{ padding: 24, textAlign: 'center' }}>Generando vista previa PDF…</p>}
        {err && <div className="error">{err}</div>}
        {!loading && !err && url && <iframe title="Vista previa PDF" src={url} className="pdf-preview-frame" />}
      </div>
    </Modal>
  );
}

export function EmpresaConfig() {
  const { brand, setBrand } = useBrand();
  const { toast } = useUi();
  const fileRef = useRef(null);

  const [nombre, setNombre] = useState(brand?.nombre || 'IUP Sistema');
  const [subtitulo, setSubtitulo] = useState(brand?.subtitulo || 'Sistema de Gestión de Posturas');
  const [logoData, setLogoData] = useState(brand?.logo_data || null);
  const [escalaWeb, setEscalaWeb] = useState(Number(brand?.logo_escala_web) || 100);
  const [escalaPdf, setEscalaPdf] = useState(Number(brand?.logo_escala_pdf) || 100);
  const [dragOver, setDragOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [showPdfPreview, setShowPdfPreview] = useState(false);

  useEffect(() => {
    setNombre(brand?.nombre || 'IUP Sistema');
    setSubtitulo(brand?.subtitulo || '');
    setLogoData(brand?.logo_data || null);
    setEscalaWeb(Number(brand?.logo_escala_web) || 100);
    setEscalaPdf(Number(brand?.logo_escala_pdf) || 100);
  }, [brand]);

  const handleFile = async (file) => {
    if (!file) return;
    setErr('');
    try {
      const normalized = await normalizeLogoFile(file);
      setLogoData(normalized);
      toast.info('Logo cargado. Pulsa "Guardar Cambios" para aplicarlo en el inicio y los PDF.');
    } catch (ex) {
      setErr(ex.message);
    }
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer?.files?.[0];
    if (f) handleFile(f);
  };

  const save = async (e) => {
    e.preventDefault();
    if (!nombre.trim()) return setErr('Ingrese el nombre de la empresa o institución.');
    setSaving(true); setErr('');
    try {
      const updated = await api('/config/empresa', {
        method: 'PUT',
        body: {
          nombre: nombre.trim(),
          subtitulo: subtitulo.trim() || null,
          logo_data: logoData,
          logo_escala_web: escalaWeb,
          logo_escala_pdf: escalaPdf,
        },
      });
      setBrand(updated);
      toast.success('Identidad y logo de empresa guardados correctamente');
    } catch (ex) {
      setErr(ex.message);
    } finally {
      setSaving(false);
    }
  };

  const dirty = (nombre.trim() !== (brand?.nombre || ''))
    || ((subtitulo.trim() || null) !== (brand?.subtitulo || null))
    || ((logoData || null) !== (brand?.logo_data || null))
    || (Number(escalaWeb) !== (Number(brand?.logo_escala_web) || 100))
    || (Number(escalaPdf) !== (Number(brand?.logo_escala_pdf) || 100));

  const stepScale = (setter, delta) => setter((v) => Math.min(220, Math.max(50, Number(v) + delta)));

  return (
    <>
      <div className="page-head">
        <h1><Icon name="building" size={22} /> Empresa y Logo Institucional</h1>
        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => setShowPdfPreview(true)}
            disabled={dirty}
            title={dirty ? 'Guarde los cambios primero para ver el PDF actualizado' : 'Ver cómo queda el logo en un PDF real'}
          >
            <Icon name="eye" size={14} /> Ver PDF de Prueba
          </button>
        </div>
      </div>

      <div className="info-banner" style={{ marginBottom: 14, fontSize: '0.84rem' }}>
        El logotipo y nombre configurados aquí se mostrarán automáticamente en la <b>pantalla de inicio (login)</b>, la barra de navegación, el <b>Panel de Control</b> y el <b>encabezado de todos los PDF</b> (inventarios, cuadraturas, fallas, dotaciones y fichas de entrega firmadas).
      </div>

      {err && <div className="error">{err}</div>}

      <div className="empresa-grid">
        <form className="card" onSubmit={save}>
          <h3 style={{ marginTop: 0 }}>Datos y Logotipo</h3>
          <div className="form-grid" style={{ marginBottom: 14 }}>
            <div className="full">
              <label>Nombre de la Empresa / Institución *</label>
              <input
                required
                maxLength={120}
                value={nombre}
                placeholder="Ej: Brigada Industrial Norte · IUP Sistema"
                onChange={(e) => setNombre(e.target.value)}
              />
            </div>
            <div className="full">
              <label>Subtítulo en Pantalla de Inicio</label>
              <input
                maxLength={160}
                value={subtitulo}
                placeholder="Ej: Sistema de Gestión de Posturas y EPP"
                onChange={(e) => setSubtitulo(e.target.value)}
              />
            </div>
          </div>

          <label style={{ display: 'block', marginBottom: 6 }}>Logotipo de la Empresa</label>
          <div
            className={`logo-dropzone${dragOver ? ' drag-over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            onClick={() => fileRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              style={{ display: 'none' }}
              onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = ''; }}
            />
            {logoData ? (
              <div className="logo-drop-preview">
                <img src={logoData} alt="Logo de empresa" />
                <span className="muted" style={{ fontSize: '0.78rem' }}>Haz clic o arrastra otra imagen para reemplazar</span>
              </div>
            ) : (
              <div className="logo-drop-empty">
                <Icon name="upload" size={24} />
                <b>Haz clic o arrastra el logo de tu empresa</b>
                <span className="muted" style={{ fontSize: '0.78rem' }}>PNG con fondo transparente (recomendado), JPG, WebP o SVG</span>
              </div>
            )}
          </div>

          {logoData && (
            <div className="logo-scale-box">
              <div className="logo-scale-head">
                <b>Ajuste de Tamaño (Escala)</b>
                {(escalaWeb !== 100 || escalaPdf !== 100) && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => { setEscalaWeb(100); setEscalaPdf(100); }}
                  >
                    Restablecer 100%
                  </button>
                )}
              </div>

              <div className="logo-scale-row">
                <div className="logo-scale-meta">
                  <span>Inicio e Interfaz</span>
                  <span className="badge">{escalaWeb}%</span>
                </div>
                <div className="logo-scale-ctrl">
                  <button type="button" className="btn sm" onClick={() => stepScale(setEscalaWeb, -10)} aria-label="Reducir tamaño en inicio">−</button>
                  <input
                    type="range"
                    min="50"
                    max="220"
                    step="5"
                    value={escalaWeb}
                    onChange={(e) => setEscalaWeb(Number(e.target.value))}
                  />
                  <button type="button" className="btn sm" onClick={() => stepScale(setEscalaWeb, 10)} aria-label="Aumentar tamaño en inicio">+</button>
                </div>
              </div>

              <div className="logo-scale-row">
                <div className="logo-scale-meta">
                  <span>Encabezado de PDFs</span>
                  <span className="badge">{escalaPdf}%</span>
                </div>
                <div className="logo-scale-ctrl">
                  <button type="button" className="btn sm" onClick={() => stepScale(setEscalaPdf, -10)} aria-label="Reducir tamaño en PDF">−</button>
                  <input
                    type="range"
                    min="50"
                    max="220"
                    step="5"
                    value={escalaPdf}
                    onChange={(e) => setEscalaPdf(Number(e.target.value))}
                  />
                  <button type="button" className="btn sm" onClick={() => stepScale(setEscalaPdf, 10)} aria-label="Aumentar tamaño en PDF">+</button>
                </div>
              </div>
            </div>
          )}

          <div className="actions" style={{ marginTop: 12, justifyContent: 'space-between' }}>
            <div className="actions">
              <button type="button" className="btn sm" onClick={() => fileRef.current?.click()}>
                <Icon name="upload" size={13} /> Seleccionar Archivo
              </button>
              {logoData && (
                <button type="button" className="btn sm danger" onClick={() => setLogoData(null)}>
                  × Quitar Logo
                </button>
              )}
            </div>
            <button type="submit" className="btn primary" disabled={saving || !dirty}>
              {saving ? 'Guardando…' : <><Icon name="check" size={14} /> Guardar Cambios</>}
            </button>
          </div>
          {brand?.actualizado && (
            <p className="muted" style={{ fontSize: '0.75rem', marginBottom: 0, marginTop: 10 }}>
              Última actualización: {brand.actualizado}
            </p>
          )}
        </form>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Vista Previa en Vivo</h3>

          <div className="brand-preview-label">Pantalla de Inicio (Login · {escalaWeb}%)</div>
          <div className="brand-preview-login">
            <div className="brand-preview-emblem">
              {logoData ? (
                <img
                  src={logoData}
                  alt="Preview login"
                  style={{
                    height: Math.round(52 * (escalaWeb / 100)),
                    maxHeight: 120,
                    maxWidth: Math.min(280, Math.round(180 * (escalaWeb / 100))),
                  }}
                />
              ) : <MiningIcon size={36} />}
            </div>
            <div className="brand-preview-title">{nombre || 'IUP Sistema'}</div>
            {subtitulo && <div className="brand-preview-sub">{subtitulo}</div>}
          </div>

          <div className="brand-preview-label" style={{ marginTop: 16 }}>Encabezado de Documentos PDF ({escalaPdf}%)</div>
          <div className="brand-preview-pdf">
            <div className="brand-preview-pdf-top">
              <div className="brand-preview-pdf-left">
                {logoData && (
                  <img
                    src={logoData}
                    alt="Preview PDF"
                    style={{
                      height: Math.round(28 * (escalaPdf / 100)),
                      maxWidth: Math.round(88 * (escalaPdf / 100)),
                    }}
                  />
                )}
                <span>{nombre || 'IUP Sistema'}</span>
              </div>
              <span className="brand-preview-pdf-date">Emitido: {new Date().toLocaleDateString('es-CL')}</span>
            </div>
            <div className="brand-preview-pdf-title">Ficha de Entrega de EPP N° 1</div>
            <div className="brand-preview-pdf-rule" />
          </div>
        </div>
      </div>

      {showPdfPreview && <PdfLogoPreviewModal onClose={() => setShowPdfPreview(false)} />}
    </>
  );
}
