import { createContext, useCallback, useContext, useEffect, useState } from 'react';

const DEFAULT_BRAND = {
  nombre: 'IUP Sistema',
  subtitulo: 'Sistema de Gestión de Posturas',
  logo_data: null,
  logo_escala_web: 100,
  logo_escala_pdf: 100,
  actualizado: null,
};

const BrandCtx = createContext({
  brand: DEFAULT_BRAND,
  setBrand: () => {},
  refreshBrand: () => {},
});

export function MiningIcon({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect width="64" height="64" rx="14" fill="#1f2937" stroke="#f59e0b" strokeWidth="2.5" />
      <path d="M19 47L43 23" stroke="#f59e0b" strokeWidth="5" strokeLinecap="round" />
      <path d="M45 47L21 23" stroke="#d97706" strokeWidth="5" strokeLinecap="round" />
      <path d="M34 14C41 16 47 22 49 29L43.5 31C41.5 25.5 37.5 21.5 32 19.5L34 14Z" fill="#f3f4f6" />
      <path d="M30 14C23 16 17 22 15 29L20.5 31C22.5 25.5 26.5 21.5 32 19.5L30 14Z" fill="#e5e7eb" />
      <circle cx="32" cy="34" r="3.2" fill="#f87171" />
    </svg>
  );
}

export function BrandProvider({ children }) {
  const [brand, setBrand] = useState(DEFAULT_BRAND);

  const refreshBrand = useCallback(() => {
    fetch('/api/config/empresa', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && d.nombre) setBrand({ ...DEFAULT_BRAND, ...d });
      })
      .catch(() => {});
  }, []);

  useEffect(() => { refreshBrand(); }, [refreshBrand]);

  useEffect(() => {
    document.title = brand?.nombre || DEFAULT_BRAND.nombre;
  }, [brand?.nombre]);

  return (
    <BrandCtx.Provider value={{ brand, setBrand, refreshBrand }}>
      {children}
    </BrandCtx.Provider>
  );
}

export const useBrand = () => useContext(BrandCtx);

/** Muestra el logo subido por la empresa (respetando su escala) o el ícono por defecto. */
export function BrandLogo({ size = 28, maxWidth = null, maxScale = 2.2, scaleOverride = null, className = '' }) {
  const { brand } = useBrand();
  if (brand?.logo_data) {
    const rawScale = Number(scaleOverride ?? brand?.logo_escala_web) || 100;
    const factor = Math.min(maxScale, Math.max(0.5, rawScale / 100));
    const h = Math.round(size * factor);
    const mw = Math.round((maxWidth || size * 3.4) * factor);
    return (
      <img
        src={brand.logo_data}
        alt={brand.nombre || 'Logo de empresa'}
        className={`brand-custom-logo${className ? ` ${className}` : ''}`}
        style={{ height: h, maxWidth: mw }}
      />
    );
  }
  return <MiningIcon size={size} />;
}

/** Renderiza el nombre de marca conservando el acento visual cuando es "IUP Sistema". */
export function BrandNameText({ name }) {
  const txt = (name || DEFAULT_BRAND.nombre).trim();
  if (txt.toLowerCase() === 'iup sistema') {
    return <>IUP <span>Sistema</span></>;
  }
  return <>{txt}</>;
}
