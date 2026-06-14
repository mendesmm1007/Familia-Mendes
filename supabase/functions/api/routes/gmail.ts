// Endpoints Gmail expostos ao frontend autenticado (dentro do gate de auth).
// O callback OAuth e o poller vivem na função separada `gmail-sync`.
import { json, erro } from '../../_shared/http.ts';
import { gmailConfig } from '../../_shared/gmail.ts';
import { assinarState } from '../../_shared/oauth_state.ts';
import { sql } from '../../_shared/db.ts';

const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';

// GET /gmail/oauth/iniciar — devolve a URL de consentimento Google.
export async function oauthIniciar(): Promise<Response> {
  const cfg = gmailConfig();
  if (!cfg.clientId || !cfg.redirectUri) return erro('OAuth Gmail não configurado (GOOGLE_CLIENT_ID/REDIRECT_URI).', 500);
  const state = await assinarState();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', cfg.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', state);
  return json({ url: url.toString() });
}

// GET /gmail/estado — estado da ligação (para a UI mostrar "Ligar" vs "Ligado").
export async function oauthEstado(): Promise<Response> {
  const [row] = await sql<{ email: string; scope: string; atualizado_em: Date }[]>`
    SELECT email, scope, atualizado_em FROM gmail_oauth WHERE id = 1 LIMIT 1`;
  if (!row) return json({ ligado: false });
  return json({ ligado: true, email: row.email, scope: row.scope, atualizado_em: row.atualizado_em });
}
