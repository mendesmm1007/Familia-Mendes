// Módulo Casa: inventário, receitas, plano de refeições e lista de compras.
// Porto de app/routes/api.py (endpoints /casa/*) + app/services/casa.py.
import { sql } from '../../_shared/db.ts';
import { json, erro, boundsMes } from '../../_shared/http.ts';

interface ItemInventarioRow {
  id: number; local: string; categoria: string; artigo: string;
  quantidade: number; unidade: string; estado: string; notas: string | null;
  atualizado_em: string;
}

function dictInventario(i: ItemInventarioRow) {
  return {
    id: i.id, local: i.local, categoria: i.categoria, artigo: i.artigo,
    quantidade: i.quantidade, unidade: i.unidade, estado: i.estado, notas: i.notas,
    atualizado_em: i.atualizado_em,
  };
}

// ── Inventário ──────────────────────────────────────

export async function inventarioListar(): Promise<Response> {
  const itens = await sql<ItemInventarioRow[]>`
    SELECT * FROM itens_inventario ORDER BY local, categoria, artigo`;
  return json(itens.map(dictInventario));
}

export async function inventarioCriar(body: Record<string, unknown>): Promise<Response> {
  const artigo = (body.artigo as string ?? '').trim();
  const local = (body.local as string ?? '').trim();
  if (!artigo || !local) return erro('Artigo e local são obrigatórios.');
  const categoria = (body.categoria as string) ?? 'Outros';
  const quantidade = Number(body.quantidade ?? 0);
  const unidade = (body.unidade as string) ?? 'un.';
  const estado = (body.estado as string) ?? 'OK';
  const notas = (body.notas as string | null) ?? null;
  const [item] = await sql<ItemInventarioRow[]>`
    INSERT INTO itens_inventario (local, categoria, artigo, quantidade, unidade, estado, notas, atualizado_em)
    VALUES (${local}, ${categoria}, ${artigo}, ${quantidade}, ${unidade}, ${estado}, ${notas}, NOW())
    RETURNING *`;
  return json(dictInventario(item));
}

export async function inventarioEditar(id: number, body: Record<string, unknown>): Promise<Response> {
  const [existente] = await sql<ItemInventarioRow[]>`SELECT * FROM itens_inventario WHERE id = ${id}`;
  if (!existente) return erro('Artigo não encontrado.', 404);
  const local = (body.local as string) ?? existente.local;
  const categoria = (body.categoria as string) ?? existente.categoria;
  const artigo = (body.artigo as string) ?? existente.artigo;
  const unidade = (body.unidade as string) ?? existente.unidade;
  const estado = (body.estado as string) ?? existente.estado;
  const notas = body.notas !== undefined ? (body.notas as string | null) : existente.notas;
  const quantidade = body.quantidade !== undefined ? Number(body.quantidade) : existente.quantidade;
  const [item] = await sql<ItemInventarioRow[]>`
    UPDATE itens_inventario SET local=${local}, categoria=${categoria}, artigo=${artigo},
      quantidade=${quantidade}, unidade=${unidade}, estado=${estado}, notas=${notas}, atualizado_em=NOW()
    WHERE id = ${id} RETURNING *`;
  return json(dictInventario(item));
}

export async function inventarioApagar(id: number): Promise<Response> {
  await sql`DELETE FROM itens_inventario WHERE id = ${id}`;
  return json({ ok: true });
}

// ── Receitas ─────────────────────────────────────────

interface ReceitaRow { id: number; nome: string; porcoes_base: number; notas: string | null }
interface IngredienteRow { id: number; receita_id: number; nome: string; quantidade: number; unidade: string }

async function dictReceita(r: ReceitaRow) {
  const ingredientes = await sql<IngredienteRow[]>`
    SELECT * FROM receita_ingredientes WHERE receita_id = ${r.id} ORDER BY id`;
  return {
    id: r.id, nome: r.nome, porcoes_base: r.porcoes_base, notas: r.notas,
    ingredientes: ingredientes.map((i) => ({ id: i.id, nome: i.nome, quantidade: i.quantidade, unidade: i.unidade })),
  };
}

export async function receitasListar(): Promise<Response> {
  const receitas = await sql<ReceitaRow[]>`SELECT * FROM receitas ORDER BY nome`;
  return json(await Promise.all(receitas.map(dictReceita)));
}

interface IngredienteInput { nome?: string; quantidade?: number; unidade?: string }

export async function receitasCriar(body: Record<string, unknown>): Promise<Response> {
  const nome = (body.nome as string ?? '').trim();
  if (!nome) return erro('Nome da receita é obrigatório.');
  const porcoesBase = Number(body.porcoes_base ?? 2);
  const notas = (body.notas as string | null) ?? null;
  const [receita] = await sql<ReceitaRow[]>`
    INSERT INTO receitas (nome, porcoes_base, notas, criado_em) VALUES (${nome}, ${porcoesBase}, ${notas}, NOW())
    RETURNING *`;
  const ingredientes = (body.ingredientes as IngredienteInput[] | undefined) ?? [];
  for (const ing of ingredientes) {
    if (!ing.nome) continue;
    await sql`INSERT INTO receita_ingredientes (receita_id, nome, quantidade, unidade)
      VALUES (${receita.id}, ${ing.nome}, ${Number(ing.quantidade ?? 0)}, ${ing.unidade ?? 'un.'})`;
  }
  return json(await dictReceita(receita));
}

export async function receitasEditar(id: number, body: Record<string, unknown>): Promise<Response> {
  const [existente] = await sql<ReceitaRow[]>`SELECT * FROM receitas WHERE id = ${id}`;
  if (!existente) return erro('Receita não encontrada.', 404);
  const nome = (body.nome as string) ?? existente.nome;
  const porcoesBase = body.porcoes_base !== undefined ? Number(body.porcoes_base) : existente.porcoes_base;
  const notas = body.notas !== undefined ? (body.notas as string | null) : existente.notas;
  const [receita] = await sql<ReceitaRow[]>`
    UPDATE receitas SET nome=${nome}, porcoes_base=${porcoesBase}, notas=${notas} WHERE id = ${id} RETURNING *`;
  if (body.ingredientes !== undefined) {
    await sql`DELETE FROM receita_ingredientes WHERE receita_id = ${id}`;
    for (const ing of body.ingredientes as IngredienteInput[]) {
      if (!ing.nome) continue;
      await sql`INSERT INTO receita_ingredientes (receita_id, nome, quantidade, unidade)
        VALUES (${id}, ${ing.nome}, ${Number(ing.quantidade ?? 0)}, ${ing.unidade ?? 'un.'})`;
    }
  }
  return json(await dictReceita(receita));
}

export async function receitasApagar(id: number): Promise<Response> {
  await sql`DELETE FROM receita_ingredientes WHERE receita_id = ${id}`;
  await sql`DELETE FROM refeicoes_planeadas WHERE receita_id = ${id}`;
  await sql`DELETE FROM receitas WHERE id = ${id}`;
  return json({ ok: true });
}

// ── Plano de refeições ───────────────────────────────

interface RefeicaoRow {
  id: number; data: string; tipo: string; receita_id: number | null;
  nome_livre: string | null; porcoes: number; receita_nome: string | null;
}

function dictRefeicao(r: RefeicaoRow) {
  return {
    id: r.id, data: r.data, tipo: r.tipo, receita_id: r.receita_id,
    receita_nome: r.receita_nome, nome_livre: r.nome_livre, porcoes: r.porcoes,
  };
}

export async function refeicoesListar(url: URL): Promise<Response> {
  const mes = url.searchParams.get('mes');
  let refeicoes: RefeicaoRow[];
  if (mes) {
    const [ano, mm] = mes.split('-').map(Number);
    const [inicio, fim] = boundsMes(ano, mm);
    refeicoes = await sql<RefeicaoRow[]>`
      SELECT rp.*, r.nome AS receita_nome FROM refeicoes_planeadas rp
      LEFT JOIN receitas r ON r.id = rp.receita_id
      WHERE rp.data >= ${inicio} AND rp.data < ${fim}
      ORDER BY rp.data, rp.tipo`;
  } else {
    refeicoes = await sql<RefeicaoRow[]>`
      SELECT rp.*, r.nome AS receita_nome FROM refeicoes_planeadas rp
      LEFT JOIN receitas r ON r.id = rp.receita_id
      ORDER BY rp.data, rp.tipo`;
  }
  return json(refeicoes.map(dictRefeicao));
}

export async function refeicoesCriar(body: Record<string, unknown>): Promise<Response> {
  const data = body.data as string;
  const tipo = body.tipo as string;
  if (!data || !tipo) return erro('Data e tipo são obrigatórios.');
  const receitaId = body.receita_id ? Number(body.receita_id) : null;
  const nomeLivre = (body.nome_livre as string | null) ?? null;
  const porcoes = Number(body.porcoes ?? 2);
  const [refeicao] = await sql<Omit<RefeicaoRow, 'receita_nome'>[]>`
    INSERT INTO refeicoes_planeadas (data, tipo, receita_id, nome_livre, porcoes)
    VALUES (${data}, ${tipo}, ${receitaId}, ${nomeLivre}, ${porcoes}) RETURNING *`;
  const receitaNome = receitaId ? (await sql<{ nome: string }[]>`SELECT nome FROM receitas WHERE id = ${receitaId}`)[0]?.nome ?? null : null;
  return json(dictRefeicao({ ...refeicao, receita_nome: receitaNome }));
}

export async function refeicoesEditar(id: number, body: Record<string, unknown>): Promise<Response> {
  const [existente] = await sql<Omit<RefeicaoRow, 'receita_nome'>[]>`SELECT * FROM refeicoes_planeadas WHERE id = ${id}`;
  if (!existente) return erro('Refeição não encontrada.', 404);
  const data = (body.data as string) ?? existente.data;
  const tipo = (body.tipo as string) ?? existente.tipo;
  const receitaId = body.receita_id !== undefined ? (body.receita_id ? Number(body.receita_id) : null) : existente.receita_id;
  const nomeLivre = body.nome_livre !== undefined ? (body.nome_livre as string | null) : existente.nome_livre;
  const porcoes = body.porcoes !== undefined ? Number(body.porcoes) : existente.porcoes;
  const [refeicao] = await sql<Omit<RefeicaoRow, 'receita_nome'>[]>`
    UPDATE refeicoes_planeadas SET data=${data}, tipo=${tipo}, receita_id=${receitaId},
      nome_livre=${nomeLivre}, porcoes=${porcoes} WHERE id = ${id} RETURNING *`;
  const receitaNome = receitaId ? (await sql<{ nome: string }[]>`SELECT nome FROM receitas WHERE id = ${receitaId}`)[0]?.nome ?? null : null;
  return json(dictRefeicao({ ...refeicao, receita_nome: receitaNome }));
}

export async function refeicoesApagar(id: number): Promise<Response> {
  await sql`DELETE FROM refeicoes_planeadas WHERE id = ${id}`;
  return json({ ok: true });
}

// ── Lista de compras ─────────────────────────────────

interface ItemCompraRow {
  id: number; nome: string; categoria: string | null; quantidade: number;
  unidade: string | null; origem: string; comprado: boolean; comprado_em: string | null;
}

function dictCompra(i: ItemCompraRow) {
  return {
    id: i.id, nome: i.nome, categoria: i.categoria, quantidade: i.quantidade,
    unidade: i.unidade, origem: i.origem, comprado: Boolean(i.comprado), comprado_em: i.comprado_em,
  };
}

function chave(nome: string, unidade: string | null): string {
  return nome.trim().toLowerCase() + '|' + (unidade ?? '').trim().toLowerCase();
}

export async function comprasListar(): Promise<Response> {
  const itens = await sql<ItemCompraRow[]>`
    SELECT * FROM itens_lista_compras ORDER BY comprado ASC, categoria ASC NULLS LAST, nome ASC`;
  return json(itens.map(dictCompra));
}

export async function comprasCriar(body: Record<string, unknown>): Promise<Response> {
  const nome = (body.nome as string ?? '').trim();
  if (!nome) return erro('Nome é obrigatório.');
  const categoria = (body.categoria as string | null) ?? null;
  const quantidade = Number(body.quantidade ?? 1);
  const unidade = (body.unidade as string | null) ?? null;
  const [item] = await sql<ItemCompraRow[]>`
    INSERT INTO itens_lista_compras (nome, categoria, quantidade, unidade, origem, comprado, criado_em)
    VALUES (${nome}, ${categoria}, ${quantidade}, ${unidade}, 'manual', FALSE, NOW()) RETURNING *`;
  return json(dictCompra(item));
}

export async function comprasEditar(id: number, body: Record<string, unknown>): Promise<Response> {
  let [item] = await sql<ItemCompraRow[]>`SELECT * FROM itens_lista_compras WHERE id = ${id}`;
  if (!item) return erro('Item não encontrado.', 404);

  if (body.comprado !== undefined) {
    const comprado = Boolean(body.comprado);
    if (comprado !== item.comprado) {
      const sinal = comprado ? 1 : -1;
      const [inv] = await sql<ItemInventarioRow[]>`
        SELECT * FROM itens_inventario WHERE lower(artigo) = ${item.nome.trim().toLowerCase()}
          AND lower(unidade) = ${(item.unidade ?? '').trim().toLowerCase()}`;
      if (inv) {
        const novaQtd = Math.max(0, inv.quantidade + sinal * item.quantidade);
        await sql`UPDATE itens_inventario SET quantidade = ${novaQtd}, atualizado_em = NOW() WHERE id = ${inv.id}`;
      } else if (sinal > 0) {
        await sql`INSERT INTO itens_inventario (local, categoria, artigo, quantidade, unidade, estado, atualizado_em)
          VALUES ('Despensa', ${item.categoria ?? 'Outros'}, ${item.nome}, ${item.quantidade}, ${item.unidade ?? 'un.'}, 'OK', NOW())`;
      }
      await sql`UPDATE itens_lista_compras SET comprado = ${comprado}, comprado_em = ${comprado ? new Date().toISOString() : null} WHERE id = ${id}`;
    }
  }

  const nome = (body.nome as string) ?? item.nome;
  const categoria = body.categoria !== undefined ? (body.categoria as string | null) : item.categoria;
  const unidade = body.unidade !== undefined ? (body.unidade as string | null) : item.unidade;
  const quantidade = body.quantidade !== undefined ? Number(body.quantidade) : item.quantidade;
  [item] = await sql<ItemCompraRow[]>`
    UPDATE itens_lista_compras SET nome=${nome}, categoria=${categoria}, unidade=${unidade}, quantidade=${quantidade}
    WHERE id = ${id} RETURNING *`;
  return json(dictCompra(item));
}

export async function comprasApagar(id: number): Promise<Response> {
  await sql`DELETE FROM itens_lista_compras WHERE id = ${id}`;
  return json({ ok: true });
}

export async function comprasLimparComprados(): Promise<Response> {
  const resultado = await sql`DELETE FROM itens_lista_compras WHERE comprado = TRUE`;
  return json({ ok: true, apagados: resultado.count });
}

export async function comprasRecalcular(url: URL): Promise<Response> {
  const mesParam = url.searchParams.get('mes');
  const hoje = new Date();
  const [ano, mm] = mesParam ? mesParam.split('-').map(Number) : [hoje.getFullYear(), hoje.getMonth() + 1];
  const [inicio, fim] = boundsMes(ano, mm);

  const refeicoes = await sql<{ receita_id: number; porcoes: number }[]>`
    SELECT receita_id, porcoes FROM refeicoes_planeadas
    WHERE data >= ${inicio} AND data < ${fim} AND receita_id IS NOT NULL`;

  const necessario = new Map<string, { nome: string; unidade: string; quantidade: number }>();
  for (const refeicao of refeicoes) {
    const [receita] = await sql<{ porcoes_base: number }[]>`SELECT porcoes_base FROM receitas WHERE id = ${refeicao.receita_id}`;
    if (!receita || !receita.porcoes_base) continue;
    const fator = (refeicao.porcoes || receita.porcoes_base) / receita.porcoes_base;
    const ingredientes = await sql<IngredienteRow[]>`SELECT * FROM receita_ingredientes WHERE receita_id = ${refeicao.receita_id}`;
    for (const ing of ingredientes) {
      const k = chave(ing.nome, ing.unidade);
      const entrada = necessario.get(k) ?? { nome: ing.nome, unidade: ing.unidade, quantidade: 0 };
      entrada.quantidade += ing.quantidade * fator;
      necessario.set(k, entrada);
    }
  }

  const inventario = await sql<ItemInventarioRow[]>`SELECT artigo, unidade, quantidade FROM itens_inventario`;
  const emStock = new Map<string, number>();
  for (const item of inventario) {
    const k = chave(item.artigo, item.unidade);
    emStock.set(k, (emStock.get(k) ?? 0) + item.quantidade);
  }

  const aComprar = new Map<string, { nome: string; unidade: string; quantidade: number }>();
  for (const [k, dados] of necessario) {
    const falta = dados.quantidade - (emStock.get(k) ?? 0);
    if (falta > 0.001) aComprar.set(k, { nome: dados.nome, unidade: dados.unidade, quantidade: Math.round(falta * 1000) / 1000 });
  }

  const existentes = await sql<ItemCompraRow[]>`SELECT * FROM itens_lista_compras WHERE origem = 'auto' AND comprado = FALSE`;
  const porChaveExistente = new Map(existentes.map((i) => [chave(i.nome, i.unidade), i]));

  for (const [k, item] of porChaveExistente) {
    if (!aComprar.has(k)) await sql`DELETE FROM itens_lista_compras WHERE id = ${item.id}`;
  }
  for (const [k, dados] of aComprar) {
    const existente = porChaveExistente.get(k);
    if (existente) {
      await sql`UPDATE itens_lista_compras SET quantidade = ${dados.quantidade} WHERE id = ${existente.id}`;
    } else {
      await sql`INSERT INTO itens_lista_compras (nome, unidade, quantidade, origem, comprado, criado_em)
        VALUES (${dados.nome}, ${dados.unidade}, ${dados.quantidade}, 'auto', FALSE, NOW())`;
    }
  }

  const itens = await sql<ItemCompraRow[]>`
    SELECT * FROM itens_lista_compras ORDER BY comprado ASC, categoria ASC NULLS LAST, nome ASC`;
  return json(itens.map(dictCompra));
}
