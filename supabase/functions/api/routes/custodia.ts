// Custodia por corretora (Investimentos > Raio-X): entidade, pais, titularidade e protecao preenchidos pelo
// Alexandre, com fonte e data (nenhum facto regulatorio fixo no codigo). Montante da XTB calculado; os outros manuais.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { lerParametros } from '../../_shared/parametros.ts';
import { obterTaxaCambio } from '../../_shared/market_data.ts';
import { precos as precosXtb } from './investimentos.ts';

// deno-lint-ignore no-explicit-any
type J = any;
const CAMPOS = ['nome', 'entidade', 'pais', 'titularidade', 'protecao', 'fonte', 'actualizado_em', 'notas'] as const;

async function garantir() {
  await sql`CREATE TABLE IF NOT EXISTS corretoras (id text PRIMARY KEY, dados jsonb NOT NULL, montante_manual numeric(14,2), actualizado_em timestamptz NOT NULL DEFAULT now())`;
  await sql`ALTER TABLE corretoras ENABLE ROW LEVEL SECURITY`;
}

async function montanteXtb(): Promise<number> {
  const x: J = await precosXtb().then((r) => r.json()).catch(() => null);
  const pos = (x?.ativos ?? []).reduce((s: number, a: J) => s + (a.valor_atual_eur ?? 0), 0);
  const [liq, fx] = await Promise.all([
    sql<{ moeda: string; saldo: number }[]>`SELECT moeda, saldo::float AS saldo FROM saldos_corretora WHERE corretora = 'xtb'`.catch(() => []),
    obterTaxaCambio(),
  ]);
  return pos + liq.reduce((s, l) => s + (l.moeda === 'USD' ? l.saldo / fx : l.saldo), 0);
}

export async function listar(): Promise<Response> {
  await garantir();
  const [rows, P, xtb] = await Promise.all([
    sql<{ id: string; dados: J; montante_manual: number | null }[]>`SELECT id, dados, montante_manual::float AS montante_manual FROM corretoras ORDER BY id`,
    lerParametros(), montanteXtb(),
  ]);
  const lista = (rows.some((r) => r.id === 'xtb') ? rows : [{ id: 'xtb', dados: { nome: 'XTB' }, montante_manual: null }, ...rows])
    .map((r) => ({ id: r.id, ...r.dados, montante: r.id === 'xtb' ? Math.round(xtb * 100) / 100 : r.montante_manual ?? 0, automatico: r.id === 'xtb' }));
  const total = lista.reduce((s, c) => s + (c.montante || 0), 0), max = P.custodia_max_corretora_pct ?? 0.8;
  const comPeso = lista.map((c) => ({ ...c, peso: total ? c.montante / total : 0 }));
  const conc = comPeso.filter((c) => c.peso > max);
  return json({ corretoras: comPeso, total, limite: max, alerta: conc.length ? conc.map((c) => c.nome || c.id) : null, por_preencher: comPeso.filter((c) => !c.entidade || !c.protecao).map((c) => c.nome || c.id) });
}

export async function gravar(id: string, b: J): Promise<Response> {
  await garantir();
  const slug = id.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!slug) return erro('Identificador inválido', 400);
  const dados: Record<string, string> = {};
  for (const k of CAMPOS) if (b?.[k] != null) dados[k] = String(b[k]).slice(0, 300);
  if (!dados.nome) return erro('Indica o nome da corretora', 400);
  const m = b?.montante_manual == null || b.montante_manual === '' ? null : Number(b.montante_manual);
  if (m != null && !Number.isFinite(m)) return erro('Montante inválido', 400);
  await sql`INSERT INTO corretoras (id, dados, montante_manual) VALUES (${slug}, ${JSON.stringify(dados)}::text::jsonb, ${m})
    ON CONFLICT (id) DO UPDATE SET dados = EXCLUDED.dados, montante_manual = EXCLUDED.montante_manual, actualizado_em = now()`;
  return json({ ok: true });
}

export async function apagar(id: string): Promise<Response> {
  await garantir();
  if (id === 'xtb') return erro('A XTB é calculada a partir da carteira', 400);
  await sql`DELETE FROM corretoras WHERE id = ${id}`;
  return json({ ok: true });
}
