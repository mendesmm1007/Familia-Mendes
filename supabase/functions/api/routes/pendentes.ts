// Fila de importações pendentes (extractos detectados no Gmail, por confirmar).
// Confirmar reutiliza confirmarIA (insere + categoriza + emite eventos).
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { confirmarIA } from './importacao.ts';

interface Pendente {
  id: number;
  gmail_message_id: string;
  remetente: string | null;
  assunto: string | null;
  recebido_em: Date | null;
  nome_ficheiro: string;
  hash_ficheiro: string;
  banco_inferido: string | null;
  conta_sugerida: string | null;
  payload_json: Record<string, unknown>;
  estado: string;
  erro_msg: string | null;
  importacao_id: number | null;
  criada_em: Date;
}

// GET /importacoes-pendentes?estado=pendente
export async function listarPendentes(url: URL): Promise<Response> {
  const estado = url.searchParams.get('estado') ?? 'pendente';
  const rows = await sql<Pendente[]>`
    SELECT id, gmail_message_id, remetente, assunto, recebido_em, nome_ficheiro,
           hash_ficheiro, banco_inferido, conta_sugerida, payload_json, estado,
           erro_msg, importacao_id, criada_em
    FROM importacoes_pendentes
    WHERE estado = ${estado}
    ORDER BY criada_em DESC`;
  return json(rows);
}

// POST /importacoes-pendentes/:id/confirmar  { conta?, linhas? }
export async function confirmarPendente(id: number, body: Record<string, unknown>): Promise<Response> {
  const [p] = await sql<Pendente[]>`
    SELECT * FROM importacoes_pendentes WHERE id = ${id} AND estado = 'pendente' LIMIT 1`;
  if (!p) return erro('Pendente inexistente ou já decidida.', 404);

  const conta = (body.conta as string) || p.conta_sugerida;
  if (!conta) return erro('Escolhe uma conta para esta importação.');

  const payload = p.payload_json ?? {};
  const linhas = (body.linhas as Record<string, unknown>[]) ?? (payload.transacoes as Record<string, unknown>[]) ?? [];
  if (!linhas.length) return erro('Sem transacções para importar.');

  const resp = await confirmarIA({ conta, hash: p.hash_ficheiro, linhas, nome_ficheiro: p.nome_ficheiro });
  // confirmarIA devolve 400 se duplicado/erro — não marcar como confirmada nesse caso.
  if (!resp.ok) return resp;
  const data = await resp.clone().json();

  await sql`
    UPDATE importacoes_pendentes
    SET estado = 'confirmada', decidida_em = now(), importacao_id = ${data.importacao_id ?? null}
    WHERE id = ${id}`;
  return resp;
}

// POST /importacoes-pendentes/:id/rejeitar
export async function rejeitarPendente(id: number): Promise<Response> {
  const r = await sql`
    UPDATE importacoes_pendentes SET estado = 'rejeitada', decidida_em = now()
    WHERE id = ${id} AND estado IN ('pendente', 'erro')`;
  if (r.count === 0) return erro('Pendente inexistente ou já decidida.', 404);
  return json({ ok: true });
}
