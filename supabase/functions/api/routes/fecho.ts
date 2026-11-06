// Fecho mensal da carteira (Investimentos > Carteira): desempenho do mes face ao MSCI World e ao S&P 500,
// contribuicao de cada posicao, aportes face ao plano e mudancas nas teses. Cada mes fechado fica guardado.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { obterFechosDiarios, yahooSymbol } from '../../_shared/market_data.ts';
import { contribuicoes, limitesMes, type Mov } from '../../_shared/fecho.ts';
import { tickerRadar } from '../../_shared/transparencia.ts';
import { desempenho } from './desempenho.ts';

// deno-lint-ignore no-explicit-any
type J = any;

let _pronta: Promise<void> | null = null;
function garantirTabela(): Promise<void> {
  return (_pronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS fechos_mensais (mes text PRIMARY KEY, dados jsonb NOT NULL, gerado_em timestamptz NOT NULL DEFAULT now())`;
    await sql`ALTER TABLE fechos_mensais ENABLE ROW LEVEL SECURITY`;
  })().catch((e) => { _pronta = null; throw e; }));
}

const mesAnterior = () => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };

async function calcularFecho(mes: string): Promise<J> {
  const { ini, fim } = limitesMes(mes);
  const [des, ativos, tis, deps, [pl], decis, hist, estados] = await Promise.all([
    desempenho().then((r) => r.json() as Promise<J>),
    sql<{ id: number; ticker: string; nome: string; moeda: string; yahoo_ticker: string | null }[]>`SELECT id, ticker, nome, moeda, yahoo_ticker FROM ativos`,
    sql<{ ativo_id: number; data: string; tipo: string; quantidade: number; preco_unitario: number }[]>`
      SELECT ativo_id, to_char(data, 'YYYY-MM-DD') AS data, tipo, quantidade, preco_unitario FROM transacoes_investimento WHERE tipo IN ('compra', 'venda') AND data <= ${fim} ORDER BY data`,
    sql<{ valor: number }[]>`SELECT valor::float AS valor FROM movimentos_corretora WHERE tipo IN ('deposito', 'levantamento') AND data > ${ini} AND data <= ${fim}`,
    sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'plano_investimento'`,
    sql<{ criada_em: Date; tipo: string; ticker: string; razao: string; estado: string }[]>`
      SELECT criada_em, tipo, ticker, razao, estado FROM decisoes_investimento WHERE criada_em > ${ini} AND criada_em <= ${fim + 'T23:59:59Z'} ORDER BY criada_em`.catch(() => []),
    sql<{ ticker: string; data: Date; score: number | null; categoria: string | null }[]>`
      SELECT ticker, data, score, categoria FROM pesquisa_historico WHERE data > ${ini} AND data <= ${fim} ORDER BY ticker, data`.catch(() => []),
    sql<{ ticker: string; dados: J }[]>`SELECT ticker, dados FROM resultados_estado`.catch(() => []),
  ]);
  const porId = new Map(ativos.map((a) => [a.id, a]));
  const movs: Mov[] = tis.map((t) => { const a = porId.get(t.ativo_id)!; return { ticker: a.ticker, data: t.data, tipo: t.tipo as 'compra' | 'venda', qtd: Number(t.quantidade), preco: Number(t.preco_unitario), usd: a.moeda === 'USD' }; });
  const usados = [...new Set(movs.map((m) => m.ticker))];
  const [eurusd, ...series] = await Promise.all([obterFechosDiarios('EURUSD=X'), ...usados.map((t) => { const a = ativos.find((x) => x.ticker === t); return obterFechosDiarios(yahooSymbol(t, a?.yahoo_ticker)); })]);
  const precos = Object.fromEntries(usados.map((t, i) => [t, series[i]]));
  const c = contribuicoes(movs, precos, eurusd, ini, fim);
  const m = (des.meses ?? []).find((x: J) => x.mes === mes) ?? null;
  let plano: J = {};
  try { plano = JSON.parse(pl?.payload_json ?? '{}'); } catch (_) { /* sem plano */ }
  const ap = plano.aportes ?? {}, alvo = ap.temporario?.ate && ap.temporario.ate >= mes ? ap.temporario.mensal : ap.mensal ?? null;
  const depositado = deps.reduce((s, d) => s + d.valor, 0);
  const held = new Set(c.posicoes.map((p) => tickerRadar(p.ticker)));
  type H = { ticker: string; data: Date; score: number | null; categoria: string | null };
  const porT = new Map<string, H[]>();
  for (const r of hist) porT.set(r.ticker, [...(porT.get(r.ticker) ?? []), r]);
  const mudancas = [...porT.entries()].filter(([t]) => held.has(t)).map(([t, L]) => ({ ticker: t, de: L[0].categoria, para: L[L.length - 1].categoria, score_de: L[0].score, score_para: L[L.length - 1].score }))
    .filter((x) => x.de !== x.para || x.score_de !== x.score_para);
  const resultados = estados.filter((e) => held.has(e.ticker) && e.dados?.calendario?.ultima_divulgacao > ini && e.dados.calendario.ultima_divulgacao <= fim)
    .map((e) => ({ ticker: e.ticker, data: e.dados.calendario.ultima_divulgacao }));
  return {
    mes, de: ini, ate: fim,
    carteira: { r: m?.r ?? null, valor: m?.valor ?? null, ganho: m?.ganho ?? null, msci_world: m?.bench?.msci_world?.r ?? null, sp500: m?.bench?.sp500?.r ?? null, parcial: m?.parcial ?? false },
    contribuicoes: { total: c.total, posicoes: c.posicoes.map((p) => ({ ...p, nome: ativos.find((a) => a.ticker === p.ticker)?.nome ?? p.ticker })) },
    aportes: { depositado, alvo, cumpre: alvo != null ? depositado >= alvo : null },
    teses: { decisoes: decis.map((d) => ({ data: new Date(d.criada_em).toISOString().slice(0, 10), tipo: d.tipo, ticker: d.ticker, razao: d.razao, estado: d.estado })), mudancas, resultados },
  };
}

export async function fecho(url: URL): Promise<Response> {
  await garantirTabela();
  const mes = url.searchParams.get('mes') ?? mesAnterior();
  if (!/^\d{4}-\d{2}$/.test(mes)) return erro('mes tem de ser AAAA-MM', 400);
  const actual = new Date().toISOString().slice(0, 7);
  if (mes >= actual) return erro('O mês ainda não fechou', 400);
  const [g] = await sql<{ dados: J }[]>`SELECT dados FROM fechos_mensais WHERE mes = ${mes}`;
  if (g && url.searchParams.get('forcar') !== '1') return json({ ...g.dados, guardado: true });
  const d = await calcularFecho(mes);
  await sql`INSERT INTO fechos_mensais (mes, dados) VALUES (${mes}, ${JSON.stringify(d)}::text::jsonb)
    ON CONFLICT (mes) DO UPDATE SET dados = EXCLUDED.dados, gerado_em = now()`;
  return json({ ...d, guardado: false });
}

export async function fechos(): Promise<Response> {
  await garantirTabela();
  const des: J = await desempenho().then((r) => r.json());
  const actual = new Date().toISOString().slice(0, 7);
  const meses = (des.meses ?? []).map((m: J) => m.mes).filter((m: string) => m < actual).reverse();
  const guardados = new Set((await sql<{ mes: string }[]>`SELECT mes FROM fechos_mensais`).map((r) => r.mes));
  return json({ meses: meses.map((m: string) => ({ mes: m, guardado: guardados.has(m) })) });
}
