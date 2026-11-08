// Fim da taxa fixa dos creditos (Out/2029 na casa): prestacao depois da revisao com a Euribor de hoje e em
// cenarios, e o limiar amortizar vs investir. Euribor 6M do BCE (media mensal); sem resposta, o parametro.
// Cenarios, nao previsao.
import { json } from '../../_shared/http.ts';
import { lerBens } from './bens.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { creditoValido, plano, prestacaoFrancesa, type DetalhesCredito } from '../../_shared/amortizacao.ts';
import { listarParametros } from '../../_shared/parametros.ts';
import { retornoAlvo } from './fundamentais.ts';

const ECB = 'https://data-api.ecb.europa.eu/service/data/FM/M.U2.EUR.RT.MM.EURIBOR6MD_.HSTA?lastNObservations=13&format=csvdata';
let _cache: { em: number; v: { mes: string; valor: number }[] } | null = null;

export async function euriborBce(): Promise<{ mes: string; valor: number }[]> {
  if (_cache && Date.now() - _cache.em < 12 * 3600e3) return _cache.v;
  const r = await fetch(ECB, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('BCE HTTP ' + r.status);
  const linhas = (await r.text()).trim().split('\n'), cab = linhas[0].split(',');
  const iT = cab.indexOf('TIME_PERIOD'), iV = cab.indexOf('OBS_VALUE');
  const v = linhas.slice(1).map((l) => l.split(',')).map((c) => ({ mes: c[iT], valor: Number(c[iV]) / 100 })).filter((x) => x.mes && Number.isFinite(x.valor));
  _cache = { em: Date.now(), v };
  return v;
}

export function cenario(saldo: number, meses: number, euribor: number, spread: number) {
  const taxa = Math.max(0, euribor) + spread;
  return { euribor: Math.max(0, euribor), taxa, prestacao: prestacaoFrancesa(saldo, taxa * 100, meses) };
}

export async function creditoRevisao(): Promise<Response> {
  const [bens, params, retorno] = await Promise.all([lerBens(), listarParametros(), retornoAlvo()]);
  const par = params.find((p) => p.chave === 'euribor_6m')!;
  let euribor = par.valor, fonte = `${par.fonte} (${par.actualizado_em})`, serie: { mes: string; valor: number }[] = [];
  try {
    serie = await euriborBce();
    if (serie.length) { euribor = serie[serie.length - 1].valor; fonte = `BCE, média mensal de ${serie[serie.length - 1].mes}`; }
  } catch (_) { /* fica o parametro */ }

  const creditos = bens.filter((b) => b.grupo === 'passivo' && b.data_inicio && creditoValido(b.detalhes) && (b.detalhes as DetalhesCredito).fim_taxa_fixa && (b.detalhes as DetalhesCredito).spread_pct != null)
    .map((b) => {
      const d = b.detalhes as DetalhesCredito, p = plano({ capital: centimosToEur(b.valor_centimos), inicio: b.data_inicio!, d });
      const antes = p.filter((m) => m.mes <= d.fim_taxa_fixa!), ult = antes[antes.length - 1];
      const saldo = ult ? ult.saldo : centimosToEur(b.valor_centimos), meses = d.prazo_meses - (ult?.n ?? 0);
      const spread = Number(d.spread_pct) / 100;
      return {
        id: b.id, nome: b.nome, fim_taxa_fixa: d.fim_taxa_fixa, taxa_fixa: Number(d.taxa_pct) / 100, spread, indexante: d.indexante ?? 'Euribor',
        prestacao_actual: ult?.prestacao ?? p[0]?.prestacao ?? 0, saldo_na_revisao: saldo, meses_restantes: meses,
        cenarios: [euribor - 0.01, euribor, euribor + 0.01, euribor + 0.02].map((e) => cenario(saldo, meses, e, spread)),
      };
    });
  const soma = (f: (c: typeof creditos[number]) => number) => creditos.reduce((s, c) => s + f(c), 0);
  const total = creditos.length ? {
    prestacao_actual: soma((c) => c.prestacao_actual), saldo_na_revisao: soma((c) => c.saldo_na_revisao),
    cenarios: creditos[0].cenarios.map((x, i) => ({ euribor: x.euribor, taxa: x.taxa, prestacao: soma((c) => c.cenarios[i].prestacao) })),
  } : null;
  const spread = creditos[0]?.spread ?? null;
  return json({
    euribor: { valor: euribor, fonte, serie }, creditos, total,
    // Amortizar rende a taxa do credito, sem risco; investir rende o que o mercado der. O limiar e a taxa depois da revisao.
    amortizar_vs_investir: spread != null ? {
      taxa_credito_depois: euribor + spread, retorno_alvo: retorno,
      retorno_historico: params.find((p) => p.chave === 'retorno_accoes')?.valor ?? null,
    } : null,
  });
}
