// Aba Objectivo: plano de negocios da familia. Demonstracao de resultados (mesmas regras do
// Relatorio), dados de partida do Patrimonio e do plano de investimento, e a divida mes a mes.
// A projeccao corre no motor partilhado app/static/js/projeccao.js (browser e testes).
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroRotulo } from '../../_shared/periodo.ts';
import { carregarCatIds, isEntradaReal } from '../../_shared/regras.ts';
import { creditoValido, plano, saldoNoMes, type DetalhesCredito } from '../../_shared/amortizacao.ts';
import { porMes } from './analise.ts';
import { balanco } from './balanco.ts';
import { lerBens } from './bens.ts';
import { centimosToEur } from '../../_shared/money.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const rotulo = (ym: string) => `${MESES[Number(ym.slice(5, 7)) - 1]}/${ym.slice(0, 4)}`;

// Fontes de rendimento: a primeira regra que bate decide; o resto fica em "Outras entradas".
const FONTES_PADRAO = [
  { nome: 'Licença parental Ana', descricao: 'SEGURAN.A SOCIAL', nota: 'Segurança Social · até Mar/2027' },
  { nome: 'Ordenado Alexandre', categoria: '^Sal[aá]rio' },
];

function somaMeses(ym: string, n: number): string {
  const [a, m] = ym.split('-').map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`;
}

async function lerJson(chave: string) {
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = ${chave}`;
  try { return JSON.parse(r?.payload_json ?? 'null'); } catch { return null; }
}

export async function planoObjectivo(): Promise<Response> {
  const hoje = hojeISO(), hojeYm = hoje.slice(0, 7);
  const [{ trans, meses }, ids, pat, planoInv, cfgObj, bensRows] = await Promise.all([
    porMes(), carregarCatIds(), balanco().then((r) => r.json()), lerJson('plano_investimento'), lerJson('objectivo_config'), lerBens(),
  ]);

  // ── Demonstracao de resultados: ultimos 6 meses completos ──
  const actual = mesFinanceiroRotulo(hoje);
  const completos = meses.filter((m) => m.ano_mes < actual && m.n > 0 && !m.incompleto).slice(-6);
  const n = completos.length || 1;
  const noPeriodo = new Set(completos.map((m) => m.ano_mes));
  const fontes = (cfgObj?.fontes ?? FONTES_PADRAO) as { nome: string; descricao?: string; categoria?: string; nota?: string }[];
  const porFonte = new Map<string, number>(), ultimoMes = new Map<string, number>();
  const ultimo = completos[completos.length - 1]?.ano_mes;
  for (const t of trans) {
    const am = mesFinanceiroRotulo(new Date(t.data).toISOString().slice(0, 10));
    if (!noPeriodo.has(am) || !isEntradaReal(t, ids) || t.extraordinaria) continue;
    const f = fontes.find((x) => (x.descricao && new RegExp(x.descricao, 'i').test(t.descricao)) || (x.categoria && new RegExp(x.categoria, 'i').test(t.cat_nome ?? '')));
    const nome = f?.nome ?? 'Outras entradas';
    porFonte.set(nome, (porFonte.get(nome) ?? 0) + t.valor);
    if (am === ultimo) ultimoMes.set(nome, (ultimoMes.get(nome) ?? 0) + t.valor);
  }
  const media = (c: number) => r2(c / n / 100);
  const rendimentos = [...fontes.map((f) => f.nome), 'Outras entradas'].filter((nome) => porFonte.has(nome)).map((nome) => ({
    nome, mes: media(porFonte.get(nome)!), ultimo_mes: r2((ultimoMes.get(nome) ?? 0) / 100), nota: fontes.find((f) => f.nome === nome)?.nota ?? null,
  }));
  const soma = (f: (m: typeof completos[number]) => number) => completos.reduce((s, m) => s + f(m), 0) / n / 100;
  const entradas = soma((m) => m.entradas), saidas = soma((m) => m.saidas);
  const necessidades = soma((m) => (m.camadas[1] ?? 0) + (m.camadas[2] ?? 0));
  const discricionario = soma((m) => m.camadas[3] ?? 0);
  const casaMensal = pat.dividas.creditos.reduce((s: number, c: { prestacao: number }) => s + c.prestacao, 0) + (pat.dividas.seguros?.mensal ?? 0);

  // ── Divida mes a mes (fim de mes) ──
  const creditos = bensRows.filter((b) => b.grupo === 'passivo' && b.data_inicio && creditoValido(b.detalhes))
    .map((b) => ({ c: { capital: centimosToEur(b.valor_centimos), inicio: b.data_inicio!, d: b.detalhes as DetalhesCredito } }))
    .map((x) => ({ ...x, p: plano(x.c) }));
  const dividaTotal: Record<string, number> = {}, dividaRef: Record<string, number> = {};
  for (let i = 0; i <= 480; i++) {
    const m = somaMeses(hojeYm, i);
    let t = 0, ref = 0;
    for (const x of creditos) {
      const s = saldoNoMes(x.c, m, x.p);
      t += s;
      if (x.c.d.finalidade === 'reserva') ref += s;
    }
    dividaTotal[m] = r2(t); dividaRef[m] = r2(ref);
  }

  const o = planoInv?.objectivo ?? {};
  const ap = pat.config?.aportes ?? {};
  const anoAlvo = Number(o.ano_alvo ?? 2041);
  return json({
    data: hoje,
    dre: {
      periodo: completos.map((m) => m.ano_mes), periodo_label: completos.length ? `${rotulo(completos[0].ano_mes)} a ${rotulo(completos[completos.length - 1].ano_mes)}` : '',
      rendimentos, entradas: r2(entradas),
      necessidades: r2(necessidades), discricionario: r2(discricionario), outras: r2(saidas - necessidades - discricionario), saidas: r2(saidas),
      casa_mensal: r2(casaMensal), resultado: r2(entradas - saidas), taxa_poupanca: entradas > 0 ? Math.round((entradas - saidas) / entradas * 1000) / 10 : null,
    },
    plano: {
      retorno: Number(o.retorno_alvo ?? 0.14), inflacao: Number(o.inflacao ?? 0.025), swr: Number(o.taxa_retirada ?? 0.04),
      alvo_mensal: Number(o.despesa_mensal_alvo ?? 3000), ano_alvo: anoAlvo, idade_alvo: Number(o.idade_alvo ?? 45),
      idade_actual: Number(o.idade_actual ?? 30), ano_actual: Number(o.ano_actual ?? new Date().getFullYear()),
      aporte: Number(planoInv?.aportes?.mensal ?? 1000), aporte_anual_minimo: Number(planoInv?.aportes?.anual_minimo ?? 12000),
      aporte_temp: ap.ate && hojeYm <= ap.ate ? { mensal: Number(ap.mensal), ate: ap.ate } : null,
    },
    partida: {
      inicio: hojeYm, alvo_ym: `${anoAlvo}-${hojeYm.slice(5, 7)}`,
      capital: r2(pat.carteira.valor + pat.reserva.xtb_eur + pat.reserva.xtb_usd_eur),
      carteira: pat.carteira.valor, xtb: r2(pat.reserva.xtb_eur + pat.reserva.xtb_usd_eur),
      reserva: { banco: pat.reserva.total_banco, chao: pat.reserva.chao, livre: pat.reserva.livre_banco },
      casa: pat.casa.imoveis.reduce((s: number, i: { avaliacao: number }) => s + i.avaliacao, 0),
      veiculos: pat.casa.veiculos.reduce((s: number, v: { valor: number }) => s + v.valor, 0),
    },
    divida_total: dividaTotal, divida_ref: dividaRef,
  });
}
