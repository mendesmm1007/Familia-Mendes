// Agrupamentos (vistas power-user) — porto de agrupamentos.py.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo, mesFinanceiroAnterior } from '../../_shared/periodo.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { normalizarDescritivo } from './forecast.ts';
import { carregarCatIds, isEntradaReal, isSaidaReal } from '../../_shared/regras.ts';

interface TG { id: number; valor: number; data: Date; descricao: string; categoria_id: number | null; conta: string; estado_transferencia: string | null }

function filtroPeriodo(anoMes: string | null): [string | null, string | null] {
  if (!anoMes) return [null, null];
  return mesFinanceiroBounds(anoMes);
}

// Mesma regra do dashboard (regras.ts): transferencias internas e pagamentos de cartao
// nao sao despesa nem receita; sem isto as vistas contavam-nos em dobro.
async function fetchTrans(anoMes: string | null, tipo: string): Promise<TG[]> {
  const ids = await carregarCatIds();
  const todas = await fetchTransBruto(anoMes, tipo);
  if (tipo === 'saida') return todas.filter((t) => isSaidaReal(t, ids));
  if (tipo === 'entrada') return todas.filter((t) => isEntradaReal(t, ids));
  return todas.filter((t) => isSaidaReal(t, ids) || isEntradaReal(t, ids));
}

async function fetchTransBruto(anoMes: string | null, tipo: string): Promise<TG[]> {
  const [ini, fim] = filtroPeriodo(anoMes);
  // Construir condicoes dinamicamente mantendo parametrizacao.
  if (ini && fim) {
    if (tipo === 'entrada') {
      return await sql<TG[]>`SELECT id, valor, data, descricao, categoria_id, conta, estado_transferencia FROM transacoes_liquidas WHERE data >= ${ini} AND data < ${fim} AND valor > 0`;
    } else if (tipo === 'saida') {
      return await sql<TG[]>`SELECT id, valor, data, descricao, categoria_id, conta, estado_transferencia FROM transacoes_liquidas WHERE data >= ${ini} AND data < ${fim} AND valor < 0`;
    }
    return await sql<TG[]>`SELECT id, valor, data, descricao, categoria_id, conta, estado_transferencia FROM transacoes_liquidas WHERE data >= ${ini} AND data < ${fim}`;
  }
  if (tipo === 'entrada') return await sql<TG[]>`SELECT id, valor, data, descricao, categoria_id, conta, estado_transferencia FROM transacoes_liquidas WHERE valor > 0`;
  if (tipo === 'saida') return await sql<TG[]>`SELECT id, valor, data, descricao, categoria_id, conta, estado_transferencia FROM transacoes_liquidas WHERE valor < 0`;
  return await sql<TG[]>`SELECT id, valor, data, descricao, categoria_id, conta, estado_transferencia FROM transacoes`;
}

const absV = (v: number) => (v < 0 ? -v : v);

export async function porComerciante(anoMes: string | null, tipo: string, limite: number): Promise<Response> {
  const trans = await fetchTrans(anoMes, tipo);
  const grupos = new Map<string, { valor: number; ids: number[]; descritivos: Set<string> }>();
  for (const t of trans) {
    const norm = normalizarDescritivo(t.descricao);
    if (!norm) continue;
    let g = grupos.get(norm);
    if (!g) { g = { valor: 0, ids: [], descritivos: new Set() }; grupos.set(norm, g); }
    g.valor += absV(t.valor); g.ids.push(t.id); g.descritivos.add(t.descricao);
  }
  const resultado = [...grupos.entries()].map(([norm, g]) => {
    const n = g.ids.length;
    const descritivos = [...g.descritivos];
    return {
      comerciante: descritivos.slice().sort((a, b) => a.length - b.length)[0],
      norm, ocorrencias: n,
      valor_total: centimosToEur(g.valor),
      valor_medio: centimosToEur(n ? Math.trunc(g.valor / n) : 0),
      descritivos,
    };
  });
  resultado.sort((a, b) => b.valor_total - a.valor_total);
  return json(resultado.slice(0, limite));
}

export async function porDiaSemana(anoMes: string | null, tipo: string): Promise<Response> {
  const trans = await fetchTrans(anoMes, tipo);
  const dias = Array.from({ length: 7 }, () => ({ valor: 0, transacoes: 0 }));
  for (const t of trans) {
    const jsDay = new Date(t.data).getUTCDay(); // 0=Dom
    const pyDay = (jsDay + 6) % 7; // 0=Seg
    dias[pyDay].valor += absV(t.valor);
    dias[pyDay].transacoes += 1;
  }
  const nomes = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  return json(nomes.map((dia, i) => ({
    dia, idx: i, valor: centimosToEur(dias[i].valor), transacoes: dias[i].transacoes,
  })));
}

export async function porFormaPagamento(anoMes: string | null, tipo: string): Promise<Response> {
  const HEURISTICAS: [string, string][] = [
    ['mbway', 'MB Way'], ['compra ', 'Cartão débito (POS)'], ['lev ', 'ATM'],
    ['levantamento', 'ATM'], ['trf ', 'Transferência'], ['transf', 'Transferência'],
    ['débito direto', 'Débito Directo'], ['debito direto', 'Débito Directo'], ['dd sepa', 'Débito Directo'],
    ['pag servicos', 'Multibanco'], ['pag estado', 'Multibanco'], ['pag.cta.cart', 'Pagamento Cartão CC'],
    ['comissao', 'Comissão'], ['imp.selo', 'Imposto Selo'],
  ];
  const trans = await fetchTrans(anoMes, tipo);
  const grupos = new Map<string, { valor: number; transacoes: number }>();
  for (const t of trans) {
    const d = (t.descricao ?? '').toLowerCase();
    let forma = 'Outro';
    for (const [k, nome] of HEURISTICAS) { if (d.includes(k)) { forma = nome; break; } }
    let g = grupos.get(forma);
    if (!g) { g = { valor: 0, transacoes: 0 }; grupos.set(forma, g); }
    g.valor += absV(t.valor); g.transacoes += 1;
  }
  return json([...grupos.entries()]
    .sort((a, b) => b[1].valor - a[1].valor)
    .map(([forma, v]) => ({ forma, valor: centimosToEur(v.valor), transacoes: v.transacoes })));
}

export async function porCategoria(anoMes: string | null, tipo: string, limite: number): Promise<Response> {
  const trans = await fetchTrans(anoMes, tipo);
  const cats = await sql<{ id: number; nome: string; cor: string; icone: string }[]>`SELECT id, nome, cor, icone FROM categorias`;
  const catMap = new Map(cats.map((c) => [c.id, c]));
  const grupos = new Map<number | null, { valor: number; ids: number[]; comerciantes: Map<string, number> }>();
  for (const t of trans) {
    const catId = t.categoria_id ?? null;
    let g = grupos.get(catId);
    if (!g) { g = { valor: 0, ids: [], comerciantes: new Map() }; grupos.set(catId, g); }
    const v = absV(t.valor);
    g.valor += v; g.ids.push(t.id);
    const norm = normalizarDescritivo(t.descricao);
    g.comerciantes.set(norm, (g.comerciantes.get(norm) ?? 0) + v);
  }
  const resultado = [...grupos.entries()].map(([catId, g]) => {
    const cat = catId != null ? catMap.get(catId) : undefined;
    const top = [...g.comerciantes.entries()]
      .sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, v]) => ({
        comerciante: k ? (k.charAt(0).toUpperCase() + k.slice(1)).slice(0, 35) : '(sem nome)',
        valor: centimosToEur(v),
      }));
    return {
      categoria_id: catId,
      categoria_nome: cat ? cat.nome : 'Sem categoria',
      categoria_icone: cat ? cat.icone : '❓',
      categoria_cor: cat ? cat.cor : '#64748b',
      total: centimosToEur(g.valor),
      ocorrencias: g.ids.length,
      top_comerciantes: top,
    };
  });
  resultado.sort((a, b) => b.total - a.total);
  return json(resultado.slice(0, limite));
}

export async function categoriaDrilldown(categoriaId: number, anoMes: string | null): Promise<Response> {
  const cats = await sql<{ id: number; nome: string; tipo: string; cor: string; icone: string; sistema: boolean; fixa: boolean; camada_maslow: number; peso_hedonico: number }[]>`
    SELECT * FROM categorias WHERE id = ${categoriaId}
  `;
  const cat = cats[0];
  if (!cat) return erro('Categoria não encontrada', 404);

  const [ini, fim] = filtroPeriodo(anoMes);
  const trans = (ini && fim)
    ? await sql<TG[]>`SELECT id, valor, data, descricao FROM transacoes_liquidas WHERE categoria_id = ${categoriaId} AND data >= ${ini} AND data < ${fim} ORDER BY data DESC`
    : await sql<TG[]>`SELECT id, valor, data, descricao FROM transacoes_liquidas WHERE categoria_id = ${categoriaId} ORDER BY data DESC`;

  // Evolucao 12 meses financeiros
  let cursorMes = mesFinanceiroRotulo(hojeISO());
  for (let i = 0; i < 12; i++) cursorMes = mesFinanceiroAnterior(cursorMes);
  const [desde] = mesFinanceiroBounds(cursorMes);
  const trans12 = await sql<TG[]>`SELECT valor, data FROM transacoes_liquidas WHERE categoria_id = ${categoriaId} AND data >= ${desde}`;
  const evol = new Map<string, number>();
  for (const t of trans12) {
    const ym = mesFinanceiroRotulo(new Date(t.data).toISOString().slice(0, 10));
    evol.set(ym, (evol.get(ym) ?? 0) + absV(t.valor));
  }

  const grupos = new Map<string, number>();
  for (const t of trans) {
    const norm = normalizarDescritivo(t.descricao);
    grupos.set(norm, (grupos.get(norm) ?? 0) + absV(t.valor));
  }
  const topComerciantes = [...grupos.entries()]
    .map(([k, v]) => ({ comerciante: k, valor: centimosToEur(v), centimos: v }))
    .sort((x, y) => y.centimos - x.centimos).slice(0, 10);

  return json({
    categoria: {
      id: cat.id, nome: cat.nome, tipo: cat.tipo, cor: cat.cor, icone: cat.icone,
      sistema: Boolean(cat.sistema), fixa: Boolean(cat.fixa),
      camada_maslow: cat.camada_maslow, peso_hedonico: cat.peso_hedonico,
    },
    transacoes: trans.slice(0, 200).map((t) => ({
      id: t.id, data: new Date(t.data).toISOString().slice(0, 10),
      descricao: t.descricao, valor: t.valor,
    })),
    total_periodo: centimosToEur(trans.reduce((s, t) => s + absV(t.valor), 0)),
    evolucao_12m: [...evol.entries()].map(([k, v]) => ({ mes: k, valor: centimosToEur(v) })).sort((x, y) => x.mes.localeCompare(y.mes)),
    top_comerciantes: topComerciantes,
  });
}
