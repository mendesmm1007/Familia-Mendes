// Analises agregadas: resumo de todos os meses, dados de optimizacao e analise de
// investimentos pelos baldes do plano. Gastos/rendimentos pela regra partilhada.
import { liquidezPropria, objectivoEmergencia } from '../../_shared/liquidez.ts';
import { lerParametros } from '../../_shared/parametros.ts';
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroRotulo, mesFinanceiroBounds, labelMesFinanceiroPt } from '../../_shared/periodo.ts';
import { carregarCatIds, isEntradaReal, isSaidaReal } from '../../_shared/regras.ts';
import { normalizarDescritivo } from '../../_shared/texto.ts';
import { EMPREGADA_MENSAL_CENTIMOS, catsEmpregada, mesesComEmpregada, moverParaEmpregada } from '../../_shared/empregada.ts';
import { subscricoes as subscricoesResp } from './forecast.ts';
import { precos as precosXtb } from './investimentos.ts';
import { radar as radarResp } from './radar.ts';
import { PESOS_ETF, porTransparencia, RADAR_EMPRESA, TECH_EMPRESAS, techDoActivo } from '../../_shared/transparencia.ts';
import { pesosEtfActuais } from '../../_shared/transparencia_viva.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;
const TAXAS = /^(Comissões Bancárias|Imposto Selo Cartão)$/;

interface T {
  id: number; data: Date; valor: number; conta: string; descricao: string;
  categoria_id: number | null; estado_transferencia: string | null;
  cat_nome: string | null; camada: number | null; extraordinaria?: boolean;
}

interface Mes {
  ano_mes: string; incompleto: boolean; entradas: number; saidas: number; taxas: number; n: number;
  camadas: Record<number, number>; categorias: Map<string, number>;
}

export async function porMes() {
  const [trans, ids] = await Promise.all([sql<T[]>`
    SELECT t.id, t.data, t.valor, t.conta, t.descricao, t.categoria_id, t.estado_transferencia, t.extraordinaria,
           c.nome AS cat_nome, c.camada_maslow AS camada
    FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id ORDER BY t.data`, carregarCatIds()]);
  // Meses que comecam antes do primeiro extracto das contas a ordem ficam sem o salario: incompletos.
  const inicioContas = trans.filter((t) => t.conta === 'santander' || t.conta === 'bankinter')
    .map((t) => new Date(t.data).toISOString().slice(0, 10)).sort()[0] ?? '0000';
  const meses = new Map<string, Mes>();
  for (const t of trans) {
    const am = mesFinanceiroRotulo(new Date(t.data).toISOString().slice(0, 10));
    let m = meses.get(am);
    if (!m) { m = { ano_mes: am, incompleto: mesFinanceiroBounds(am)[0] < inicioContas, entradas: 0, saidas: 0, taxas: 0, n: 0, camadas: {}, categorias: new Map() }; meses.set(am, m); }
    m.n += 1;
    // Receitas extraordinarias (marcadas a mao) ficam fora das medias.
    if (isEntradaReal(t, ids) && !t.extraordinaria) m.entradas += t.valor;
    if (isSaidaReal(t, ids)) {
      const v = -t.valor, nome = t.cat_nome ?? 'Sem categoria';
      m.saidas += v;
      m.categorias.set(nome, (m.categorias.get(nome) ?? 0) + v);
      const cam = t.camada ?? 3;
      m.camadas[cam] = (m.camadas[cam] ?? 0) + v;
      if (TAXAS.test(nome) || /\bJUROS\b/i.test(t.descricao)) m.taxas += v;
    }
  }
  const ce = await catsEmpregada();
  if (ce) {
    for (const m of meses.values()) {
      const [ini, fim] = mesFinanceiroBounds(m.ano_mes);
      moverParaEmpregada(m.categorias, ce.levantamentos.nome, ce.empregada.nome, EMPREGADA_MENSAL_CENTIMOS * mesesComEmpregada(ini, fim));
    }
  }
  return { trans, meses: [...meses.values()].sort((a, b) => a.ano_mes.localeCompare(b.ano_mes)) };
}

const mesActual = () => mesFinanceiroRotulo(hojeISO());

// ── Resumo de todos os meses ──
export async function resumoMeses(): Promise<Response> {
  const { meses } = await porMes();
  const actual = mesActual();
  const linhas = meses.map((m) => {
    const top = [...m.categorias.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([nome, v]) => ({ nome, valor: r2(v / 100) }));
    return {
      ano_mes: m.ano_mes, label: labelMesFinanceiroPt(m.ano_mes), parcial: m.ano_mes === actual, incompleto: m.incompleto,
      entradas: r2(m.entradas / 100), saidas: r2(m.saidas / 100), poupanca: r2((m.entradas - m.saidas) / 100),
      taxa: m.entradas > 0 ? r1((m.entradas - m.saidas) / m.entradas * 100) : null,
      necessidades: r2(((m.camadas[1] ?? 0) + (m.camadas[2] ?? 0)) / 100),
      discricionario: r2((m.camadas[3] ?? 0) / 100),
      taxas_bancarias: r2(m.taxas / 100), transaccoes: m.n, top_categorias: top,
    };
  });
  const completos = linhas.filter((l) => !l.parcial && !l.incompleto);
  const soma = (k: 'entradas' | 'saidas' | 'poupanca' | 'taxas_bancarias') => completos.reduce((s, l) => s + l[k], 0);
  const n = completos.length || 1;
  return json({
    meses: linhas.reverse(),
    totais: {
      meses_completos: completos.length, entradas: r2(soma('entradas')), saidas: r2(soma('saidas')),
      poupanca: r2(soma('poupanca')), taxas_bancarias: r2(soma('taxas_bancarias')),
      media_entradas: r2(soma('entradas') / n), media_saidas: r2(soma('saidas') / n), media_poupanca: r2(soma('poupanca') / n),
      taxa_media: soma('entradas') > 0 ? r1(soma('poupanca') / soma('entradas') * 100) : null,
    },
  });
}


// Base comum: ultimos 6 meses completos com movimentos (opcionalmente so a partir de `desde`).
async function base(desde = '') {
  const { trans, meses } = await porMes();
  const actual = mesActual();
  const completos = meses.filter((m) => m.ano_mes < actual && m.ano_mes >= desde && m.n > 0 && !m.incompleto).slice(-6);
  const n = completos.length || 1;
  const mediaSaidas = completos.reduce((s, m) => s + m.saidas, 0) / n / 100;
  const mediaEntradas = completos.reduce((s, m) => s + m.entradas, 0) / n / 100;
  const contas = await sql<{ conta: string; tipo: string; descritivo: string | null; saldo_centimos: number }[]>`
    SELECT conta, tipo, descritivo, saldo_centimos FROM saldos_conta`;
  const liq = await liquidezPropria();
  const banco = liq.banco, reserva = liq.reserva;
  const dividaCartoes = -contas.filter((c) => c.tipo === 'credit' && c.saldo_centimos < 0).reduce((s, c) => s + c.saldo_centimos, 0) / 100;
  // Fundo de emergencia: o chao definido no Patrimonio (dentro da conta de reserva).
  const fe = await objectivoEmergencia();
  const alvoFe = fe.alvo, origemFe = fe.origem;
  const essencial = completos.reduce((s, m) => s + (m.camadas[1] ?? 0) + (m.camadas[2] ?? 0) + (m.camadas[5] ?? 0), 0) / n / 100;
  return {
    alvoFe, origemFe, essencial,
    trans, meses, completos, mediaSaidas, mediaEntradas, mediaPoupanca: mediaEntradas - mediaSaidas,
    contas, banco, xtbCash: liq.xtbCash, dividaCartoes, reserva, reservaBanco: liq.reservaBanco, chao: liq.chao, emprestimos: liq.emprestimos,
  };
}

// ── Dados de optimizacao ──
export async function otimizacao(desde = ''): Promise<Response> {
  const b = await base(desde);
  const { completos, trans } = b;
  const n = completos.length || 1;
  const desde12 = new Date(Date.now() - 365 * 86400000);

  // Taxas, comissoes e juros dos ultimos 12 meses, por descritivo.
  const ids = await carregarCatIds();
  const taxas = new Map<string, { descricao: string; total: number; ocorrencias: number }>();
  for (const t of trans) {
    if (new Date(t.data) < desde12 || !isSaidaReal(t, ids)) continue;
    if (!(TAXAS.test(t.cat_nome ?? '') || /\bJUROS\b/i.test(t.descricao))) continue;
    const k = normalizarDescritivo(t.descricao) || t.descricao;
    const g = taxas.get(k) ?? { descricao: t.descricao, total: 0, ocorrencias: 0 };
    g.total += -t.valor; g.ocorrencias += 1; taxas.set(k, g);
  }
  const taxasLista = [...taxas.values()].sort((a, c) => c.total - a.total).map((g) => ({ ...g, total: r2(g.total / 100) }));
  const taxasTotal = r2(taxasLista.reduce((s, g) => s + g.total, 0));

  const subs = await (await subscricoesResp()).json();

  // Discricionario (camada 3): media mensal por categoria.
  const camadaDe = new Map(trans.map((t) => [t.cat_nome ?? 'Sem categoria', t.camada ?? 3]));
  const disc = new Map<string, number>();
  for (const m of completos) {
    for (const [nome, v] of m.categorias) {
      if (nome === 'Transferências para Terceiros') continue;
      if ((camadaDe.get(nome) ?? 3) === 3) disc.set(nome, (disc.get(nome) ?? 0) + v);
    }
  }
  const discLista = [...disc.entries()].map(([nome, v]) => ({ nome, media_mensal: r2(v / n / 100) }))
    .sort((a, c) => c.media_mensal - a.media_mensal);
  const discTotal = discLista.reduce((s, d) => s + d.media_mensal, 0);
  const corte = 0.15;
  const poupancaCorte = discTotal * corte * 12;
  const fv = (mensal: number, anos: number, r: number) => mensal * ((Math.pow(1 + r / 12, anos * 12) - 1) / (r / 12));

  // Categorias que subiram: ultimo mes completo vs media dos anteriores.
  const ult = completos.at(-1), ant = completos.slice(0, -1);
  const subidas: { nome: string; ultimo: number; media: number; diferenca: number }[] = [];
  if (ult && ant.length) {
    for (const [nome, v] of ult.categorias) {
      const media = ant.reduce((s, m) => s + (m.categorias.get(nome) ?? 0), 0) / ant.length;
      if (v > media * 1.3 && v - media > 5000) subidas.push({ nome, ultimo: r2(v / 100), media: r2(media / 100), diferenca: r2((v - media) / 100) });
    }
    subidas.sort((a, c) => c.diferenca - a.diferenca);
  }

  // Liquidez acima do fundo de emergencia (6 meses de despesa) a render ~0%.
  const liquidez = b.banco + b.xtbCash - b.reserva;
  const alvoFe = b.alvoFe;
  const excesso = Math.max(0, liquidez - alvoFe);
  const taxaDeposito = 0.02;

  const medidas: { titulo: string; poupanca_anual: number; detalhe: string }[] = [];
  if (b.mediaPoupanca < 0) medidas.push({ titulo: 'Repor a poupança positiva', poupanca_anual: r2(-b.mediaPoupanca * 12),
    detalhe: `Nos últimos ${n} meses saíram em média ${r2(-b.mediaPoupanca)} €/mês acima do que entrou. Começar pelas categorias que subiram e pelo discricionário.` });
  if (excesso > 500) medidas.push({ titulo: 'Investir a liquidez acima do fundo de emergência', poupanca_anual: r2(excesso * taxaDeposito),
    detalhe: `${r2(excesso)} € acima de 6 meses de despesa. A ${taxaDeposito * 100}% (depósito/fundo monetário) rende ${r2(excesso * taxaDeposito)} €/ano; no longo prazo ver Investimentos > Análise.` });
  if (subs.activas?.custo_anual_estimado > 0) medidas.push({ titulo: 'Rever subscrições activas', poupanca_anual: r2(subs.activas.custo_anual_estimado * 0.25),
    detalhe: `${subs.activas.total_subscricoes} recorrentes, ${subs.activas.custo_anual_estimado} €/ano. Cancelar 1 em cada 4 poupa cerca de ${r2(subs.activas.custo_anual_estimado * 0.25)} €/ano.` });
  if (discTotal > 0) medidas.push({ titulo: `Reduzir ${corte * 100}% no discricionário`, poupanca_anual: r2(poupancaCorte),
    detalhe: `Média ${r2(discTotal)} €/mês em ${discLista.slice(0, 3).map((d) => d.nome).join(', ')}... Investido a 6%/ano durante 15 anos: ${Math.round(fv(poupancaCorte / 12, 15, 0.06))} €.` });
  if (taxasTotal > 0) medidas.push({ titulo: 'Eliminar comissões, juros e imposto do selo', poupanca_anual: taxasTotal,
    detalhe: `${taxasTotal} € nos últimos 12 meses. Ver contas sem comissão de manutenção e pagar os cartões na totalidade.` });
  if (b.dividaCartoes > 0) medidas.push({ titulo: 'Pagar o saldo dos cartões na totalidade', poupanca_anual: 0,
    detalhe: `Dívida actual nos cartões: ${r2(b.dividaCartoes)} €. Pagamentos parciais em cartões revolving custam juros acima de 15%/ano.` });
  medidas.sort((a, c) => c.poupanca_anual - a.poupanca_anual);

  return json({
    base_meses: completos.map((m) => m.ano_mes),
    media_entradas: r2(b.mediaEntradas), media_saidas: r2(b.mediaSaidas), media_poupanca: r2(b.mediaPoupanca),
    taxa_poupanca: b.mediaEntradas > 0 ? r1(b.mediaPoupanca / b.mediaEntradas * 100) : null,
    medidas,
    potencial_anual: r2(medidas.reduce((s, m) => s + m.poupanca_anual, 0)),
    taxas: { total_12m: taxasTotal, lista: taxasLista.slice(0, 10) },
    subscricoes: { custo_mensal: subs.activas?.custo_mensal_estimado ?? 0, custo_anual: subs.activas?.custo_anual_estimado ?? 0,
      lista: (subs.activas?.lista ?? []).slice(0, 12).map((s: { descritivo: string; valor_medio: number; categoria_nome: string | null; ultimo_movimento: string }) =>
        ({ descritivo: s.descritivo, valor_medio: s.valor_medio, categoria: s.categoria_nome, ultimo: s.ultimo_movimento })),
      esquecidas: (subs.esquecidas ?? []).length },
    discricionario: { media_mensal: r2(discTotal), lista: discLista.slice(0, 8), corte_pct: corte * 100,
      poupanca_anual: r2(poupancaCorte), valor_15_anos: Math.round(fv(poupancaCorte / 12, 15, 0.06)) },
    subidas: subidas.slice(0, 6),
    liquidez: { total: r2(liquidez), alvo_fundo_emergencia: r2(alvoFe), origem_alvo: b.origemFe, excesso: r2(excesso) },
  });
}

// ── Analise de investimentos: baldes do plano (seguranca, oportunidades, crescimento) ──
// Pressupostos nominais anuais (medias historicas de longo prazo, nao garantidas).
// Valores por defeito; em cada pedido sao substituidos pelos da pagina Pressupostos (aplicarParametros).
const CLASSES = {
  liquidez: { retorno: 0.02, vol: 0.0 },
  obrigacoes: { retorno: 0.03, vol: 0.05 },
  accoes: { retorno: 0.07, vol: 0.16 },
};
// Carteira modelo de longo prazo: referencia para a distancia ao retorno alvo do plano.
const MODELO = { liquidez: 0, obrigacoes: 0.2, accoes: 0.8 };
// Volatilidade da carteira real: nucleo como accoes globais; satelite (individuais e tematicos) mais concentrado.
let VOL_NUCLEO = 0.16, VOL_SATELITE = 0.28, CORR_NS = 0.8;
let INFLACAO = 0.025;
// Pesos dentro dos ETF (Yahoo + manuais), actualizados em cada pedido.
let PESOS_VIVOS: Record<string, Record<string, number>> = PESOS_ETF;

function aplicarParametros(p: Record<string, number>) {
  CLASSES.liquidez.retorno = p.retorno_liquidez ?? CLASSES.liquidez.retorno;
  CLASSES.obrigacoes.retorno = p.retorno_obrigacoes ?? CLASSES.obrigacoes.retorno;
  CLASSES.obrigacoes.vol = p.vol_obrigacoes ?? CLASSES.obrigacoes.vol;
  CLASSES.accoes.retorno = p.retorno_accoes ?? CLASSES.accoes.retorno;
  CLASSES.accoes.vol = p.vol_accoes ?? CLASSES.accoes.vol;
  VOL_NUCLEO = p.vol_accoes ?? VOL_NUCLEO;
  VOL_SATELITE = p.vol_satelite ?? VOL_SATELITE;
  CORR_NS = p.corr_nucleo_satelite ?? CORR_NS;
  INFLACAO = p.inflacao_reserva ?? INFLACAO;
}

// Exposicao aproximada a tecnologia por activo (look-through dos indices).
export const PERFIL_ATIVO: Record<string, { grupo: 'nucleo' | 'tematico' | 'individual'; tech: number }> = {
  'EUNL.DE': { grupo: 'nucleo', tech: 0.27 }, 'SXR8.DE': { grupo: 'nucleo', tech: 0.33 },
  'EXUS.DE': { grupo: 'nucleo', tech: 0.10 }, 'IMAE.NL': { grupo: 'nucleo', tech: 0.08 },
  'VVSM.DE': { grupo: 'tematico', tech: 1 }, 'SEC0.DE': { grupo: 'tematico', tech: 1 },
  'GOAI.DE': { grupo: 'tematico', tech: 0.9 }, 'XAIX.DE': { grupo: 'tematico', tech: 0.9 },
  'NVDA.US': { grupo: 'individual', tech: 1 }, 'GOOGL.US': { grupo: 'individual', tech: 1 },
  'NFC.DE': { grupo: 'individual', tech: 1 }, 'GALP.PT': { grupo: 'individual', tech: 0 },
};

function carteiraParams(c: { liquidez: number; obrigacoes: number; accoes: number }) {
  const retorno = c.liquidez * CLASSES.liquidez.retorno + c.obrigacoes * CLASSES.obrigacoes.retorno + c.accoes * CLASSES.accoes.retorno;
  // correlacao accoes/obrigacoes ~0.2
  const vo = c.obrigacoes * CLASSES.obrigacoes.vol, va = c.accoes * CLASSES.accoes.vol;
  const vol = Math.sqrt(vo * vo + va * va + 2 * 0.2 * vo * va);
  return { retorno, vol };
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// despesaAnualHoje > 0: regista em cada caminho o primeiro mes em que o capital cobre a despesa
// (actualizada pela inflacao) a taxa de retirada; o horizonte estende-se 20 anos para la do alvo.
function simular(inicial: number, mensal: number, anos: number, retorno: number, vol: number, inflacao: number, caminhos = 2000, alvo = 0, despesaAnualHoje = 0, swr = 0.04) {
  const rnd = mulberry32(42);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const mu = Math.log(1 + retorno) / 12 - (vol * vol) / 24, sig = vol / Math.sqrt(12);
  const finais: number[] = [], chegada: number[] = [];
  const meses = despesaAnualHoje > 0 ? (anos + 20) * 12 : anos * 12;
  for (let p = 0; p < caminhos; p++) {
    let v = inicial, cheg = Infinity;
    for (let m = 0; m < meses; m++) {
      v = v * Math.exp(mu + sig * gauss()) + mensal;
      if (m === anos * 12 - 1) finais.push(v);
      if (cheg === Infinity && despesaAnualHoje > 0 && v >= despesaAnualHoje * Math.pow(1 + inflacao, (m + 1) / 12) / swr) cheg = m + 1;
    }
    if (anos <= 0) finais.push(v);
    if (despesaAnualHoje > 0) chegada.push(cheg);
  }
  chegada.sort((a, c) => a - c);
  const qc = (x: number) => { const m = chegada[Math.floor(x * (chegada.length - 1))]; return m === Infinity ? null : m; };
  finais.sort((a, c) => a - c);
  const q = (x: number) => finais[Math.floor(x * (finais.length - 1))];
  const aportado = inicial + mensal * anos * 12;
  const deflator = Math.pow(1 + inflacao, anos);
  return {
    anos, aportado: Math.round(aportado), p10: Math.round(q(0.1)), p50: Math.round(q(0.5)), p90: Math.round(q(0.9)),
    p50_real: Math.round(q(0.5) / deflator), prob_perda: r1(finais.filter((v) => v < aportado).length / finais.length * 100),
    prob_alvo: alvo > 0 ? r1(finais.filter((v) => v >= alvo).length / finais.length * 100) : null,
    meses_independencia: despesaAnualHoje > 0 ? { p10: qc(0.1), p50: qc(0.5), p90: qc(0.9) } : null,
  };
}


// ── Plano de investimento (docs/plano_investimento.json, carregado por scripts/plano.py) ──
// Cada regra numerica e verificada contra a carteira actual: ok | aviso (perto do limite) | viola.
// deno-lint-ignore no-explicit-any
async function verificarPlano(plano: any, pesos: { ticker: string; nome: string; peso: number; grupo: string }[], techPct: number, carteiraValor: number, xtbCash: number, faltaFe: number, retornoModelo: number) {
  if (!plano) return null;
  const al = plano.alocacao, ap = plano.aportes, o = plano.objectivo;
  const satelite = r1(pesos.filter((p) => p.grupo !== 'nucleo').reduce((s, p) => s + p.peso, 0));
  const estado = (v: number, lim: number, max = true) => max ? (v > lim ? 'viola' : v > lim * 0.9 ? 'aviso' : 'ok') : (v < lim ? 'viola' : v < lim * 1.05 ? 'aviso' : 'ok');
  const pt = (n: number) => n.toLocaleString('pt-PT', { maximumFractionDigits: 2 });
  const v: { regra: string; valor: string; limite: string; estado: string; nota?: string }[] = [];
  const individual = r1(pesos.filter((p) => p.grupo === 'individual').reduce((s, p) => s + p.peso, 0));
  if (al.nucleo_max_pct != null) {
    v.push({ regra: 'Núcleo (S&P 500 e ETF globais)', valor: `${pt(r1(100 - satelite))}%`, limite: `máx. ${al.nucleo_max_pct}%`, estado: estado(100 - satelite, al.nucleo_max_pct) });
    v.push({ regra: 'Acções individuais', valor: `${pt(individual)}%`, limite: `alvo ${al.satelite_alvo_pct}%`, estado: individual >= al.satelite_alvo_pct * 0.95 ? 'ok' : 'aviso', nota: 'sobe com os aportes da fase 1' });
  } else {
    v.push({ regra: 'Núcleo (ETF globais)', valor: `${pt(r1(100 - satelite))}%`, limite: `mín. ${al.nucleo_min_pct}%`, estado: estado(100 - satelite, al.nucleo_min_pct, false) });
    v.push({ regra: 'Satélite (individuais e temáticos)', valor: `${pt(satelite)}%`, limite: `máx. ${al.satelite_max_pct}%`, estado: estado(satelite, al.satelite_max_pct) });
  }
  if (al.empresa_por_transparencia) {
    const tr = porTransparencia(Object.fromEntries(pesos.map((p) => [p.ticker, p.peso])), PESOS_VIVOS);
    for (const [emp, x] of Object.entries(tr).filter(([, x]) => x.directa > 0 || x.total >= al.max_por_empresa_pct * 0.5).sort((a, b) => b[1].total - a[1].total)) {
      v.push({ regra: `Empresa: ${emp}`, valor: `${pt(r1(x.total))}%`, limite: `máx. ${al.max_por_empresa_pct}% por transparência`, estado: estado(x.total, al.max_por_empresa_pct), nota: `directa ${pt(r1(x.directa))}% · o resto vem de dentro dos ETF` });
    }
  } else {
    for (const p of pesos.filter((x) => x.grupo === 'individual').sort((a, b) => b.peso - a.peso)) {
      v.push({ regra: `Empresa: ${p.nome}`, valor: `${pt(p.peso)}%`, limite: `máx. ${al.max_por_empresa_pct}%`, estado: estado(p.peso, al.max_por_empresa_pct) });
    }
  }
  for (const t of Object.values(al.temas ?? {}) as { nome: string; ativos: string[] }[]) {
    const pesoTema = r1(pesos.filter((p) => t.ativos.includes(p.ticker)).reduce((s, p) => s + p.peso, 0));
    v.push({ regra: `Tema: ${t.nome}`, valor: `${pt(pesoTema)}%`, limite: `máx. ${al.max_por_tema_pct}%`, estado: estado(pesoTema, al.max_por_tema_pct), nota: t.ativos.map((a) => a.replace(/\.(US|DE|NL|PT)$/, '')).join(', ') });
  }
  v.push({ regra: 'Tecnologia (estimada)', valor: `${pt(techPct)}%`, limite: `máx. ${al.tecnologia_max_pct}%`, estado: estado(techPct, al.tecnologia_max_pct) });
  const nInd = pesos.filter((p) => p.grupo === 'individual').length;
  const maxEmp = al.max_empresas ?? 10;
  v.push({ regra: 'Número de empresas individuais', valor: String(nInd), limite: `máx. ${maxEmp}`, estado: nInd > maxEmp ? 'viola' : nInd === maxEmp ? 'aviso' : 'ok' });

  const ano = Number(hojeISO().slice(0, 4)), mes = Number(hojeISO().slice(5, 7));
  const [dep] = await sql<{ s: number; ult: string | null }[]>`
    SELECT coalesce(sum(valor), 0)::float AS s, to_char(max(data), 'YYYY-MM-DD') AS ult FROM movimentos_corretora
    WHERE tipo = 'deposito' AND moeda = 'EUR' AND date_part('year', data) = ${ano}`;
  const depMes = await sql<{ m: number; v: number }[]>`
    SELECT date_part('month', data)::int AS m, sum(valor)::float AS v FROM movimentos_corretora
    WHERE tipo = 'deposito' AND moeda = 'EUR' AND date_part('year', data) = ${ano} GROUP BY 1 ORDER BY 1`;
  const [ultMov] = await sql<{ ult: string | null }[]>`SELECT to_char(max(data), 'YYYY-MM-DD') AS ult FROM movimentos_corretora`;
  const aportado = r2(Number(dep?.s ?? 0)), esperado = ap.mensal * mes;
  v.push({ regra: `Aportes de ${ano}`, valor: `${pt(aportado)} €`, limite: `${pt(esperado)} € até ${String(mes).padStart(2, '0')}/${ano} · ${pt(ap.anual_minimo)} € no ano`,
    estado: aportado >= esperado ? 'ok' : aportado >= esperado - ap.mensal ? 'aviso' : 'viola',
    nota: `faltam ${pt(r2(Math.max(0, ap.anual_minimo - aportado)))} € até 31/12` + (dep?.ult ? ` · depósitos XTB importados até ${dep.ult.split('-').reverse().join('/')}` : '') });
  v.push({ regra: 'Fundo de emergência', valor: faltaFe > 0 ? `faltam ${pt(r2(faltaFe))} €` : 'completo', limite: 'completo', estado: faltaFe > 0 ? 'aviso' : 'ok' });

  // Projeccao do objectivo: capital investido hoje + aportes anuais, ate ao ano alvo.
  const n = o.ano_alvo - ano, inv = carteiraValor + xtbCash, deflator = Math.pow(1 + (o.inflacao ?? INFLACAO), n);
  const alvoNominal = o.despesa_mensal_alvo * 12 * deflator / o.taxa_retirada;
  const fv = (r: number, c: number, base = inv) => base * Math.pow(1 + r, n) + c * ((Math.pow(1 + r, n) - 1) / r);
  const cenario = (r: number) => { const cap = fv(r, ap.anual_minimo); return { retorno: r1(r * 100), capital: Math.round(cap), cobre_mensal: Math.round(cap / deflator * o.taxa_retirada / 12) }; };
  const aporteNecessario = (alvoNominal - inv * Math.pow(1 + o.retorno_alvo, n)) / ((Math.pow(1 + o.retorno_alvo, n) - 1) / o.retorno_alvo) / 12;
  let lo = 0.001, hi = 0.6;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (fv(m, ap.anual_minimo) < alvoNominal) lo = m; else hi = m; }
  const comReserva = plano.reserva ? Math.round(fv(o.retorno_alvo, ap.anual_minimo, inv + plano.reserva.montante_inicial) / deflator * o.taxa_retirada / 12) : null;
  return {
    plano, verificacoes: v,
    aportes: { ano, mes, depositado: aportado, meses: depMes.map((x) => ({ mes: x.m, valor: r2(Number(x.v)) })), extracto_ate: ultMov?.ult ?? null },
    resumo: { viola: v.filter((x) => x.estado === 'viola').length, aviso: v.filter((x) => x.estado === 'aviso').length, ok: v.filter((x) => x.estado === 'ok').length },
    projeccao: {
      anos: n, capital_hoje: Math.round(inv), alvo_mensal: o.despesa_mensal_alvo, alvo_capital_nominal: Math.round(alvoNominal),
      alvo_capital_real: Math.round(alvoNominal / deflator), cenarios: [cenario(o.retorno_alvo), cenario(retornoModelo)],
      aporte_mensal_necessario: Math.round(aporteNecessario), retorno_necessario: r1(hi * 100), cobre_com_reserva: comReserva,
    },
  };
}

// ── Realocacao: onde e como pôr cada euro dentro das regras do plano ──
// Nucleo candidato: ETF globais ja na carteira; a exposicao a tecnologia vem de PERFIL_ATIVO.
// Empresas que contam para o limite de tecnologia (mesmo criterio de PERFIL_ATIVO, que conta a Netflix como tecnologia).
const NUCLEO_DESTINOS: { ticker: string; nome: string }[] = [
  { ticker: 'EUNL.DE', nome: 'MSCI World' }, { ticker: 'EXUS.DE', nome: 'MSCI World ex USA' },
  { ticker: 'IMAE.NL', nome: 'MSCI Europe' }, { ticker: 'SXR8.DE', nome: 'S&P 500' },
];
function realocacao(
  // deno-lint-ignore no-explicit-any
  plano: any, pesos: { ticker: string; nome: string; valor: number; grupo: string; tech: number; peso: number }[],
  // deno-lint-ignore no-explicit-any
  pxAtivos: any[], xtbCash: number, faltaFe: number, rd: any,
) {
  if (!plano) return null;
  const al = plano.alocacao, mensal = plano.aportes.mensal;
  const V = pesos.reduce((s, p) => s + p.valor, 0);
  if (V <= 0) return null;
  const T = pesos.reduce((s, p) => s + p.valor * p.tech, 0);
  const temas = Object.values(al.temas ?? {}) as { nome: string; ativos: string[] }[];
  const S = temas.map((t) => ({ nome: t.nome, valor: pesos.filter((p) => t.ativos.includes(p.ticker)).reduce((s, p) => s + p.valor, 0) }));
  const Lt = al.tecnologia_max_pct / 100, Ltema = al.max_por_tema_pct / 100;
  const satelite = pesos.filter((p) => p.grupo !== 'nucleo').reduce((s, p) => s + p.valor, 0);
  const nucleoV = V - satelite;
  const tr = porTransparencia(Object.fromEntries(pesos.map((p) => [p.ticker, p.valor / V * 100])), PESOS_VIVOS);
  const hojeYm = hojeISO().slice(0, 7), temp = plano.aportes.temporario;
  const aporteMes = temp && hojeYm <= temp.ate ? temp.mensal : mensal;

  // Dinheiro novo num destino com exposicao t a tecnologia para cumprir os limites de tecnologia e de tema.
  const precisa = (t: number) => {
    const xTech = T / V <= Lt ? 0 : t >= Lt ? Infinity : (T - Lt * V) / (Lt - t);
    const xTema = Math.max(0, ...S.map((x) => x.valor / Ltema - V));
    return Math.max(0, xTech, xTema);
  };
  const destinos = NUCLEO_DESTINOS.map((d) => {
    const t = PERFIL_ATIVO[d.ticker]?.tech ?? 0.27, x = precisa(t);
    return { ticker: d.ticker, nome: d.nome, tech_pct: Math.round(t * 100), necessario: Number.isFinite(x) ? Math.round(x) : null, meses: Number.isFinite(x) ? Math.ceil(x / mensal) : null };
  });
  // Proposta: metade MSCI World (diversificacao global) e metade World ex USA (menos tecnologia americana).
  const tMix = ((PERFIL_ATIVO['EUNL.DE']?.tech ?? 0.27) + (PERFIL_ATIVO['EXUS.DE']?.tech ?? 0.10)) / 2;
  const xMix = precisa(tMix);
  const proposta = Number.isFinite(xMix) ? {
    composicao: [{ ticker: 'EUNL.DE', nome: 'MSCI World', pct: 50 }, { ticker: 'EXUS.DE', nome: 'MSCI World ex USA', pct: 50 }],
    tech_pct: Math.round(tMix * 100), necessario: Math.round(xMix), meses: Math.ceil(xMix / mensal),
    depois: { tecnologia: r1((T + tMix * xMix) / (V + xMix) * 100), temas: S.map((x) => ({ nome: x.nome, pct: r1(x.valor / (V + xMix) * 100) })), satelite: r1(satelite / (V + xMix) * 100) },
  } : null;
  const usarCaixa = proposta && proposta.necessario > 0 ? Math.min(xtbCash, proposta.necessario) : 0;
  // Plano v2: fase 1 (nucleo acima do maximo) = 100% accoes individuais; fase 2 = divisao nucleo/individuais.
  const fases = al.nucleo_max_pct != null ? (() => {
    const lim = al.nucleo_max_pct / 100, falta = Math.max(0, nucleoV / lim - V);
    return {
      fase: nucleoV / V > lim ? 1 : 2, nucleo_pct: r1(nucleoV / V * 100), nucleo_max: al.nucleo_max_pct,
      necessario_fase1: Math.round(falta), meses_fase1: aporteMes > 0 ? Math.ceil(falta / aporteMes) : null,
      divisao: { nucleo: al.nucleo_max_pct, individuais: 100 - al.nucleo_max_pct }, nucleo_aportes: al.nucleo_aportes ?? ['SXR8.DE'],
      aporte_mes: aporteMes, tech_acima: T / V > Lt,
    };
  })() : null;

  const estado = [
    { nome: 'Tecnologia', actual: r1(T / V * 100), limite: al.tecnologia_max_pct, excesso_eur: Math.max(0, Math.round(T - Lt * V)) },
    ...S.map((x) => ({ nome: `Tema: ${x.nome}`, actual: r1(x.valor / V * 100), limite: al.max_por_tema_pct, excesso_eur: Math.max(0, Math.round(x.valor - Ltema * V)) })),
    al.nucleo_max_pct != null
      ? { nome: 'Núcleo', actual: r1(nucleoV / V * 100), limite: al.nucleo_max_pct, excesso_eur: Math.max(0, Math.round(nucleoV - al.nucleo_max_pct / 100 * V)) }
      : { nome: 'Satélite', actual: r1(satelite / V * 100), limite: al.satelite_max_pct, excesso_eur: Math.max(0, Math.round(satelite - al.satelite_max_pct / 100 * V)) },
  ];

  // Revisao anual: perdas a realizar (compensam mais-valias no mesmo ano), posicoes acima de 12%, residuais.
  // deno-lint-ignore no-explicit-any
  const lucro = new Map<string, any>(pxAtivos.map((a: any) => [a.ticker, a]));
  const perdas = pesos.map((p) => ({ p, a: lucro.get(p.ticker) })).filter((x) => x.a && x.a.lucro_total_eur < 0)
    .map((x) => ({ ticker: x.p.ticker, nome: x.p.nome, perda_eur: r2(x.a.lucro_total_eur), perda_pct: r2(x.a.lucro_total_pct) }));
  const ganhos = r2(pesos.map((p) => lucro.get(p.ticker)?.lucro_total_eur ?? 0).filter((v) => v > 0).reduce((s, v) => s + v, 0));
  const acima12 = pesos.filter((p) => p.grupo === 'individual' && p.peso > 12).map((p) => ({ ticker: p.ticker, nome: p.nome, peso: p.peso }));
  const residuais = pesos.filter((p) => p.peso < 0.5).map((p) => ({ ticker: p.ticker, nome: p.nome, valor: p.valor, peso: p.peso }));

  // Bloqueios de uma ficha: tecnologia acima do maximo (so entram empresas fora da tecnologia) e
  // empresa ja no limite contando o que vem dentro dos ETF.
  const bloqueioFicha = (tk: string): string | null => {
    const emp = RADAR_EMPRESA[tk], x = emp ? tr[emp] : null;
    if (al.empresa_por_transparencia && x && x.total >= al.max_por_empresa_pct) return `${emp} já tem ${r1(x.total).toLocaleString('pt-PT')}% por transparência (máx. ${al.max_por_empresa_pct}%)`;
    if (TECH_EMPRESAS.has(tk) && T / V > Lt) return `tecnologia em ${r1(T / V * 100).toLocaleString('pt-PT')}% (máx. ${al.tecnologia_max_pct}%): por agora só empresas fora da tecnologia`;
    return null;
  };
  // Satelite: fichas com valor justo e o preco a que entram (zona de compra) ou podem ser reforcadas.
  // deno-lint-ignore no-explicit-any
  const fichas = (rd?.empresas ?? []).filter((e: any) => e.observacao?.valor_justo && e.cotacao?.preco).map((e: any) => {
    // Regra prudente do plano: com a segunda fonte a divergir mais do que o limite, conta o valor mais baixo.
    const vjJf = e.observacao.valor_justo, wk = e.vi?.workolic?.valor ?? null, preco = e.cotacao.preco;
    const limDiv = plano?.valor_intrinseco?.divergencia_prudente_pct ?? null;
    const diverg = wk ? (Math.max(vjJf, wk) / Math.min(vjJf, wk) - 1) * 100 : null;
    const prudente = limDiv != null && diverg != null && diverg >= limDiv && wk < vjJf;
    const vj = prudente ? wk : vjJf, zona = r2(vj * 0.7);
    const alvo = e.tu ? vj : zona;
    return { ticker: e.ticker, nome: e.nome, moeda: e.moeda, preco, valor_justo: vj, preco_entrada: r2(alvo), tens: !!e.tu,
      regra: e.tu ? 'reforço abaixo do valor justo' : 'posição nova na zona de compra', queda_pct: r1(Math.max(0, (1 - alvo / preco) * 100)), cumpre: preco <= alvo,
      bloqueio: bloqueioFicha(e.ticker), valor_justo_jf: vjJf, valor_workolic: wk, divergencia_pct: diverg == null ? null : r1(diverg), prudente };
  // deno-lint-ignore no-explicit-any
  }).sort((a: any, b: any) => a.queda_pct - b.queda_pct);
  // deno-lint-ignore no-explicit-any
  const semFicha = (rd?.empresas ?? []).filter((e: any) => !e.observacao?.valor_justo).map((e: any) => {
    // deno-lint-ignore no-explicit-any
    const acts = Object.values(e.por_investidor ?? {}).map((v: any) => v.actual).filter(Boolean);
    // deno-lint-ignore no-explicit-any
    const favor = acts.filter((a: any) => (a.tipo === 'posicao' && !['cautela', 'reduzir'].includes(a.postura)) || (a.tipo === 'mencao' && a.tom === 'positivo')).length;
    return { ticker: e.ticker, nome: e.nome, tens: !!e.tu, favor };
  // deno-lint-ignore no-explicit-any
  }).filter((x: any) => x.tens || x.favor >= 2).sort((a: any, b: any) => Number(b.tens) - Number(a.tens) || b.favor - a.favor);

  const tranche = plano.reserva ? r2(plano.reserva.montante_inicial * plano.reserva.max_por_oportunidade_pct / 100) : null;
  // deno-lint-ignore no-explicit-any
  const elegiveis = fichas.filter((f: any) => f.cumpre && !f.bloqueio);
  return {
    estado, destinos, proposta: fases ? null : proposta, fases, mensal: aporteMes,
    proximo_aporte: fases ? {
      valor: aporteMes,
      // deno-lint-ignore no-explicit-any
      destino: elegiveis.length ? elegiveis.map((f: any) => f.ticker) : [],
      liquidez: elegiveis.length === 0,
      nota: elegiveis.length ? null : (plano.aportes.sem_compra ?? 'Sem compra possível: o aporte fica em liquidez.'),
    } : null,
    caixa_xtb: { disponivel: r2(xtbCash), usar: r2(fases ? 0 : usarCaixa), fe_falta_depois: r2(faltaFe) },
    revisao: { perdas, ganhos_latentes: ganhos, acima12, residuais },
    // deno-lint-ignore no-explicit-any
    satelite: fichas, sem_ficha: semFicha, reserva: { tranche, elegiveis: fichas.filter((f: any) => !f.tens && f.cumpre && !f.bloqueio).map((f: any) => f.ticker) },
  };
}

// Os tres baldes do plano: seguranca (fundo de emergencia), oportunidades (reserva do credito)
// e crescimento (carteira XTB ate ao ano alvo, com a volatilidade da composicao real).
function baldesPlano(
  // deno-lint-ignore no-explicit-any
  plano: any, b: { alvoFe: number; origemFe: string; reserva: number; reservaBanco: number; chao: number; xtbCash: number; mediaPoupanca: number },
  // deno-lint-ignore no-explicit-any
  liquidez: number, carteiraValor: number, satelitePct: number, rl: any,
) {
  if (!plano) return null;
  const o = plano.objectivo, ap = plano.aportes, al = plano.alocacao, rs = plano.reserva, cr = plano.credito;
  // Pela regra do plano, o que a poupanca nao cobre dos aportes sai do fundo de emergencia.
  const defice = Math.max(0, ap.mensal - Math.max(0, b.mediaPoupanca));
  const seguranca = {
    hoje: r2(Math.min(liquidez, b.alvoFe)), liquidez: r2(liquidez), alvo: r2(b.alvoFe), origem_alvo: b.origemFe,
    falta: r2(Math.max(0, b.alvoFe - liquidez)), pct: b.alvoFe > 0 ? r1(Math.min(100, liquidez / b.alvoFe * 100)) : 100,
    xtb_cash: r2(b.xtbCash), poupanca_mensal: r2(b.mediaPoupanca), saida_mensal: r2(defice),
    meses_aportes: defice > 0 ? Math.floor(liquidez / defice) : null, regra: ap.fonte_defice,
    onde: 'Conta remunerada ou depósito com mobilização antecipada, em euros. Nada em acções.',
  };

  // deno-lint-ignore no-explicit-any
  const prox = (rl?.satelite ?? []).find((f: any) => !f.tens);
  const oportunidades = rs ? {
    // O chao de emergencia fica no BPI mas nao e reserva; a liquidez da XTB e reserva para bolsa.
    hoje: r2(b.reserva), inicial: r2(Math.max(0, rs.montante_inicial - b.chao)), usado: r2(Math.max(0, rs.montante_inicial - b.chao - b.reservaBanco)),
    tranche: r2(rs.montante_inicial * rs.max_por_oportunidade_pct / 100), max_pct: rs.max_por_oportunidade_pct,
    taxa_credito: cr?.taxa_pct ?? null, custo_mensal: cr ? r2((b.reservaBanco + b.chao) * cr.taxa_pct / 100 / 12) : null,
    elegiveis: rl?.reserva?.elegiveis ?? [],
    proxima: prox ? { ticker: prox.ticker, nome: prox.nome, queda_pct: prox.queda_pct, bloqueio: prox.bloqueio } : null,
    bolsa: rs.bolsa, imobiliario: rs.imobiliario, regra: rs.regra,
  } : null;

  const n = o.ano_alvo - Number(hojeISO().slice(0, 4));
  const ws = Math.max(0, Math.min(1, satelitePct / 100)), wn = 1 - ws;
  const vol = Math.sqrt((wn * VOL_NUCLEO) ** 2 + (ws * VOL_SATELITE) ** 2 + 2 * CORR_NS * wn * ws * VOL_NUCLEO * VOL_SATELITE);
  const inf = o.inflacao ?? INFLACAO;
  const deflator = Math.pow(1 + inf, n), alvoNominal = o.despesa_mensal_alvo * 12 * deflator / o.taxa_retirada;
  const cenario = (nome: string, r: number) => {
    const s = simular(carteiraValor, ap.mensal, n, r, vol, inf, 2000, alvoNominal, o.despesa_mensal_alvo * 12, o.taxa_retirada);
    const mensal = (v: number) => Math.round(v / deflator * o.taxa_retirada / 12);
    const quando = (m: number | null) => { if (m == null) return null; const d = new Date(); d.setMonth(d.getMonth() + m); return d.toISOString().slice(0, 7); };
    const M = s.meses_independencia;
    return { nome, retorno: r1(r * 100), aportado: s.aportado, p10: s.p10, p50: s.p50, p90: s.p90,
      mensal_p10: mensal(s.p10), mensal_p50: mensal(s.p50), mensal_p90: mensal(s.p90), prob_alvo: s.prob_alvo,
      independencia: M ? { cedo: quando(M.p10), mediana: quando(M.p50), tarde: quando(M.p90), horizonte: n + 20 } : null };
  };
  const P = rl?.proposta;
  const crescimento = {
    hoje: r2(carteiraValor), aporte_mensal: ap.mensal, aporte_anual_minimo: ap.anual_minimo, anos: n, ano_alvo: o.ano_alvo, idade_alvo: o.idade_alvo,
    alvo_capital: Math.round(alvoNominal), alvo_mensal: o.despesa_mensal_alvo, vol: r1(vol * 100), queda_tolerada: plano.perfil?.queda_maxima_tolerada_pct ?? null,
    nucleo_pct: r1(100 - satelitePct), nucleo_min: al.nucleo_min_pct, satelite_pct: r1(satelitePct), satelite_max: al.satelite_max_pct,
    limites: rl?.estado ?? [],
    destino: P && P.necessario > 0 ? { composicao: P.composicao, necessario: P.necessario, meses: P.meses } : null,
    cenarios: [cenario('Retorno alvo do plano', o.retorno_alvo), cenario('Média histórica das acções globais', CLASSES.accoes.retorno)],
    onde: al.nucleo,
    // Aba Plano: valor da carteira a 1, 3, 5 e 10 anos e no fim da taxa fixa, nos dois retornos (intervalo p10-p90).
    horizontes: (() => {
      const meses = (ym: string) => { const h = hojeISO(); return (Number(ym.slice(0, 4)) - Number(h.slice(0, 4))) * 12 + Number(ym.slice(5, 7)) - Number(h.slice(5, 7)); };
      const fixa = cr?.taxa_fixa_ate ? meses(cr.taxa_fixa_ate) : null;
      const pontos = [...[1, 3, 5, 10, 20, 25, 30].map((a) => ({ rotulo: `${a} ${a === 1 ? 'ano' : 'anos'}`, meses: a * 12 })),
        ...(fixa && fixa > 0 ? [{ rotulo: `Fim da taxa fixa (${cr.taxa_fixa_ate.slice(5, 7)}/${cr.taxa_fixa_ate.slice(0, 4)})`, meses: fixa }] : [])].sort((a, c) => a.meses - c.meses);
      return pontos.map((p) => ({ ...p, cenarios: [o.retorno_alvo, CLASSES.accoes.retorno].map((r) => {
        const x = simular(carteiraValor, ap.mensal, p.meses / 12, r, vol, inf, 1000);
        return { retorno: r1(r * 100), aportado: x.aportado, p10: x.p10, p50: x.p50, p90: x.p90, p50_real: x.p50_real, prob_perda: x.prob_perda };
      }) }));
    })(),
  };
  return { seguranca, oportunidades, crescimento };
}

// Temas do Radar e as posicoes da carteira XTB que tocam (ETF tematicos incluidos).
const TEMA_ATIVOS: Record<string, string[]> = {
  escassez_semis: ['NVDA.US', 'SEC0.DE', 'XAIX.DE', 'GOAI.DE'],
  ia_capex: ['GOOGL.US', 'NVDA.US', 'XAIX.DE', 'GOAI.DE', 'SEC0.DE'],
  financiamento_circular: ['NVDA.US', 'GOOGL.US', 'XAIX.DE'],
  llm_commodity: ['GOOGL.US', 'XAIX.DE', 'GOAI.DE'],
  concentracao_sp500: ['SXR8.DE'],
  qualidade_fora_ia: ['NFC.DE'],
};

interface Leitura { tipo: string; postura?: string; tom?: string; peso?: number | null; valor_intrinseco?: string | null; nota?: string }
const aFavor = (a: Leitura) => (a.tipo === 'posicao' && a.postura !== 'cautela' && a.postura !== 'reduzir') || (a.tipo === 'mencao' && a.tom === 'positivo');
const contra = (a: Leitura) => a.tipo === 'saida' || (a.tipo === 'mencao' && a.tom === 'risco') || a.postura === 'cautela' || a.postura === 'reduzir' || a.valor_intrinseco === 'acima';
const nomes = (l: string[]) => l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : l.join('');

// Cruza a carteira com as fichas de observacao e as cartas dos investidores (Radar).
// deno-lint-ignore no-explicit-any
function contextoAnalises(rd: any, pesos: { ticker: string; nome: string; valor: number; peso: number; grupo: string }[], individualPct: number, poupanca: number) {
  // deno-lint-ignore no-explicit-any
  const invNome = new Map<string, string>((rd?.investidores ?? []).map((i: any) => [i.id, String(i.nome).split(' ')[0]]));
  // deno-lint-ignore no-explicit-any
  const empresas: any[] = rd?.empresas ?? [];
  // deno-lint-ignore no-explicit-any
  const actuais = (e: any): (Leitura & { id: string })[] => Object.entries(e.por_investidor ?? {}).filter(([, v]: any) => v.actual).map(([id, v]: any) => ({ id, ...v.actual }));

  const posicoes = pesos.filter((p) => p.grupo === 'individual').map((p) => {
    const e = empresas.find((x) => (x.xtb ?? []).includes(p.ticker));
    const acts = e ? actuais(e) : [];
    const favor = acts.filter(aFavor).map((a) => invNome.get(a.id) ?? a.id), contraL = acts.filter(contra).map((a) => invNome.get(a.id) ?? a.id);
    const reforco = acts.filter((a) => a.postura === 'reforcar' || a.postura === 'nova').map((a) => invNome.get(a.id) ?? a.id);
    const obs = e?.observacao ?? null;
    let tom = 'cin', leitura = 'Sem análises nas fontes da app.';
    if (acts.some((a) => a.tipo === 'saida')) { tom = 'neg'; leitura = `Vendida por ${nomes(acts.filter((a) => a.tipo === 'saida').map((a) => invNome.get(a.id) ?? a.id))}. Rever a tese.`; }
    else if (obs?.estado === 'acima_valor_justo') { tom = 'avi'; leitura = 'Acima do valor justo da ficha: manter sem reforçar.'; }
    else if (favor.length && contraL.length) { tom = 'avi'; leitura = `Opinião dividida: ${nomes(favor)} a favor, ${nomes(contraL)} com reservas. Vigiar antes de reforçar.`; }
    else if (favor.length >= 2) { tom = 'pos'; leitura = `Consenso positivo (${nomes(favor)}).` + (obs?.estado === 'abaixo_valor_justo' ? ' Perto do valor justo, sem margem de segurança.' : ''); }
    else if (reforco.length) { tom = 'pos'; leitura = `${nomes(reforco)} quer reforçar.` + (individualPct > 10 ? ' Só faz sentido como troca dentro do limite de individuais.' : ''); }
    else if (favor.length) { tom = 'neu'; leitura = `${nomes(favor)} mantém.`; }
    else if (contraL.length) { tom = 'neg'; leitura = `${nomes(contraL)} com reservas e ninguém a favor.`; }
    return {
      ticker: p.ticker, radar: e?.ticker ?? null, nome: e?.nome ?? p.nome, valor: p.valor, peso: p.peso, tom, leitura,
      // deno-lint-ignore no-explicit-any
      investidores: acts.map((a) => ({ nome: invNome.get(a.id) ?? a.id, tipo: a.tipo, postura: a.postura ?? null, tom: a.tom ?? null, peso: a.peso ?? null })),
      ficha: obs ? { estado: obs.estado, valor_justo: obs.valor_justo, desconto_pct: obs.desconto_pct } : null,
    };
  });

  const candidatas = empresas.filter((e) => !e.tu).map((e) => {
    const acts = actuais(e);
    const favor = acts.filter(aFavor).map((a) => invNome.get(a.id) ?? a.id), contraL = acts.filter(contra).map((a) => invNome.get(a.id) ?? a.id);
    const reforco = acts.filter((a) => a.postura === 'reforcar' || a.postura === 'nova').map((a) => invNome.get(a.id) ?? a.id);
    return { ticker: e.ticker, nome: e.nome, favor, contra: contraL, reforco, ficha: e.observacao ? { estado: e.observacao.estado, desconto_pct: e.observacao.desconto_pct } : null };
  }).filter((c) => c.reforco.length || c.favor.length >= 2)
    .sort((a, b) => (b.favor.length - b.contra.length) - (a.favor.length - a.contra.length) || b.reforco.length - a.reforco.length);
  const condicao = [
    poupanca <= 0 ? 'a poupança mensal está negativa, por isso não há dinheiro novo' : '',
    individualPct > 10 ? `as acções individuais já pesam ${individualPct}% (limite 10%), por isso só como troca` : '',
  ].filter(Boolean);

  const tickers = new Map(pesos.map((p) => [p.ticker, p.peso]));
  // deno-lint-ignore no-explicit-any
  const temas = (rd?.temas ?? []).map((t: any) => ({
    titulo: t.titulo, leitura: t.leitura,
    // deno-lint-ignore no-explicit-any
    vozes: t.vozes.map((v: any) => ({ nome: String(v.nome).split(' ')[0], postura: v.postura })),
    tocam: (TEMA_ATIVOS[t.tema] ?? []).filter((x) => tickers.has(x)).map((x) => ({ ticker: x, peso: tickers.get(x) })),
  // deno-lint-ignore no-explicit-any
  })).filter((t: any) => t.tocam.length).map((t: any) => ({ ...t, peso_total: r1(t.tocam.reduce((s: number, x: any) => s + x.peso, 0)) }))
  // deno-lint-ignore no-explicit-any
    .sort((a: any, b: any) => b.peso_total - a.peso_total);

  return { posicoes, candidatas: candidatas.slice(0, 6), condicao_candidatas: condicao, temas };
}

export async function analiseInvestimentos(): Promise<Response> {
  aplicarParametros(await lerParametros());
  PESOS_VIVOS = (await pesosEtfActuais().catch(() => ({ pesos: PESOS_ETF }))).pesos;
  const b = await base();

  // deno-lint-ignore no-explicit-any
  let px: any = null;
  // deno-lint-ignore no-explicit-any
  let rd: any = null;
  [px, rd] = await Promise.all([
    precosXtb().then((r) => r.json()).catch(() => null),
    radarResp().then((r) => r.json()).catch(() => null),
  ]);
  const posicoes: { ticker: string; nome: string; valor: number; grupo: string; tech: number }[] = (px?.ativos ?? []).map(
    (a: { ticker: string; nome: string; valor_atual_eur: number }) => ({
      ticker: a.ticker, nome: a.nome, valor: a.valor_atual_eur,
      grupo: PERFIL_ATIVO[a.ticker]?.grupo ?? 'individual', tech: techDoActivo(a.ticker, PERFIL_ATIVO[a.ticker]),
    }));
  // Pesos sobre as posicoes; o caixa do Plano de Investimento so entra no valor da carteira.
  const carteiraPos = posicoes.reduce((s, p) => s + p.valor, 0);
  const carteiraValor = carteiraPos + Number(px?.saldos?.caixa_plano_eur ?? 0);
  const pesos = posicoes.map((p) => ({ ...p, valor: r2(p.valor), peso: carteiraPos > 0 ? r1(p.valor / carteiraPos * 100) : 0 }))
    .sort((a, c) => c.valor - a.valor);
  const pesoGrupo = (g: string) => r1(pesos.filter((p) => p.grupo === g).reduce((s, p) => s + p.peso, 0));
  const techPct = carteiraPos > 0 ? r1(posicoes.reduce((s, p) => s + p.valor * p.tech, 0) / carteiraPos * 100) : 0;
  const hhi = pesos.reduce((s, p) => s + (p.peso / 100) ** 2, 0);

  const liquidez = b.banco + b.xtbCash - b.reserva;
  const alvoFe = b.alvoFe;
  const faltaFe = Math.max(0, alvoFe - liquidez);
  const excesso = Math.max(0, liquidez - alvoFe);
  const pl = carteiraParams(MODELO);

  const ctx = contextoAnalises(rd, pesos, pesoGrupo('individual'), b.mediaPoupanca);
  const [pl0] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'plano_investimento'`;
  let planoObj = null;
  try { planoObj = JSON.parse(pl0?.payload_json ?? 'null'); } catch { /* plano invalido */ }
  const planoV = await verificarPlano(planoObj, pesos, techPct, carteiraValor, b.xtbCash, faltaFe, pl.retorno);
  const realoc = realocacao(planoObj, pesos, px?.ativos ?? [], b.xtbCash, faltaFe, rd);
  const baldes = baldesPlano(planoObj, b, liquidez, carteiraValor, 100 - pesoGrupo('nucleo'), realoc);
  const alertas: string[] = [];
  if (faltaFe > 0) alertas.push(`Fundo de emergência incompleto: faltam ${r2(faltaFe)} € para 6 meses de despesa (${r2(alvoFe)} €). Prioridade antes de investir mais.`);
  if (b.mediaPoupanca <= 0) alertas.push(`Poupança média negativa nos últimos ${b.completos.length} meses (${r2(b.mediaPoupanca)} €/mês): as despesas superaram os rendimentos e não há margem para novas entradas. As projecções usam só o capital actual.`);
  if (pesoGrupo('tematico') > 10) alertas.push(`Temáticos (semicondutores/IA) pesam ${pesoGrupo('tematico')}% da carteira, acima do máximo de 10% para perfil moderado.`);
  if (pesoGrupo('individual') > 10) alertas.push(`Acções individuais pesam ${pesoGrupo('individual')}%, acima de 10%.`);
  if (techPct > 40) alertas.push(`Exposição estimada a tecnologia de ${techPct}% (o MSCI World tem cerca de 27%). Uma queda do sector afecta a carteira inteira.`);
  if (pesos.some((p) => p.peso > 30 && p.grupo !== 'nucleo')) alertas.push('Uma posição não diversificada pesa mais de 30%.');
  const fire = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'fire'`;
  try {
    const f = JSON.parse(fire[0]?.payload_json ?? '{}');
    // O retorno alvo e decisao do utilizador (objectivo FIRE); aqui so se mostra a distancia ao esperado da carteira modelo.
    if (Number(f.retorno) > pl.retorno) alertas.push(`Retorno alvo de ${r1(Number(f.retorno) * 100)}%/ano (objectivo FIRE). A carteira de longo prazo do perfil moderado tem retorno esperado de ${r1(pl.retorno * 100)}%/ano: a diferença tem de vir das escolhas acima do núcleo (individuais e temáticos), com mais risco.`);
  } catch { /* sem objectivo fire */ }

  const sugestoes: string[] = [];
  if (pesoGrupo('tematico') + pesoGrupo('individual') > 20) {
    sugestoes.push('Rebalancear sem vender: as novas entradas vão só para o núcleo (MSCI World/ACWI) até temáticos e individuais descerem para 10% cada. Evita mais-valias tributadas a 28%.');
  }
  if (excesso > 500) sugestoes.push(`Há ${r2(excesso)} € de liquidez acima do fundo de emergência: 40% para o médio prazo e 60% para o longo prazo, em 3 a 6 entradas mensais.`);
  if (b.xtbCash > 1000) sugestoes.push(`Os ${r2(b.xtbCash)} € parados na XTB são reserva de oportunidade para bolsa: ficam prontos para uma compra que cumpra as regras de entrada do plano.`);
  sugestoes.push('Manter custos baixos (TER < 0,25%) e ETFs de acumulação domiciliados na Irlanda.');
  if (b.reserva > 0) sugestoes.push(`Reserva para oportunidades de ${r2(b.reserva)} € (crédito no BPI e liquidez na XTB): fica fora do fundo de emergência e das projecções. Usar só em oportunidades com retorno esperado acima do custo do crédito, e com o investimento definido antes de mexer no dinheiro.`);

  return json({
    perfil: planoObj?.perfil?.descricao ? 'moderado-agressivo' : 'moderado',
    pressupostos: {
      classes: CLASSES, inflacao: planoObj?.objectivo?.inflacao ?? INFLACAO, simulacoes: 2000,
      vol_nucleo: VOL_NUCLEO, vol_satelite: VOL_SATELITE,
      nota: 'Retornos nominais anuais; o de 7% é a média histórica de longo prazo das acções globais. Não são garantidos.',
    },
    situacao: {
      media_entradas: r2(b.mediaEntradas), media_saidas: r2(b.mediaSaidas), poupanca_mensal: r2(b.mediaPoupanca),
      taxa_poupanca: b.mediaEntradas > 0 ? r1(b.mediaPoupanca / b.mediaEntradas * 100) : null,
      liquidez: r2(liquidez), reserva_oportunidades: r2(b.reserva), emprestimos: r2(b.emprestimos), contas_banco: r2(b.banco - b.reservaBanco), xtb_cash: r2(b.xtbCash), carteira_xtb: r2(carteiraValor),
      meses_cobertos: b.mediaSaidas > 0 ? r1(liquidez / b.mediaSaidas) : null, base_meses: b.completos.map((m) => m.ano_mes),
    },
    carteira: {
      disponivel: !!px, posicoes: pesos, nucleo_pct: pesoGrupo('nucleo'), tematico_pct: pesoGrupo('tematico'),
      individual_pct: pesoGrupo('individual'), tech_estimado_pct: techPct,
      posicoes_efectivas: hhi > 0 ? r1(1 / hhi) : 0,
    },
    baldes, alertas, sugestoes,
    plano: planoV, realocacao: realoc,
    posicoes_contexto: ctx.posicoes, candidatas: ctx.candidatas, condicao_candidatas: ctx.condicao_candidatas, temas_carteira: ctx.temas,
    aviso: 'Análise automática com base nos dados da app e em pressupostos genéricos. Não constitui aconselhamento financeiro personalizado nem recomendação de produtos.',
  });
}
