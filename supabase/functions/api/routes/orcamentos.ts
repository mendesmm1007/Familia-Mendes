// Orçamentos mensais por categoria — porto de orcamentos.py.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo } from '../../_shared/periodo.ts';
import { centimosToEur, eurToCentimos } from '../../_shared/money.ts';
import { EMPREGADA_MENSAL_CENTIMOS, catsEmpregada, mesesComEmpregada, moverParaEmpregada } from '../../_shared/empregada.ts';
import { emit } from '../../_shared/event_store.ts';

function estadoSemaforo(pct: number): string {
  if (pct < 70) return 'verde';
  if (pct <= 100) return 'amarelo';
  return 'vermelho';
}

interface CatRow { id: number; nome: string; cor: string; icone: string; fixa: boolean }

export async function consumoMes(anoMes: string): Promise<Response> {
  return json(await dadosConsumoMes(anoMes));
}

// deno-lint-ignore no-explicit-any
export async function dadosConsumoMes(anoMes: string): Promise<any> {
  const [inicio, fim] = mesFinanceiroBounds(anoMes);
  const cats = await sql<CatRow[]>`SELECT id, nome, cor, icone, fixa FROM categorias WHERE tipo = 'saida'`;
  // transferencias internas e pagamentos de cartao nao sao consumo (regras.ts)
  const gastosRows = await sql<{ categoria_id: number | null; soma: number }[]>`
    SELECT t.categoria_id, SUM(t.valor)::int AS soma FROM transacoes_liquidas t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.data >= ${inicio} AND t.data < ${fim} AND t.valor < 0
      AND (c.nome IS NULL OR c.nome NOT IN ('Transferências Internas', 'Créditos', 'Operações de Capital'))
      AND t.estado_transferencia IS DISTINCT FROM 'pendente'
    GROUP BY t.categoria_id`;
  const gastos = new Map(gastosRows.map((g) => [g.categoria_id, g.soma]));
  const ce = await catsEmpregada();
  if (ce) moverParaEmpregada(gastos, ce.levantamentos.id, ce.empregada.id, -EMPREGADA_MENSAL_CENTIMOS * mesesComEmpregada(inicio, fim));
  // Mes sem orcamentos definidos herda os do ultimo mes definido (antes ficava sem semaforo).
  const [ref] = await sql<{ ano_mes: string }[]>`
    SELECT MAX(ano_mes) AS ano_mes FROM orcamentos_categoria WHERE ano_mes <= ${anoMes}`;
  const mesOrc = ref?.ano_mes ?? anoMes;
  const orcRows = await sql<{ categoria_id: number; limite_centimos: number }[]>`
    SELECT categoria_id, limite_centimos FROM orcamentos_categoria WHERE ano_mes = ${mesOrc}`;
  const orcs = new Map(orcRows.map((o) => [o.categoria_id, o.limite_centimos]));

  const resultado = [];
  for (const c of cats) {
    const gastoCent = -(gastos.get(c.id) ?? 0);
    const limiteCent = orcs.get(c.id) ?? 0;
    if (gastoCent === 0 && limiteCent === 0) continue;
    const pct = limiteCent > 0 ? Math.round(gastoCent / limiteCent * 1000) / 10 : null;
    resultado.push({
      categoria_id: c.id, categoria_nome: c.nome, categoria_cor: c.cor, categoria_icone: c.icone,
      fixa: Boolean(c.fixa),
      gasto: centimosToEur(gastoCent), gasto_centimos: gastoCent,
      limite: centimosToEur(limiteCent), limite_centimos: limiteCent,
      pct, estado: pct !== null ? estadoSemaforo(pct) : 'sem_orcamento',
    });
  }
  resultado.sort((x, y) => {
    const sx = x.estado === 'sem_orcamento' ? 1 : 0, sy = y.estado === 'sem_orcamento' ? 1 : 0;
    if (sx !== sy) return sx - sy;
    if ((y.pct ?? 0) !== (x.pct ?? 0)) return (y.pct ?? 0) - (x.pct ?? 0);
    return y.gasto - x.gasto;
  });
  const totalOrc = resultado.reduce((s, r) => s + r.limite_centimos, 0);
  const totalGasto = resultado.reduce((s, r) => s + r.gasto_centimos, 0);
  return {
    ano_mes: anoMes, categorias: resultado, orcamento_herdado_de: mesOrc !== anoMes ? mesOrc : null,
    total_orcado: centimosToEur(totalOrc), total_gasto: centimosToEur(totalGasto),
    pct_total: totalOrc > 0 ? Math.round(totalGasto / totalOrc * 1000) / 10 : null,
  };
}

export async function definir(body: Record<string, unknown>): Promise<Response> {
  const anoMes = body.ano_mes as string;
  const categoriaId = body.categoria_id;
  const limite = body.limite;
  if (!anoMes || !categoriaId || limite === undefined || limite === null) {
    return erro('ano_mes, categoria_id, limite obrigatórios');
  }
  const cent = eurToCentimos(Number(limite));
  await sql`
    INSERT INTO orcamentos_categoria (ano_mes, categoria_id, limite_centimos, atualizado_em)
    VALUES (${anoMes}, ${Number(categoriaId)}, ${cent}, NOW())
    ON CONFLICT (ano_mes, categoria_id) DO UPDATE SET limite_centimos = EXCLUDED.limite_centimos, atualizado_em = NOW()
  `;
  await emit('orcamento_definido', { ano_mes: anoMes, categoria_id: categoriaId, limite_centimos: cent }, 'manual');
  return json({ ano_mes: anoMes, categoria_id: Number(categoriaId), limite: centimosToEur(cent), limite_centimos: cent });
}

export async function sugerir(url: URL): Promise<Response> {
  const anoMes = url.searchParams.get('ano_mes') ?? mesFinanceiroRotulo(hojeISO());
  const meses = parseInt(url.searchParams.get('meses') ?? '3');
  const [ano, mes] = anoMes.split('-').map(Number);
  // Os meses financeiros sao contiguos: a media e a soma do intervalo inteiro a dividir
  // pelo numero de meses. Uma consulta agregada em vez de categorias x meses consultas.
  let m0 = mes - meses, a0 = ano;
  while (m0 <= 0) { m0 += 12; a0 -= 1; }
  let m1 = mes - 1, a1 = ano;
  while (m1 <= 0) { m1 += 12; a1 -= 1; }
  const [desde] = mesFinanceiroBounds(`${a0}-${String(m0).padStart(2, '0')}`);
  const [, ate] = mesFinanceiroBounds(`${a1}-${String(m1).padStart(2, '0')}`);
  const linhas = await sql<(CatRow & { soma: number })[]>`
    SELECT c.id, c.nome, c.cor, c.icone, c.fixa, -COALESCE(SUM(t.valor), 0)::int AS soma
    FROM categorias c JOIN transacoes_liquidas t ON t.categoria_id = c.id
    WHERE c.tipo = 'saida' AND c.nome NOT IN ('Transferências Internas', 'Créditos', 'Operações de Capital')
      AND t.data >= ${desde} AND t.data < ${ate} AND t.valor < 0
      AND t.estado_transferencia IS DISTINCT FROM 'pendente'
    GROUP BY c.id`;
  const ce = await catsEmpregada();
  const nEmp = ce ? mesesComEmpregada(desde, ate) : 0;
  if (ce && nEmp) {
    let emp = linhas.find((l) => l.id === ce.empregada.id);
    if (!emp) {
      const [c] = await sql<CatRow[]>`SELECT id, nome, cor, icone, fixa FROM categorias WHERE id = ${ce.empregada.id}`;
      emp = { ...c, soma: 0 };
      linhas.push(emp);
    }
    emp.soma += EMPREGADA_MENSAL_CENTIMOS * nEmp;
    const lev = linhas.find((l) => l.id === ce.levantamentos.id);
    if (lev) lev.soma -= EMPREGADA_MENSAL_CENTIMOS * nEmp;
  }
  const sugestoes = [];
  for (const c of linhas) {
    const mediaCent = Math.trunc(c.soma / meses);
    if (mediaCent <= 0) continue;
    const sugerido = Math.trunc((mediaCent + 500) / 1000) * 1000;
    sugestoes.push({
      categoria_id: c.id, categoria_nome: c.nome, fixa: Boolean(c.fixa),
      media_centimos: mediaCent, media: centimosToEur(mediaCent),
      sugerido: centimosToEur(sugerido), sugerido_centimos: sugerido,
    });
  }
  sugestoes.sort((a, b) => b.media_centimos - a.media_centimos);
  return json(sugestoes);
}
