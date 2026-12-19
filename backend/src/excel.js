import ExcelJS from 'exceljs';
import { db, tx, audit } from './db.js';
import { escalarRevision } from './revisiones.js';

const CATEGORIAS_VALIDAS = ['herramienta', 'epp', 'comunicaciones', 'medico', 'vehiculo', 'mobiliario', 'otro'];
const ESTADOS_VALIDOS = ['nuevo', 'bueno', 'regular', 'danado', 'faltante'];

const normKey = (s) => String(s ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().trim()
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_|_$/g, '');

const normText = (s) => String(s ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().trim();

const EMPTY_CODE_TOKENS = new Set([
  '', '-', '--', '---', '—', '–', 's/c', 's/n', 'n/a', 'na',
  'sin codigo', 'pendiente', 'ninguno', 'ninguna', 'null', 'none',
]);

const cleanCodigo = (raw) => {
  const s = String(raw ?? '').trim();
  if (!s || EMPTY_CODE_TOKENS.has(normText(s))) return null;
  return s;
};

const cellVal = (v) => {
  if (v == null) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('result' in v) return cellVal(v.result);
    if (Array.isArray(v.richText)) return v.richText.map((x) => x.text).join('');
    if ('text' in v) return String(v.text);
    return '';
  }
  return v;
};

function parseFecha(raw) {
  if (raw == null || raw === '') return { ok: true, value: null };
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getUTCFullYear();
    const m = String(raw.getUTCMonth() + 1).padStart(2, '0');
    const d = String(raw.getUTCDate()).padStart(2, '0');
    return { ok: true, value: `${y}-${m}-${d}` };
  }
  const s = String(raw).trim();
  if (!s) return { ok: true, value: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { ok: true, value: s };
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return { ok: true, value: `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}` };
  }
  return { ok: false, error: `Fecha inválida "${s}" (use AAAA-MM-DD o DD/MM/AAAA)` };
}

function parseIntOpt(raw) {
  if (raw == null || raw === '') return { ok: true, value: null };
  const n = Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return { ok: false, error: `Cantidad inválida "${raw}"` };
  return { ok: true, value: n };
}

async function getCategoriasDb() {
  try {
    const rows = await db.all('SELECT clave, nombre FROM inventario_categorias ORDER BY orden ASC, LOWER(nombre) ASC, id ASC');
    if (rows.length) return rows;
  } catch { /* fallback a lista base */ }
  return CATEGORIAS_VALIDAS.map((c) => ({ clave: c, nombre: c }));
}

function parseCategoria(raw, fallback = 'herramienta', catsDb = null) {
  const n = normText(raw);
  if (!n) return fallback;
  const nk = normKey(raw);
  if (Array.isArray(catsDb) && catsDb.length) {
    const exact = catsDb.find((c) => normText(c.clave) === n || normKey(c.clave) === nk || normText(c.nombre) === n || normKey(c.nombre) === nk);
    if (exact) return exact.clave;
  }
  if (CATEGORIAS_VALIDAS.includes(n)) return n;
  if (n.includes('epp') || n.includes('protec')) return 'epp';
  if (n.includes('comunic') || n.includes('radio')) return 'comunicaciones';
  if (n.includes('medic') || n.includes('botiquin') || n.includes('salud')) return 'medico';
  if (n.includes('vehic') || n.includes('carro') || n.includes('bomba')) return 'vehiculo';
  if (n.includes('mobil') || n.includes('ofic')) return 'mobiliario';
  if (n.includes('herram')) return 'herramienta';
  return 'otro';
}

function parseEstado(raw) {
  const n = normText(raw);
  if (!n || n === 'ok' || n === 'operativo' || n === 'optimo') return { ok: true, value: 'bueno' };
  if (n === 'danado' || n === 'malo' || n === 'averiado' || n === 'roto') return { ok: true, value: 'danado' };
  if (ESTADOS_VALIDOS.includes(n)) return { ok: true, value: n };
  return { ok: false, error: `Estado inválido "${raw}" (use nuevo, bueno, regular, danado o faltante)` };
}

function parseCsvLines(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const sample = clean.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10).join('\n');
  const semi = (sample.match(/;/g) || []).length;
  const comma = (sample.match(/,/g) || []).length;
  const delim = semi > comma ? ';' : ',';

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const HEADER_EXACT_WORDS = new Set([
  'implemento', 'implementos', 'complemento', 'complementos', 'nombre', 'nombres',
  'codigo', 'cod', 'sku', 'unidad', 'unidades', 'categoria', 'tipo', 'rubro',
  'cantidad', 'cant', 'esperada', 'esperado', 'actual', 'stock', 'dotacion',
  'estado', 'condicion', 'serie', 'serial', 'vencimiento', 'vence', 'caducidad',
  'ubicacion', 'compartimento', 'cajonera', 'bodega', 'sector', 'descripcion',
  'detalle', 'observacion', 'observaciones', 'vida', 'meses', 'equipo', 'equipos',
  'articulo', 'articulos', 'item', 'items', 'producto', 'productos', 'material',
  'materiales', 'elemento', 'elementos', 'herramienta', 'herramientas', 'insumo',
  'insumos', 'accesorio', 'accesorios', 'vehiculo', 'carro', 'oficina',
]);

const scoreHeaderRow = (vals) => {
  let score = 0;
  let nonEmpty = 0;
  const seen = new Set();
  for (const v of vals) {
    if (v == null || v instanceof Date || typeof v === 'number') continue;
    const raw = String(v).trim();
    if (!raw || /^\d+([.,]\d+)?$/.test(raw)) continue;
    nonEmpty++;
    const k = normKey(raw);
    if (!k || k.length > 48 || seen.has(k)) continue;
    seen.add(k);
    const words = k.split('_');
    if (words.some((w) => HEADER_EXACT_WORDS.has(w))) score++;
  }
  // Evita que un título de 1 sola celda gane contra una fila de encabezados real
  return nonEmpty <= 1 ? Math.min(score, 1) : score;
};

const INDEX_ONLY_COLS = new Set(['n', 'no', 'nro', 'num', 'numero', 'correlativo', 'fila', 'id']);

export async function parseSpreadsheetBuffer(buffer, filename = '') {
  if (!buffer || !buffer.length) throw Object.assign(new Error('Archivo vacío'), { status: 400 });
  const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isCsv = !isZip && (filename.toLowerCase().endsWith('.csv') || filename.toLowerCase().endsWith('.txt'));

  let matrix = [];
  if (isCsv) {
    matrix = parseCsvLines(buffer.toString('utf8'));
  } else {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buffer);
    } catch {
      // Fallback: si no es XLSX válido, intentar como CSV UTF-8
      matrix = parseCsvLines(buffer.toString('utf8'));
    }
    if (!matrix.length) {
      const sheets = wb.worksheets.filter((s) => s.state !== 'hidden' && s.state !== 'veryHidden');
      const candidates = sheets.length ? sheets : wb.worksheets;
      if (!candidates.length) throw Object.assign(new Error('El archivo Excel no contiene hojas'), { status: 400 });

      const readSheet = (ws) => {
        const rows = [];
        ws.eachRow({ includeEmpty: false }, (r, rowNum) => {
          const vals = [];
          const maxCol = Math.max(r.cellCount || 0, r.actualCellCount || 0);
          for (let c = 1; c <= maxCol; c++) vals.push(cellVal(r.getCell(c).value));
          if (vals.some((v) => v != null && String(v).trim() !== '')) rows.push({ __row: rowNum, vals });
        });
        return rows;
      };

      // Si el libro tiene varias hojas, elegir la hoja que mejor coincida con encabezados de inventario
      let bestSheetRows = [];
      let bestSheetScore = -1;
      for (const ws of candidates) {
        const rows = readSheet(ws);
        if (!rows.length) continue;
        let maxSc = 0;
        for (let i = 0; i < Math.min(rows.length, 15); i++) {
          const sc = scoreHeaderRow(rows[i].vals);
          if (sc > maxSc) maxSc = sc;
        }
        if (maxSc > bestSheetScore || (!bestSheetRows.length && rows.length)) {
          bestSheetScore = maxSc;
          bestSheetRows = rows;
        }
      }
      matrix = bestSheetRows;
    }
  }

  if (!matrix.length) throw Object.assign(new Error('El archivo no contiene filas'), { status: 400 });

  // Normalizar a { __row, vals } y detectar automáticamente la fila real de encabezados
  const normalized = matrix
    .map((m, idx) => (Array.isArray(m) ? { __row: idx + 1, vals: m } : m))
    .filter((r) => r.vals.some((v) => v != null && String(v).trim() !== ''));
  if (!normalized.length) throw Object.assign(new Error('No se encontró fila de encabezados'), { status: 400 });

  let headerIdx = 0;
  let bestScore = scoreHeaderRow(normalized[0].vals);
  const scanLimit = Math.min(normalized.length, 15);
  for (let i = 1; i < scanLimit; i++) {
    const sc = scoreHeaderRow(normalized[i].vals);
    // Si fila 0 ya tiene encabezados válidos (>=2), solo reemplazar por una fila claramente superior
    const threshold = bestScore >= 2 ? bestScore + 2 : bestScore + 1;
    if (sc >= threshold) {
      bestScore = sc;
      headerIdx = i;
    }
  }

  const headerEntry = normalized[headerIdx];
  const headersRaw = headerEntry.vals.map((v) => String(v ?? '').trim());
  const headers = headersRaw.map(normKey);
  const out = [];
  for (let i = headerIdx + 1; i < normalized.length; i++) {
    const { __row, vals } = normalized[i];
    if (!vals.some((v) => v != null && String(v).trim() !== '')) continue;
    const obj = { __row };
    let hasNonIndexData = false;
    headers.forEach((h, colIdx) => {
      if (!h) return;
      const val = vals[colIdx] ?? '';
      const trimmed = String(val).trim();
      if (trimmed !== '' && !INDEX_ONLY_COLS.has(h)) hasNonIndexData = true;
      // Si hay encabezados duplicados, conserva el primero que tenga dato
      if (!(h in obj) || String(obj[h] ?? '').trim() === '') obj[h] = val;
    });
    // Omite filas vacías pre-numeradas (solo tienen N°/correlativo y resto en blanco)
    if (!hasNonIndexData) continue;
    out.push(obj);
  }
  out.__headers = headersRaw.filter(Boolean);
  return out;
}

const pickAlias = (row, aliases) => {
  for (const a of aliases) {
    const v = row[a];
    if (v != null && String(v).trim() !== '') return v;
  }
  return '';
};

const CODIGO_IMPLEMENTO_ALIASES = [
  'implemento_codigo', 'cod_implemento', 'codigo_implemento', 'codigo_del_implemento', 'codigo_de_implemento',
  'complemento_codigo', 'cod_complemento', 'codigo_complemento', 'codigo_del_complemento', 'codigo_de_complemento',
  'codigo', 'cod', 'sku',
];

const NOMBRE_IMPLEMENTO_ALIASES = [
  'implemento_nombre', 'nombre_implemento', 'nombre_del_implemento', 'nombre_de_implemento', 'implemento',
  'nombre_complemento', 'complemento_nombre', 'nombre_del_complemento', 'nombre_de_complemento', 'complemento',
  'nombre', 'nombre_equipo', 'nombre_del_equipo', 'nombre_articulo', 'nombre_item', 'nombre_producto',
  'nombre_material', 'nombre_elemento', 'nombre_herramienta', 'nombre_insumo', 'nombre_descripcion',
  'item', 'articulo', 'equipo', 'equipamiento', 'producto', 'material', 'elemento', 'herramienta',
  'insumo', 'accesorio', 'repuesto', 'activo', 'bien',
];

const EXCLUDE_NAME_KEY = /(unidad|cuartel|responsable|persona|usuario|codigo|^cod_|_cod$|cantidad|^cant_|esperad|actual|estado|serie|venc|ubicacion|cajonera|categoria|vida_util)/;

function pickNombreImplemento(row, { allowDescripcionFallback = true, colNombre = '' } = {}) {
  if (colNombre) {
    const ck = normKey(colNombre);
    if (ck && row[ck] != null && String(row[ck]).trim() !== '') return String(row[ck]).trim();
    return '';
  }
  const direct = pickAlias(row, NOMBRE_IMPLEMENTO_ALIASES);
  if (direct !== '') return String(direct).trim();

  // Búsqueda flexible por encabezados que contengan "complemento", "implemento" o "nombre"
  const keys = Object.keys(row).filter((k) => k !== '__row' && !EXCLUDE_NAME_KEY.test(k));
  const fuzzyPriorities = [
    (k) => k.includes('complemento') || k.includes('implemento'),
    (k) => k.includes('nombre'),
    (k) => k.includes('equipo') || k.includes('articulo') || k.includes('item') || k.includes('material') || k.includes('herramienta'),
  ];
  for (const pred of fuzzyPriorities) {
    for (const k of keys) {
      if (pred(k) && row[k] != null && String(row[k]).trim() !== '') {
        return String(row[k]).trim();
      }
    }
  }

  if (allowDescripcionFallback) {
    const desc = pickAlias(row, ['descripcion', 'desc_implemento', 'descripcion_implemento', 'descripcion_complemento', 'detalle']);
    if (desc !== '') return String(desc).trim();
  }
  return '';
}

function styleHeader(ws) {
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  const headerRow = ws.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
}

const getCustomCampos = (ambito) => db.all('SELECT clave, etiqueta, tipo FROM inventario_campos WHERE ambito = ? AND sistema = 0 ORDER BY orden ASC, id ASC', ambito);
const parseExtras = (raw) => {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw) || {}; } catch { return {}; }
};

// ===================== Exportación y Plantilla: Inventario =====================
export async function buildInventarioExcel(rows, { plantilla = false } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'IUP Sistema';
  wb.created = new Date();

  const customCols = await getCustomCampos('inventario');
  const ws = wb.addWorksheet('Inventario');
  const cols = [
    { header: 'unidad_codigo', key: 'unidad_codigo', width: 15 },
    { header: 'unidad_nombre', key: 'unidad_nombre', width: 22 },
    { header: 'implemento_codigo', key: 'implemento_codigo', width: 18 },
    { header: 'implemento_nombre', key: 'implemento_nombre', width: 30 },
    { header: 'categoria', key: 'categoria', width: 16 },
    { header: 'cantidad_esperada', key: 'cantidad_esperada', width: 18 },
    { header: 'cantidad_actual', key: 'cantidad_actual', width: 16 },
    ...(plantilla ? [] : [{ header: 'diferencia', key: 'diferencia', width: 12 }]),
    { header: 'estado', key: 'estado', width: 14 },
    { header: 'numero_serie', key: 'numero_serie', width: 18 },
    { header: 'fecha_vencimiento', key: 'fecha_vencimiento', width: 18 },
    { header: 'ubicacion', key: 'ubicacion', width: 22 },
    ...customCols.map((c) => ({ header: c.etiqueta, key: c.clave, width: 20 })),
  ];
  ws.columns = cols;
  styleHeader(ws);

  const unidades = await db.all('SELECT u.codigo, u.nombre, c.nombre AS cuartel FROM unidades u LEFT JOIN cuarteles c ON c.id = u.cuartel_id ORDER BY u.nombre');
  const implementos = await db.all('SELECT codigo, nombre, categoria FROM implementos ORDER BY nombre');

  if (plantilla) {
    const u0 = unidades[0] || { codigo: 'B-1', nombre: 'Bomba B-1' };
    ws.addRow({
      unidad_codigo: u0.codigo || '', unidad_nombre: u0.nombre,
      implemento_codigo: 'H-001', implemento_nombre: 'Manguera 52 mm x 15 m', categoria: 'herramienta',
      cantidad_esperada: 10, cantidad_actual: 10, estado: 'bueno',
      numero_serie: '', fecha_vencimiento: '', ubicacion: 'Cajonera izquierda',
    });
    ws.addRow({
      unidad_codigo: u0.codigo || '', unidad_nombre: u0.nombre,
      implemento_codigo: '', implemento_nombre: 'Linterna táctica LED', categoria: 'epp',
      cantidad_esperada: 4, cantidad_actual: 4, estado: 'bueno',
      numero_serie: 'LT-001', fecha_vencimiento: '2028-06-30', ubicacion: 'Cabina',
    });
  } else {
    for (const r of rows) {
      const ex = parseExtras(r.extras || r.extras_json);
      const customVals = Object.fromEntries(customCols.map((c) => [c.clave, ex[c.clave] ?? '']));
      const row = ws.addRow({
        unidad_codigo: r.unidad_codigo || '',
        unidad_nombre: r.unidad || '',
        implemento_codigo: r.implemento_codigo || '',
        implemento_nombre: r.implemento || '',
        categoria: r.categoria || '',
        cantidad_esperada: r.cantidad_esperada ?? 0,
        cantidad_actual: r.cantidad_actual ?? 0,
        diferencia: r.diferencia ?? 0,
        estado: r.estado || 'bueno',
        numero_serie: r.numero_serie || '',
        fecha_vencimiento: r.fecha_vencimiento || '',
        ubicacion: r.ubicacion || '',
        ...customVals,
      });
      if (r.diferencia) row.getCell('diferencia').font = { bold: true, color: { argb: 'FFB91C1C' } };
      if (r.estado === 'danado' || r.estado === 'faltante') row.getCell('estado').font = { bold: true, color: { argb: 'FFB91C1C' } };
      else if (r.estado === 'regular') row.getCell('estado').font = { bold: true, color: { argb: 'FFB45309' } };
      else if (r.estado === 'bueno') row.getCell('estado').font = { color: { argb: 'FF15803D' } };
    }
  }

  // Hoja de referencia
  const ref = wb.addWorksheet('Referencia');
  ref.columns = [
    { header: 'Unidades (Código)', key: 'u_cod', width: 18 },
    { header: 'Unidades (Nombre)', key: 'u_nom', width: 24 },
    { header: 'Cuartel', key: 'u_cua', width: 20 },
    { header: 'Categorías válidas', key: 'cat', width: 20 },
    { header: 'Estados válidos', key: 'est', width: 18 },
    { header: 'Inventario general (Código)', key: 'i_cod', width: 22 },
    { header: 'Inventario general (Implemento)', key: 'i_nom', width: 32 },
  ];
  styleHeader(ref);
  const catsDb = await getCategoriasDb();
  const catLabels = catsDb.map((c) => c.nombre || c.clave);
  const maxLen = Math.max(unidades.length, catLabels.length, ESTADOS_VALIDOS.length, implementos.length);
  for (let i = 0; i < maxLen; i++) {
    ref.addRow({
      u_cod: unidades[i]?.codigo || '',
      u_nom: unidades[i]?.nombre || '',
      u_cua: unidades[i]?.cuartel || '',
      cat: catLabels[i] || '',
      est: ESTADOS_VALIDOS[i] || '',
      i_cod: implementos[i]?.codigo || '',
      i_nom: implementos[i]?.nombre || '',
    });
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ===================== Importación: Inventario =====================
export async function planInventarioImport(buffer, filename, opts = {}, userPerms = {}) {
  const rawRows = await parseSpreadsheetBuffer(buffer, filename);
  const scopedCuartelId = opts.cuartel_id ? Number(opts.cuartel_id) : null;
  const defaultUnidadId = opts.unidad_id ? Number(opts.unidad_id) : null;
  const crearImplementos = opts.crear_implementos !== false && !!userPerms.implementos?.escribir;
  const crearUnidades = opts.crear_unidades === true && !!userPerms.unidades?.escribir && !scopedCuartelId;
  const modo = opts.modo === 'insertar' ? 'insertar' : 'actualizar';
  const puedeModificar = !!userPerms.inventario?.modificar;

  const unidades = scopedCuartelId
    ? await db.all('SELECT id, codigo, nombre, cuartel_id FROM unidades WHERE cuartel_id = ?', scopedCuartelId)
    : await db.all('SELECT id, codigo, nombre, cuartel_id FROM unidades');
  const implementos = await db.all('SELECT id, codigo, nombre, categoria FROM implementos');
  const invExistente = scopedCuartelId
    ? await db.all("SELECT inv.id, inv.unidad_id, inv.implemento_id, COALESCE(inv.numero_serie, '') AS serie FROM inventario inv JOIN unidades u ON u.id = inv.unidad_id WHERE u.cuartel_id = ?", scopedCuartelId)
    : await db.all("SELECT id, unidad_id, implemento_id, COALESCE(numero_serie, '') AS serie FROM inventario");

  const uById = new Map(unidades.map((u) => [u.id, u]));
  const uByCod = new Map(unidades.filter((u) => u.codigo).map((u) => [normText(u.codigo), u]));
  const uByNom = new Map(unidades.map((u) => [normText(u.nombre), u]));

  const iByCod = new Map(implementos.filter((i) => i.codigo).map((i) => [normText(i.codigo), i]));
  const iByNom = new Map(implementos.map((i) => [normText(i.nombre), i]));

  const invByKey = new Map(invExistente.map((x) => [`${x.unidad_id}|${x.implemento_id}|${normText(x.serie)}`, x.id]));
  const customCols = await getCustomCampos('inventario');
  const catsDb = await getCategoriasDb();

  const nuevasUnidadesMap = new Map();
  const nuevosImplementosMap = new Map();
  const nuevosImpByNom = new Map();
  const nuevosImpByCod = new Map();
  const codigosActualizarMap = new Map(); // implemento.id -> nuevo codigo cuando estaba sin codigo
  const codigosAsignadosSet = new Set();
  const filas = [];

  for (const r of rawRows) {
    const errores = [];
    const uCod = cleanCodigo(pickAlias(r, ['unidad_codigo', 'cod_unidad', 'codigo_unidad']));
    const uNom = String(pickAlias(r, ['unidad_nombre', 'unidad', 'nombre_unidad', 'vehiculo', 'carro', 'oficina'])).trim();
    const iCod = cleanCodigo(pickAlias(r, CODIGO_IMPLEMENTO_ALIASES));
    const iNom = pickNombreImplemento(r, { allowDescripcionFallback: true, colNombre: opts.col_nombre || '' });
    const catRaw = pickAlias(r, ['categoria', 'tipo', 'rubro']);
    const espRaw = pickAlias(r, ['cantidad_esperada', 'esperada', 'esperado', 'cant_esperada', 'dotacion', 'objetivo']);
    const actRaw = pickAlias(r, ['cantidad_actual', 'actual', 'cantidad', 'cant_actual', 'stock', 'existencia', 'cant']);
    const estRaw = pickAlias(r, ['estado', 'condicion']);
    const serie = String(pickAlias(r, ['numero_serie', 'serie', 'n_serie', 'nro_serie', 'serial'])).trim() || null;
    const vencRaw = pickAlias(r, ['fecha_vencimiento', 'vencimiento', 'vence', 'caducidad']);
    const ubicacion = String(pickAlias(r, ['ubicacion', 'compartimento', 'cajonera', 'bodega', 'sector'])).trim() || null;

    // Resolver unidad
    let unidad = (uCod && uByCod.get(normText(uCod))) || (uNom && uByNom.get(normText(uNom))) || null;
    let unidadNuevaKey = null;
    let unidadNuevaData = null;
    if (!unidad && !uCod && !uNom && defaultUnidadId) {
      unidad = uById.get(defaultUnidadId) || null;
    }
    if (!unidad) {
      if (crearUnidades && (uNom || uCod)) {
        unidadNuevaKey = normText(uCod || uNom);
        unidadNuevaData = { key: unidadNuevaKey, codigo: uCod || null, nombre: uNom || uCod };
      } else {
        errores.push(uNom || uCod ? `Unidad "${uNom || uCod}" no existe` : 'Falta unidad (indique en el archivo o elija unidad por defecto)');
      }
    }

    // Resolver implemento (el código es opcional: si viene vacío o genérico se crea/importa sin código para ingresarlo después)
    const implemento = (iCod && iByCod.get(normText(iCod))) || (iNom && iByNom.get(normText(iNom))) || null;
    const categoria = parseCategoria(catRaw, implemento?.categoria || 'herramienta', catsDb);
    let impNuevoKey = null;
    let impNuevoData = null;
    let impCodigoEfectivo = implemento ? (implemento.codigo || codigosActualizarMap.get(implemento.id) || null) : iCod;
    let codigoParaAsignar = null;
    if (implemento && !implemento.codigo && iCod && userPerms.implementos?.modificar) {
      const codKey = normText(iCod);
      const conflictDb = iByCod.get(codKey);
      const conflictNew = nuevosImpByCod.get(codKey);
      if (!conflictDb && !conflictNew && (!codigosAsignadosSet.has(codKey) || codigosActualizarMap.get(implemento.id) === iCod)) {
        codigoParaAsignar = iCod;
        impCodigoEfectivo = iCod;
      }
    }
    if (!implemento) {
      if (!iNom && !iCod) {
        errores.push('Falta nombre del implemento');
      } else if (crearImplementos && iNom) {
        const nomKey = normText(iNom);
        const codKey = iCod ? normText(iCod) : null;
        const existingQueuedByCod = codKey ? nuevosImpByCod.get(codKey) : null;
        const existingQueuedByNom = nuevosImpByNom.get(nomKey);
        if (existingQueuedByCod && existingQueuedByCod.key !== (existingQueuedByNom?.key || `nom:${nomKey}`)) {
          errores.push(`Código "${iCod}" duplicado en el archivo (ya asignado a "${existingQueuedByCod.nombre}")`);
        } else if (existingQueuedByNom) {
          impNuevoKey = existingQueuedByNom.key;
          impNuevoData = existingQueuedByNom;
          impCodigoEfectivo = existingQueuedByNom.codigo || iCod || null;
        } else {
          impNuevoKey = `nom:${nomKey}`;
          impNuevoData = { key: impNuevoKey, codigo: iCod || null, nombre: iNom, categoria };
          impCodigoEfectivo = iCod || null;
        }
      } else if (!iNom && iCod) {
        errores.push(`Implemento con código "${iCod}" no existe en inventario general (agregue nombre para crearlo)`);
      } else {
        errores.push(`Implemento "${iNom || iCod}" no existe en inventario general`);
      }
    }

    // Cantidades
    const esp = parseIntOpt(espRaw);
    const act = parseIntOpt(actRaw);
    if (!esp.ok) errores.push(esp.error);
    if (!act.ok) errores.push(act.error);
    const cantidad_esperada = esp.value ?? act.value ?? 1;
    const cantidad_actual = act.value ?? esp.value ?? 1;

    // Estado y fecha
    const est = parseEstado(estRaw);
    if (!est.ok) errores.push(est.error);
    const venc = parseFecha(vencRaw);
    if (!venc.ok) errores.push(venc.error);

    let accion = 'crear';
    let existing_id = null;
    if (!errores.length && modo === 'actualizar' && unidad && implemento) {
      const k = `${unidad.id}|${implemento.id}|${normText(serie || '')}`;
      if (invByKey.has(k)) {
        if (puedeModificar) { accion = 'actualizar'; existing_id = invByKey.get(k); }
        else errores.push('El registro ya existe y no tiene permiso para modificar inventario');
      }
    }

    // Solo registrar nuevas unidades/implementos si la fila completa es válida
    if (!errores.length) {
      if (unidadNuevaData && !nuevasUnidadesMap.has(unidadNuevaKey)) nuevasUnidadesMap.set(unidadNuevaKey, unidadNuevaData);
      if (implemento && codigoParaAsignar && !codigosActualizarMap.has(implemento.id)) {
        codigosActualizarMap.set(implemento.id, codigoParaAsignar);
        codigosAsignadosSet.add(normText(codigoParaAsignar));
      }
      if (impNuevoData) {
        const prevQueued = nuevosImplementosMap.get(impNuevoKey);
        if (!prevQueued) {
          nuevosImplementosMap.set(impNuevoKey, impNuevoData);
          nuevosImpByNom.set(normText(impNuevoData.nombre), impNuevoData);
          if (impNuevoData.codigo) nuevosImpByCod.set(normText(impNuevoData.codigo), impNuevoData);
        } else if (!prevQueued.codigo && iCod && !nuevosImpByCod.has(normText(iCod))) {
          prevQueued.codigo = iCod;
          nuevosImpByCod.set(normText(iCod), prevQueued);
        }
      }
    } else {
      unidadNuevaKey = null;
      impNuevoKey = null;
    }

    const extras = {};
    for (const c of customCols) {
      const val = pickAlias(r, [c.clave, normKey(c.etiqueta)]);
      if (val !== '') extras[c.clave] = String(val).trim();
    }

    filas.push({
      fila: r.__row,
      accion: errores.length ? 'error' : accion,
      motivo: errores.join('; '),
      existing_id,
      unidad_id: unidad?.id ?? null,
      unidad_nueva_key: unidadNuevaKey,
      unidad_label: unidad ? unidad.nombre : (uNom || uCod || '-'),
      implemento_id: implemento?.id ?? null,
      implemento_nuevo_key: impNuevoKey,
      implemento_codigo: impCodigoEfectivo || null,
      codigo_pendiente: !errores.length && !impCodigoEfectivo,
      implemento_label: implemento ? implemento.nombre : (iNom || iCod || '-'),
      categoria,
      cantidad_esperada,
      cantidad_actual,
      estado: est.ok ? est.value : 'bueno',
      numero_serie: serie,
      fecha_vencimiento: venc.ok ? venc.value : null,
      ubicacion,
      extras,
    });
  }

  // Sincronizar códigos efectivos si una fila posterior completó el código de un implemento nuevo o existente
  for (const f of filas) {
    if (f.implemento_nuevo_key && nuevosImplementosMap.has(f.implemento_nuevo_key)) {
      const q = nuevosImplementosMap.get(f.implemento_nuevo_key);
      f.implemento_codigo = q.codigo || null;
      f.codigo_pendiente = f.accion !== 'error' && !q.codigo;
    } else if (f.implemento_id && codigosActualizarMap.has(f.implemento_id)) {
      f.implemento_codigo = codigosActualizarMap.get(f.implemento_id);
      f.codigo_pendiente = false;
    }
  }

  const validas = filas.filter((f) => f.accion !== 'error');
  const resumen = {
    total: filas.length,
    validas: validas.length,
    errores: filas.length - validas.length,
    a_crear: filas.filter((f) => f.accion === 'crear').length,
    a_actualizar: filas.filter((f) => f.accion === 'actualizar').length,
    nuevos_implementos: nuevosImplementosMap.size,
    nuevas_unidades: nuevasUnidadesMap.size,
    sin_codigo: validas.filter((f) => f.codigo_pendiente).length,
  };

  return {
    resumen,
    filas,
    columnas_detectadas: rawRows.__headers || [],
    nuevas_unidades: [...nuevasUnidadesMap.values()],
    nuevos_implementos: [...nuevosImplementosMap.values()],
    codigos_actualizar: [...codigosActualizarMap.entries()].map(([id, codigo]) => ({ id, codigo })),
  };
}

export async function executeInventarioImport(plan, user) {
  const validas = plan.filas.filter((f) => f.accion !== 'error');
  if (!validas.length) throw Object.assign(new Error('No hay filas válidas para importar'), { status: 400 });

  const stats = await tx(async () => {
    const createdUnits = new Map();
    for (const u of plan.nuevas_unidades) {
      const r = await db.run('INSERT INTO unidades (codigo, nombre, tipo, estado) VALUES (?, ?, ?, ?)', u.codigo || null, u.nombre, 'vehiculo', 'operativa');
      createdUnits.set(u.key, Number(r.lastInsertRowid));
    }

    const createdImps = new Map();
    for (const imp of plan.nuevos_implementos) {
      const r = await db.run('INSERT INTO implementos (codigo, nombre, categoria) VALUES (?, ?, ?)', imp.codigo || null, imp.nombre, imp.categoria);
      createdImps.set(imp.key, Number(r.lastInsertRowid));
    }

    for (const upd of (plan.codigos_actualizar || [])) {
      await db.run("UPDATE implementos SET codigo = ? WHERE id = ? AND (codigo IS NULL OR TRIM(codigo) = '')", upd.codigo, upd.id);
    }

    let creados = 0;
    let actualizados = 0;
    for (const f of validas) {
      const unidadId = f.unidad_id ?? createdUnits.get(f.unidad_nueva_key);
      const impId = f.implemento_id ?? createdImps.get(f.implemento_nuevo_key);
      const hasExtras = f.extras && Object.keys(f.extras).length > 0;
      if (f.accion === 'actualizar' && f.existing_id) {
        let merged = null;
        if (hasExtras) {
          const prev = parseExtras((await db.get('SELECT extras_json FROM inventario WHERE id = ?', f.existing_id))?.extras_json);
          merged = JSON.stringify({ ...prev, ...f.extras });
        }
        await db.run(`UPDATE inventario
          SET cantidad_esperada = ?, cantidad_actual = ?, estado = ?, fecha_vencimiento = ?, ubicacion = ?, extras_json = COALESCE(?, extras_json)
          WHERE id = ?`, f.cantidad_esperada, f.cantidad_actual, f.estado, f.fecha_vencimiento, f.ubicacion, merged, f.existing_id);
        actualizados++;
      } else {
        await db.run(`INSERT INTO inventario
          (unidad_id, implemento_id, cantidad_esperada, cantidad_actual, numero_serie, estado, fecha_vencimiento, ubicacion, extras_json)
          VALUES (?,?,?,?,?,?,?,?,?)`,
          unidadId, impId, f.cantidad_esperada, f.cantidad_actual, f.numero_serie, f.estado, f.fecha_vencimiento, f.ubicacion, hasExtras ? JSON.stringify(f.extras) : null);
        creados++;
      }
    }
    return {
      creados,
      actualizados,
      implementos_creados: createdImps.size,
      unidades_creadas: createdUnits.size,
      errores: plan.resumen.errores,
      unidad_ids: [...new Set(validas.map((f) => f.unidad_id ?? createdUnits.get(f.unidad_nueva_key)).filter(Boolean))],
      muestra: validas.slice(0, 15).map((f) => ({
        unidad: f.unidad_label,
        implemento: f.implemento_label,
        accion: f.accion,
        cantidad_esperada: f.cantidad_esperada,
        cantidad_actual: f.cantidad_actual,
        estado: f.estado,
      })),
    };
  });

  const revision_id = await escalarRevision({
    tipo: 'importacion_inventario',
    prioridad: stats.errores > 0 ? 'alta' : 'media',
    unidad_id: stats.unidad_ids.length === 1 ? stats.unidad_ids[0] : null,
    referencia_modulo: 'inventario',
    titulo: `Carga masiva Excel: ${stats.creados} nuevo(s), ${stats.actualizados} actualizado(s)`,
    resumen: [
      `${stats.creados} creados`,
      `${stats.actualizados} actualizados`,
      stats.implementos_creados ? `${stats.implementos_creados} implemento(s) nuevos` : null,
      stats.unidades_creadas ? `${stats.unidades_creadas} unidad(es) nuevas` : null,
      stats.errores ? `${stats.errores} fila(s) con error omitidas` : null,
    ].filter(Boolean).join(' · '),
    detalle: {
      creados: stats.creados,
      actualizados: stats.actualizados,
      implementos_creados: stats.implementos_creados,
      unidades_creadas: stats.unidades_creadas,
      errores: stats.errores,
      muestra: stats.muestra,
    },
  }, user);

  const publicStats = {
    creados: stats.creados,
    actualizados: stats.actualizados,
    implementos_creados: stats.implementos_creados,
    unidades_creadas: stats.unidades_creadas,
    sin_codigo: plan.resumen.sin_codigo || 0,
    errores: stats.errores,
    revision_id,
  };
  await audit(user, 'importar_excel', 'inventario', null, publicStats);
  return { ok: true, ...publicStats };
}

// ===================== Exportación, Plantilla e Importación: Catálogo de Implementos =====================
export async function buildImplementosExcel(rows, { plantilla = false } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'IUP Sistema';
  const ws = wb.addWorksheet('Implementos');
  ws.columns = [
    { header: 'codigo', key: 'codigo', width: 16 },
    { header: 'nombre', key: 'nombre', width: 32 },
    { header: 'categoria', key: 'categoria', width: 18 },
    ...(plantilla ? [] : [
      { header: 'total_esperado', key: 'total_esperado', width: 15 },
      { header: 'total_actual', key: 'total_actual', width: 16 },
      { header: 'total_faltantes', key: 'total_faltantes', width: 15 },
      { header: 'total_sobrantes', key: 'total_sobrantes', width: 15 },
      { header: 'total_unidades', key: 'total_unidades', width: 14 },
    ]),
    { header: 'vida_util_meses', key: 'vida_util_meses', width: 18 },
    { header: 'descripcion', key: 'descripcion', width: 38 },
  ];
  styleHeader(ws);

  if (plantilla) {
    ws.addRow({ codigo: 'H-101', nombre: 'Llave de copla', categoria: 'herramienta', vida_util_meses: 60, descripcion: 'Acero forjado' });
    ws.addRow({ codigo: '', nombre: 'Guantes de rescate', categoria: 'epp', vida_util_meses: 24, descripcion: 'Código opcional (puedes ingresarlo después)' });
  } else {
    for (const r of rows) {
      const row = ws.addRow({
        codigo: r.codigo || '',
        nombre: r.nombre,
        categoria: r.categoria || 'herramienta',
        total_esperado: r.total_esperado ?? 0,
        total_actual: r.total_actual ?? 0,
        total_faltantes: r.total_faltantes ?? 0,
        total_sobrantes: r.total_sobrantes ?? 0,
        total_unidades: r.total_unidades ?? 0,
        vida_util_meses: r.vida_util_meses ?? '',
        descripcion: r.descripcion || '',
      });
      if (r.total_faltantes > 0) row.getCell('total_faltantes').font = { bold: true, color: { argb: 'FFB91C1C' } };
      if (r.total_sobrantes > 0) row.getCell('total_sobrantes').font = { bold: true, color: { argb: 'FF15803D' } };
    }
  }

  const ref = wb.addWorksheet('Referencia');
  ref.columns = [{ header: 'Categorías válidas', key: 'cat', width: 22 }];
  styleHeader(ref);
  const catsDb = await getCategoriasDb();
  for (const c of catsDb) ref.addRow({ cat: c.nombre || c.clave });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function planImplementosImport(buffer, filename, opts = {}, userPerms = {}) {
  const rawRows = await parseSpreadsheetBuffer(buffer, filename);
  const modo = opts.modo === 'insertar' ? 'insertar' : 'actualizar';
  const puedeModificar = !!userPerms.implementos?.modificar;
  const existentes = await db.all('SELECT id, codigo, nombre FROM implementos');
  const catsDb = await getCategoriasDb();
  const byCod = new Map(existentes.filter((i) => i.codigo).map((i) => [normText(i.codigo), i]));
  const byNom = new Map(existentes.map((i) => [normText(i.nombre), i]));

  const seenCod = new Set();
  const seenNom = new Set();
  const filas = [];
  for (const r of rawRows) {
    const errores = [];
    const codigo = cleanCodigo(pickAlias(r, CODIGO_IMPLEMENTO_ALIASES));
    const nombreDirecto = pickNombreImplemento(r, { allowDescripcionFallback: false, colNombre: opts.col_nombre || '' });
    const descripcionRaw = String(pickAlias(r, ['descripcion', 'detalle', 'observacion'])).trim() || null;
    const nombre = nombreDirecto || (opts.col_nombre ? '' : (descripcionRaw || ''));
    const categoria = parseCategoria(pickAlias(r, ['categoria', 'tipo', 'rubro']), 'herramienta', catsDb);
    const vida = parseIntOpt(pickAlias(r, ['vida_util_meses', 'vida_util', 'meses']));
    const descripcion = nombreDirecto ? descripcionRaw : null;

    if (!nombre) errores.push('Falta nombre del implemento');
    if (!vida.ok) errores.push(vida.error);
    if (codigo && seenCod.has(normText(codigo))) errores.push(`Código "${codigo}" duplicado dentro del archivo`);
    if (nombre && seenNom.has(normText(nombre))) errores.push(`Nombre "${nombre}" duplicado dentro del archivo`);
    if (codigo) seenCod.add(normText(codigo));
    if (nombre) seenNom.add(normText(nombre));

    let accion = 'crear';
    let existing_id = null;
    const matchByCod = codigo ? byCod.get(normText(codigo)) : null;
    const matchByNom = nombre ? byNom.get(normText(nombre)) : null;
    const match = matchByCod || matchByNom || null;
    if (!errores.length && matchByNom && matchByCod && matchByCod.id !== matchByNom.id) {
      errores.push(`Código "${codigo}" ya pertenece a "${matchByCod.nombre}"`);
    } else if (!errores.length && match) {
      if (modo === 'actualizar') {
        if (puedeModificar) { accion = 'actualizar'; existing_id = match.id; }
        else errores.push('Ya existe y no tiene permiso para modificar');
      } else {
        errores.push(`Ya existe "${match.nombre}" en inventario general`);
      }
    }

    const codigoEfectivo = codigo || match?.codigo || null;
    filas.push({
      fila: r.__row,
      accion: errores.length ? 'error' : accion,
      motivo: errores.join('; '),
      existing_id,
      codigo: codigoEfectivo,
      codigo_pendiente: !errores.length && !codigoEfectivo,
      nombre: nombre || '-',
      categoria,
      vida_util_meses: vida.ok ? vida.value : null,
      descripcion,
    });
  }

  const validas = filas.filter((f) => f.accion !== 'error');
  return {
    resumen: {
      total: filas.length,
      validas: validas.length,
      errores: filas.length - validas.length,
      a_crear: filas.filter((f) => f.accion === 'crear').length,
      a_actualizar: filas.filter((f) => f.accion === 'actualizar').length,
      sin_codigo: validas.filter((f) => f.codigo_pendiente).length,
    },
    columnas_detectadas: rawRows.__headers || [],
    filas,
  };
}

export async function executeImplementosImport(plan, user) {
  const validas = plan.filas.filter((f) => f.accion !== 'error');
  if (!validas.length) throw Object.assign(new Error('No hay filas válidas para importar'), { status: 400 });

  const stats = await tx(async () => {
    let creados = 0;
    let actualizados = 0;
    for (const f of validas) {
      const cod = f.codigo || null;
      if (f.accion === 'actualizar' && f.existing_id) {
        await db.run('UPDATE implementos SET codigo = COALESCE(?, codigo), nombre = ?, categoria = ?, vida_util_meses = ?, descripcion = ? WHERE id = ?',
          cod, f.nombre, f.categoria, f.vida_util_meses, f.descripcion, f.existing_id);
        actualizados++;
      } else {
        await db.run('INSERT INTO implementos (codigo, nombre, categoria, vida_util_meses, descripcion) VALUES (?,?,?,?,?)',
          cod, f.nombre, f.categoria, f.vida_util_meses, f.descripcion);
        creados++;
      }
    }
    return { creados, actualizados, sin_codigo: plan.resumen.sin_codigo || 0, errores: plan.resumen.errores };
  });

  await audit(user, 'importar_excel', 'implementos', null, stats);
  return { ok: true, ...stats };
}
