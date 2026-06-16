// Helpers de Supabase Storage para arquivar os ficheiros importados (extractos/fotos).
// Usa SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (injectadas no runtime das Edge Functions).
// Bucket 'extratos' é privado — o acesso é sempre via URL assinado temporário.
const BASE = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
const KEY = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
const BUCKET = 'extratos';
// A service key deste projecto é do novo formato (sb_secret_, não-JWT): o Storage
// exige-a também no header `apikey`, senão devolve "Invalid Compact JWS".
const AUTH_HEADERS = { Authorization: `Bearer ${KEY}`, apikey: KEY };

// Guarda os bytes no bucket em `path` (upsert). Devolve true se gravou.
// Nunca lança: arquivar é best-effort e não deve bloquear a importação.
export async function guardarFicheiro(path: string, bytes: Uint8Array, contentType: string): Promise<boolean> {
  if (!BASE || !KEY) return false;
  try {
    const r = await fetch(`${BASE}/storage/v1/object/${BUCKET}/${path}`, {
      method: 'POST',
      headers: { ...AUTH_HEADERS, 'Content-Type': contentType || 'application/octet-stream', 'x-upsert': 'true' },
      body: bytes as BodyInit,
    });
    return r.ok;
  } catch {
    return false;
  }
}

// URL assinado temporário (default 1h) para abrir/descarregar o ficheiro.
export async function urlAssinado(path: string, nomeDownload?: string, expiraSeg = 3600): Promise<string | null> {
  if (!BASE || !KEY) return null;
  try {
    const r = await fetch(`${BASE}/storage/v1/object/sign/${BUCKET}/${path}`, {
      method: 'POST',
      headers: { ...AUTH_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: expiraSeg }),
    });
    if (!r.ok) return null;
    const d = await r.json();
    const signed = d.signedURL ?? d.signedUrl;
    if (!signed) return null;
    let u = `${BASE}/storage/v1${signed}`;
    if (nomeDownload) u += (u.includes('?') ? '&' : '?') + 'download=' + encodeURIComponent(nomeDownload);
    return u;
  } catch {
    return null;
  }
}
