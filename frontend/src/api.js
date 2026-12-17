const TOKEN_KEY = 'iup_session_token';

// Limpia cualquier token antiguo persistido en localStorage para exigir login al iniciar el sistema
try { localStorage.removeItem('postura_token'); localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }

export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY));

function emitExpired(code) {
  setToken(null);
  window.dispatchEvent(new CustomEvent('iup:session-expired', { detail: { code: code || 'EXPIRED' } }));
}

export async function api(path, { method = 'GET', body, silent = false } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      ...(silent ? { 'X-Silent-Poll': '1' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') {
    emitExpired(data.code);
    throw new Error(data.error || 'Sesión expirada');
  }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

/** Notifica al layout que cambió la cantidad de fallas activas, revisiones o fichas de entrega pendientes. */
export const notifyFallasChanged = () => window.dispatchEvent(new Event('postura:fallas-changed'));
export const notifyRevisionesChanged = () => window.dispatchEvent(new Event('postura:revisiones-changed'));
export const notifyEntregasChanged = () => window.dispatchEvent(new Event('postura:entregas-changed'));

/** Descarga un PDF autenticado desde cualquier ruta `/api/...` y lo abre en una nueva pestaña. */
export async function openApiPdf(apiPath, onError) {
  const win = window.open('', '_blank');
  const res = await fetch(`/api${apiPath}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    win?.close();
    if (res.status === 401) { emitExpired(e.code); return; }
    const msg = e.error || 'No se pudo generar el PDF';
    if (onError) onError(msg);
    else window.dispatchEvent(new CustomEvent('postura:toast', { detail: { type: 'error', msg } }));
    return;
  }
  const url = URL.createObjectURL(await res.blob());
  if (win) win.location.href = url; else window.location.href = url;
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
