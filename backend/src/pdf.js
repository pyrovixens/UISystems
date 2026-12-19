import { AsyncLocalStorage } from 'node:async_hooks';
import PDFDocument from 'pdfkit';

const INSTITUCION = process.env.INSTITUCION || 'IUP Sistema';
const pdfBrandStorage = new AsyncLocalStorage();

/** Ejecuta el handler Express asociando la marca/logo de empresa actual a `pdfResponse`. */
export function pdfBrandMiddleware(getBrand) {
  return async (req, res, next) => {
    try {
      const brand = await getBrand();
      pdfBrandStorage.run(brand || null, () => next());
    } catch {
      next();
    }
  };
}

function parseLogoBuffer(logoData) {
  if (!logoData || typeof logoData !== 'string') return null;
  const match = logoData.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  try {
    const buf = Buffer.from(match[2], 'base64');
    return buf.length > 32 ? buf : null;
  } catch {
    return null;
  }
}

/** Crea un PDF con encabezado institucional (vertical u horizontal), logo de empresa y paginación. */
export function pdfResponse(res, filename, titulo, build, { landscape = false } = {}) {
  const brand = pdfBrandStorage.getStore();
  const instNombre = (brand?.nombre || '').trim() || INSTITUCION;
  const logoBuf = parseLogoBuffer(brand?.logo_data);

  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 40, bufferPages: true });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  doc.pipe(res);

  const usableW = doc.page.width - 80;
  const escalaPdf = Math.min(220, Math.max(50, Number(brand?.logo_escala_pdf) || 100)) / 100;
  const logoMaxW = Math.round(92 * escalaPdf);
  const logoMaxH = Math.round(30 * escalaPdf);
  let hasLogo = false;
  if (logoBuf) {
    try {
      doc.image(logoBuf, 40, 18, { fit: [logoMaxW, logoMaxH], align: 'left', valign: 'center' });
      hasLogo = true;
    } catch {
      hasLogo = false;
    }
  }

  if (hasLogo) {
    const midY = 18 + Math.max(8, Math.round(logoMaxH / 2 - 5));
    const nameX = 40 + logoMaxW + 10;
    const nameMaxW = Math.max(80, usableW * 0.62 - logoMaxW - 10);
    if (nameMaxW >= 95) {
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#374151').text(instNombre, nameX, midY, { align: 'left', width: nameMaxW });
    }
    doc.font('Helvetica').fontSize(8.5).fillColor('#666').text(`Emitido: ${new Date().toLocaleString('es-CL')}`, 40 + usableW / 2, midY, { align: 'right', width: usableW / 2 });
    doc.x = 40;
    doc.y = Math.max(58, 18 + logoMaxH + 10);
  } else {
    doc.font('Helvetica').fontSize(9).fillColor('#666').text(instNombre, 40, 32, { align: 'left', width: usableW / 2 });
    doc.text(`Emitido: ${new Date().toLocaleString('es-CL')}`, 40 + usableW / 2, 32, { align: 'right', width: usableW / 2 });
    doc.x = 40;
    doc.y = 50;
  }
  doc.font('Helvetica-Bold').fontSize(15).fillColor('#b91c1c').text(titulo, 40, doc.y, { align: 'center', width: usableW });
  doc.moveTo(40, doc.y + 4).lineTo(40 + usableW, doc.y + 4).strokeColor('#b91c1c').stroke();
  doc.moveDown(0.9).fillColor('#000').font('Helvetica').fontSize(9.5);

  build(doc);

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    const pw = doc.page.width - 80;
    const py = doc.page.height - 28;
    doc.fontSize(8).fillColor('#888').text(`Página ${i + 1} de ${range.count}`, 40, py, { align: 'center', width: pw });
  }
  doc.end();
}

export function kv(doc, pares) {
  for (const [k, v] of pares) {
    doc.font('Helvetica-Bold').text(`${k}: `, { continued: true }).font('Helvetica').text(v ?? '-');
  }
  doc.moveDown(0.5);
}

/** Tabla simple con auto-ajuste proporcional al ancho útil de la página. */
export function table(doc, columns, rows) {
  const x0 = 40;
  const usableW = doc.page.width - 80;
  const rawTotal = columns.reduce((a, c) => a + c.width, 0) || usableW;
  const scale = rawTotal > usableW ? usableW / rawTotal : (rawTotal < usableW * 0.92 ? usableW / rawTotal : 1);
  const cols = columns.map((c) => ({ ...c, width: Math.floor(c.width * scale) }));
  const totalW = cols.reduce((a, c) => a + c.width, 0);
  const fontSize = cols.length > 9 ? 7.8 : 8.8;
  const maxY = doc.page.height - 52;

  const rowH = (row) => Math.max(15, ...cols.map((c) =>
    doc.fontSize(fontSize).heightOfString(String(row[c.key] ?? '-'), { width: Math.max(12, c.width - 6) }) + 6));

  const header = () => {
    let x = x0;
    doc.font('Helvetica-Bold').fontSize(fontSize);
    const y = doc.y;
    const hh = Math.max(18, ...cols.map((c) => doc.heightOfString(String(c.header), { width: Math.max(12, c.width - 6) }) + 6));
    doc.rect(x0, y, totalW, hh).fill('#1f2937');
    doc.fillColor('#fff');
    for (const c of cols) { doc.text(c.header, x + 3, y + 4, { width: Math.max(12, c.width - 6) }); x += c.width; }
    doc.fillColor('#000').font('Helvetica');
    doc.y = y + hh;
  };

  header();
  rows.forEach((row, idx) => {
    doc.fontSize(fontSize);
    const h = rowH(row);
    if (doc.y + h > maxY) { doc.addPage(); header(); }
    const y = doc.y;
    if (idx % 2) doc.rect(x0, y, totalW, h).fill('#f3f4f6').fillColor('#000');
    let x = x0;
    for (const c of cols) {
      const val = row[c.key];
      if (c.color) doc.fillColor(c.color(val, row) || '#000');
      doc.text(String(val ?? '-'), x + 3, y + 3, { width: Math.max(12, c.width - 6) });
      doc.fillColor('#000');
      x += c.width;
    }
    doc.y = y + h;
  });
  if (!rows.length) doc.fontSize(9).text('Sin registros.', x0, doc.y + 4);
  doc.x = x0;
  doc.moveDown(0.8);
}

export function firmas(doc, nombres) {
  const usableW = doc.page.width - 80;
  if (doc.y > doc.page.height - 110) doc.addPage();
  doc.moveDown(2.5);
  const y = doc.y;
  const w = usableW / nombres.length;
  nombres.forEach((n, i) => {
    const x = 40 + i * w;
    doc.moveTo(x + 20, y).lineTo(x + w - 20, y).strokeColor('#000').stroke();
    doc.fontSize(9).text(n, x, y + 4, { width: w, align: 'center' });
  });
}
