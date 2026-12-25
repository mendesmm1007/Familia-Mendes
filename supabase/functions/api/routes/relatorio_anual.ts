// Relatorio anual: os 12 meses financeiros do ano (e os do ano anterior para comparar) com as mesmas regras
// do relatorio mensal: entradas e saidas reais, extraordinarias e Operacoes de Capital a parte, destino da poupanca.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo } from '../../_shared/periodo.ts';
import { carregarCatIds, isEntradaReal, isSaidaReal } from '../../_shared/regras.ts';
import { EMPREGADA_MENSAL_CENTIMOS, catsEmpregada, mesesComEmpregada } from '../../_shared/empregada.ts';
import { MEDIA_DESDE, TAXA_POUPANCA_ALVO, relatorioMensal } from './relatorio.ts';

// O ano de 2026 comeca no salario de 21/01/2026: sem extractos Santander/Bankinter de Dezembro/2025,
// o mes financeiro de Janeiro (19/12 a 20/01) nao tem o salario de Dezembro.
const ANUAL_DESDE = '2026-02';
const CONTAS_RESERVA = ['bpi', 'trade_republic'];
const BLOCOS: Record<number, string> = {
  1: 'Essencial', 2: 'Necessidades correntes', 3: 'Estilo de vida', 4: 'Negócio e investimento', 5: 'Dívida e custos financeiros',
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const eur = (c: number) => r2(c / 100);
const isoDe = (d: Date) => new Date(d).toISOString().slice(0, 10);

interface Tx {
  data: Date; valor: number; conta: string; categoria_id: number | null; estado_transferencia: string | null; extraordinaria: boolean;
}

export async function relatorioAnual(anoStr: string): Promise<Response> {
  if (!/^\d{4}$/.test(anoStr)) return erro('ano inválido', 400);
  return json(await dadosAnuais(anoStr));
}

export async function dadosAnuais(anoStr: string) {
  const ano = Number(anoStr);
  const meses: string[] = [];
  for (const a of [ano - 1, ano]) for (let m = 1; m <= 12; m++) meses.push(`${a}-${String(m).padStart(2, '0')}`);
  const N = meses.length;
  const idx = new Map(meses.map((m, i) => [m, i]));
  const bounds = meses.map((m) => mesFinanceiroBounds(m));
  const ini = bounds[0][0], fim = bounds[N - 1][1];
  const zeros = () => new Array(N).fill(0);
  const mesDe = (d: Date) => idx.get(mesFinanceiroRotulo(isoDe(d)));

  const [trans, cats, ids, ce, depXtb] = await Promise.all([
    sql<Tx[]>`SELECT data, valor, conta, categoria_id, estado_transferencia, extraordinaria FROM transacoes_liquidas
      WHERE data >= ${ini} AND data < ${fim}`,
    sql<{ id: number; nome: string; cor: string; camada_maslow: number | null; fixa: boolean | null }[]>`
      SELECT id, nome, cor, camada_maslow, fixa FROM categorias`,
    carregarCatIds(),
    catsEmpregada(),
    sql<{ data: Date; valor: number }[]>`SELECT data, valor::float AS valor FROM movimentos_corretora
      WHERE tipo = 'deposito' AND moeda = 'EUR' AND data >= ${ini} AND data < ${fim}`,
  ]);
  const catById = new Map(cats.map((c) => [c.id, c]));

  const rend = zeros(), extra = zeros(), capE = zeros(), capS = zeros(), investido = zeros(), reserva = zeros(), nMov = zeros();
  const desp = new Map<number | null, number[]>();
  const serie = (id: number | null) => desp.get(id) ?? desp.set(id, zeros()).get(id)!;

  for (const t of trans) {
    const i = mesDe(t.data);
    if (i === undefined || meses[i] < ANUAL_DESDE) continue;
    nMov[i]++;
    if (ids.operacoesCapital && t.categoria_id === ids.operacoesCapital) {
      if (t.valor > 0) capE[i] += t.valor; else capS[i] += -t.valor;
      continue;
    }
    if (t.categoria_id === ids.transferenciasInternas && t.estado_transferencia !== 'pendente') {
      if (CONTAS_RESERVA.includes(t.conta)) reserva[i] += t.valor;
      continue;
    }
    if (isEntradaReal(t, ids)) {
      if (t.extraordinaria) extra[i] += t.valor; else rend[i] += t.valor;
      continue;
    }
    if (isSaidaReal(t, ids)) serie(t.categoria_id)[i] += -t.valor;
  }
  for (const d of depXtb) {
    const i = mesDe(d.data);
    if (i !== undefined && meses[i] >= ANUAL_DESDE) investido[i] += Math.round(Number(d.valor) * 100);
  }
  if (ce) bounds.forEach(([a, b], i) => {
    const val = EMPREGADA_MENSAL_CENTIMOS * mesesComEmpregada(a, b);
    if (!val || meses[i] < ANUAL_DESDE) return;
    serie(ce.empregada.id)[i] += val;
    serie(ce.levantamentos.id)[i] -= val;
  });

  const despesa = zeros();
  for (const s of desp.values()) s.forEach((v, i) => { despesa[i] += v; });
  const categorias = [...desp.entries()].map(([id, s]) => {
    const c = id != null ? catById.get(id) : undefined;
    const camada = c?.camada_maslow || 3;
    return { id, nome: c?.nome ?? 'Sem categoria', cor: c?.cor ?? '#94a3b8', bloco: BLOCOS[camada] ?? BLOCOS[3], fixa: Boolean(c?.fixa), valores: s.map(eur) };
  }).filter((c) => c.valores.some((v) => Math.abs(v) >= 0.01));

  const actual = mesFinanceiroRotulo(hojeISO());
  const inicio = meses.find((m) => m >= ANUAL_DESDE && m.startsWith(anoStr));
  return {
    desde: ANUAL_DESDE, meses_ano: meses.filter((m) => m.startsWith(anoStr) && m >= ANUAL_DESDE).length, inicio_ano: inicio && inicio > `${anoStr}-01` ? mesFinanceiroBounds(inicio)[0] : null,
    ano, alvo_taxa: TAXA_POUPANCA_ALVO, media_desde: MEDIA_DESDE, mes_actual: actual,
    meses,
    movimentos: nMov,
    rendimento: rend.map(eur), despesa: despesa.map(eur),
    extraordinarias: extra.map(eur), capital: { entradas: capE.map(eur), saidas: capS.map(eur) },
    destino: { investido: investido.map(eur), reserva: reserva.map(eur) },
    categorias,
  };
}

// Leitura anual com as secoes do relatorio mensal: meses financeiros do ano (desde ANUAL_DESDE), ate ao mes actual.
export async function leituraAnual(anoStr: string): Promise<Response> {
  if (!/^\d{4}$/.test(anoStr)) return erro('ano inválido', 400);
  const actual = mesFinanceiroRotulo(hojeISO());
  const desde = `${anoStr}-01` < ANUAL_DESDE ? ANUAL_DESDE : `${anoStr}-01`;
  const ate = `${anoStr}-12` < actual ? `${anoStr}-12` : actual;
  if (ate < desde) return erro('sem meses para este ano', 404);
  return relatorioMensal(ate, { desde, anual: true });
}
