// Edge Function separada da `api`: trata o callback OAuth do Gmail (chamado pelo
// Google, sem JWT) e o poller `/run` (chamado pelo pg_cron, autenticado por
// CRON_SECRET). Lê emails de bancos, parseia anexos via IA e enche a fila
// `importacoes_pendentes` para revisão manual. Nunca importa directo.
import { preflight } from '../_shared/cors.ts';
import { json, erro } from '../_shared/http.ts';
import { sql } from '../_shared/db.ts';
import { verificarState } from '../_shared/oauth_state.ts';
import {
  trocarCodigo, getAccessToken, listarMensagens, obterMensagem, obterAnexo,
  garantirLabel, aplicarLabel, extrairAnexos, cabecalho,
} from '../_shared/gmail.ts';
import { parsearExtracto, sha256 } from '../_shared/extracao_ia.ts';
import { sugerirConta } from '../_shared/contas.ts';

// Remetentes de bancos/cartões a vigiar. Ajustar conforme os domínios reais.
const REMETENTES = ['santander.pt', 'bankinter.pt', 'cetelem.pt', 'traderepublic.com'];
const MAX_BYTES = 12 * 1024 * 1024;

function segmentos(url: URL): string[] {
  let p = url.pathname;
  p = p.replace(/^\/functions\/v1/, '');
  p = p.replace(/^\/gmail-sync/, '');
  return p.split('/').filter(Boolean).map(decodeURIComponent);
}

// GET /callback — o Google redirige para aqui após o consentimento.
async function oauthCallback(url: URL): Promise<Response> {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code) return new Response('Falta code', { status: 400 });
  if (!(await verificarState(state))) return new Response('State inválido ou expirado', { status: 403 });

  try {
    const tok = await trocarCodigo(code);
    if (!tok.refresh_token) {
      return new Response('Não veio refresh_token. Revoga o acesso em myaccount.google.com e tenta de novo.', { status: 400 });
    }
    // Obter o email da conta ligada.
    const perfil = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    const email = perfil.ok ? (await perfil.json()).emailAddress ?? '' : '';
    const expiry = new Date(Date.now() + (Number(tok.expires_in) || 3600) * 1000).toISOString();

    await sql`
      INSERT INTO gmail_oauth (id, email, refresh_token, access_token, expiry, scope, atualizado_em)
      VALUES (1, ${email}, ${tok.refresh_token}, ${tok.access_token}, ${expiry}, ${tok.scope ?? ''}, now())
      ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email, refresh_token = EXCLUDED.refresh_token,
        access_token = EXCLUDED.access_token, expiry = EXCLUDED.expiry,
        scope = EXCLUDED.scope, atualizado_em = now()`;

    return new Response(`<html><body style="font-family:sans-serif;padding:2rem">
      <h2>Gmail ligado (${email})</h2><p>Já podes fechar esta janela.</p></body></html>`,
      { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  } catch (e) {
    return new Response(`Erro no callback: ${String(e).slice(0, 300)}`, { status: 500 });
  }
}

// POST /run — poller. Lê emails novos, parseia anexos, enche a fila.
async function correrPoller(): Promise<Response> {
  const resultado = { criadas: 0, ignoradas: 0, erros: 0, mensagens: 0 };
  const token = await getAccessToken();
  const labelId = await garantirLabel(token, 'processado');

  const fromQuery = REMETENTES.map((r) => `from:${r}`).join(' OR ');
  const query = `(${fromQuery}) has:attachment -label:processado newer_than:30d`;
  const ids = await listarMensagens(token, query, 25);

  for (const id of ids) {
    resultado.mensagens += 1;
    try {
      const msg = await obterMensagem(token, id);
      const remetente = cabecalho(msg, 'From');
      const assunto = cabecalho(msg, 'Subject');
      const internalDate = msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : null;
      const anexos = extrairAnexos(msg);

      if (anexos.length === 0) {
        await aplicarLabel(token, id, labelId); // sem anexos elegíveis -> não revisitar
        continue;
      }

      for (const a of anexos) {
        const buf = await obterAnexo(token, id, a.attachmentId);
        const hash = await sha256(buf);

        // Dedup: já importado (definitivo) ou já na fila.
        const [impDup] = await sql<{ id: number }[]>`SELECT id FROM importacoes WHERE hash_ficheiro = ${hash} LIMIT 1`;
        const [pendDup] = await sql<{ id: number }[]>`SELECT id FROM importacoes_pendentes WHERE hash_ficheiro = ${hash} LIMIT 1`;
        if (impDup || pendDup) { resultado.ignoradas += 1; continue; }

        if (buf.length > MAX_BYTES) {
          await sql`
            INSERT INTO importacoes_pendentes (gmail_message_id, gmail_attach_id, remetente, assunto, recebido_em, nome_ficheiro, hash_ficheiro, estado, erro_msg)
            VALUES (${id}, ${a.attachmentId}, ${remetente}, ${assunto}, ${internalDate}, ${a.filename}, ${hash}, 'erro', 'Anexo demasiado grande (>12 MB)')
            ON CONFLICT (gmail_message_id, hash_ficheiro) DO NOTHING`;
          resultado.erros += 1;
          continue;
        }

        const contaInicial = sugerirConta(remetente, assunto, null);
        const res = await parsearExtracto(buf, contaInicial ?? 'desconhecida');
        if ('erro' in res) {
          await sql`
            INSERT INTO importacoes_pendentes (gmail_message_id, gmail_attach_id, remetente, assunto, recebido_em, nome_ficheiro, hash_ficheiro, estado, erro_msg)
            VALUES (${id}, ${a.attachmentId}, ${remetente}, ${assunto}, ${internalDate}, ${a.filename}, ${hash}, 'erro', ${res.erro})
            ON CONFLICT (gmail_message_id, hash_ficheiro) DO NOTHING`;
          resultado.erros += 1;
          continue;
        }

        // Refinar conta com o banco inferido pela IA.
        const conta = sugerirConta(remetente, assunto, res.banco_inferido);
        const payload = {
          transacoes: res.transacoes,
          saldo_final: res.saldo_final_detectado,
          data_extrato: res.data_extrato_detectada,
        };
        await sql`
          INSERT INTO importacoes_pendentes
            (gmail_message_id, gmail_attach_id, remetente, assunto, recebido_em, nome_ficheiro, hash_ficheiro, banco_inferido, conta_sugerida, payload_json, estado)
          VALUES (${id}, ${a.attachmentId}, ${remetente}, ${assunto}, ${internalDate}, ${a.filename}, ${hash}, ${res.banco_inferido}, ${conta}, ${JSON.stringify(payload)}::jsonb, 'pendente')
          ON CONFLICT (gmail_message_id, hash_ficheiro) DO NOTHING`;
        resultado.criadas += 1;
      }

      // Label só depois de processar todos os anexos da mensagem.
      await aplicarLabel(token, id, labelId);
    } catch (e) {
      console.error(`gmail-sync msg ${id}:`, e);
      resultado.erros += 1; // sem label -> retentativa no próximo tick (dedup por hash protege)
    }
  }

  return json(resultado);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight();
  const url = new URL(req.url);
  const seg = segmentos(url);

  if (seg[0] === 'callback' && req.method === 'GET') return await oauthCallback(url);

  if (seg[0] === 'run' && req.method === 'POST') {
    const secret = Deno.env.get('CRON_SECRET') ?? '';
    if (!secret || req.headers.get('x-cron-secret') !== secret) return erro('Não autorizado', 401);
    try {
      return await correrPoller();
    } catch (e) {
      console.error('gmail-sync run:', e);
      return erro(String(e).slice(0, 300), 500);
    }
  }

  return erro('Endpoint não encontrado', 404);
});
