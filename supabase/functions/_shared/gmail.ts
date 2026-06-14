// Cliente Gmail API (OAuth2) para Deno. Refresh de access_token a partir do
// refresh_token guardado em gmail_oauth, listagem/leitura de mensagens, download
// de anexos e gestão do label 'processado'.
import { sql } from './db.ts';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';

export function gmailConfig(): { clientId: string; clientSecret: string; redirectUri: string } {
  return {
    clientId: Deno.env.get('GOOGLE_CLIENT_ID') ?? '',
    clientSecret: Deno.env.get('GOOGLE_CLIENT_SECRET') ?? '',
    redirectUri: Deno.env.get('GOOGLE_REDIRECT_URI') ?? '',
  };
}

// base64url (Gmail) -> Uint8Array.
export function decodeBase64Url(data: string): Uint8Array {
  let s = data.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Troca o code de autorização por tokens (fluxo OAuth callback).
// deno-lint-ignore no-explicit-any
export async function trocarCodigo(code: string): Promise<any> {
  const cfg = gmailConfig();
  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!resp.ok) throw new Error(`token exchange ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  return await resp.json();
}

// Devolve um access_token válido, refrescando se expirado (margem 60s).
export async function getAccessToken(): Promise<string> {
  const [row] = await sql<{ access_token: string | null; expiry: Date | null; refresh_token: string }[]>`
    SELECT access_token, expiry, refresh_token FROM gmail_oauth WHERE id = 1 LIMIT 1`;
  if (!row) throw new Error('Gmail não ligado (sem refresh_token).');
  if (row.access_token && row.expiry && new Date(row.expiry).getTime() > Date.now() + 60_000) {
    return row.access_token;
  }
  const cfg = gmailConfig();
  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: row.refresh_token,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      grant_type: 'refresh_token',
    }),
  });
  if (!resp.ok) throw new Error(`refresh ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  const data = await resp.json();
  const expiry = new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000).toISOString();
  await sql`UPDATE gmail_oauth SET access_token = ${data.access_token}, expiry = ${expiry}, atualizado_em = now() WHERE id = 1`;
  return data.access_token;
}

async function gmailGet(token: string, path: string): Promise<Response> {
  return await fetch(`${GMAIL}${path}`, { headers: { Authorization: `Bearer ${token}` } });
}

export async function listarMensagens(token: string, query: string, maxResults = 25): Promise<string[]> {
  const resp = await gmailGet(token, `/messages?q=${encodeURIComponent(query)}&maxResults=${maxResults}`);
  if (!resp.ok) throw new Error(`messages.list ${resp.status}`);
  const data = await resp.json();
  // deno-lint-ignore no-explicit-any
  return (data.messages ?? []).map((m: any) => m.id as string);
}

// deno-lint-ignore no-explicit-any
export async function obterMensagem(token: string, id: string): Promise<any> {
  const resp = await gmailGet(token, `/messages/${id}?format=full`);
  if (!resp.ok) throw new Error(`messages.get ${resp.status}`);
  return await resp.json();
}

export async function obterAnexo(token: string, msgId: string, attId: string): Promise<Uint8Array> {
  const resp = await gmailGet(token, `/messages/${msgId}/attachments/${attId}`);
  if (!resp.ok) throw new Error(`attachments.get ${resp.status}`);
  const data = await resp.json();
  return decodeBase64Url(data.data ?? '');
}

// Garante o label e devolve o seu id (cria se não existir).
export async function garantirLabel(token: string, nome = 'processado'): Promise<string> {
  const resp = await gmailGet(token, '/labels');
  if (!resp.ok) throw new Error(`labels.list ${resp.status}`);
  const data = await resp.json();
  // deno-lint-ignore no-explicit-any
  const existente = (data.labels ?? []).find((l: any) => l.name === nome);
  if (existente) return existente.id;
  const cria = await fetch(`${GMAIL}/labels`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: nome, labelListVisibility: 'labelShow', messageListVisibility: 'show' }),
  });
  if (!cria.ok) throw new Error(`labels.create ${cria.status}`);
  return (await cria.json()).id;
}

export async function aplicarLabel(token: string, msgId: string, labelId: string): Promise<void> {
  const resp = await fetch(`${GMAIL}/messages/${msgId}/modify`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ addLabelIds: [labelId] }),
  });
  if (!resp.ok) throw new Error(`messages.modify ${resp.status}`);
}

// Anexos elegíveis (PDF/CSV/XLS/XLSX) de uma mensagem Gmail (estrutura MIME aninhada).
export interface AnexoGmail {
  filename: string;
  attachmentId: string;
  size: number;
}

// deno-lint-ignore no-explicit-any
export function extrairAnexos(msg: any): AnexoGmail[] {
  const out: AnexoGmail[] = [];
  const elegivel = /\.(pdf|csv|xlsx?|tsv)$/i;
  // deno-lint-ignore no-explicit-any
  function percorre(part: any) {
    if (!part) return;
    const filename = part.filename ?? '';
    const attId = part.body?.attachmentId;
    if (filename && attId && elegivel.test(filename)) {
      out.push({ filename, attachmentId: attId, size: part.body?.size ?? 0 });
    }
    for (const p of part.parts ?? []) percorre(p);
  }
  percorre(msg.payload);
  return out;
}

// deno-lint-ignore no-explicit-any
export function cabecalho(msg: any, nome: string): string | null {
  // deno-lint-ignore no-explicit-any
  const h = (msg.payload?.headers ?? []).find((x: any) => x.name?.toLowerCase() === nome.toLowerCase());
  return h?.value ?? null;
}
