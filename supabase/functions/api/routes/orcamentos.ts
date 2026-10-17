// Orçamentos mensais por categoria — porto de orcamentos.py.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo } from '../../_shared/periodo.ts';
import { centimosToEur, eurToCentimos } from '../../_shared/money.ts';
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
    SELECT t.categoria_id, SUM(t.valor)::int AS soma FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.data >= ${inicio} AND t.data < ${fim} AND t.valor < 0
      AND (c.nome IS NULL OR c.nome NOT IN ('Transferências Internas', 'Créditos'))
      AND t.estado_transferencia IS DISTINCT FROM 'pendente'
    GROUP BY t.categoria_id`;
  const gastos = new Map(gastosRows.map((g) => [g.categoria_id, g.soma]));
  const orcRows = await sql<{ categoria_id: number; limite_centimos: number }[]>`
    SELECT categoria_id, limite_centimos FROM orcamentos_categoria WHERE ano_mes = ${anoMes}`;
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
    ano_mes: anoMes, categorias: resultado,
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
  const cats = await sql<CatRow[]>`SELECT id, nome, cor, icone, fixa FROM categorias WHERE tipo = 'saida'`;
  const sugestoes = [];
  for (const c of cats) {
    let soma = 0, n = 0;
    for (let i = 1; i <= meses; i++) {
      let m = mes - i, a = ano;
      while (m <= 0) { m += 12; a -= 1; }
      const [ini, fim] = mesFinanceiroBounds(`${a}-${String(m).padStart(2, '0')}`);
      const [{ v }] = await sql<{ v: number }[]>`
        SELECT COALESCE(SUM(valor), 0)::int AS v FROM transacoes
        WHERE categoria_id = ${c.id} AND data >= ${ini} AND data < ${fim} AND valor < 0`;
      soma += -v; n += 1;
    }
    const mediaCent = n > 0 ? Math.trunc(soma / n) : 0;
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
