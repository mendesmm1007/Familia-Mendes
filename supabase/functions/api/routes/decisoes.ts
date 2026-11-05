// Diario de decisoes de investimento: cada compra, venda ou excepcao fica escrita com a razao,
// verificada contra o plano no momento do registo e com a ordem marcada para depois de 72 horas.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { analiseInvestimentos } from './analise.ts';

let _pronta: Promise<void> | null = null;
function garantirTabela(): Promise<void> {
  return (_pronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS decisoes_investimento (
      id serial PRIMARY KEY, criada_em timestamptz NOT NULL DEFAULT now(),
      tipo text NOT NULL, ticker text NOT NULL, valor numeric, razao text NOT NULL,
      ordem_apos timestamptz NOT NULL, estado text NOT NULL DEFAULT 'pendente',
      verificacao jsonb NOT NULL DEFAULT '{}'::jsonb, executada_em date, nota text)`;
    await sql`ALTER TABLE decisoes_investimento ENABLE ROW LEVEL SECURITY`;
  })().catch((e) => { _pronta = null; throw e; }));
}

const TIPOS = ['compra', 'venda', 'excepcao'];
const ESTADOS = ['pendente', 'executada', 'cancelada'];
const base = (t: string) => t.toUpperCase().trim().replace(/\.(US|DE|NL|PT|UK|FR)$/, '');

interface Linha {
  id: number; criada_em: string; tipo: string; ticker: string; valor: number | null; razao: string;
  ordem_apos: string; estado: string; verificacao: { estado: string; itens: string[] }; executada_em: string | null; nota: string | null;
}

export async function listar(): Promise<Response> {
  await garantirTabela();
  // Uma compra pendente passa a executada quando a XTB importada mostra a compra depois do registo.
  await sql`
    UPDATE decisoes_investimento d SET estado = 'executada', executada_em = x.data
    FROM (SELECT split_part(upper(a.ticker), '.', 1) AS tk, ti.tipo, min(ti.data) AS data, d2.id
          FROM decisoes_investimento d2
          JOIN ativos a ON split_part(upper(a.ticker), '.', 1) = d2.ticker
          JOIN transacoes_investimento ti ON ti.ativo_id = a.id AND ti.tipo = d2.tipo AND ti.data >= d2.criada_em::date
          WHERE d2.estado = 'pendente' AND d2.tipo IN ('compra', 'venda')
          GROUP BY 1, 2, 4) x
    WHERE d.id = x.id`;
  const rows = await sql<Linha[]>`
    SELECT id, to_char(criada_em AT TIME ZONE 'Europe/Lisbon', 'YYYY-MM-DD"T"HH24:MI') AS criada_em, tipo, ticker, valor::float AS valor, razao,
      to_char(ordem_apos AT TIME ZONE 'Europe/Lisbon', 'YYYY-MM-DD"T"HH24:MI') AS ordem_apos, estado, verificacao,
      to_char(executada_em, 'YYYY-MM-DD') AS executada_em, nota
    FROM decisoes_investimento ORDER BY criada_em DESC`;
  return json({ decisoes: rows });
}

// Confronta a decisao com o plano tal como a Realocacao o le hoje.
async function verificar(tipo: string, ticker: string): Promise<{ estado: string; itens: string[] }> {
  const mes = new Date().getMonth() + 1, revisao = mes >= 11;
  if (tipo === 'excepcao') return { estado: 'aviso', itens: ['Decisão fora do plano: espera pela revisão anual (Novembro-Dezembro).'] };
  if (tipo === 'venda') {
    return revisao
      ? { estado: 'ok', itens: ['Venda na revisão anual: confirmar que a tese quebrou ou que a posição directa passa de 12%.'] }
      : { estado: 'aviso', itens: ['Fora da revisão anual: o plano só vende em Novembro-Dezembro, salvo tese quebrada.'] };
  }
  const a = await (await analiseInvestimentos()).json();
  const R = a.realocacao ?? {}, F = R.fases;
  if ((a.plano?.plano?.alocacao?.nucleo_aportes ?? ['SXR8.DE']).some((t: string) => base(t) === ticker)) {
    return F?.fase === 1
      ? { estado: 'viola', itens: [`Fase 1: os aportes vão 100% para acções individuais até o núcleo descer a ${F.nucleo_max}%.`] }
      : { estado: 'ok', itens: ['Núcleo S&P 500 na fase 2.'] };
  }
  const f = (R.satelite ?? []).find((x: { ticker: string }) => base(x.ticker) === ticker);
  if (!f) return { estado: 'viola', itens: ['Sem ficha de análise com valor justo: não se compra.'] };
  const itens: string[] = [];
  itens.push(f.cumpre ? `Preço na zona (${f.regra}).` : `Fora da zona: precisa de cair ${String(f.queda_pct).replace('.', ',')}% (${f.regra}).`);
  if (f.bloqueio) itens.push(f.bloqueio);
  return { estado: f.cumpre && !f.bloqueio ? 'ok' : 'viola', itens };
}

export async function criar(b: Record<string, unknown>): Promise<Response> {
  await garantirTabela();
  const tipo = String(b.tipo ?? ''), ticker = base(String(b.ticker ?? '')), razao = String(b.razao ?? '').trim();
  const valor = b.valor == null || b.valor === '' ? null : Number(b.valor);
  if (!TIPOS.includes(tipo)) return erro('tipo inválido', 400);
  if (!ticker || ticker.length > 20) return erro('indica a empresa ou ETF', 400);
  if (razao.length < 10) return erro('escreve a razão numa frase', 400);
  if (valor != null && !(valor > 0)) return erro('valor inválido', 400);
  const v = await verificar(tipo, ticker);
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO decisoes_investimento (tipo, ticker, valor, razao, ordem_apos, verificacao)
    VALUES (${tipo}, ${ticker}, ${valor}, ${razao}, now() + interval '72 hours', ${JSON.stringify(v)}::text::jsonb) RETURNING id`;
  return json({ ok: true, id: r.id, verificacao: v });
}

export async function actualizar(id: number, b: Record<string, unknown>): Promise<Response> {
  await garantirTabela();
  const estado = String(b.estado ?? '');
  if (!ESTADOS.includes(estado)) return erro('estado inválido', 400);
  const nota = b.nota == null ? null : String(b.nota).slice(0, 500);
  const r = await sql`UPDATE decisoes_investimento SET estado = ${estado}, nota = coalesce(${nota}, nota),
    executada_em = CASE WHEN ${estado} = 'executada' THEN coalesce(executada_em, current_date) ELSE NULL END WHERE id = ${id} RETURNING id`;
  if (!r.length) return erro('decisão não encontrada', 404);
  return json({ ok: true });
}
