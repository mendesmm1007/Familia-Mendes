// Endpoints de acção (escrita) — categorizar, recategorizar, ajuste, ativo.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { eurToCentimos } from '../../_shared/money.ts';
import { emit } from '../../_shared/event_store.ts';
import { aprenderRegra, categorizarTransacoesPendentes } from '../../_shared/categorizador.ts';

export async function categorizarAuto(body: Record<string, unknown>): Promise<Response> {
  const limite = parseInt(String(body.limite ?? 1000));
  return json(await categorizarTransacoesPendentes(limite));
}

export async function categorizarRegra(body: Record<string, unknown>): Promise<Response> {
  const descritivo = body.descritivo as string;
  const categoriaId = body.categoria_id;
  if (!descritivo || !categoriaId) return erro('descritivo e categoria_id obrigatórios');
  const regra = await aprenderRegra(descritivo, Number(categoriaId), 'manual', 100);
  if (!regra) return erro('Não foi possível criar regra');
  await emit('regra_aprendida', { padrao_norm: regra.padrao_norm, categoria_id: regra.categoria_id, origem: regra.origem }, 'manual');
  return json(regra);
}

export async function recategorizarBulk(body: Record<string, unknown>): Promise<Response> {
  const ids = (body.transacao_ids as number[]) ?? [];
  const novaCat = body.categoria_id;
  if (!ids.length || !novaCat) return erro('transacao_ids e categoria_id obrigatórios');
  const cat = Number(novaCat);
  const trans = await sql<{ descricao: string }[]>`SELECT descricao FROM transacoes WHERE id = ANY(${ids})`;
  await sql`UPDATE transacoes SET categoria_id = ${cat} WHERE id = ANY(${ids})`;
  const descritivos = new Set(trans.map((t) => t.descricao));
  for (const desc of descritivos) await aprenderRegra(desc, cat, 'manual', 100);
  await emit('recategorizacao_bulk', { transacoes: ids.length, categoria_id: cat, descritivos_unicos: descritivos.size }, 'manual');
  return json({ ok: true, actualizadas: trans.length, regras_criadas: descritivos.size });
}

export async function reconciliacaoAjuste(body: Record<string, unknown>): Promise<Response> {
  const conta = body.conta as string;
  const valorEur = body.valor;
  if (!conta || valorEur === undefined || valorEur === null) return erro('conta e valor são obrigatórios');
  const descricao = (body.descricao as string) || 'Ajuste manual de reconciliação';
  const dataAj = (body.data as string) || hojeISO();
  const valorCent = eurToCentimos(Number(valorEur));
  const [cat] = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = 'Ajuste de Reconciliação' LIMIT 1`;
  const catId = cat?.id ?? null;
  const [t] = await sql<{ id: number; data: Date; descricao: string; valor: number; categoria_id: number | null; conta: string; tipo: string }[]>`
    INSERT INTO transacoes (data, descricao, valor, categoria_id, conta, tipo)
    VALUES (${dataAj}, ${descricao}, ${valorCent}, ${catId}, ${conta}, 'ajuste')
    RETURNING id, data, descricao, valor, categoria_id, conta, tipo`;
  await emit('ajuste_manual_criado', { transacao_id: t.id, conta, valor_centimos: valorCent, descricao, data: dataAj, categoria_id: t.categoria_id }, 'manual', dataAj);
  return json({ ok: true, transacao: { id: t.id, data: new Date(t.data).toISOString().slice(0, 10), descricao: t.descricao, valor: t.valor, categoria_id: t.categoria_id, conta: t.conta, tipo: t.tipo } });
}

export async function saldoCorretora(body: Record<string, unknown>): Promise<Response> {
  const moeda = (body.moeda as string) || 'EUR';
  const saldo = body.saldo;
  if (saldo === undefined || saldo === null) return erro('Saldo não fornecido');
  let v = Number(saldo);
  // O valor introduzido sao os fundos livres; a BD guarda o caixa total da conta (com o do Plano de Investimento).
  if (moeda === 'EUR') {
    const [pl] = await sql<{ v: number }[]>`
      SELECT coalesce(sum(valor), 0)::float8 AS v FROM movimentos_corretora WHERE corretora = 'xtb' AND moeda = 'EUR' AND produto = 'plano'`.catch(() => [{ v: 0 }]);
    v = Math.round((v + Math.max(0, Number(pl?.v ?? 0))) * 100) / 100;
  }
  const [ex] = await sql<{ id: number }[]>`SELECT id FROM saldos_corretora WHERE corretora = 'xtb' AND moeda = ${moeda} LIMIT 1`;
  if (ex) await sql`UPDATE saldos_corretora SET saldo = ${v}, atualizado_em = NOW() WHERE id = ${ex.id}`;
  else await sql`INSERT INTO saldos_corretora (corretora, moeda, saldo, atualizado_em) VALUES ('xtb', ${moeda}, ${v}, NOW())`;
  return json({ ok: true, moeda, saldo: v });
}

interface AtivoFull { id: number; ticker: string; nome: string; tipo: string; moeda: string; yahoo_ticker: string | null; ativo: boolean }

export async function editarAtivo(id: number, body: Record<string, unknown>): Promise<Response> {
  const [a] = await sql<AtivoFull[]>`SELECT id, ticker, nome, tipo, moeda, yahoo_ticker, ativo FROM ativos WHERE id = ${id}`;
  if (!a) return erro('Ativo não encontrado', 404);
  const nome = 'nome' in body ? String(body.nome) : a.nome;
  const tipo = 'tipo' in body ? String(body.tipo) : a.tipo;
  const yahoo = 'yahoo_ticker' in body ? ((body.yahoo_ticker as string) || null) : a.yahoo_ticker;
  const ativo = 'ativo' in body ? Boolean(body.ativo) : a.ativo;
  const [upd] = await sql<AtivoFull[]>`
    UPDATE ativos SET nome = ${nome}, tipo = ${tipo}, yahoo_ticker = ${yahoo}, ativo = ${ativo}
    WHERE id = ${id}
    RETURNING id, ticker, nome, tipo, moeda, yahoo_ticker, ativo`;
  return json({ id: upd.id, ticker: upd.ticker, nome: upd.nome, tipo: upd.tipo, moeda: upd.moeda, yahoo_ticker: upd.yahoo_ticker, ativo: upd.ativo });
}
