// Bens próprios (imóveis, veículos, poupanças, dívidas) — itens permanentes
// que a app não conhece e que somam ao património líquido.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { eurToCentimos, centimosToEur } from '../../_shared/money.ts';

interface BemRow { id: number; nome: string; grupo: string; categoria: string; valor_centimos: number; data_inicio: string | null }

const CATEGORIAS = ['imovel', 'veiculo', 'poupanca', 'credito_habitacao', 'emprestimo', 'divida', 'outro'];
const CATEGORIAS_PASSIVO = new Set(['credito_habitacao', 'emprestimo', 'divida']);

function dict(b: BemRow) {
  return { id: b.id, nome: b.nome, grupo: b.grupo, categoria: b.categoria, valor: centimosToEur(b.valor_centimos), valor_centimos: b.valor_centimos, data_inicio: b.data_inicio };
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
  const bens = await sql<BemRow[]>`SELECT id, nome, grupo, categoria, valor_centimos, to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio FROM bens ORDER BY grupo, valor_centimos DESC`;
  const ativos = bens.filter((b) => b.grupo === 'ativo').reduce((s, b) => s + b.valor_centimos, 0);
  const passivos = bens.filter((b) => b.grupo === 'passivo').reduce((s, b) => s + b.valor_centimos, 0);
  return json({
    bens: bens.map(dict),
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
  const [b] = await sql<BemRow[]>`
    INSERT INTO bens (nome, grupo, categoria, valor_centimos, data_inicio, atualizado_em)
    VALUES (${nome}, ${grupo}, ${categoria}, ${vc}, ${di}, NOW())
    RETURNING id, nome, grupo, categoria, valor_centimos, to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio`;
  return json(dict(b), 201);
}

export async function editarBem(id: number, body: Record<string, unknown>): Promise<Response> {
  const [b] = await sql<BemRow[]>`SELECT id, nome, grupo, categoria, valor_centimos, to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio FROM bens WHERE id = ${id}`;
  if (!b) return erro('Bem não encontrado.', 404);
  const nome = 'nome' in body ? String(body.nome).trim() : b.nome;
  const categoria = 'categoria' in body ? String(body.categoria) : b.categoria;
  if (!CATEGORIAS.includes(categoria)) return erro('Categoria inválida.');
  const grupo = 'grupo' in body || 'categoria' in body ? grupoDe(categoria, body.grupo) : b.grupo;
  const vc = 'valor' in body ? eurToCentimos(Number(body.valor)) : b.valor_centimos;
  const di = 'data_inicio' in body ? dataInicio(body.data_inicio) : b.data_inicio;
  const [upd] = await sql<BemRow[]>`
    UPDATE bens SET nome = ${nome}, grupo = ${grupo}, categoria = ${categoria}, valor_centimos = ${vc}, data_inicio = ${di}, atualizado_em = NOW()
    WHERE id = ${id} RETURNING id, nome, grupo, categoria, valor_centimos, to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio`;
  return json(dict(upd));
}

export async function apagarBem(id: number): Promise<Response> {
  const res = await sql`DELETE FROM bens WHERE id = ${id}`;
  if (res.count === 0) return erro('Bem não encontrado.', 404);
  return json({ ok: true });
}
