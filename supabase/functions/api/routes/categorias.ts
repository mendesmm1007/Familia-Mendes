// Endpoints de Categorias — porto de app/routes/api.py (listar/criar/editar/apagar).
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';

interface CatRow {
  id: number;
  nome: string;
  tipo: string;
  cor: string;
  icone: string;
  sistema: boolean;
  fixa: boolean;
  camada_maslow: number;
  peso_hedonico: number;
}

function toDict(c: CatRow) {
  return {
    id: c.id,
    nome: c.nome,
    tipo: c.tipo,
    cor: c.cor,
    icone: c.icone,
    sistema: Boolean(c.sistema),
    fixa: Boolean(c.fixa),
    camada_maslow: c.camada_maslow,
    peso_hedonico: c.peso_hedonico,
  };
}

export async function listar(): Promise<Response> {
  const cats = await sql<CatRow[]>`
    SELECT * FROM categorias ORDER BY tipo, nome
  `;
  return json(cats.map(toDict));
}

export async function criar(body: Record<string, unknown>): Promise<Response> {
  if (!body.nome || !body.tipo) return erro('nome e tipo obrigatorios');
  const [cat] = await sql<CatRow[]>`
    INSERT INTO categorias (nome, tipo, cor, icone, sistema, fixa, camada_maslow, peso_hedonico)
    VALUES (${body.nome as string}, ${body.tipo as string},
            ${(body.cor as string) ?? '#6366f1'}, ${(body.icone as string) ?? '📦'},
            false, false, 3, 0.5)
    RETURNING *
  `;
  return json(toDict(cat), 201);
}

export async function editar(
  id: number,
  body: Record<string, unknown>,
): Promise<Response> {
  const [cat] = await sql<CatRow[]>`SELECT * FROM categorias WHERE id = ${id}`;
  if (!cat) return erro('Categoria nao encontrada', 404);
  if (cat.sistema && body.nome && body.nome !== cat.nome) {
    return erro('Categoria de sistema não pode ser renomeada.');
  }
  const [upd] = await sql<CatRow[]>`
    UPDATE categorias SET
      nome = ${(body.nome as string) ?? cat.nome},
      cor = ${(body.cor as string) ?? cat.cor},
      icone = ${(body.icone as string) ?? cat.icone}
    WHERE id = ${id}
    RETURNING *
  `;
  return json(toDict(upd));
}

export async function apagar(id: number): Promise<Response> {
  const [cat] = await sql<CatRow[]>`SELECT * FROM categorias WHERE id = ${id}`;
  if (!cat) return erro('Categoria nao encontrada', 404);
  if (cat.sistema) return erro('Categoria de sistema não pode ser apagada.');
  const [{ count }] = await sql<{ count: number }[]>`
    SELECT COUNT(*)::int AS count FROM transacoes WHERE categoria_id = ${id}
  `;
  if (count > 0) return erro('Categoria tem transações associadas.');
  // Regras de categorização e orçamentos são metadados da categoria — apagam-se com ela.
  await sql`DELETE FROM regras_categoria WHERE categoria_id = ${id}`;
  await sql`DELETE FROM orcamentos_categoria WHERE categoria_id = ${id}`;
  await sql`DELETE FROM categorias WHERE id = ${id}`;
  return json({ ok: true });
}
