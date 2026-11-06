// Pesquisa: lista "a analisar". Pedes o estudo de uma empresa fora do universo; a app faz logo uma primeira
// leitura numerica (Yahoo) e a rotina semanal junta o texto (negocio, encaixe no plano, riscos). So entra no
// universo (radar_empresas) quando aprovares; a ficha completa continua a vir da analise que enviares.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { calcular, lerYahoo } from '../../_shared/fundamentais.ts';
import { quoteSummary } from '../../_shared/resultados.ts';
import { scoreQualidade, sinalMultiplos, categoriaPreco } from '../../_shared/avaliacao.ts';
import { lerParametros } from '../../_shared/parametros.ts';
import { obterPrecos } from '../../_shared/market_data.ts';
import { TECH_EMPRESAS } from '../../_shared/transparencia.ts';
import { retornoAlvo } from './fundamentais.ts';

// deno-lint-ignore no-explicit-any
type J = any;
export interface Pedido {
  ticker: string; yahoo: string; motivo: string; pedido_em: string; estado: 'pendente' | 'lido' | 'aprovado' | 'recusado';
  nome?: string; sector?: string; industria?: string; pais?: string; moeda?: string; numeros?: J; leitura?: J; erro?: string;
}

async function garantir(): Promise<void> {
  await sql`CREATE TABLE IF NOT EXISTS contexto_dados (chave text PRIMARY KEY, dados jsonb NOT NULL, actualizado_em timestamptz NOT NULL DEFAULT now())`;
}
export async function lerPedidos(): Promise<Pedido[]> {
  await garantir();
  const [r] = await sql<{ dados: { pedidos?: Pedido[] } }[]>`SELECT dados FROM contexto_dados WHERE chave = 'a_analisar'`;
  return r?.dados?.pedidos ?? [];
}
async function gravar(pedidos: Pedido[]): Promise<void> {
  await sql`INSERT INTO contexto_dados (chave, dados, actualizado_em) VALUES ('a_analisar', ${JSON.stringify({ pedidos })}::text::jsonb, now())
    ON CONFLICT (chave) DO UPDATE SET dados = EXCLUDED.dados, actualizado_em = now()`;
}

// Primeira leitura numerica: o mesmo calculo da Tabela de analise (sem valor justo, que vem de fontes externas).
export async function lerNumeros(yahoo: string): Promise<{ perfil: J; numeros: J }> {
  const [q, l, P, r] = await Promise.all([quoteSummary(yahoo, ['price', 'assetProfile']), lerYahoo(yahoo), lerParametros(), retornoAlvo()]);
  const preco = q.price?.regularMarketPrice?.raw ?? l.preco_ref;
  let fx = 1;
  if (l.ttm.moeda !== l.ttm.moeda_preco) fx = (await obterPrecos([{ ticker: 'fx', yahoo_ticker: `${l.ttm.moeda}${l.ttm.moeda_preco}=X` }])).fx?.preco ?? 1;
  const c = calcular(l.anos, l.ttm, preco, fx, r, P.dcf_g_terminal);
  const qd = scoreQualidade(c.actual, c.historico, { crescimento: P.score_peso_crescimento, rentabilidade: P.score_peso_rentabilidade, solidez: P.score_peso_solidez, accionista: P.score_peso_accionista });
  const sp = sinalMultiplos({ pl: c.actual.pl, p_fcf: c.actual.p_fcf, ev_ebitda: c.actual.ev_ebitda }, c.medias);
  const cat = categoriaPreco({ jf: null, proprio: sp.sinal, sector: null }, { jf: P.preco_peso_jf, proprio: P.preco_peso_proprio, sector: P.preco_peso_sector });
  return {
    perfil: { nome: q.price?.longName ?? q.price?.shortName ?? yahoo, sector: q.assetProfile?.sector ?? null, industria: q.assetProfile?.industry ?? null, pais: q.assetProfile?.country ?? null, moeda: q.price?.currency ?? l.ttm.moeda_preco },
    numeros: {
      data: new Date().toISOString().slice(0, 10), preco, score: qd.score, categoria: cat.categoria, categoria_nota: 'só múltiplos face à mediana própria (sem valor justo nem sector)',
      pl: c.actual.pl, p_fcf: c.actual.p_fcf, roic: c.actual.roic, margem_op: c.actual.margem_op, cagr_receita: c.actual.cagr_receita, divida_liq_ebitda: c.actual.divida_liq_ebitda,
      g_exigido: c.dcf.g_implicito, anos: c.historico.length,
    },
  };
}

export async function listar(): Promise<Response> {
  return json({ pedidos: await lerPedidos() });
}

export async function pedir(b: J): Promise<Response> {
  const ticker = String(b?.ticker ?? '').trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
  const motivo = String(b?.motivo ?? '').trim().slice(0, 300);
  if (!ticker || ticker.length > 15) return erro('Indica o ticker (ex.: ADP, ASML.AS)', 400);
  if (!motivo) return erro('Indica o motivo numa frase', 400);
  const base = ticker.replace(/\.[A-Z]{1,3}$/, '');
  const [u] = await sql<{ ticker: string }[]>`SELECT ticker FROM radar_empresas WHERE ticker = ${base} OR ficha->>'yahoo' = ${ticker}`;
  if (u) return erro(`${u.ticker} já está no universo de pesquisa`, 400);
  const pedidos = await lerPedidos();
  if (pedidos.some((p) => p.ticker === base && p.estado !== 'recusado')) return erro(`${base} já está na lista`, 400);
  const p: Pedido = { ticker: base, yahoo: String(b?.yahoo ?? ticker).trim() || ticker, motivo, pedido_em: new Date().toISOString().slice(0, 10), estado: 'pendente' };
  try { const r = await lerNumeros(p.yahoo); Object.assign(p, r.perfil, { numeros: r.numeros }); }
  catch (e) { p.erro = 'Yahoo sem dados para ' + p.yahoo + ' (' + String(e).slice(0, 80) + '). Confirma o ticker; a rotina tenta na mesma.'; }
  await gravar([...pedidos.filter((x) => x.ticker !== base), p]);
  return json({ ok: true, pedido: p });
}

export async function decidir(ticker: string, b: J): Promise<Response> {
  const pedidos = await lerPedidos(), p = pedidos.find((x) => x.ticker === ticker);
  if (!p) return erro('Pedido não encontrado', 404);
  const accao = String(b?.accao ?? '');
  if (accao === 'aprovar') {
    const sector = String(b?.sector ?? p.leitura?.sector ?? p.industria ?? p.sector ?? '').trim();
    const ficha = { ticker: p.ticker, nome: p.nome ?? p.ticker, sector, moeda: p.moeda ?? 'USD', yahoo: p.yahoo };
    await sql`INSERT INTO radar_empresas (ticker, ficha) VALUES (${p.ticker}, ${JSON.stringify(ficha)}::text::jsonb)
      ON CONFLICT (ticker) DO UPDATE SET ficha = EXCLUDED.ficha, atualizada_em = now()`;
    p.estado = 'aprovado';
  } else if (accao === 'recusar') p.estado = 'recusado';
  else if (accao === 'apagar') { await gravar(pedidos.filter((x) => x.ticker !== ticker)); return json({ ok: true }); }
  else return erro('accao tem de ser aprovar, recusar ou apagar', 400);
  await gravar(pedidos);
  return json({ ok: true, pedido: p, tecnologia: TECH_EMPRESAS.has(p.ticker) });
}

// Rotina: junta a leitura de texto aos pedidos ({leituras: {TICKER: {...}}}).
export async function juntarLeituras(leituras: Record<string, J>): Promise<string[]> {
  const pedidos = await lerPedidos(), feitos: string[] = [];
  for (const [t, l] of Object.entries(leituras ?? {})) {
    const p = pedidos.find((x) => x.ticker === t);
    if (!p || !l || typeof l !== 'object') continue;
    p.leitura = { ...l, data: l.data ?? new Date().toISOString().slice(0, 10) };
    if (p.estado === 'pendente') p.estado = 'lido';
    feitos.push(t);
  }
  await gravar(pedidos);
  return feitos;
}
