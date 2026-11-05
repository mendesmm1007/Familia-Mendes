// Accoes em observacao: fichas de analise fundamental (compiladas a partir das analises
// que o utilizador envia) com cotacao ao vivo face ao valor justo e gatilhos de preco.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { obterPrecos } from '../../_shared/market_data.ts';

let _pronta: Promise<void> | null = null;
function garantirTabela(): Promise<void> {
  return (_pronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS acoes_observacao (
      ticker text PRIMARY KEY, ficha jsonb NOT NULL,
      criada_em timestamptz NOT NULL DEFAULT now(), atualizada_em timestamptz NOT NULL DEFAULT now())`;
    await sql`ALTER TABLE acoes_observacao ENABLE ROW LEVEL SECURITY`;
  })().catch((e) => { _pronta = null; throw e; }));
}

interface Gatilho { tipo: string; valor?: number; condicao?: string; accao: string }
interface Ficha {
  ticker: string; nome: string; yahoo?: string; valor_justo?: number; margem_exigida_pct?: number;
  gatilhos?: Gatilho[]; [k: string]: unknown;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function listar(): Promise<Response> {
  await garantirTabela();
  const rows = await sql<{ ticker: string; ficha: Ficha; atualizada_em: Date }[]>`
    SELECT ticker, ficha, atualizada_em FROM acoes_observacao ORDER BY ticker`;
  let precos: Awaited<ReturnType<typeof obterPrecos>> = {};
  try {
    precos = await obterPrecos(rows.map((r) => ({ ticker: r.ticker, yahoo_ticker: r.ficha.yahoo ?? r.ticker })));
  } catch { /* cotacoes indisponiveis: as fichas mostram-se sem preco */ }

  const acoes = rows.map((r) => {
    const f = r.ficha, p = precos[r.ticker];
    const preco = p?.preco ?? null;
    const vj = f.valor_justo ?? null;
    const margem = f.margem_exigida_pct ?? 30;
    const precoCompra = vj != null ? r2(vj * (1 - margem / 100)) : null;
    const desconto = preco != null && vj ? r2((vj - preco) / vj * 100) : null;
    let estado = vj == null ? 'sem_valor_justo' : 'sem_preco';
    if (preco != null && vj != null) estado = preco <= (precoCompra ?? 0) ? 'zona_compra' : preco <= vj ? 'abaixo_valor_justo' : 'acima_valor_justo';
    const gatilhos = (f.gatilhos ?? []).map((g) => ({ ...g, activo: g.tipo === 'preco_max' && preco != null && g.valor != null && preco <= g.valor }));
    return {
      ...f, ticker: r.ticker, atualizada_em: r.atualizada_em, gatilhos,
      cotacao: p ? { preco, variacao_dia_pct: p.variacao_dia_pct, data: p.data_fecho, mercado_aberto: p.mercado_aberto } : null,
      preco_compra: precoCompra, desconto_pct: desconto, estado,
    };
  });
  return json({ acoes });
}

export async function guardar(ticker: string, body: Record<string, unknown>): Promise<Response> {
  await garantirTabela();
  if (!body || typeof body !== 'object' || !body.nome) return erro('Ficha inválida: falta o nome', 400);
  const t = ticker.toUpperCase();
  const ficha = { ...body, ticker: t };
  await sql`INSERT INTO acoes_observacao (ticker, ficha) VALUES (${t}, ${JSON.stringify(ficha)}::text::jsonb)
    ON CONFLICT (ticker) DO UPDATE SET ficha = EXCLUDED.ficha, atualizada_em = now()`;
  return json({ ok: true, ticker: t });
}

export async function apagar(ticker: string): Promise<Response> {
  await garantirTabela();
  await sql`DELETE FROM acoes_observacao WHERE ticker = ${ticker.toUpperCase()}`;
  return json({ ok: true });
}
