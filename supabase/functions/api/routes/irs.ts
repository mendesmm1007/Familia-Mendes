// IRS do ano: o que os investimentos e as contas remuneradas pedem na declaracao.
// Valores em EUR ao cambio de referencia do BCE da data de cada movimento.
// Os codigos do anexo sao indicativos (as fontes divergem): confirmar no relatorio
// fiscal da corretora e na tabela oficial antes de submeter.
import { JUROS_RECEBIDOS } from '../../_shared/juros.ts';
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { lerParametros } from '../../_shared/parametros.ts';

const TAXA_LIBERATORIA = 0.28;
// Conta Trade Republic passou a IBAN portugues (sucursal, retencao de 28%) antes de 1 de Agosto de 2026:
// o pagamento de 1 de Agosto ja foi com retencao.
const TR_IBAN_PT_DESDE = '2026-08-01';

const PAISES: Record<string, { pais: string; codigo: string; convencao: number | null }> = {
  US: { pais: 'Estados Unidos', codigo: '840', convencao: 0.15 },
  DE: { pais: 'Alemanha', codigo: '276', convencao: 0.15 },
  NL: { pais: 'Países Baixos', codigo: '528', convencao: 0.10 },
  IE: { pais: 'Irlanda', codigo: '372', convencao: 0.15 },
  FR: { pais: 'França', codigo: '250', convencao: 0.15 },
  UK: { pais: 'Reino Unido', codigo: '826', convencao: 0.10 },
  PT: { pais: 'Portugal', codigo: '620', convencao: null },
};
const sufixo = (s: string) => (s.split('.').pop() ?? '').toUpperCase();

// Cambio de referencia do BCE (moeda por 1 EUR), por dia; dias sem cotacao usam o anterior.
const _fx = new Map<string, Map<string, number>>();
async function cambios(moeda: string, desde: string, ate: string): Promise<(d: string) => number> {
  if (moeda === 'EUR') return () => 1;
  const k = `${moeda}|${desde}|${ate}`;
  let m = _fx.get(k);
  if (!m) {
    const url = `https://data-api.ecb.europa.eu/service/data/EXR/D.${moeda}.EUR.SP00.A?startPeriod=${desde}&endPeriod=${ate}&format=csvdata`;
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`BCE ${moeda} HTTP ${r.status}`);
    const linhas = (await r.text()).trim().split('\n');
    const cab = linhas[0].split(',');
    const iD = cab.indexOf('TIME_PERIOD'), iV = cab.indexOf('OBS_VALUE');
    m = new Map(linhas.slice(1).map((l) => l.split(',')).filter((c) => c[iV]).map((c) => [c[iD], Number(c[iV])]));
    _fx.set(k, m);
  }
  const datas = [...m.keys()].sort();
  return (d: string) => {
    let v: number | undefined;
    for (const x of datas) { if (x > d) break; v = m!.get(x); }
    if (v === undefined) throw new Error(`sem câmbio ${moeda} do BCE para ${d}`);
    return v;
  };
}
async function paraEur(moeda: string, desde: string, ate: string) {
  const f = await cambios(moeda, desde, ate);
  return (valor: number, data: string) => valor / f(data);
}
const r2 = (x: number) => Math.round(x * 100) / 100;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

type Op = { ticker: string; tipo: string; data: string; quantidade: number; preco_unitario: number; moeda: string; comissao: number | null };
// Cada venda consome as compras mais antigas do mesmo titulo (FIFO, art. 43.º CIRS); custos e comissoes em EUR na data de cada operacao.
export function casarVendas(ops: Op[], conv: Map<string, (v: number, d: string) => number>, ini: string, avisos: string[]) {
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  const lotes = new Map<string, { data: string; qtd: number; custoUnit: number }[]>();
  for (const o of ops) {
    const d = o.data, eur = conv.get(o.moeda)!;
    const fila = lotes.get(o.ticker) ?? [];
    lotes.set(o.ticker, fila);
    if (o.tipo === 'compra') {
      if (o.quantidade > 0) fila.push({ data: d, qtd: o.quantidade, custoUnit: (eur(o.preco_unitario * o.quantidade, d) + eur(o.comissao ?? 0, d)) / o.quantidade });
      continue;
    }
    // uma linha por lote consumido: o anexo pede a data e o valor de aquisicao de cada compra
    const total = o.quantidade, realizacaoTot = eur(o.preco_unitario * total, d), despesasTot = eur(o.comissao ?? 0, d);
    let falta = total;
    const partes: { data: string; q: number; custo: number }[] = [];
    while (falta > 1e-9 && fila.length) {
      const l = fila[0], q = Math.min(falta, l.qtd);
      partes.push({ data: l.data, q, custo: q * l.custoUnit });
      l.qtd -= q; falta -= q;
      if (l.qtd <= 1e-9) fila.shift();
    }
    if (falta > 1e-9) { avisos.push(`Venda de ${o.ticker} em ${d}: faltam compras registadas para ${falta.toFixed(4)} unidades.`); partes.push({ data: '', q: falta, custo: 0 }); }
    if (d < ini) continue;
    for (const pt of partes) {
      const f = pt.q / total, realizacao = realizacaoTot * f, despesas = despesasTot * f;
      out.push({
        ticker: o.ticker, pais: PAISES[sufixo(o.ticker)]?.pais ?? sufixo(o.ticker), data_compra: pt.data, data_venda: d, quantidade: r2(pt.q * 1e4) / 1e4,
        valor_realizacao: r2(realizacao), valor_aquisicao: r2(pt.custo), despesas: r2(despesas), resultado: r2(realizacao - pt.custo - despesas),
      });
    }
  }
  return out;
}

export async function irsAno(ano: number): Promise<Response> {
  if (!Number.isInteger(ano) || ano < 2020 || ano > 2100) return erro('ano inválido');
  const ini = `${ano}-01-01`, fim = `${ano}-12-31`;
  const avisos: string[] = [];

  // ── Mais-valias: vendas casadas com as compras mais antigas primeiro (FIFO, art. 43.º CIRS) ──
  const ops = await sql<{ ticker: string; tipo: string; data: unknown; quantidade: number; preco_unitario: number; moeda: string; comissao: number | null }[]>`
    SELECT a.ticker, t.tipo, t.data, t.quantidade::float8 AS quantidade, t.preco_unitario::float8 AS preco_unitario, t.moeda, t.comissao::float8 AS comissao
    FROM transacoes_investimento t JOIN ativos a ON a.id = t.ativo_id
    WHERE t.tipo IN ('compra', 'venda') AND t.data <= ${fim} ORDER BY t.data, t.id`;
  const vendasAno = ops.filter((o) => o.tipo === 'venda' && iso(o.data) >= ini);
  // deno-lint-ignore no-explicit-any
  const maisValias: any[] = [];
  if (vendasAno.length) {
    const primeira = iso(ops[0].data);
    const conv = new Map<string, (v: number, d: string) => number>();
    for (const moeda of new Set(ops.map((o) => o.moeda))) conv.set(moeda, await paraEur(moeda, primeira, fim));
    maisValias.push(...casarVendas(ops.map((o) => ({ ...o, data: iso(o.data) })), conv, ini, avisos));
  }
  const saldoMV = r2(maisValias.reduce((a, v) => a + v.resultado, 0));

  // ── Dividendos e juros da corretora (XTB), em EUR ──
  const movs = await sql<{ data: unknown; tipo: string; valor: number; moeda: string; simbolo: string | null; descricao: string }[]>`
    SELECT data, tipo, valor::float8 AS valor, moeda, simbolo, descricao FROM movimentos_corretora
    WHERE corretora = 'xtb' AND tipo IN ('dividendo', 'imposto', 'juros') AND data BETWEEN ${ini} AND ${fim}`;
  const conv = new Map<string, (v: number, d: string) => number>();
  for (const moeda of new Set(movs.map((m) => m.moeda))) conv.set(moeda, await paraEur(moeda, ini, fim));
  const divPorPais = new Map<string, { pais: string; codigo: string; bruto: number; retido: number; empresas: Set<string>; taxas: Set<string> }>();
  let jurosXtb = 0, impJurosXtb = 0;
  for (const m of movs) {
    const v = conv.get(m.moeda)!(m.valor, iso(m.data));
    const sim = (m.simbolo ?? '').trim();
    if (m.tipo === 'juros') { jurosXtb += v; continue; }
    if (m.tipo === 'imposto' && !sim) { impJurosXtb += -v; continue; }
    const suf = sufixo(sim), p = PAISES[suf] ?? { pais: suf, codigo: '?', convencao: null };
    const g = divPorPais.get(suf) ?? { pais: p.pais, codigo: p.codigo, bruto: 0, retido: 0, empresas: new Set<string>(), taxas: new Set<string>() };
    divPorPais.set(suf, g);
    g.empresas.add(sim);
    if (m.tipo === 'dividendo') g.bruto += v;
    else { g.retido += -v; const t = /WHT\s*(\d+)%/i.exec(m.descricao)?.[1]; if (t) g.taxas.add(`${t}%`); }
  }
  // deno-lint-ignore no-explicit-any
  const dividendos: any[] = [];
  for (const [suf, g] of divPorPais) {
    const p = PAISES[suf];
    const portugal = suf === 'PT';
    // credito de imposto: o menor entre o retido la fora, o limite da convencao e o imposto portugues
    const credito = portugal ? 0 : Math.min(g.retido, p?.convencao != null ? g.bruto * p.convencao : g.retido, g.bruto * TAXA_LIBERATORIA);
    dividendos.push({
      pais: g.pais, codigo_pais: g.codigo, empresas: [...g.empresas].sort(), taxas_retidas: [...g.taxas],
      bruto: r2(g.bruto), retido_estrangeiro: portugal ? 0 : r2(g.retido), retido_portugal: portugal ? r2(g.retido) : 0,
      declarar: !portugal, imposto_pt_estimado: portugal ? 0 : r2(Math.max(0, g.bruto * TAXA_LIBERATORIA - credito)),
      nota: portugal
        ? (g.taxas.has('35%') ? 'Retido 35% em Portugal (taxa de contas sem titular identificado). A taxa devia ser 28%: confirmar com a XTB a identificação do titular; o excesso só se recupera englobando.' : 'Retenção liberatória em Portugal: não é obrigatório declarar.')
        : `Anexo J, quadro 8A (dividendos): bruto e imposto pago no estrangeiro.${p?.convencao != null ? ` Crédito limitado a ${Math.round(p.convencao * 100)}% pela convenção.` : ''}`,
    });
  }
  dividendos.sort((a, b) => b.bruto - a.bruto);
  if (dividendos.some((d) => d.taxas_retidas.includes('35%'))) avisos.push('Dividendos com retenção de 35% (Galp): confirmar com a XTB que o titular está identificado.');

  // ── Juros de contas ──
  const trs = await sql<{ data: unknown; valor: number }[]>`
    SELECT data, valor::float8 / 100 AS valor FROM transacoes
    WHERE conta = 'trade_republic' AND descricao ~* ${JUROS_RECEBIDOS} AND valor > 0 AND data BETWEEN ${ini} AND ${fim}`;
  const trDe = trs.filter((t) => iso(t.data) < TR_IBAN_PT_DESDE).reduce((a, t) => a + t.valor, 0);
  const trPt = trs.filter((t) => iso(t.data) >= TR_IBAN_PT_DESDE).reduce((a, t) => a + t.valor, 0);
  const juros = [
    { origem: 'Trade Republic (conta alemã)', pais: 'Alemanha', codigo_pais: '276', bruto: r2(trDe), retido: 0, declarar: trDe > 0,
      imposto_pt_estimado: r2(trDe * TAXA_LIBERATORIA), nota: 'Sem retenção em Portugal: Anexo J, quadro 8A, juros (código E21 indicado pelas fontes).' },
    { origem: 'Trade Republic (IBAN português)', pais: 'Portugal', codigo_pais: '620', bruto: null, liquido: r2(trPt), retido: null, declarar: false,
      imposto_pt_estimado: 0, nota: 'Retenção liberatória de 28% pela sucursal: não é obrigatório declarar. O valor na app é o líquido.' },
    { origem: 'XTB (juros da liquidez)', pais: 'Portugal', codigo_pais: '620', bruto: r2(jurosXtb), retido: r2(impJurosXtb), declarar: false,
      imposto_pt_estimado: 0, nota: `Retido ${jurosXtb ? Math.round((impJurosXtb / jurosXtb) * 100) : 0}% na fonte: não é obrigatório declarar.` },
  ];

  // ── Englobar ou nao (so os rendimentos de capitais que se declaram) ──
  const params = await lerParametros();
  const marginal = params.taxa_marginal_irs ?? 0.25;
  const declarados = dividendos.filter((d) => d.declarar);
  const brutoDecl = declarados.reduce((a, d) => a + d.bruto, 0) + trDe;
  const creditoDecl = declarados.reduce((a, d) => a + (d.bruto * TAXA_LIBERATORIA - d.imposto_pt_estimado), 0);
  const impAutonomo = r2(declarados.reduce((a, d) => a + d.imposto_pt_estimado, 0) + trDe * TAXA_LIBERATORIA);
  const impEnglobado = r2(Math.max(0, brutoDecl * marginal - creditoDecl));
  const englobamento = {
    taxa_marginal: marginal, rendimento: r2(brutoDecl), imposto_taxa_28: impAutonomo, imposto_englobando: impEnglobado,
    recomendacao: impEnglobado < impAutonomo ? 'englobar' : 'taxa de 28%',
    nota: 'Englobar obriga a englobar todos os rendimentos de capitais e o saldo das mais-valias do ano. Os dividendos de empresas da UE entram só a 50% (não contemplado aqui).',
  };

  return json({
    ano, gerado_em: new Date().toISOString(), avisos,
    mais_valias: { vendas: maisValias, saldo: saldoMV, nota: maisValias.length ? 'XTB tem sucursal em Portugal: confirmar no relatório fiscal se as vendas vão para o Anexo G ou para o Anexo J (quadro 9.2A).' : 'Sem vendas no ano: nada a declarar em mais-valias.' },
    dividendos, juros: juros.filter((j) => (j.bruto ?? 0) > 0 || (j.liquido ?? 0) > 0), englobamento,
    imposto_estimado_a_pagar: impAutonomo,
    fontes: ['Câmbio de referência do BCE da data de cada movimento', 'Movimentos da XTB importados', 'Juros da Trade Republic nos movimentos da conta'],
  });
}
