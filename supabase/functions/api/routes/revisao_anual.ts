// Revisao anual guiada (Nov-Dez): estado de cada passo, resposta "comprarias hoje?" por posicao e decisoes para o ano,
// gravados em objetivos.revisao_<ano>. E avaliacao das compras: cada compra face ao mesmo dinheiro no SXR8.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { obterFechosDiarios, yahooSymbol } from '../../_shared/market_data.ts';
import { noDia } from '../../_shared/fecho.ts';

// deno-lint-ignore no-explicit-any
type J = any;

// Anual: '2026'; trimestral: '2026-T4'.
const PERIODO = /^\d{4}(-T[1-4])?$/;

export async function lerRevisao(ano: string): Promise<Response> {
  if (!PERIODO.test(ano)) return erro('período inválido', 400);
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = ${'revisao_' + ano}`;
  let d: J = {};
  try { d = JSON.parse(r?.payload_json ?? '{}'); } catch (_) { /* vazio */ }
  return json({ ano, passos: d.passos ?? {}, posicoes: d.posicoes ?? {}, decisoes: d.decisoes ?? [], concluida_em: d.concluida_em ?? null });
}

// Estado de todas as revisoes (anuais e trimestrais), para o historico da pagina.
export async function listarRevisoes(): Promise<Response> {
  const rows = await sql<{ chave: string; payload_json: string }[]>`SELECT chave, payload_json FROM objetivos WHERE chave LIKE 'revisao_%'`;
  const out = rows.map((r) => {
    let d: J = {};
    try { d = JSON.parse(r.payload_json ?? '{}'); } catch (_) { /* vazio */ }
    return { periodo: r.chave.slice(8), concluida_em: d.concluida_em ?? null, passos_feitos: Object.values(d.passos ?? {}).filter((p: J) => p?.feito).length };
  }).filter((x) => PERIODO.test(x.periodo)).sort((a, b) => a.periodo < b.periodo ? 1 : -1);
  return json({ revisoes: out });
}

export async function gravarRevisao(ano: string, b: J): Promise<Response> {
  if (!PERIODO.test(ano)) return erro('período inválido', 400);
  const chave = 'revisao_' + ano;
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = ${chave}`;
  let d: J = {};
  try { d = JSON.parse(r?.payload_json ?? '{}'); } catch (_) { /* vazio */ }
  if (b.passos && typeof b.passos === 'object') d.passos = { ...(d.passos ?? {}), ...b.passos };
  if (b.posicoes && typeof b.posicoes === 'object') d.posicoes = { ...(d.posicoes ?? {}), ...b.posicoes };
  if (Array.isArray(b.decisoes)) d.decisoes = b.decisoes.map((x: unknown) => String(x).slice(0, 400)).filter(Boolean).slice(0, 30);
  if (b.concluir === true) d.concluida_em = new Date().toISOString().slice(0, 10);
  if (b.reabrir === true) d.concluida_em = null;
  await sql`INSERT INTO objetivos (chave, payload_json) VALUES (${chave}, ${JSON.stringify(d)})
    ON CONFLICT (chave) DO UPDATE SET payload_json = EXCLUDED.payload_json`;
  return json({ ok: true });
}

// Rentabilidade em EUR de uma compra ate uma data, e a do SXR8 (EUR) no mesmo periodo.
export function avaliarCompra(c: { data: string; preco: number; usd: boolean }, serie: { d: string; c: number }[], eurusd: { d: string; c: number }[], sxr8: { d: string; c: number }[], ate: string) {
  const fx = (d: string) => c.usd ? noDia(eurusd, d) ?? 1 : 1;
  const p1 = noDia(serie, ate), s0 = noDia(sxr8, c.data), s1 = noDia(sxr8, ate);
  if (p1 == null || s0 == null || s1 == null || !(c.preco > 0)) return null;
  const r = (p1 / fx(ate)) / (c.preco / fx(c.data)) - 1, b = s1 / s0 - 1;
  return { r, sxr8: b, diferenca: r - b };
}

export async function avaliacaoCompras(): Promise<Response> {
  const [tis, ativos, decs] = await Promise.all([
    sql<{ ativo_id: number; data: string; quantidade: number; preco_unitario: number }[]>`
      SELECT ativo_id, to_char(data, 'YYYY-MM-DD') AS data, quantidade::float AS quantidade, preco_unitario::float AS preco_unitario
      FROM transacoes_investimento WHERE tipo = 'compra' AND preco_unitario > 0 ORDER BY data`,
    sql<{ id: number; ticker: string; nome: string; moeda: string; yahoo_ticker: string | null }[]>`SELECT id, ticker, nome, moeda, yahoo_ticker FROM ativos`,
    sql<{ ticker: string; criada_em: Date; razao: string }[]>`SELECT ticker, criada_em, razao FROM decisoes_investimento WHERE tipo = 'compra'`.catch(() => []),
  ]);
  const porId = new Map(ativos.map((a) => [a.id, a]));
  const usados = [...new Set(tis.map((t) => t.ativo_id))].map((id) => porId.get(id)!).filter(Boolean);
  const [eurusd, sxr8, ...series] = await Promise.all([obterFechosDiarios('EURUSD=X'), obterFechosDiarios('SXR8.DE'),
    ...usados.map((a) => obterFechosDiarios(yahooSymbol(a.ticker, a.yahoo_ticker)))]);
  const S = new Map(usados.map((a, i) => [a.id, series[i]]));
  const hoje = new Date().toISOString().slice(0, 10);
  const mais = (d: string, n: number) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
  // Compras do mesmo activo no mesmo mes contam como uma decisao (preco medio ponderado).
  const grupos = new Map<string, { a: typeof usados[number]; data: string; qtd: number; custo: number }>();
  for (const t of tis) {
    const a = porId.get(t.ativo_id); if (!a || a.ticker === 'SXR8.DE') continue;
    const k = a.id + '|' + t.data.slice(0, 7), g = grupos.get(k) ?? { a, data: t.data, qtd: 0, custo: 0 };
    g.qtd += t.quantidade; g.custo += t.quantidade * t.preco_unitario; grupos.set(k, g);
  }
  const compras = [...grupos.values()].map((g) => {
    const c = { data: g.data, preco: g.custo / g.qtd, usd: g.a.moeda === 'USD' }, s = S.get(g.a.id) ?? [];
    const base = g.a.ticker.split('.')[0];
    const razao = decs.find((d) => d.ticker === base && Math.abs(Date.parse(new Date(d.criada_em).toISOString().slice(0, 10)) - Date.parse(g.data)) <= 10 * 86400e3)?.razao ?? null;
    const em = (n: number) => mais(g.data, n) <= hoje ? avaliarCompra(c, s, eurusd, sxr8, mais(g.data, n)) : null;
    return { ticker: g.a.ticker, nome: g.a.nome, data: g.data, valor_eur: Math.round(g.custo / (c.usd ? noDia(eurusd, g.data) ?? 1 : 1) * 100) / 100,
      seis_meses: em(182), doze_meses: em(365), hoje: avaliarCompra(c, s, eurusd, sxr8, hoje), razao };
  }).sort((a, b) => a.data < b.data ? 1 : -1);
  const comHoje = compras.filter((c) => c.hoje);
  const w = comHoje.reduce((s, c) => s + c.valor_eur, 0);
  return json({
    compras, resumo: {
      n: comHoje.length, a_frente: comHoje.filter((c) => c.hoje!.diferenca > 0).length,
      diferenca_ponderada: w ? comHoje.reduce((s, c) => s + c.hoje!.diferenca * c.valor_eur, 0) / w : null,
    },
  });
}
