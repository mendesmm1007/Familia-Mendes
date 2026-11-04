// Bens próprios (imóveis, veículos, poupanças, dívidas) — itens permanentes
// que a app não conhece e que somam ao património líquido.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { eurToCentimos, centimosToEur } from '../../_shared/money.ts';
import { creditoValido, resumo, type DetalhesCredito } from '../../_shared/amortizacao.ts';

// deno-lint-ignore no-explicit-any
type Detalhes = Record<string, any>;
interface BemRow { id: number; nome: string; grupo: string; categoria: string; valor_centimos: number; data_inicio: string | null; detalhes: Detalhes | null }

const CATEGORIAS = ['imovel', 'veiculo', 'poupanca', 'credito_habitacao', 'emprestimo', 'divida', 'outro'];
const CATEGORIAS_PASSIVO = new Set(['credito_habitacao', 'emprestimo', 'divida']);

// Nos creditos com condicoes (taxa, prazo, inicio) o valor guardado e o capital inicial e o valor
// devolvido e o capital em divida hoje, calculado pela amortizacao.
export function dict(b: BemRow, hojeYm = new Date().toISOString().slice(0, 7)) {
  const capital = centimosToEur(b.valor_centimos);
  const base = { id: b.id, nome: b.nome, grupo: b.grupo, categoria: b.categoria, valor: capital, valor_centimos: b.valor_centimos, data_inicio: b.data_inicio, detalhes: b.detalhes ?? null };
  if (b.grupo === 'passivo' && b.data_inicio && creditoValido(b.detalhes)) {
    const r = resumo({ capital, inicio: b.data_inicio, d: b.detalhes as DetalhesCredito }, hojeYm);
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return {
      ...base, valor: r2(r.saldo), valor_centimos: Math.round(r.saldo * 100), capital_inicial: capital,
      credito: { taxa_actual_pct: r.taxa_actual_pct, prestacao: r2(r.prestacao), juros_mes: r2(r.juros_mes), capital_mes: r2(r.capital_mes), juros_12m: r2(r.juros_12m), capital_12m: r2(r.capital_12m), seguros_mes: r2(r.seguros_mes), fim: r.fim },
    };
  }
  return base;
}

const NUM = ['taxa_pct', 'prazo_meses', 'taxa_variavel_pct', 'spread_pct', 'prestacao', 'valor_comercial'];
const TXT = ['fim_taxa_fixa', 'indexante', 'finalidade'];
const BOOL = ['substitui_anterior'];
function limparDetalhes(v: unknown): Detalhes | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Detalhes, out: Detalhes = {};
  for (const k of NUM) if (o[k] !== undefined && o[k] !== null && o[k] !== '' && Number.isFinite(Number(o[k]))) out[k] = Number(o[k]);
  for (const k of TXT) if (typeof o[k] === 'string' && o[k].trim()) out[k] = o[k].trim();
  for (const k of BOOL) if (o[k] === true) out[k] = true;
  if (out.fim_taxa_fixa && !/^\d{4}-\d{2}$/.test(out.fim_taxa_fixa)) delete out.fim_taxa_fixa;
  if (o.seguros && typeof o.seguros === 'object') {
    const seg: Record<string, number> = {};
    for (const [k, x] of Object.entries(o.seguros)) if (Number(x) > 0) seg[String(k).slice(0, 30)] = Number(x);
    if (Object.keys(seg).length) out.seguros = seg;
  }
  return Object.keys(out).length ? out : null;
}

export async function lerBens(): Promise<BemRow[]> {
  return await sql<BemRow[]>`SELECT id, nome, grupo, categoria, valor_centimos, to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio, detalhes FROM bens ORDER BY grupo, valor_centimos DESC`;
}

// Categorias de passivo -> passivo; restantes -> ativo (a menos que 'grupo' venha explícito).
function grupoDe(categoria: string, grupo?: unknown): string {
  if (grupo === 'ativo' || grupo === 'passivo') return grupo;
  return CATEGORIAS_PASSIVO.has(categoria) ? 'passivo' : 'ativo';
}

// Data desde quando o bem ou a divida existe (o grafico de evolucao so o conta a partir dai); vazio = sempre.
function dataInicio(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export async function listarBens(): Promise<Response> {
  const bens = (await lerBens()).map((b) => dict(b));
  const ativos = bens.filter((b) => b.grupo === 'ativo').reduce((s, b) => s + b.valor_centimos, 0);
  const passivos = bens.filter((b) => b.grupo === 'passivo').reduce((s, b) => s + b.valor_centimos, 0);
  return json({
    bens,
    total_ativos: centimosToEur(ativos),
    total_passivos: centimosToEur(passivos),
    total: centimosToEur(ativos - passivos),
  });
}

export async function criarBem(body: Record<string, unknown>): Promise<Response> {
  const nome = String(body.nome ?? '').trim();
  const categoria = String(body.categoria ?? 'outro');
  if (!nome) return erro('Nome obrigatório.');
  if (!CATEGORIAS.includes(categoria)) return erro('Categoria inválida.');
  if (body.valor === undefined || body.valor === null) return erro('Valor obrigatório.');
  const grupo = grupoDe(categoria, body.grupo);
  const vc = eurToCentimos(Number(body.valor));
  const di = dataInicio(body.data_inicio);
  const det = limparDetalhes(body.detalhes);
  const [b] = await sql<BemRow[]>`
    INSERT INTO bens (nome, grupo, categoria, valor_centimos, data_inicio, detalhes, atualizado_em)
    VALUES (${nome}, ${grupo}, ${categoria}, ${vc}, ${di}, ${det ? JSON.stringify(det) : null}::jsonb, NOW())
    RETURNING id, nome, grupo, categoria, valor_centimos, to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio, detalhes`;
  return json(dict(b), 201);
}

export async function editarBem(id: number, body: Record<string, unknown>): Promise<Response> {
  const [b] = await sql<BemRow[]>`SELECT id, nome, grupo, categoria, valor_centimos, to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio, detalhes FROM bens WHERE id = ${id}`;
  if (!b) return erro('Bem não encontrado.', 404);
  const nome = 'nome' in body ? String(body.nome).trim() : b.nome;
  const categoria = 'categoria' in body ? String(body.categoria) : b.categoria;
  if (!CATEGORIAS.includes(categoria)) return erro('Categoria inválida.');
  const grupo = 'grupo' in body || 'categoria' in body ? grupoDe(categoria, body.grupo) : b.grupo;
  const vc = 'valor' in body ? eurToCentimos(Number(body.valor)) : b.valor_centimos;
  const di = 'data_inicio' in body ? dataInicio(body.data_inicio) : b.data_inicio;
  const det = 'detalhes' in body ? limparDetalhes(body.detalhes) : b.detalhes;
  const [upd] = await sql<BemRow[]>`
    UPDATE bens SET nome = ${nome}, grupo = ${grupo}, categoria = ${categoria}, valor_centimos = ${vc}, data_inicio = ${di}, detalhes = ${det ? JSON.stringify(det) : null}::jsonb, atualizado_em = NOW()
    WHERE id = ${id} RETURNING id, nome, grupo, categoria, valor_centimos, to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio, detalhes`;
  return json(dict(upd));
}

export async function apagarBem(id: number): Promise<Response> {
  const res = await sql`DELETE FROM bens WHERE id = ${id}`;
  if (res.count === 0) return erro('Bem não encontrado.', 404);
  return json({ ok: true });
}
