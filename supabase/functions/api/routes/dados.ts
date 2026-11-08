// Estado dos dados (pagina Pressupostos e avisos): o que esta desactualizado ou suspeito, de onde vem e de quando e.
// Detecta desdobramentos depois da primeira compra e produtos alavancados; nada e corrigido em silencio.
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { obterDesdobramentos, yahooSymbol } from '../../_shared/market_data.ts';
import { listarParametros } from '../../_shared/parametros.ts';
import { REGIOES_ETF_DATA } from '../../_shared/transparencia.ts';

// deno-lint-ignore no-explicit-any
type J = any;
export type Estado = 'ok' | 'aviso' | 'erro';
export interface Item { area: string; nome: string; estado: Estado; detalhe: string; data: string | null; ligacao?: string }

const dias = (d: string | Date | null) => d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400e3) : null;
// Fora do plano nesta fase (decisao de 2026-11-07).
export const FORA_PLANO = /\b(bitcoin|ethereum|crypto|cripto\w*|BTC|ETH|reit|real estate)\b/i;
export const ALAVANCADO = /\b([2-5]x|leverag\w*|short|inverse|invers[oa]|ultra ?pro|bear|daily)\b/i;

export function porIdade(nome: string, area: string, data: string | Date | null, aviso: number, erro: number, unidade = 'dias', ligacao?: string): Item {
  const d = dias(data), iso = data ? new Date(data).toISOString().slice(0, 10) : null;
  const estado: Estado = d == null ? 'erro' : d > erro ? 'erro' : d > aviso ? 'aviso' : 'ok';
  const txt = d == null ? 'sem leitura' : unidade === 'meses' ? `há ${Math.floor(d / 30.4)} meses` : d === 0 ? 'hoje' : `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
  return { area, nome, estado, detalhe: txt, data: iso, ligacao };
}

export async function estadoDados(): Promise<Response> {
  const [ctx, ttm, res, perf, [vi], fichas, params, ativos, tis] = await Promise.all([
    sql<{ chave: string; actualizado_em: Date }[]>`SELECT chave, actualizado_em FROM contexto_dados`.catch(() => []),
    sql<{ m: Date | null; erros: number; n: number }[]>`SELECT max(actualizado_em) AS m, count(*) FILTER (WHERE erro IS NOT NULL)::int AS erros, count(*)::int AS n FROM fundamentais_ttm`.catch(() => [{ m: null, erros: 0, n: 0 }]),
    sql<{ m: Date | null; erros: number; n: number }[]>`SELECT max(actualizado_em) AS m, count(*) FILTER (WHERE erro IS NOT NULL)::int AS erros, count(*)::int AS n FROM resultados_estado`.catch(() => [{ m: null, erros: 0, n: 0 }]),
    sql<{ m: Date | null }[]>`SELECT max(actualizado_em) AS m FROM perfil_activos`.catch(() => [{ m: null }]),
    sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'valores_intrinsecos'`,
    sql<{ ticker: string; ficha: J }[]>`SELECT ticker, ficha FROM acoes_observacao`.catch(() => []),
    listarParametros(),
    sql<{ id: number; ticker: string; nome: string; yahoo_ticker: string | null }[]>`SELECT id, ticker, nome, yahoo_ticker FROM ativos`,
    sql<{ ativo_id: number; primeira: string; qtd: number }[]>`SELECT ativo_id, to_char(min(data), 'YYYY-MM-DD') AS primeira,
      sum(CASE WHEN tipo = 'compra' THEN quantidade WHEN tipo = 'venda' THEN -quantidade ELSE 0 END)::float AS qtd
      FROM transacoes_investimento GROUP BY ativo_id`,
  ]);
  const itens: Item[] = [];
  const c = Object.fromEntries(ctx.map((r) => [r.chave, r.actualizado_em]));
  // Rotina semanal (domingo): aviso ao fim de 8 dias, erro ao fim de 15.
  const rotina = [c.empresas, c.gestores, c.semanal].filter(Boolean).sort().pop() ?? null;
  itens.push(porIdade('Rotina semanal (contexto, gestores, resultados)', 'Rotina', rotina, 8, 15, 'dias', '/pesquisa'));
  const t = ttm[0], r = res[0];
  const yf = porIdade('Fundamentais (Yahoo)', 'Yahoo', t.m, 8, 15);
  if (t.erros) { yf.estado = yf.estado === 'ok' ? 'aviso' : yf.estado; yf.detalhe += ` · ${t.erros} de ${t.n} empresas com erro na última leitura`; }
  itens.push(yf);
  const yr = porIdade('Resultados e analistas (Yahoo)', 'Yahoo', r.m, 8, 15);
  if (r.erros) { yr.estado = yr.estado === 'ok' ? 'aviso' : yr.estado; yr.detalhe += ` · ${r.erros} de ${r.n} empresas com erro`; }
  itens.push(yr);
  itens.push(porIdade('Sectores e posições dos ETF (Yahoo)', 'Yahoo', perf[0].m, 10, 20));
  let v: J = {};
  try { v = JSON.parse(vi?.payload_json ?? '{}'); } catch (_) { /* sem valores */ }
  // Valor justo: o plano exige no maximo 12 meses; aviso aos 10.
  itens.push(porIdade('Valores intrínsecos · Jornada Financeira', 'Valor justo', v.jf?.data ?? null, 304, 365, 'meses'));
  // Actualizados de 3 em 3 meses: aviso ao fim de 100 dias; o limite do plano continua 12 meses.
  itens.push(porIdade('Valores intrínsecos · Workolic', 'Valor justo', v.workolic?.data ?? null, 100, 365, 'meses'));
  for (const f of fichas) {
    const d = f.ficha?.compilado_em ?? null;
    const it = porIdade('Ficha ' + f.ticker, 'Valor justo', d, 304, 365, 'meses', '/pesquisa#ob-' + f.ticker);
    if (it.estado !== 'ok') itens.push(it);
  }
  const velhos = params.filter((p) => (dias(p.actualizado_em) ?? 0) > 365);
  itens.push({ area: 'Pressupostos', nome: 'Parâmetros com fonte e data', estado: velhos.length ? 'aviso' : 'ok', detalhe: velhos.length ? `${velhos.length} com mais de 12 meses: ${velhos.map((p) => p.nome).join(', ')}` : `${params.length} parâmetros dentro do prazo`, data: null, ligacao: '/pressupostos' });
  itens.push(porIdade('Regiões aproximadas dos ETF', 'Pressupostos', REGIOES_ETF_DATA + '-01', 365, 540, 'meses'));

  // Desdobramentos depois da primeira compra (so posicoes abertas) e produtos alavancados.
  const abertos = tis.filter((x) => x.qtd > 1e-9).map((x) => ({ ...x, a: ativos.find((a) => a.id === x.ativo_id)! })).filter((x) => x.a);
  const splits = await Promise.all(abertos.map(async (x) => ({ x, s: (await obterDesdobramentos(yahooSymbol(x.a.ticker, x.a.yahoo_ticker))).filter((d) => d.data > x.primeira) })));
  const comSplit = splits.filter((z) => z.s.length);
  itens.push({ area: 'Carteira', nome: 'Desdobramentos de acções', estado: comSplit.length ? 'erro' : 'ok',
    detalhe: comSplit.length ? comSplit.map((z) => `${z.x.a.ticker}: ${z.s.map((d) => d.razao + ' a ' + d.data).join(', ')} depois da primeira compra; as quantidades da XTB precisam de ajuste`).join(' · ') : `nenhum desde a primeira compra (${abertos.length} posições verificadas)`, data: null });
  const alav = ativos.filter((a) => ALAVANCADO.test(a.nome) || ALAVANCADO.test(a.ticker));
  itens.push({ area: 'Carteira', nome: 'Produtos alavancados ou inversos', estado: alav.length ? 'erro' : 'ok',
    detalhe: alav.length ? alav.map((a) => `${a.ticker} (${a.nome})`).join(', ') + ': fora do plano de longo prazo' : 'nenhum na carteira', data: null });

  const fora = ativos.filter((a) => FORA_PLANO.test(a.nome) || FORA_PLANO.test(a.ticker) || /-USD$|-EUR$/.test(a.ticker));
  itens.push({ area: 'Carteira', nome: 'Cripto e REIT', estado: fora.length ? 'aviso' : 'ok',
    detalhe: fora.length ? fora.map((a) => `${a.ticker} (${a.nome})`).join(', ') + ': fora do plano nesta fase' : 'nenhum na carteira (fora do plano nesta fase)', data: null });

  const resumo = { erro: itens.filter((i) => i.estado === 'erro').length, aviso: itens.filter((i) => i.estado === 'aviso').length };
  return json({ resumo, itens });
}
