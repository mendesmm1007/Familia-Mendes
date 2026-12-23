// Balanco da familia gerida como empresa: baldes por funcao, reserva de oportunidade (livro),
// balanco (corrente / nao corrente), dividas com amortizacao, rendimento vs custo da divida
// e limites do plano de investimento. Configuracao em objetivos.patrimonio_config.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { obterTaxaCambio } from '../../_shared/market_data.ts';
import { creditoValido, plano, resumo, saldoNoMes, type Credito, type DetalhesCredito } from '../../_shared/amortizacao.ts';
import { lerBens } from './bens.ts';
import { precos as precosXtb } from './investimentos.ts';
import { PERFIL_ATIVO } from './analise.ts';
import { CONTAS_RESERVA } from '../../_shared/liquidez.ts';
import { jurosPorMes, juntarTaxa, semTransferenciasInternas, taxaEm, type Taxa } from '../../_shared/juros.ts';
import { porTransparencia } from '../../_shared/transparencia.ts';

const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;
const fmtEur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const eur = (n: number) => fmtEur.format(Math.round(n));
const pc = (n: number, d = 2) => `${Number(n).toLocaleString('pt-PT', { minimumFractionDigits: d, maximumFractionDigits: d })}%`;

const CONTAS_NOMES: Record<string, string> = {
  santander: 'Santander à ordem', credito_santander: 'Cartão Santander', bankinter: 'Bankinter à ordem',
  bankinter_cc: 'Cartão Bankinter', cetelem: 'Cartão Cetelem', trade_republic: 'Trade Republic', bpi: 'BPI',
};

export const CONFIG_PADRAO = {
  despesa_mensal: 3000,
  chao_emergencia: 18000,
  contas_reserva: CONTAS_RESERVA,
  divisao_imobiliario_pct: 60,
  taxa_indicada_pct: 2.0,
  irs_juros_pct: 28,
  taxas_liquidez: { xtb_eur: 1.1, xtb_usd: 1.7 } as Record<string, number>,
  // Taxa bruta de cada conta, com historico. 2,75% desde 2026-12-23 indicado pelo Alexandre; antes, 2,5% (a taxa do BCE, que a Trade Republic segue).
  taxas_contas: { trade_republic: [{ desde: '2026-12-01', taxa_pct: 2.5 }, { desde: '2026-12-23', taxa_pct: 2.75 }] } as Record<string, Taxa[]>,
  aportes: { mensal: 1900, ate: '2027-03' },
  ppr: { titulares: ['Alexandre', 'Ana'], investimento: 2000, deducao_pct: 20, deducao_max: 400 },
};
type Config = typeof CONFIG_PADRAO;

async function lerJson(chave: string) {
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = ${chave}`;
  try { return JSON.parse(r?.payload_json ?? 'null'); } catch { return null; }
}

export async function lerConfig(): Promise<Config> {
  const c = (await lerJson('patrimonio_config')) ?? {};
  return {
    ...CONFIG_PADRAO, ...c,
    taxas_liquidez: { ...CONFIG_PADRAO.taxas_liquidez, ...(c.taxas_liquidez ?? {}) },
    taxas_contas: { ...CONFIG_PADRAO.taxas_contas, ...(c.taxas_contas ?? {}) },
    aportes: { ...CONFIG_PADRAO.aportes, ...(c.aportes ?? {}) },
    ppr: { ...CONFIG_PADRAO.ppr, ...(c.ppr ?? {}) },
  };
}

// Grava so os campos editaveis na pagina, por cima do que ja existe.
export async function gravarConfig(body: Record<string, unknown>): Promise<Response> {
  const actual = (await lerJson('patrimonio_config')) ?? {};
  const novo = { ...actual };
  const num = (k: string, min: number, max: number) => {
    if (body[k] === undefined) return;
    const v = Number(body[k]);
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`Valor inválido em ${k}.`);
    novo[k] = v;
  };
  try {
    num('divisao_imobiliario_pct', 0, 100);
    num('taxa_indicada_pct', 0, 20);
    num('chao_emergencia', 0, 10_000_000);
    num('despesa_mensal', 0, 1_000_000);
    if (body.taxa_conta !== undefined) {
      const t = (body.taxa_conta ?? {}) as Record<string, unknown>;
      const cfg = await lerConfig();
      const conta = String(t.conta ?? ''), taxa = Number(t.taxa_pct), desde = String(t.desde ?? '');
      if (!cfg.contas_reserva.includes(conta)) throw new Error('Conta de reserva desconhecida.');
      if (t.taxa_pct === null || t.taxa_pct === '' || !Number.isFinite(taxa) || taxa < 0 || taxa > 20) throw new Error('Taxa inválida.');
      if (!/^20\d{2}-\d{2}-\d{2}$/.test(desde) || Number.isNaN(Date.parse(desde))) throw new Error('Data inválida.');
      novo.taxas_contas = { ...cfg.taxas_contas, [conta]: juntarTaxa(cfg.taxas_contas[conta] ?? [], { desde, taxa_pct: taxa }) };
    }
  } catch (e) {
    return erro((e as Error).message);
  }
  await sql`INSERT INTO objetivos (chave, payload_json) VALUES ('patrimonio_config', ${JSON.stringify(novo)})
    ON CONFLICT (chave) DO UPDATE SET payload_json = EXCLUDED.payload_json`;
  return json(await lerConfig());
}

function mesesEntre(a: string, b: string): number {
  const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number);
  return (yb * 12 + mb) - (ya * 12 + ma);
}

function somaMeses(ym: string, n: number): string {
  const [a, m] = ym.split('-').map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`;
}

// Referencias por que se reconhece o destino de dinheiro que ja saiu de uma conta mas ainda nao consta no destino.
const DESTINOS: { padrao: RegExp; conta: string }[] = [
  { padrao: /PT50028600000081824251154/, conta: 'trade_republic' },
  { padrao: /PT50001800035847026102024/, conta: 'santander' },
  { padrao: /961591846/, conta: 'cetelem' },
];
const DIAS_TRANSITO = 7;

// Onde esta o dinheiro: saldo por conta, transferencias a caminho e cartoes ja descontados do que foi pago depois do extracto.
// Com o extracto do destino atrasado nao se soma o que entrou: tambem houve despesas que a app ainda nao conhece.
async function ondeEsta(hoje: string, xtb: number) {
  const contas = await sql<{ conta: string; tipo: string; saldo_centimos: number; data: string | null }[]>`
    SELECT conta, tipo, saldo_centimos, to_char(data_extrato, 'YYYY-MM-DD') AS data FROM saldos_conta`;
  const saidas = await sql<{ conta: string; data: string; valor: number; descricao: string }[]>`
    SELECT t.conta, to_char(t.data, 'YYYY-MM-DD') AS data, t.valor, t.descricao FROM transacoes t JOIN saldos_conta s ON s.conta = t.conta
    WHERE s.tipo <> 'credit' AND t.valor < 0 AND t.transferencia_par_id IS NULL AND t.data >= CURRENT_DATE - 60`;
  const dias = (d: string | null) => d ? Math.round((Date.parse(hoje) - Date.parse(d)) / 86400000) : 999;
  const porChegar = (conta: string, data: string | null) => saidas
    .filter((m) => data && m.data > data && DESTINOS.find((d) => d.padrao.test(m.descricao))?.conta === conta)
    .reduce((s, m) => s - centimosToEur(m.valor), 0);
  const linhas = contas.filter((c) => c.tipo !== 'credit').map((c) => {
    const chegar = porChegar(c.conta, c.data), atrasado = dias(c.data) > DIAS_TRANSITO;
    return { nome: (CONTAS_NOMES[c.conta] ?? c.conta).replace(' à ordem', ''), saldo: centimosToEur(c.saldo_centimos), data: c.data, atrasado, a_caminho: atrasado ? 0 : r2(chegar), entrou_depois: atrasado ? r2(chegar) : 0 };
  });
  if (xtb > 0) linhas.push({ nome: 'XTB, por investir', saldo: r2(xtb), data: null, atrasado: false, a_caminho: 0, entrou_depois: 0 });
  linhas.sort((a, b) => b.saldo + b.a_caminho - a.saldo - a.a_caminho);
  const cartoes = contas.filter((c) => c.tipo === 'credit' && c.saldo_centimos < 0).map((c) => {
    const divida = -centimosToEur(c.saldo_centimos), pago = Math.min(divida, porChegar(c.conta, c.data));
    return { nome: (CONTAS_NOMES[c.conta] ?? c.conta).replace('Cartão ', ''), valor: r2(divida - pago), pago: r2(pago) };
  });
  const bruto = linhas.reduce((s, l) => s + l.saldo + l.a_caminho, 0), porPagar = cartoes.reduce((s, c) => s + c.valor, 0);
  return { linhas, cartoes, cartoes_total: r2(porPagar), total: r2(bruto - porPagar) };
}

export async function balanco(): Promise<Response> {
  const hoje = hojeISO(), hojeYm = hoje.slice(0, 7);
  const [cfg, bensRows, contasRows, corretora, eurusdRaw, px, planoInv] = await Promise.all([
    lerConfig(),
    lerBens(),
    sql<{ conta: string; saldo_centimos: number; tipo: string; descritivo: string | null }[]>`SELECT conta, saldo_centimos, tipo, descritivo FROM saldos_conta`,
    sql<{ moeda: string; saldo: number }[]>`SELECT moeda, saldo FROM saldos_corretora`,
    obterTaxaCambio().catch(() => 0),
    precosXtb().then((r) => r.json()).catch(() => null),
    lerJson('plano_investimento'),
  ]);
  const eurusd = eurusdRaw > 0 ? eurusdRaw : 1;

  // ── Contas ──
  const contas = contasRows.map((c) => ({ conta: c.conta, nome: c.descritivo ?? CONTAS_NOMES[c.conta] ?? c.conta, tipo: c.tipo, saldo: centimosToEur(c.saldo_centimos) }));
  const reservaContas = contas.filter((c) => cfg.contas_reserva.includes(c.conta) && c.tipo !== 'credit');
  const proprias = contas.filter((c) => !cfg.contas_reserva.includes(c.conta) && c.saldo > 0);
  const cartoes = contas.filter((c) => c.saldo < 0);
  const totalReservaContas = reservaContas.reduce((s, c) => s + c.saldo, 0);
  const totalProprias = proprias.reduce((s, c) => s + c.saldo, 0);
  const caixaPlano = Number(px?.saldos?.caixa_plano_eur ?? 0);
  const xtbEur = corretora.filter((c) => c.moeda === 'EUR').reduce((s, c) => s + c.saldo, 0) - caixaPlano;
  const xtbUsdEur = corretora.filter((c) => c.moeda === 'USD').reduce((s, c) => s + c.saldo, 0) / eurusd;
  const xtbLiq = xtbEur + xtbUsdEur;
  const onde = await ondeEsta(hoje, xtbLiq);
  const aCaminho = onde.linhas.reduce((s, l) => s + l.a_caminho, 0);
  const totalCartoes = -cartoes.reduce((s, c) => s + c.saldo, 0) - onde.cartoes.reduce((s, c) => s + c.pago, 0);

  // ── Carteira ──
  // deno-lint-ignore no-explicit-any
  const posicoes = ((px?.ativos ?? []) as any[]).map((a) => ({
    ticker: a.ticker as string, nome: a.nome as string, valor: Number(a.valor_atual_eur) || 0, custo: Number(a.valor_investido_eur) || 0,
    grupo: PERFIL_ATIVO[a.ticker]?.grupo ?? 'individual', tech: PERFIL_ATIVO[a.ticker]?.tech ?? 0.3,
  })).filter((p) => p.valor > 0);
  // Pesos sobre as posicoes; o caixa do plano so entra nos totais da carteira.
  const carteiraPos = posicoes.reduce((s, p) => s + p.valor, 0);
  const carteira = carteiraPos + caixaPlano;
  const carteiraCusto = posicoes.reduce((s, p) => s + p.custo, 0) + caixaPlano;
  const pct = (v: number) => carteiraPos > 0 ? r1(v / carteiraPos * 100) : 0;
  const al = planoInv?.alocacao;
  const limites: { nome: string; regra: string; valor: number; limite: number; tipo: 'min' | 'max'; nota?: string }[] = [];
  if (al && carteira > 0) {
    const satelite = posicoes.filter((p) => p.grupo !== 'nucleo').reduce((s, p) => s + p.valor, 0);
    if (al.nucleo_max_pct != null) {
      limites.push({ nome: 'Núcleo', regra: `máximo ${al.nucleo_max_pct}%`, valor: pct(carteira - satelite), limite: al.nucleo_max_pct, tipo: 'max' });
    } else {
      limites.push({ nome: 'Núcleo', regra: `mínimo ${al.nucleo_min_pct}%`, valor: pct(carteira - satelite), limite: al.nucleo_min_pct, tipo: 'min' });
      limites.push({ nome: 'Satélite', regra: `máximo ${al.satelite_max_pct}%`, valor: pct(satelite), limite: al.satelite_max_pct, tipo: 'max' });
    }
    for (const t of Object.values(al.temas ?? {}) as { nome: string; ativos: string[] }[]) {
      limites.push({ nome: `Tema ${t.nome}`, regra: `máximo ${al.max_por_tema_pct}%`, valor: pct(posicoes.filter((p) => t.ativos.includes(p.ticker)).reduce((s, p) => s + p.valor, 0)), limite: al.max_por_tema_pct, tipo: 'max' });
    }
    if (al.empresa_por_transparencia) {
      const tr = porTransparencia(Object.fromEntries(posicoes.map((p) => [p.ticker, p.valor / carteiraPos * 100])));
      const [emp, x] = Object.entries(tr).sort((a, b) => b[1].total - a[1].total)[0] ?? [];
      if (emp && x) limites.push({ nome: `${emp} por transparência`, regra: `máximo ${al.max_por_empresa_pct}% · directa ${Math.round(x.directa * 10) / 10}%`, valor: Math.round(x.total * 10) / 10, limite: al.max_por_empresa_pct, tipo: 'max' });
    } else {
      const maior = posicoes.filter((p) => p.grupo === 'individual').sort((a, b) => b.valor - a.valor)[0];
      if (maior) limites.push({ nome: maior.nome, regra: `apara acima de 12% · máximo ${al.max_por_empresa_pct}% na compra`, valor: pct(maior.valor), limite: 12, tipo: 'max' });
    }
    limites.push({ nome: 'Tecnologia (estimada)', regra: `máximo ${al.tecnologia_max_pct}%`, valor: pct(posicoes.reduce((s, p) => s + p.valor * p.tech, 0)), limite: al.tecnologia_max_pct, tipo: 'max' });
  }
  const foraDoLimite = limites.filter((l) => l.tipo === 'max' ? l.valor > l.limite : l.valor < l.limite);
  const aporteMensal = cfg.aportes.ate && hojeYm <= cfg.aportes.ate ? cfg.aportes.mensal : Number(planoInv?.aportes?.mensal ?? cfg.aportes.mensal);

  // ── Bens e creditos ──
  const imoveis: { nome: string; avaliacao: number; comercial: number }[] = [];
  const veiculos: { nome: string; valor: number }[] = [];
  const outros: { nome: string; valor: number }[] = [];
  for (const b of bensRows.filter((x) => x.grupo === 'ativo')) {
    const v = centimosToEur(b.valor_centimos);
    if (b.categoria === 'imovel') imoveis.push({ nome: b.nome, avaliacao: v, comercial: Number(b.detalhes?.valor_comercial) || v });
    else if (b.categoria === 'veiculo') veiculos.push({ nome: b.nome, valor: v });
    else outros.push({ nome: b.nome, valor: v });
  }
  const totImoveis = imoveis.reduce((s, x) => s + x.avaliacao, 0);
  const totComercial = imoveis.reduce((s, x) => s + x.comercial, 0);
  const totVeiculos = veiculos.reduce((s, x) => s + x.valor, 0);
  const totOutros = outros.reduce((s, x) => s + x.valor, 0);

  const creditos: (Credito & { nome: string; categoria: string })[] = [];
  const dividasSimples: { nome: string; valor: number }[] = [];
  for (const b of bensRows.filter((x) => x.grupo === 'passivo')) {
    const v = centimosToEur(b.valor_centimos);
    if (b.data_inicio && creditoValido(b.detalhes)) creditos.push({ nome: b.nome, categoria: b.categoria, capital: v, inicio: b.data_inicio, d: b.detalhes as DetalhesCredito });
    else dividasSimples.push({ nome: b.nome, valor: v });
  }
  const resumos = creditos.map((c) => ({ c, r: resumo(c, hoje) }));
  const totCreditos = resumos.reduce((s, x) => s + x.r.saldo, 0) + dividasSimples.reduce((s, x) => s + x.valor, 0);
  const capital12 = resumos.reduce((s, x) => s + Math.min(x.r.capital_12m, x.r.saldo), 0);
  const seguros = resumos.reduce((s, x) => s + x.r.seguros_mes, 0);
  const segurosNota = resumos.flatMap((x) => Object.entries(x.c.d.seguros ?? {}).map(([k, v]) => `${k} ${eur(Number(v))}`)).join(' · ');
  const fimFixa = resumos.map((x) => x.c.d.fim_taxa_fixa).filter(Boolean).sort()[0] ?? null;

  // ── Reserva ──
  const chao = Math.min(cfg.chao_emergencia, totalReservaContas);
  const reservaLivreBanco = Math.max(0, totalReservaContas - chao);
  const reservaLivre = reservaLivreBanco + xtbLiq;
  const credReserva = resumos.filter((x) => x.c.d.finalidade === 'reserva');
  const jurosReserva = credReserva.reduce((s, x) => s + x.r.juros_12m, 0);
  const rendXtb = xtbEur * (cfg.taxas_liquidez.xtb_eur ?? 0) / 100 + xtbUsdEur * (cfg.taxas_liquidez.xtb_usd ?? 0) / 100;
  const taxaConta = (conta: string) => taxaEm(cfg.taxas_contas[conta] ?? [], hoje);
  const rendBanco = reservaContas.reduce((s, c) => s + c.saldo * taxaConta(c.conta) / 100, 0);
  const semJuros = reservaContas.filter((c) => taxaConta(c.conta) === 0).reduce((s, c) => s + c.saldo, 0);
  const taxaMedia = totalReservaContas > 0 ? r2(rendBanco / totalReservaContas * 100) : 0;
  const liqIrs = 1 - cfg.irs_juros_pct / 100;
  const remuneradas = reservaContas.filter((c) => cfg.taxas_contas[c.conta]?.length);
  const movsJuros = remuneradas.length ? await sql<{ conta: string; data: string; valor: number; descricao: string }[]>`
    SELECT conta, to_char(data, 'YYYY-MM-DD') AS data, valor::float8 / 100 AS valor, descricao FROM transacoes
    WHERE conta = ANY(${remuneradas.map((c) => c.conta)}) AND data >= ${remuneradas.flatMap((c) => cfg.taxas_contas[c.conta].map((t) => t.desde)).sort()[0]}` : [];
  const jurosContas = reservaContas.map((c) => {
    const taxa = taxaConta(c.conta), ano = c.saldo * taxa / 100;
    return {
      conta: c.conta, nome: c.nome, saldo: c.saldo, taxa_pct: taxa, bruto_ano: r2(ano), liquido_ano: r2(ano * liqIrs), liquido_mes: r2(ano * liqIrs / 12),
      meses: jurosPorMes(c.saldo, movsJuros.filter((m) => m.conta === c.conta), cfg.taxas_contas[c.conta] ?? [], hoje, cfg.irs_juros_pct).slice(-6).reverse(),
    };
  });
  const maxPct = Number(planoInv?.reserva?.max_por_oportunidade_pct ?? 25);
  const dataReserva = credReserva.map((x) => x.c.inicio).sort()[0] ?? null;
  const livro: { data: string; descricao: string; valor: number; saldo: number }[] = [];
  if (dataReserva && reservaContas.length) {
    const todos = await sql<{ conta: string; data: string; descricao: string; notas: string | null; valor: number }[]>`
      SELECT conta, to_char(data, 'YYYY-MM-DD') AS data, descricao, notas, valor FROM transacoes
      WHERE conta = ANY(${reservaContas.map((c) => c.conta)}) AND data >= ${dataReserva} ORDER BY data, id`;
    const movs = semTransferenciasInternas(todos);
    const soma = movs.reduce((s, m) => s + centimosToEur(m.valor), 0);
    let saldo = totalReservaContas - soma;
    if (Math.abs(saldo) >= 0.01) livro.push({ data: '', descricao: 'Saldo que já estava na conta antes do refinanciamento', valor: r2(saldo), saldo: r2(saldo) });
    for (const m of movs) {
      saldo += centimosToEur(m.valor);
      livro.push({ data: m.data, descricao: m.notas?.trim() || m.descricao, valor: centimosToEur(m.valor), saldo: r2(saldo) });
    }
  }

  // ── Totais ──
  const activoCorrente = totalProprias + totalReservaContas + xtbLiq + aCaminho;
  const activoNaoCorrente = carteira + totImoveis + totVeiculos + totOutros;
  const activos = activoCorrente + activoNaoCorrente;
  const passivoCorrente = totalCartoes + capital12;
  const passivoNaoCorrente = totCreditos - capital12;
  const passivos = passivoCorrente + passivoNaoCorrente;
  const capitalProprio = activos - passivos;
  const investivel = activoCorrente + carteira - totalCartoes;
  const dividaImoveis = resumos.filter((x) => x.c.categoria === 'credito_habitacao' || x.c.categoria === 'emprestimo').reduce((s, x) => s + x.r.saldo, 0);

  // Marcos do capital em divida (todos os creditos com condicoes).
  const marcos: { mes: string; saldo: number; fim_fixa: boolean }[] = [];
  if (creditos.length) {
    const ini = creditos.map((c) => c.inicio.slice(0, 7)).sort()[0];
    const fim = resumos.map((x) => x.r.fim ?? ini).sort().slice(-1)[0];
    const planos = creditos.map((c) => ({ c, p: plano(c) }));
    const meses = [ini, somaMeses(ini, 12), fimFixa, somaMeses(ini, 120), somaMeses(ini, 240), fim].filter((m): m is string => !!m);
    for (const mes of [...new Set(meses)].sort()) {
      marcos.push({ mes, saldo: r2(planos.reduce((s, x) => s + saldoNoMes(x.c, mes, x.p), 0)), fim_fixa: mes === fimFixa });
    }
  }

  const linhaCredito = (x: typeof resumos[number]) => ({
    nome: x.c.nome, capital: r2(x.r.saldo), capital_inicial: x.c.capital, taxa_pct: x.r.taxa_actual_pct,
    prestacao: r2(x.r.prestacao), juros_mes: r2(x.r.juros_mes), capital_mes: r2(x.r.capital_mes), custo_12m: r2(x.r.juros_12m),
    fim_taxa_fixa: x.c.d.fim_taxa_fixa ?? null, indexante: x.c.d.indexante ?? null, spread_pct: x.c.d.spread_pct ?? null,
    taxa_variavel_pct: x.c.d.taxa_variavel_pct ?? null, prazo_meses: x.c.d.prazo_meses, inicio: x.c.inicio, fim: x.r.fim,
  });

  return json({
    data: hoje,
    config: cfg,
    onde_esta: onde,
    topo: {
      liquido: r2(capitalProprio), liquido_comercial: r2(capitalProprio + totComercial - totImoveis),
      investivel: r2(investivel), emprestado_reserva: r2(credReserva.reduce((s, x) => s + x.r.saldo, 0)),
      meses_emergencia: cfg.despesa_mensal > 0 ? r1(chao / cfg.despesa_mensal) : null,
      meses_1_2_dias: cfg.despesa_mensal > 0 ? r1((totalReservaContas + totalProprias + aCaminho) / cfg.despesa_mensal) : null,
      activos: r2(activos),
      composicao: [
        { chave: 'imovel', nome: 'Casa', valor: r2(totImoveis) },
        { chave: 'reserva', nome: 'Reserva', valor: r2(reservaLivre) },
        { chave: 'emergencia', nome: 'Emergência', valor: r2(chao) },
        { chave: 'investimentos', nome: 'Carteira', valor: r2(carteira) },
        { chave: 'veiculo', nome: 'Veículos', valor: r2(totVeiculos) },
        { chave: 'outro', nome: 'Outros bens', valor: r2(totOutros) },
        { chave: 'contas', nome: 'Contas', valor: r2(totalProprias) },
        { chave: 'caminho', nome: 'A caminho', valor: r2(aCaminho) },
      ].filter((x) => x.valor > 0),
    },
    baldes: {
      operacional: { valor: r2(totalProprias), alvo: cfg.despesa_mensal, contas: proprias.map((c) => ({ nome: c.nome, saldo: c.saldo })) },
      emergencia: { valor: r2(chao), alvo: cfg.chao_emergencia, taxa_pct: taxaMedia },
      reserva: { valor: r2(reservaLivre), banco: r2(reservaLivreBanco), xtb: r2(xtbLiq), custo_liquido: r2(jurosReserva - (rendBanco + rendXtb) * liqIrs) },
      longo_prazo: { valor: r2(carteira), custo: r2(carteiraCusto), aporte_mensal: aporteMensal, aporte_ate: cfg.aportes.ate, fora_do_limite: foraDoLimite.map((l) => `${l.nome} ${pc(l.valor, 1)} ${l.tipo === 'max' ? '>' : '<'} ${l.limite}%`) },
      casa: { valor: r2(totImoveis + totVeiculos + totOutros), divida: r2(dividaImoveis), ltv: totImoveis > 0 ? r1(dividaImoveis / totImoveis * 100) : null, fim_taxa_fixa: fimFixa },
    },
    reserva: {
      contas: jurosContas, sem_juros: r2(semJuros), taxa_media_pct: taxaMedia,
      total_banco: r2(totalReservaContas), chao: r2(chao), livre_banco: r2(reservaLivreBanco),
      xtb_eur: r2(xtbEur), xtb_usd_eur: r2(xtbUsdEur), livre: r2(reservaLivre),
      divisao_imobiliario_pct: cfg.divisao_imobiliario_pct, max_por_oportunidade_pct: maxPct, max_por_oportunidade: r2(totalReservaContas * maxPct / 100),
      juros_12m: r2(jurosReserva), credito_taxa_pct: credReserva[0]?.r.taxa_actual_pct ?? null, credito_capital: r2(credReserva.reduce((s, x) => s + x.r.saldo, 0)),
      taxas: cfg.taxas_liquidez, rend_banco: r2(rendBanco), rend_xtb: r2(rendXtb), taxa_indicada_pct: cfg.taxa_indicada_pct, irs_pct: cfg.irs_juros_pct,
      data_inicio: dataReserva, fim_taxa_fixa: fimFixa, meses_ate_fim_fixa: fimFixa ? Math.max(0, mesesEntre(hojeYm, fimFixa)) : null,
      livro,
    },
    balanco: {
      activo_corrente: { total: r2(activoCorrente), linhas: [
        ...proprias.map((c) => ({ nome: c.nome, nota: '', valor: c.saldo })),
        ...reservaContas.map((c) => ({ nome: c.nome, nota: `reserva e emergência · ${pc(taxaConta(c.conta))}`, valor: c.saldo })),
        ...(xtbLiq > 0 ? [{ nome: 'Liquidez XTB', nota: `reserva bolsa · ${pc(cfg.taxas_liquidez.xtb_eur ?? 0)}`, valor: r2(xtbLiq) }] : []),
        ...(aCaminho > 0 ? [{ nome: 'Transferências a caminho', nota: onde.linhas.filter((l) => l.a_caminho > 0).map((l) => `para ${l.nome}`).join(', '), valor: r2(aCaminho) }] : []),
      ] },
      activo_nao_corrente: { total: r2(activoNaoCorrente), linhas: [
        ...(carteira > 0 ? [{ nome: 'Carteira XTB', nota: `custo ${eur(carteiraCusto)}`, valor: r2(carteira) }] : []),
        ...imoveis.map((i) => ({ nome: i.nome, nota: i.comercial !== i.avaliacao ? `avaliação (comercial ${eur(i.comercial)})` : '', valor: i.avaliacao })),
        ...(veiculos.length ? [{ nome: 'Veículos', nota: veiculos.map((v) => v.nome).join(', '), valor: r2(totVeiculos) }] : []),
        ...outros.map((o) => ({ nome: o.nome, nota: '', valor: o.valor })),
      ] },
      passivo_corrente: { total: r2(passivoCorrente), linhas: [
        ...(totalCartoes > 0 ? [{ nome: 'Cartões de crédito', nota: cartoes.map((c) => c.nome.replace('Cartão ', '')).join(', '), valor: r2(totalCartoes) }] : []),
        ...(capital12 > 0 ? [{ nome: 'Capital a amortizar em 12 meses', nota: '', valor: r2(capital12) }] : []),
      ] },
      passivo_nao_corrente: { total: r2(passivoNaoCorrente), linhas: [
        ...resumos.map((x) => ({ nome: x.c.nome, nota: '', valor: r2(x.r.saldo - Math.min(x.r.capital_12m, x.r.saldo)) })),
        ...dividasSimples.map((d) => ({ nome: d.nome, nota: '', valor: d.valor })),
      ] },
      capital_proprio: r2(capitalProprio), total: r2(activos),
    },
    dividas: {
      creditos: resumos.map(linhaCredito),
      outras: dividasSimples,
      seguros: { mensal: r2(seguros), ano: r2(seguros * 12), nota: segurosNota },
      cartoes: r2(totalCartoes),
      total: r2(totCreditos + totalCartoes),
      mensal: r2(resumos.reduce((s, x) => s + x.r.prestacao, 0) + seguros),
      custo_12m: r2(resumos.reduce((s, x) => s + x.r.juros_12m, 0) + seguros * 12),
      marcos,
    },
    rendimentos: [
      ...reservaContas.map((c) => ({ nome: `${c.nome} (reserva + emergência)`, valor: c.saldo, taxa_pct: taxaConta(c.conta), texto: pc(taxaConta(c.conta)) })),
      ...(xtbLiq > 0 ? [{ nome: 'Liquidez XTB', valor: r2(xtbLiq), taxa_pct: cfg.taxas_liquidez.xtb_eur ?? 0, texto: `${pc(cfg.taxas_liquidez.xtb_eur ?? 0)} · USD ${pc(cfg.taxas_liquidez.xtb_usd ?? 0)}` }] : []),
      ...(carteira > 0 ? [{ nome: 'Carteira XTB', valor: r2(carteira), taxa_pct: null, texto: `${carteiraCusto > 0 ? (carteira >= carteiraCusto ? '+' : '') + pc((carteira / carteiraCusto - 1) * 100, 1) : '0%'} desde o início` }] : []),
      ...imoveis.map((i) => ({ nome: `${i.nome} (habitação)`, valor: i.avaliacao, taxa_pct: null, texto: 'uso' })),
      ...(veiculos.length ? [{ nome: 'Veículos', valor: r2(totVeiculos), taxa_pct: null, texto: 'desvalorizam' }] : []),
    ],
    custo_divida_pct: resumos[0]?.r.taxa_actual_pct ?? null,
    carteira: {
      valor: r2(carteira), custo: r2(carteiraCusto), ganho: r2(carteira - carteiraCusto), limites,
      aporte_mensal: aporteMensal, aporte_ate: cfg.aportes.ate, aporte_depois: Number(planoInv?.aportes?.mensal ?? 0) || null,
      proximo_aporte: al.nucleo_max_pct != null ? (pct(carteira - posicoes.filter((p) => p.grupo !== 'nucleo').reduce((s, p) => s + p.valor, 0)) > al.nucleo_max_pct ? 'Acções individuais (fase 1)' : `${al.nucleo_max_pct}% S&P 500 · ${100 - al.nucleo_max_pct}% acções`) : foraDoLimite.length ? 'Núcleo (MSCI World)' : 'O que estiver mais abaixo do alvo',
    },
    casa: {
      imoveis, veiculos, divida: r2(dividaImoveis),
      ltv: totImoveis > 0 ? r1(dividaImoveis / totImoveis * 100) : null,
      ltv_comercial: totComercial > 0 ? r1(dividaImoveis / totComercial * 100) : null,
      capital_proprio: r2(totImoveis - dividaImoveis), capital_proprio_comercial: r2(totComercial - dividaImoveis),
    },
    ppr: { ...cfg.ppr, deducao_total: cfg.ppr.titulares.length * Math.min(cfg.ppr.deducao_max, cfg.ppr.investimento * cfg.ppr.deducao_pct / 100) },
  });
}
