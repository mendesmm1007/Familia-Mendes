// Radar de investidores: cartas trimestrais de investidores (docs/investidores, carregadas
// por scripts/investidores.py) cruzadas com a carteira XTB, as fichas de observacao e a
// cotacao ao vivo. Mapa empresa x investidor, sinais, perfis e temas de mercado.
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { obterPrecos } from '../../_shared/market_data.ts';
import { precos as precosXtb } from './investimentos.ts';
import { listar as listarObservacao } from './observacao.ts';
import { TECH_EMPRESAS } from '../../_shared/transparencia.ts';

let _pronta: Promise<void> | null = null;
function garantirTabelas(): Promise<void> {
  return (_pronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS radar_empresas (
      ticker text PRIMARY KEY, ficha jsonb NOT NULL, atualizada_em timestamptz NOT NULL DEFAULT now())`;
    await sql`CREATE TABLE IF NOT EXISTS cartas_investidores (
      id text PRIMARY KEY, investidor text NOT NULL, periodo text NOT NULL, ficha jsonb NOT NULL,
      atualizada_em timestamptz NOT NULL DEFAULT now())`;
  })().catch((e) => { _pronta = null; throw e; }));
}

interface Empresa { ticker: string; nome: string; sector?: string; moeda?: string; yahoo?: string; xtb?: string[] }
interface Posicao { ticker: string; peso?: number | null; peso_anterior?: number | null; postura?: string; conviccao?: string; nota?: string; valor_intrinseco?: string }
interface Mencao { ticker: string; tom: string; nota: string }
interface Tema { tema: string; postura: string; resumo: string }
interface Carta {
  investidor: string; investidor_nome: string; periodo: string; referencia?: string; fonte?: string; estilo?: string;
  posicoes?: Posicao[]; mencoes?: Mencao[]; saidas?: { ticker: string; nota: string }[]; estudo?: { ticker: string; nota: string }[];
  temas?: Tema[]; [k: string]: unknown;
}

const TEMAS: Record<string, string> = {
  ia_capex: 'Capex da IA e hyperscalers', ia_disrupcao: 'A IA vai disromper tudo?', llm_commodity: 'Modelos de IA como commodity',
  financiamento_circular: 'Financiamento circular', qualidade_fora_ia: 'Qualidade fora da IA', geopolitica: 'Geopolítica e macro',
  ipos: 'IPO gigantes e liquidez', fiscalidade: 'Fiscalidade e revisão de fim de ano',
  escassez_semis: 'Chips e semicondutores: ciclo ou estrutura?', concentracao_sp500: 'Concentração do S&P 500',
  casa_comprar_arrendar: 'Casa: comprar ou arrendar?', reserva_emergencia: 'Reserva de emergência antes de investir',
  ruido_paciencia: 'Ruído, timing e paciência', agentes_ia: 'Agentes de IA e intermediários',
};
const POSITIVAS = new Set(['reforcar', 'nova']);
const r1 = (n: number) => Math.round(n * 10) / 10;
const pc = (n: number | null) => String(n ?? 0).replace('.', ',');

// Leitura de cada investidor sobre uma empresa numa carta: posicao, saida, estudo ou mencao.
function leitura(c: Carta, t: string) {
  const p = c.posicoes?.find((x) => x.ticker === t);
  if (p) return { tipo: 'posicao', peso: p.peso ?? null, peso_anterior: p.peso_anterior ?? null, postura: p.postura ?? 'manter', conviccao: p.conviccao ?? null, valor_intrinseco: p.valor_intrinseco ?? null, nota: p.nota ?? '' };
  const s = c.saidas?.find((x) => x.ticker === t);
  if (s) return { tipo: 'saida', peso: 0, postura: 'vendida', nota: s.nota };
  const e = c.estudo?.find((x) => x.ticker === t);
  if (e) return { tipo: 'estudo', peso: null, postura: 'estudo', nota: e.nota };
  const m = c.mencoes?.find((x) => x.ticker === t);
  if (m) return { tipo: 'mencao', peso: null, postura: 'mencao', tom: m.tom, nota: m.nota };
  return null;
}

export async function radar(): Promise<Response> {
  await garantirTabelas();
  const [empRows, cartaRows] = await Promise.all([
    sql<{ ficha: Empresa }[]>`SELECT ficha FROM radar_empresas`,
    sql<{ ficha: Carta }[]>`SELECT ficha FROM cartas_investidores ORDER BY investidor, periodo`,
  ]);
  // Valores intrinsecos de terceiros (tabela JF e Holygrail/Workolic), carregados com scripts/valores_intrinsecos.py.
  const [viRow] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'valores_intrinsecos'`;
  // deno-lint-ignore no-explicit-any
  let viFontes: any = {};
  try { viFontes = JSON.parse(viRow?.payload_json ?? '{}'); } catch { /* sem valores */ }
  const viDe = (fonte: string, t: string) => {
    const f = viFontes[fonte];
    // deno-lint-ignore no-explicit-any
    const e = (f?.empresas ?? []).find((x: any) => x.ticker === t && x.valor_intrinseco != null);
    return e ? { valor: e.valor_intrinseco, data: f.data, listas: e.listas ?? (e.categoria ? [e.categoria] : []) } : null;
  };
  const empresas = empRows.map((r) => r.ficha);
  const cartas = cartaRows.map((r) => r.ficha);

  const porInv = new Map<string, Carta[]>();
  for (const c of cartas) porInv.set(c.investidor, [...(porInv.get(c.investidor) ?? []), c]);
  const investidores = [...porInv.entries()].map(([id, cs]) => ({
    id, nome: cs[cs.length - 1].investidor_nome, fonte: cs[cs.length - 1].fonte ?? '', estilo: cs[cs.length - 1].estilo ?? '', cartas: cs,
  }));

  // deno-lint-ignore no-explicit-any
  const [precos, xtb, obs]: [Awaited<ReturnType<typeof obterPrecos>>, any, any] = await Promise.all([
    obterPrecos(empresas.map((e) => ({ ticker: e.ticker, yahoo_ticker: e.yahoo ?? e.ticker }))).catch(() => ({})),
    precosXtb().then((r) => r.json()).catch(() => null),
    listarObservacao().then((r) => r.json()).catch(() => null),
  ]);
  const posXtb: { ticker: string; nome: string; valor_atual_eur: number; lucro_total_pct: number }[] = xtb?.ativos ?? [];
  const totalXtb = posXtb.reduce((s, a) => s + (a.valor_atual_eur || 0), 0);
  // deno-lint-ignore no-explicit-any
  const fichasObs = new Map<string, any>((obs?.acoes ?? []).map((a: any) => [a.ticker, a]));

  const sinais: { prioridade: number; tipo: string; ticker: string; texto: string }[] = [];
  const nomeInv = (id: string) => investidores.find((i) => i.id === id)?.nome.split(' ')[0] ?? id;
  const lista = (ids: string[]) => { const n = ids.map(nomeInv); return n.length > 1 ? `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}` : n.join(''); };
  const v = (ids: string[], um: string, varios: string) => `${lista(ids)} ${ids.length > 1 ? varios : um}`;

  const linhas = empresas.map((e) => {
    const cot = precos[e.ticker];
    const minhas = posXtb.filter((a) => (e.xtb ?? []).includes(a.ticker));
    const valorTu = minhas.reduce((s, a) => s + a.valor_atual_eur, 0);
    const tu = minhas.length ? {
      peso: totalXtb > 0 ? r1(valorTu / totalXtb * 100) : null, valor_eur: Math.round(valorTu * 100) / 100,
      lucro_pct: minhas[0].lucro_total_pct, xtb: minhas.map((a) => a.ticker),
    } : null;
    const o = fichasObs.get(e.ticker);
    const observacao = o ? { estado: o.estado, valor_justo: o.valor_justo ?? null, preco_compra: o.preco_compra ?? null, desconto_pct: o.desconto_pct ?? null, veredicto: o.veredicto ?? '', compilado_em: o.compilado_em ?? null } : null;

    // deno-lint-ignore no-explicit-any
    const porInvestidor: Record<string, any> = {};
    for (const inv of investidores) {
      const historico = inv.cartas.flatMap((c) => { const l = leitura(c, e.ticker); return l ? [{ periodo: c.periodo, ...l }] : []; });
      if (!historico.length) continue;
      // Posicoes contam so na carta mais recente; mencoes e estudos valem ate o investidor voltar ao tema.
      const ultima = inv.cartas[inv.cartas.length - 1];
      const l = leitura(ultima, e.ticker);
      const anterior = historico[historico.length - 1];
      const actual = l ? { periodo: ultima.periodo, ...l } : anterior && (anterior.tipo === 'mencao' || anterior.tipo === 'estudo') ? anterior : null;
      porInvestidor[inv.id] = { actual, historico };
    }

    const actuais = Object.entries(porInvestidor).filter(([, v]) => v.actual).map(([id, v]) => ({ id, ...v.actual }));
    const reforco = actuais.filter((a) => POSITIVAS.has(a.postura)).map((a) => a.id);
    const risco = actuais.filter((a) => a.tipo === 'mencao' && a.tom === 'risco').map((a) => a.id);
    const vendida = actuais.filter((a) => a.tipo === 'saida').map((a) => a.id);
    const caro = actuais.filter((a) => a.valor_intrinseco === 'acima').map((a) => a.id);
    const t = e.ticker;
    if (reforco.length && risco.length) sinais.push({ prioridade: 1, tipo: 'divergencia', ticker: t, texto: `${v(reforco, 'quer', 'querem')} reforçar; ${v(risco, 'alerta', 'alertam')} para riscos.${tu ? ` Tens ${pc(tu.peso)}% da carteira.` : ''}` });
    else if (reforco.length && tu) sinais.push({ prioridade: 2, tipo: 'reforco_tens', ticker: t, texto: `${v(reforco, 'quer', 'querem')} reforçar e tu tens ${pc(tu.peso)}% da carteira.` });
    else if (reforco.length) sinais.push({ prioridade: 3, tipo: 'candidata', ticker: t, texto: `${v(reforco, 'quer', 'querem')} reforçar; não tens posição.` });
    if (vendida.length && tu) sinais.push({ prioridade: 1, tipo: 'saida_tens', ticker: t, texto: `${v(vendida, 'vendeu', 'venderam')} e tu ainda tens.` });
    if (caro.length && tu) sinais.push({ prioridade: 2, tipo: 'cara_tens', ticker: t, texto: `${v(caro, 'considera-a', 'consideram-na')} acima do valor intrínseco e tu tens.` });
    if (risco.length && tu && !reforco.length) sinais.push({ prioridade: 2, tipo: 'risco_tens', ticker: t, texto: `${v(risco, 'alerta', 'alertam')} para riscos e tu tens ${pc(tu.peso)}%.` });
    const favor = actuais.filter((a) => (a.tipo === 'posicao' && a.postura !== 'cautela') || (a.tipo === 'mencao' && a.tom === 'positivo')).map((a) => a.id);
    if (tu && !reforco.length && !risco.length && favor.length >= 2) sinais.push({ prioridade: 3, tipo: 'consenso_tens', ticker: t, texto: `${v(favor, 'vê-a', 'vêem-na')} pela positiva e tu tens ${pc(tu.peso)}%.` });
    if (observacao?.estado === 'zona_compra') sinais.push({ prioridade: 1, tipo: 'zona_compra', ticker: t, texto: 'Na zona de compra da ficha de observação.' });

    const detentores = actuais.filter((a) => a.tipo === 'posicao').length + (tu ? 1 : 0);
    return {
      ...e, tu, observacao, por_investidor: porInvestidor, detentores, tech: TECH_EMPRESAS.has(e.ticker),
      vi: { jf: viDe('jf', e.ticker), workolic: viDe('workolic', e.ticker) },
      cotacao: cot ? { preco: cot.preco, variacao_dia_pct: cot.variacao_dia_pct, data: cot.data_fecho } : null,
    };
  }).filter((l) => Object.keys(l.por_investidor).length || l.tu || l.observacao || l.vi.jf)
    .sort((a, b) => b.detentores - a.detentores || a.ticker.localeCompare(b.ticker));

  const temasMap = new Map<string, { investidor: string; nome: string; periodo: string; postura: string; resumo: string }[]>();
  // Por investidor conta a carta mais recente que fala de cada tema.
  for (const inv of investidores) {
    const ultimas = new Map<string, { carta: Carta; tema: Tema }>();
    for (const c of inv.cartas) for (const tm of c.temas ?? []) ultimas.set(tm.tema, { carta: c, tema: tm });
    for (const [tema, { carta, tema: tm }] of ultimas) {
      temasMap.set(tema, [...(temasMap.get(tema) ?? []), { investidor: inv.id, nome: inv.nome, periodo: carta.periodo, postura: tm.postura, resumo: tm.resumo }]);
    }
  }
  const temas = [...temasMap.entries()].map(([tema, vozes]) => ({
    tema, titulo: TEMAS[tema] ?? tema, vozes,
    leitura: vozes.length < 2 ? 'uma_voz' : new Set(vozes.map((v) => v.postura)).size === 1 ? 'consenso' : 'divergencia',
  })).sort((a, b) => b.vozes.length - a.vozes.length);

  const [pl] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'plano_investimento'`;
  // deno-lint-ignore no-explicit-any
  let plano: any = null;
  try { plano = JSON.parse(pl?.payload_json ?? 'null'); } catch { /* sem plano */ }

  sinais.sort((a, b) => a.prioridade - b.prioridade);
  return json({
    investidores, empresas: linhas, sinais, temas,
    carteira: { valor_eur: Math.round(totalXtb * 100) / 100, disponivel: !!xtb },
    plano: plano ? { alocacao: plano.alocacao, entrada: plano.entrada } : null,
  });
}
