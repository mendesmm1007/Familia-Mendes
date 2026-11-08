// Administradores a 12 meses (Yahoo insiderTransactions, sem pedidos a SEC): compras em mercado separadas
// das vendas e do resto (premios, ofertas, exercicio de opcoes). Gravidade da venda = % da posicao que tinha.
// Cache de 7 dias em insiders_yahoo. Empresas sem dados no Yahoo (ex.: europeias) ficam com a leitura da rotina.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { quoteSummary } from '../../_shared/resultados.ts';

// deno-lint-ignore no-explicit-any
type J = any;
const VALIDADE_MS = 7 * 86400e3;

export interface Operacao { data: string; nome: string; cargo: string; tipo: 'compra' | 'venda' | 'outra'; accoes: number; valor: number | null; texto: string; pct_posicao: number | null }

export function classificar(texto: string): Operacao['tipo'] {
  if (/^purchase/i.test(texto)) return 'compra';
  if (/^sale/i.test(texto)) return 'venda';
  return 'outra';
}

export function resumir(trans: J[], holders: J[], hoje = new Date()): J {
  const desde = new Date(hoje.getTime() - 365 * 86400e3).toISOString().slice(0, 10);
  const pos = new Map<string, number>(holders.map((h) => [String(h.name ?? ''), Number(h.positionDirect?.raw ?? 0)]));
  const ops: Operacao[] = trans.map((t) => {
    const texto = String(t.transactionText ?? ''), tipo = classificar(texto), accoes = Number(t.shares?.raw ?? 0), nome = String(t.filerName ?? '');
    const p = pos.get(nome);
    // Posicao antes da venda = posicao actual + o que vendeu (aproximado: a posicao do Yahoo e a mais recente).
    const pct = tipo === 'venda' && p != null && p + accoes > 0 ? accoes / (p + accoes) : null;
    return { data: String(t.startDate?.fmt ?? ''), nome, cargo: String(t.filerRelation ?? ''), tipo, accoes, valor: Number(t.value?.raw) || null, texto, pct_posicao: pct };
  }).filter((o) => o.data >= desde).sort((a, b) => a.data < b.data ? 1 : -1);
  const soma = (tipo: string) => { const x = ops.filter((o) => o.tipo === tipo); return { n: x.length, valor: x.reduce((s, o) => s + (o.valor ?? 0), 0), pessoas: new Set(x.map((o) => o.nome)).size }; };
  const compras = soma('compra'), vendas = soma('venda');
  const gestao = /chief|ceo|cfo|president|director/i;
  const fortes = ops.filter((o) => o.tipo === 'compra' && gestao.test(o.cargo));
  const leitura = compras.n
    ? `${compras.n} ${compras.n === 1 ? 'compra' : 'compras'} em mercado${fortes.length ? ', incluindo da gestão de topo ou administradores' : ''}: é o sinal que conta.`
    : vendas.n ? 'Só vendas: sinal fraco (impostos, diversificação e planos programados explicam a maioria).' : 'Sem compras nem vendas em mercado nos últimos 12 meses.';
  return {
    periodo_dias: 365, compras, vendas, outras: ops.filter((o) => o.tipo === 'outra').length, leitura,
    compras_lista: ops.filter((o) => o.tipo === 'compra').slice(0, 10),
    maiores_vendas: ops.filter((o) => o.tipo === 'venda').sort((a, b) => (b.valor ?? 0) - (a.valor ?? 0)).slice(0, 5),
  };
}

let _pronta: Promise<void> | null = null;
const garantir = () => (_pronta ??= (async () => {
  await sql`CREATE TABLE IF NOT EXISTS insiders_yahoo (ticker text PRIMARY KEY, dados jsonb NOT NULL, actualizado_em timestamptz NOT NULL DEFAULT now())`;
  await sql`ALTER TABLE insiders_yahoo ENABLE ROW LEVEL SECURITY`;
})().catch((e) => { _pronta = null; throw e; }));

export async function insiders(url: URL): Promise<Response> {
  const ticker = (url.searchParams.get('ticker') ?? '').toUpperCase().trim();
  if (!/^[A-Z0-9.\-]{1,12}$/.test(ticker)) return erro('ticker inválido', 400);
  await garantir();
  const [c] = await sql<{ dados: J; actualizado_em: Date }[]>`SELECT dados, actualizado_em FROM insiders_yahoo WHERE ticker = ${ticker}`;
  if (c && Date.now() - new Date(c.actualizado_em).getTime() < VALIDADE_MS) return json({ ticker, ...c.dados, actualizado_em: c.actualizado_em });
  const [f] = await sql<{ ficha: J }[]>`SELECT ficha FROM radar_empresas WHERE ficha->>'ticker' = ${ticker}`.catch(() => []);
  const sym = f?.ficha?.yahoo ?? ticker;
  let dados: J;
  try {
    const r: J = await quoteSummary(sym, ['insiderTransactions', 'insiderHolders']);
    dados = r?.insiderTransactions ? { fonte: 'Yahoo Finance', ...resumir(r.insiderTransactions.transactions ?? [], r?.insiderHolders?.holders ?? []) } : { fonte: 'Yahoo Finance', sem_dados: true };
  } catch (_) {
    dados = { fonte: 'Yahoo Finance', sem_dados: true };
  }
  await sql`INSERT INTO insiders_yahoo (ticker, dados) VALUES (${ticker}, ${JSON.stringify(dados)}::text::jsonb)
    ON CONFLICT (ticker) DO UPDATE SET dados = EXCLUDED.dados, actualizado_em = now()`;
  return json({ ticker, ...dados, actualizado_em: new Date() });
}
