// Contas divididas: ligar o que as pessoas devolvem a despesa original. As linhas do banco nunca
// mudam; a vista transacoes_liquidas da a parte da familia (scripts/migrar_devolucoes.py).
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { emit } from '../../_shared/event_store.ts';
import { type Linha, livre, pontuar, valorALigar } from '../../_shared/devolucoes.ts';

// Movimentos entre contas proprias, pagamentos de cartao e operacoes de capital nao se dividem.
const FORA = ['Transferências Internas', 'Créditos', 'Operações de Capital', 'Empréstimos'];

interface LinhaBD extends Linha { conta: string; categoria: string | null }

async function ler(id: number): Promise<LinhaBD | null> {
  const [r] = await sql<LinhaBD[]>`
    SELECT t.id, to_char(t.data, 'YYYY-MM-DD') AS data, t.valor_banco AS valor, abs(t.valor_banco - t.valor)::int AS ligado,
           t.a_receber_centimos AS a_receber, t.descricao, t.conta, c.nome AS categoria
    FROM transacoes_liquidas t LEFT JOIN categorias c ON c.id = t.categoria_id WHERE t.id = ${id}`;
  return r ?? null;
}

const resumo = (l: LinhaBD) => ({ id: l.id, data: l.data, descricao: l.descricao, valor: l.valor, conta: l.conta, categoria: l.categoria, livre: livre(l), a_receber: l.a_receber });

// GET /transacoes/<id>/ligacoes?q=texto
export async function ligacoes(id: number, url: URL): Promise<Response> {
  const t = await ler(id);
  if (!t) return erro('Transação não encontrada', 404);
  const entrada = t.valor > 0;
  const ligadas = entrada
    ? await sql<Record<string, unknown>[]>`
        SELECT d.id AS ligacao_id, d.valor_centimos AS ligado, t.id, to_char(t.data, 'YYYY-MM-DD') AS data, t.descricao, t.valor, t.conta
        FROM devolucoes d JOIN transacoes t ON t.id = d.despesa_id WHERE d.devolucao_id = ${id} ORDER BY t.data, t.id`
    : await sql<Record<string, unknown>[]>`
        SELECT d.id AS ligacao_id, d.valor_centimos AS ligado, t.id, to_char(t.data, 'YYYY-MM-DD') AS data, t.descricao, t.valor, t.conta
        FROM devolucoes d JOIN transacoes t ON t.id = d.devolucao_id WHERE d.despesa_id = ${id} ORDER BY t.data, t.id`;
  let sugestoes: LinhaBD[] = [];
  if (livre(t) > 0 && !FORA.includes(t.categoria ?? '')) {
    const q = (url.searchParams.get('q') ?? '').trim();
    // A devolucao costuma vir depois da despesa, mas por vezes a pessoa paga antes.
    const antes = q ? 400 : entrada ? 60 : 10, depois = q ? 400 : entrada ? 10 : 60;
    const cand = await sql<LinhaBD[]>`
      SELECT t.id, to_char(t.data, 'YYYY-MM-DD') AS data, t.valor_banco AS valor, abs(t.valor_banco - t.valor)::int AS ligado,
             t.a_receber_centimos AS a_receber, t.descricao, t.conta, c.nome AS categoria
      FROM transacoes_liquidas t LEFT JOIN categorias c ON c.id = t.categoria_id
      WHERE t.data >= ${t.data}::date - ${antes}::int AND t.data <= ${t.data}::date + ${depois}::int
        AND sign(t.valor_banco) = ${entrada ? -1 : 1} AND t.valor <> 0 AND t.id <> ${id}
        AND (c.nome IS NULL OR NOT (c.nome = ANY(${FORA})))
        AND (${q} = '' OR t.descricao ILIKE ${'%' + q + '%'})`;
    const p = (c: LinhaBD) => entrada ? pontuar(t, c) : pontuar(c, t);
    sugestoes = cand.sort((a, b) => p(a) - p(b)).slice(0, q ? 25 : 8);
  }
  return json({ ...resumo(t), tipo: entrada ? 'devolucao' : 'despesa', divisivel: !FORA.includes(t.categoria ?? ''), ligadas, sugestoes: sugestoes.map(resumo) });
}

// POST /transacoes/<id>/ligacoes {com, valor?} (valor em euros; por omissao, o maximo possivel)
export async function ligar(id: number, body: Record<string, unknown>): Promise<Response> {
  const [a, b] = await Promise.all([ler(id), ler(Number(body.com))]);
  if (!a || !b) return erro('Transação não encontrada', 404);
  const [dev, desp] = a.valor > 0 ? [a, b] : [b, a];
  for (const l of [dev, desp]) if (FORA.includes(l.categoria ?? '')) return erro(`"${l.categoria}" não se pode ligar como devolução.`);
  const pedido = body.valor === undefined || body.valor === null || body.valor === '' ? null : Math.round(Number(body.valor) * 100);
  const v = valorALigar(dev, desp, pedido);
  if (typeof v === 'string') return erro(v);
  await sql`INSERT INTO devolucoes (devolucao_id, despesa_id, valor_centimos) VALUES (${dev.id}, ${desp.id}, ${v})
            ON CONFLICT (devolucao_id, despesa_id) DO UPDATE SET valor_centimos = devolucoes.valor_centimos + EXCLUDED.valor_centimos`;
  await emit('devolucao_ligada', { devolucao_id: dev.id, despesa_id: desp.id, valor_centimos: v, em: new Date().toISOString() }, 'manual', dev.data);
  return json({ ok: true, valor: v }, 201);
}

// DELETE /transacoes/<id>/ligacoes/<ligacao>
export async function desligar(id: number, ligacaoId: number): Promise<Response> {
  const [d] = await sql<{ devolucao_id: number; despesa_id: number; valor_centimos: number }[]>`
    DELETE FROM devolucoes WHERE id = ${ligacaoId} AND (devolucao_id = ${id} OR despesa_id = ${id})
    RETURNING devolucao_id, despesa_id, valor_centimos`;
  if (!d) return erro('Ligação não encontrada', 404);
  await emit('devolucao_desligada', { ...d, em: new Date().toISOString() }, 'manual');
  return json({ ok: true });
}

// PUT /transacoes/<id>/dividir {minha_parte} (euros; null deixa de esperar devolucoes)
export async function dividir(id: number, body: Record<string, unknown>): Promise<Response> {
  const t = await ler(id);
  if (!t) return erro('Transação não encontrada', 404);
  if (t.valor >= 0) return erro('Só se dividem despesas.');
  if (FORA.includes(t.categoria ?? '')) return erro(`"${t.categoria}" não se pode dividir.`);
  let aReceber: number | null = null;
  if (body.minha_parte !== null && body.minha_parte !== undefined && body.minha_parte !== '') {
    const parte = Math.round(Number(body.minha_parte) * 100);
    if (!Number.isFinite(parte) || parte < 0 || parte > -t.valor) return erro('A tua parte tem de estar entre 0 e o valor da despesa.');
    aReceber = -t.valor - parte || null;
  }
  await sql`UPDATE transacoes SET a_receber_centimos = ${aReceber} WHERE id = ${id}`;
  return json({ ok: true, a_receber: aReceber });
}

// GET /devolucoes/por-receber
export async function porReceber(): Promise<Response> {
  const rows = await sql<{ id: number; data: string; descricao: string; valor: number; recebido: number; falta: number }[]>`
    SELECT id, to_char(data, 'YYYY-MM-DD') AS data, descricao, valor_banco AS valor, (valor - valor_banco)::int AS recebido,
           (a_receber_centimos - (valor - valor_banco))::int AS falta
    FROM transacoes_liquidas WHERE a_receber_centimos > valor - valor_banco ORDER BY data, id`;
  return json({ total: rows.reduce((s, r) => s + r.falta, 0), despesas: rows });
}
