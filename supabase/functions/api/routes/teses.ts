// Tese propria e checklist qualitativa por posicao (preenchidas pelo utilizador, revistas na revisao
// trimestral e anual). Separadas da ficha da fonte (acoes_observacao), que e a leitura de terceiros.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';

// deno-lint-ignore no-explicit-any
type J = any;

export const CHECKLIST = [
  { id: 'vantagem', nome: 'Vantagem competitiva', ajuda: 'O que impede um concorrente de lhe tirar clientes?' },
  { id: 'preco', nome: 'Poder de preço', ajuda: 'Consegue subir preços sem perder clientes?' },
  { id: 'clientes', nome: 'Clientes e fornecedores', ajuda: 'Depende de poucos clientes ou de um só fornecedor?' },
  { id: 'regulacao', nome: 'Regulação', ajuda: 'Uma lei ou um regulador pode mudar o negócio?' },
  { id: 'pessoa', nome: 'Pessoa-chave', ajuda: 'O negócio depende de uma só pessoa?' },
  { id: 'disrupcao', nome: 'O que pode tornar este negócio irrelevante?', ajuda: 'Tecnologia, hábitos ou concorrência que o tornem dispensável.' },
] as const;
const ESTADOS = new Set(['forte', 'ok', 'fraco', '']);

export async function garantirTeses(): Promise<void> {
  await sql`CREATE TABLE IF NOT EXISTS teses_posicoes (ticker text PRIMARY KEY, dados jsonb NOT NULL DEFAULT '{}'::jsonb, revista_em date)`;
}

export async function listarTeses(): Promise<Response> {
  await garantirTeses();
  const rows = await sql<{ ticker: string; dados: J; revista_em: Date | null }[]>`SELECT ticker, dados, revista_em FROM teses_posicoes`;
  return json({
    checklist: CHECKLIST,
    teses: Object.fromEntries(rows.map((r) => [r.ticker, { ...r.dados, revista_em: r.revista_em ? new Date(r.revista_em).toISOString().slice(0, 10) : null }])),
  });
}

export function limpar(antes: J, b: J): J {
  const d: J = { ...(antes ?? {}) };
  if (typeof b.tese === 'string') d.tese = b.tese.trim().slice(0, 1500);
  if (typeof b.quebra === 'string') d.quebra = b.quebra.trim().slice(0, 600);
  if (b.checklist && typeof b.checklist === 'object') {
    d.checklist = { ...(d.checklist ?? {}) };
    for (const c of CHECKLIST) {
      const x = b.checklist[c.id];
      if (!x || typeof x !== 'object') continue;
      d.checklist[c.id] = {
        estado: ESTADOS.has(String(x.estado ?? '')) ? String(x.estado ?? '') : (d.checklist[c.id]?.estado ?? ''),
        nota: typeof x.nota === 'string' ? x.nota.trim().slice(0, 400) : (d.checklist[c.id]?.nota ?? ''),
      };
    }
  }
  return d;
}

export async function gravarTese(ticker: string, b: J): Promise<Response> {
  const t = ticker.toUpperCase();
  if (!/^[A-Z0-9.\-]{1,12}$/.test(t)) return erro('ticker inválido', 400);
  await garantirTeses();
  const [r] = await sql<{ dados: J }[]>`SELECT dados FROM teses_posicoes WHERE ticker = ${t}`;
  const d = limpar(r?.dados, b ?? {});
  const revista = new Date().toISOString().slice(0, 10);
  await sql`INSERT INTO teses_posicoes (ticker, dados, revista_em) VALUES (${t}, ${JSON.stringify(d)}::text::jsonb, ${revista})
    ON CONFLICT (ticker) DO UPDATE SET dados = EXCLUDED.dados, revista_em = EXCLUDED.revista_em`;
  return json({ ok: true, ticker: t, ...d, revista_em: revista });
}
