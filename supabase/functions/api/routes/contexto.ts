// Contexto semanal das empresas (gestores mundiais, geopolitica, eventos). Escrito pela rotina do
// Claude Code na nuvem (docs/contexto/ROTINA.md) atraves de /_rotina/contexto com um token proprio;
// a app le em /investimentos/contexto. A rotina nao tem acesso ao repositorio nem a BD.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { pendentesRotina } from './resultados.ts';
import { juntarLeituras, lerPedidos } from './a_analisar.ts';

const CHAVES_ROTINA = ['empresas', 'gestores', 'fontes', 'resultados', 'semanal'] as const;
const GUIDANCE = ['subiu', 'manteve', 'baixou', 'sem'];
const AVALIACAO = ['positivo', 'neutro', 'negativo'];
const LIMITE_BYTES = 3_000_000;

let _pronta: Promise<void> | null = null;
function garantirTabela(): Promise<void> {
  return (_pronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS contexto_dados (
      chave text PRIMARY KEY, dados jsonb NOT NULL, actualizado_em timestamptz NOT NULL DEFAULT now())`;
    await sql`ALTER TABLE contexto_dados ENABLE ROW LEVEL SECURITY`;
  })().catch((e) => { _pronta = null; throw e; }));
}

// Ligacoes para a SEC nunca ficam gravadas (regra do utilizador): o campo url passa a null.
function semSec(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(semSec);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) =>
      [k, typeof x === 'string' && /^https?:\/\/([a-z0-9-]+\.)*sec\.gov(\/|$)/i.test(x) ? null : semSec(x)]));
  }
  return v;
}

async function ler(chaves: string[]): Promise<Record<string, unknown>> {
  await garantirTabela();
  const rows = await sql<{ chave: string; dados: unknown }[]>`SELECT chave, dados FROM contexto_dados WHERE chave = ANY(${chaves})`;
  return Object.fromEntries(rows.map((r) => [r.chave, r.dados]));
}

export async function paraApp(): Promise<Response> {
  const d = await ler(['empresas', 'gestores']);
  return json({ empresas: d.empresas ?? { empresas: {}, macro: [] }, gestores: d.gestores ?? { gestores: [] } });
}

function tokenValido(req: Request): boolean {
  const esperado = Deno.env.get('CONTEXTO_TOKEN') ?? '';
  const dado = req.headers.get('X-Rotina-Token') ?? '';
  if (esperado.length < 32 || dado.length !== esperado.length) return false;
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ dado.charCodeAt(i);
  return dif === 0;
}

// GET: procedimento, universo, fontes e a ultima leitura. PUT: grava empresas, gestores e/ou fontes.
export async function rotina(req: Request): Promise<Response> {
  if (!tokenValido(req)) return erro('Token inválido', 401);
  if (req.method === 'GET') {
    const d = await ler(['rotina', 'universo', 'fontes', 'empresas', 'gestores', 'resultados', 'semanal']);
    // Universo vivo (inclui empresas aprovadas na app a partir da lista "a analisar").
    const uni = (await sql<{ ficha: { ticker: string; nome: string; sector?: string; moeda?: string } }[]>`SELECT ficha FROM radar_empresas ORDER BY ticker`.catch(() => []))
      .map((r) => ({ ticker: r.ficha.ticker, nome: r.ficha.nome, sector: r.ficha.sector, moeda: r.ficha.moeda }));
    const pend = (await lerPedidos().catch(() => [])).filter((p) => p.estado === 'pendente' || p.estado === 'lido' && !p.leitura)
      .map((p) => ({ ticker: p.ticker, yahoo: p.yahoo, nome: p.nome ?? null, motivo: p.motivo, numeros: p.numeros ?? null }));
    return json({ ...d, universo: uni.length ? { empresas: uni } : d.universo, resultados_pendentes: await pendentesRotina().catch(() => []), a_analisar_pendentes: pend });
  }
  if (req.method !== 'PUT') return erro('Método não suportado', 405);
  const texto = await req.text();
  if (texto.length > LIMITE_BYTES) return erro('Corpo demasiado grande', 413);
  let corpo: Record<string, unknown>;
  try { corpo = JSON.parse(texto); } catch (_) { return erro('JSON inválido', 400); }
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return erro('Esperado um objecto', 400);
  const gravadas: string[] = [];
  for (const k of CHAVES_ROTINA) {
    const v = corpo[k];
    if (v === undefined) continue;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return erro(`"${k}" tem de ser um objecto`, 400);
    if (k === 'empresas' && typeof (v as { empresas?: unknown }).empresas !== 'object') return erro('"empresas.empresas" em falta', 400);
    if (k === 'gestores' && !Array.isArray((v as { gestores?: unknown }).gestores)) return erro('"gestores.gestores" tem de ser uma lista', 400);
    if (k === 'fontes' && !Array.isArray((v as { gestores?: unknown }).gestores)) return erro('"fontes.gestores" tem de ser uma lista', 400);
    if (k === 'resultados') { const m = validarResultados(v); if (m) return erro(m, 400); }
    if (k === 'semanal' && typeof (v as { resumo?: unknown }).resumo !== 'string') return erro('"semanal.resumo" tem de ser texto', 400);
  }
  await garantirTabela();
  for (const k of CHAVES_ROTINA) {
    if (corpo[k] === undefined) continue;
    if (k === 'resultados') corpo[k] = juntarResultados((await ler(['resultados'])).resultados, corpo[k]);
    await sql`INSERT INTO contexto_dados (chave, dados, actualizado_em) VALUES (${k}, ${JSON.stringify(semSec(corpo[k]))}::text::jsonb, now())
      ON CONFLICT (chave) DO UPDATE SET dados = EXCLUDED.dados, actualizado_em = now()`;
    gravadas.push(k);
  }
  const aa = corpo.a_analisar as { leituras?: Record<string, unknown> } | undefined;
  if (aa && typeof aa === 'object' && aa.leituras && typeof aa.leituras === 'object') {
    const f = await juntarLeituras(aa.leituras as Record<string, Record<string, unknown>>);
    if (f.length) gravadas.push('a_analisar:' + f.join(','));
  }
  if (!gravadas.length) return erro('Nada para gravar: envia empresas, gestores, fontes, resultados, semanal ou a_analisar', 400);
  return json({ ok: true, gravadas });
}

// resultados = {empresas: {TICKER: [{trimestre_fim, data_divulgacao, guidance, segmentos, indicadores, riscos, swot, conclusao, impacto_tese, fontes}]}}
// deno-lint-ignore no-explicit-any
export function validarResultados(v: any): string | null {
  if (!v.empresas || typeof v.empresas !== 'object' || Array.isArray(v.empresas)) return '"resultados.empresas" tem de ser um objecto';
  for (const [t, lista] of Object.entries(v.empresas)) {
    if (!Array.isArray(lista)) return `"resultados.empresas.${t}" tem de ser uma lista`;
    // deno-lint-ignore no-explicit-any
    for (const r of lista as any[]) {
      if (!r || typeof r.trimestre_fim !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.trimestre_fim)) return `${t}: trimestre_fim (AAAA-MM-DD) em falta`;
      if (r.guidance && !GUIDANCE.includes(r.guidance.estado)) return `${t}: guidance.estado tem de ser ${GUIDANCE.join(', ')}`;
      for (const i of r.indicadores ?? []) if (!AVALIACAO.includes(i?.avaliacao)) return `${t}: indicadores[].avaliacao tem de ser ${AVALIACAO.join(', ')}`;
    }
  }
  return null;
}

// Junta por empresa e trimestre: o mesmo trimestre e substituido, os outros ficam (ultimos 8).
// deno-lint-ignore no-explicit-any
export function juntarResultados(antes: any, novo: any): unknown {
  const emp: Record<string, unknown[]> = { ...((antes && antes.empresas) || {}) };
  // deno-lint-ignore no-explicit-any
  for (const [t, lista] of Object.entries(novo.empresas) as [string, any[]][]) {
    // deno-lint-ignore no-explicit-any
    const m = new Map(((emp[t] ?? []) as any[]).map((r) => [r.trimestre_fim, r]));
    for (const r of lista) m.set(r.trimestre_fim, r);
    // deno-lint-ignore no-explicit-any
    emp[t] = [...m.values()].sort((a: any, b: any) => a.trimestre_fim < b.trimestre_fim ? 1 : -1).slice(0, 8);
  }
  return { ...novo, empresas: emp };
}
