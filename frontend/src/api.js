const TOKEN_KEY = 'iup_session_token';

// Limpia clave legacy antigua
try { localStorage.removeItem('postura_token'); } catch { /* ignore */ }

export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return sessionStorage.getItem(TOKEN_KEY);
  }
};
export const setToken = (t) => {
  try {
    if (t) {
      localStorage.setItem(TOKEN_KEY, t);
      sessionStorage.setItem(TOKEN_KEY, t);
    } else {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    if (t) sessionStorage.setItem(TOKEN_KEY, t);
    else sessionStorage.removeItem(TOKEN_KEY);
  }
};

let lastExpiredEmit = 0;
function emitExpired(code) {
  const now = Date.now();
  if (now - lastExpiredEmit < 1500) return;
  lastExpiredEmit = now;
  setToken(null);
  window.dispatchEvent(new CustomEvent('iup:session-expired', { detail: { code: code || 'EXPIRED' } }));
}

export async function api(path, { method = 'GET', body, silent = false } = {}) {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(silent ? { 'X-Silent-Poll': '1' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') {
    emitExpired(data.code);
    const err = new Error(data.error || 'Sesión expirada');
    err.status = 401;
    err.code = data.code;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(data.error || `Error ${res.status}`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

/** Notifica al layout que cambió la cantidad de fallas activas, revisiones o fichas de entrega pendientes. */
export const notifyFallasChanged = () => window.dispatchEvent(new Event('postura:fallas-changed'));
export const notifyRevisionesChanged = () => window.dispatchEvent(new Event('postura:revisiones-changed'));
export const notifyEntregasChanged = () => window.dispatchEvent(new Event('postura:entregas-changed'));

/** Obtiene un PDF autenticado como Blob URL (ideal para visor embebido en modal o descarga directa). */
export async function fetchApiPdfBlob(apiPath, fallbackFilename = 'documento.pdf') {
  const token = getToken();
  const res = await fetch(`/api${apiPath}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    if (res.status === 401) emitExpired(e.code);
    throw new Error(e.error || 'No se pudo generar el PDF');
  }
  const cd = res.headers.get('content-disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : fallbackFilename;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  return { url, filename, revoke: () => URL.revokeObjectURL(url) };
}

/** Descarga directa de un PDF autenticado sin abrir pestañas emergentes. */
export async function downloadApiPdf(apiPath, fallbackFilename = 'documento.pdf', onError) {
  try {
    const { url, filename, revoke } = await fetchApiPdfBlob(apiPath, fallbackFilename);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(revoke, 15000);
    return true;
  } catch (e) {
    if (onError) onError(e.message);
    else window.dispatchEvent(new CustomEvent('postura:toast', { detail: { type: 'error', msg: e.message } }));
    return false;
  }
}

/** Abre un PDF autenticado en una nueva pestaña (o lo descarga si el navegador bloquea ventanas emergentes). */
export async function openApiPdf(apiPath, onError) {
  const win = window.open('', '_blank');
  try {
    const { url, filename, revoke } = await fetchApiPdfBlob(apiPath);
    if (win && !win.closed) {
      win.location.href = url;
      setTimeout(revoke, 60000);
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(revoke, 15000);
    }
  } catch (e) {
    win?.close();
    if (onError) onError(e.message);
    else window.dispatchEvent(new CustomEvent('postura:toast', { detail: { type: 'error', msg: e.message } }));
  }
}

/** Descarga un PDF autenticado del router `/api/pdf` y lo abre en una nueva pestaña. */
export async function openPdf(path, onError) {
  return openApiPdf(`/pdf${path}`, onError);
}

/** Descarga un archivo Excel autenticado (.xlsx). */
export async function downloadExcel(path, fallbackFilename = 'exportacion.xlsx') {
  const res = await fetch(`/api/excel${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    if (res.status === 401) { emitExpired(e.code); return false; }
    window.dispatchEvent(new CustomEvent('postura:toast', { detail: { type: 'error', msg: e.error || 'No se pudo generar el Excel' } }));
    return false;
  }
  const cd = res.headers.get('content-disposition') || '';
  const match = cd.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : fallbackFilename;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

/** Envía un archivo Excel/CSV binario autenticado para vista previa o importación. */
export async function uploadExcel(path, file) {
  const res = await fetch(`/api/excel${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${getToken()}`,
      'Content-Type': 'application/octet-stream',
    },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    emitExpired(data.code);
    throw new Error(data.error || 'Sesión expirada');
  }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}
