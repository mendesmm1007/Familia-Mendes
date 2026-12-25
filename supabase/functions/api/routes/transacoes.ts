// Transacções — porto de app/routes/api.py (listar/exportar/criar/obter/editar/apagar).
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { mesFinanceiroBounds } from '../../_shared/periodo.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { emit } from '../../_shared/event_store.ts';
import { carregarCatIds, isEntradaReal, isSaidaReal } from '../../_shared/regras.ts';
import { cartaoDoPagamento, processarPagamentosCartoes } from './pairing.ts';
import { recalcularSaldoBankinterCC } from './importacao.ts';

// valor = o do extracto; valor_liquido = a parte da familia, sem o que foi devolvido (devolucoes.ts).

interface TFull {
  id: number; data: Date; descricao: string; valor: number; valor_liquido: number; a_receber_centimos: number | null;
  categoria_id: number | null; conta: string; notas: string | null;
  importada: boolean; tipo: string; factura_cartao_id: number | null; extraordinaria?: boolean;
  transferencia_par_id: number | null; estado_transferencia: string | null;
  cat_nome: string | null; cat_cor: string | null; cat_icone: string | null;
}

function toDict(t: TFull) {
  return {
    id: t.id, data: new Date(t.data).toISOString().slice(0, 10), descricao: t.descricao,
    valor: t.valor, valor_liquido: t.valor_liquido, a_receber: t.a_receber_centimos ?? null, categoria_id: t.categoria_id,
    categoria_nome: t.cat_nome ?? null, categoria_cor: t.cat_cor ?? null, categoria_icone: t.cat_icone ?? null,
    conta: t.conta, notas: t.notas, importada: t.importada, tipo: t.tipo,
    factura_cartao_id: t.factura_cartao_id,
    transferencia_par_id: t.transferencia_par_id,
    estado_transferencia: t.estado_transferencia,
    extraordinaria: Boolean(t.extraordinaria),
  };
}

async function fetchBase(mes: string | null): Promise<TFull[]> {
  if (mes) {
    const p = mes.split('-').map(Number);
    if (p.length === 2 && !isNaN(p[0]) && !isNaN(p[1])) {
      const [ini, fim] = mesFinanceiroBounds(mes);
      return await sql<TFull[]>`
        SELECT t.*, t.valor_banco AS valor, t.valor AS valor_liquido, c.nome AS cat_nome, c.cor AS cat_cor, c.icone AS cat_icone
        FROM transacoes_liquidas t LEFT JOIN categorias c ON c.id = t.categoria_id
        WHERE t.data >= ${ini} AND t.data < ${fim}`;
    }
  }
  return await sql<TFull[]>`
    SELECT t.*, t.valor_banco AS valor, t.valor AS valor_liquido, c.nome AS cat_nome, c.cor AS cat_cor, c.icone AS cat_icone
    FROM transacoes_liquidas t LEFT JOIN categorias c ON c.id = t.categoria_id`;
}

export async function listar(url: URL): Promise<Response> {
  const p = url.searchParams;
  let rows = await fetchBase(p.get('mes'));

  const categoria = p.get('categoria');
  if (categoria === 'sem') rows = rows.filter((t) => t.categoria_id == null);
  else if (categoria && !isNaN(parseInt(categoria))) rows = rows.filter((t) => t.categoria_id === parseInt(categoria));
  const cats = (p.get('categorias') ?? '').split(',').map(Number).filter((n) => n > 0);
  if (cats.length) rows = rows.filter((t) => t.categoria_id != null && cats.includes(t.categoria_id));
  const q = p.get('q');
  if (q) { const ql = q.toLowerCase(); rows = rows.filter((t) => (t.descricao ?? '').toLowerCase().includes(ql)); }
  // filtros da pesquisa em linguagem natural: aplicados a todos os movimentos, antes da paginacao
  const desde = p.get('desde'), ate = p.get('ate');
  const dataDe = (t: TFull) => String(t.data instanceof Date ? t.data.toISOString() : t.data).slice(0, 10);
  if (desde) rows = rows.filter((t) => dataDe(t) >= desde);
  if (ate) rows = rows.filter((t) => dataDe(t) <= ate);
  const vmin = parseFloat(p.get('valor_min') ?? ''), vmax = parseFloat(p.get('valor_max') ?? '');
  if (Number.isFinite(vmin)) rows = rows.filter((t) => Math.abs(Number(t.valor)) >= Math.round(vmin * 100));
  if (Number.isFinite(vmax)) rows = rows.filter((t) => Math.abs(Number(t.valor)) <= Math.round(vmax * 100));
  const conta = p.get('conta');
  if (conta) rows = rows.filter((t) => t.conta === conta);
  // Entradas/saidas reais: sem transferencias entre contas proprias nem pagamentos de cartao.
  const ids = await carregarCatIds();
  const tipo = p.get('tipo');
  const liq = (t: TFull) => ({ ...t, valor: t.valor_liquido });
  if (tipo === 'entrada') rows = rows.filter((t) => isEntradaReal(liq(t), ids));
  else if (tipo === 'saida') rows = rows.filter((t) => isSaidaReal(t, ids));

  const totalEntradas = rows.map(liq).filter((t) => isEntradaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
  const totalSaidas = rows.map(liq).filter((t) => isSaidaReal(t, ids)).reduce((s, t) => s + t.valor, 0);

  rows.sort((a, b) => {
    const da = new Date(a.data).getTime(), db = new Date(b.data).getTime();
    return db !== da ? db - da : b.id - a.id;
  });

  const page = parseInt(p.get('page') ?? '1');
  const perPage = parseInt(p.get('per_page') ?? '25');
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const slice = rows.slice((page - 1) * perPage, page * perPage);

  return json({
    transacoes: slice.map(toDict),
    total, pages, page,
    total_entradas: totalEntradas, total_saidas: totalSaidas,
  });
}

export async function exportar(url: URL): Promise<Response> {
  const mes = url.searchParams.get('mes');
  let rows = await fetchBase(mes);
  rows.sort((a, b) => new Date(b.data).getTime() - new Date(a.data).getTime());
  const linhas = [['Data', 'Descrição', 'Categoria', 'Conta', 'Valor (€)', 'A tua parte (€)'].join(';')];
  for (const t of rows) {
    const d = new Date(t.data);
    const dataFmt = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
    const eur = (v: number) => (v / 100).toFixed(2).replace('.', ',');
    linhas.push([dataFmt, t.descricao, t.cat_nome ?? '', t.conta, eur(t.valor), eur(t.valor_liquido)].join(';'));
  }
  return new Response(linhas.join('\r\n'), {
    headers: {
      ...corsHeaders,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename=transacoes_${mes ?? 'todas'}.csv`,
    },
  });
}

async function fetchOne(id: number): Promise<TFull | null> {
  const rows = await sql<TFull[]>`
    SELECT t.*, t.valor_banco AS valor, t.valor AS valor_liquido, c.nome AS cat_nome, c.cor AS cat_cor, c.icone AS cat_icone
    FROM transacoes_liquidas t LEFT JOIN categorias c ON c.id = t.categoria_id WHERE t.id = ${id}`;
  return rows[0] ?? null;
}

export async function obter(id: number): Promise<Response> {
  const t = await fetchOne(id);
  if (!t) return erro('Transação não encontrada', 404);
  return json(toDict(t));
}

export async function criar(body: Record<string, unknown>): Promise<Response> {
  for (const campo of ['descricao', 'valor', 'data']) {
    if (!body[campo]) return erro(`Campo "${campo}" é obrigatório.`);
  }
  const valorFloat = parseFloat(String(body.valor));
  if (isNaN(valorFloat)) return erro('Valor inválido.');
  if (valorFloat === 0) return erro('Valor não pode ser zero.');
  const dataStr = String(body.data);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataStr)) return erro('Data inválida. Usa o formato AAAA-MM-DD.');

  let vc = Math.round(valorFloat * 100);
  if (body.tipo === 'saida' && vc > 0) vc = -vc;
  const [t] = await sql<TFull[]>`
    INSERT INTO transacoes (data, descricao, valor, categoria_id, conta, notas, importada, tipo)
    VALUES (${dataStr}, ${String(body.descricao).trim()}, ${vc},
            ${(body.categoria_id as number) || null}, ${(body.conta as string) ?? 'manual'},
            ${(body.notas as string) ?? null}, false, 'normal')
    RETURNING *, valor AS valor_liquido, NULL AS cat_nome, NULL AS cat_cor, NULL AS cat_icone
  `;
  return json(toDict(t), 201);
}

export async function editar(id: number, body: Record<string, unknown>): Promise<Response> {
  const antes = await fetchOne(id);
  if (!antes) return erro('Transação não encontrada', 404);

  const novoDesc = 'descricao' in body ? String(body.descricao) : antes.descricao;
  const novaData = 'data' in body ? String(body.data) : new Date(antes.data).toISOString().slice(0, 10);
  let novoValor = antes.valor;
  if ('valor' in body) {
    novoValor = Math.round(parseFloat(String(body.valor)) * 100);
    if (body.tipo === 'saida' && novoValor > 0) novoValor = -novoValor;
  }
  const ligado = Math.abs(antes.valor - antes.valor_liquido);
  if (ligado && (Math.sign(novoValor) !== Math.sign(antes.valor) || Math.abs(novoValor) < ligado)) return erro('Esta linha tem devoluções ligadas. Desliga-as antes de mudar o valor.');
  const novaCat = 'categoria_id' in body ? ((body.categoria_id as number) || null) : antes.categoria_id;
  const novaConta = 'conta' in body ? String(body.conta) : antes.conta;
  const novasNotas = 'notas' in body ? (body.notas as string ?? null) : antes.notas;
  // Receita extraordinaria (marcada a mao): fica fora das medias e da taxa de poupanca do relatorio.
  const novaExtra = 'extraordinaria' in body ? body.extraordinaria === true && novoValor > 0 : Boolean(antes.extraordinaria) && novoValor > 0;

  await sql`
    UPDATE transacoes SET descricao = ${novoDesc}, data = ${novaData}, valor = ${novoValor},
      categoria_id = ${novaCat}, conta = ${novaConta}, notas = ${novasNotas}, extraordinaria = ${novaExtra}
    WHERE id = ${id}`;

  if (novoValor !== antes.valor || novaConta !== antes.conta) for (const c of new Set([antes.conta, novaConta])) await actualizarCartoes(c, antes.descricao);

  await emit('transacao_editada', {
    transacao_id: id,
    antes: { descricao: antes.descricao, valor: antes.valor, data: new Date(antes.data).toISOString().slice(0, 10), categoria_id: antes.categoria_id, conta: antes.conta, notas: antes.notas, extraordinaria: Boolean(antes.extraordinaria) },
    depois: { descricao: novoDesc, valor: novoValor, data: novaData, categoria_id: novaCat, conta: novaConta, notas: novasNotas, extraordinaria: novaExtra },
  }, 'manual', novaData);

  const t = await fetchOne(id);
  return json(toDict(t!));
}

export async function apagar(id: number): Promise<Response> {
  const t = await fetchOne(id);
  if (!t) return erro('Transação não encontrada', 404);
  const dataIso = new Date(t.data).toISOString().slice(0, 10);
  const snapshot = {
    transacao_id: t.id, data: dataIso, descricao: t.descricao, valor_centimos: t.valor,
    categoria_id: t.categoria_id, conta: t.conta, factura_cartao_id: t.factura_cartao_id,
  };
  await sql`DELETE FROM transacoes WHERE id = ${id}`;
  await actualizarCartoes(t.conta, t.descricao);
  await emit('transacao_apagada', snapshot, 'manual', dataIso);
  return json({ ok: true });
}

// O valor de uma factura Santander/Cetelem e a divida do extracto: apagar ou editar um movimento
// nunca a muda, so o que esta pago. No cartao Bankinter as facturas constroem-se pelas compras.
async function actualizarCartoes(conta: string, descricao: string): Promise<void> {
  if (!['credito_santander', 'cetelem', 'bankinter_cc'].includes(conta) && !cartaoDoPagamento(descricao)) return;
  await processarPagamentosCartoes();
  if (conta.startsWith('bankinter')) await recalcularSaldoBankinterCC();
}
