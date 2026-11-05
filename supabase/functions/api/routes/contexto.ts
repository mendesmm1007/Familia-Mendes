// Contexto semanal das empresas (gestores mundiais, geopolitica, eventos). Escrito pela rotina do
// Claude Code na nuvem (docs/contexto/ROTINA.md) atraves de /_rotina/contexto com um token proprio;
// a app le em /investimentos/contexto. A rotina nao tem acesso ao repositorio nem a BD.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';

const CHAVES_ROTINA = ['empresas', 'gestores', 'fontes'] as const;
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
  if (req.method === 'GET') return json(await ler(['rotina', 'universo', 'fontes', 'empresas', 'gestores']));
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
  }
  await garantirTabela();
  for (const k of CHAVES_ROTINA) {
    if (corpo[k] === undefined) continue;
    await sql`INSERT INTO contexto_dados (chave, dados, actualizado_em) VALUES (${k}, ${JSON.stringify(semSec(corpo[k]))}::text::jsonb, now())
      ON CONFLICT (chave) DO UPDATE SET dados = EXCLUDED.dados, actualizado_em = now()`;
    gravadas.push(k);
  }
  if (!gravadas.length) return erro('Nada para gravar: envia empresas, gestores ou fontes', 400);
  return json({ ok: true, gravadas });
}
