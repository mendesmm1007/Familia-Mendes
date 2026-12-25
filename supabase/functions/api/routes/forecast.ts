// Forecast, recorrencias, calendario, subscricoes e latte-factor.
// Porto de forecast.py, subscricoes.py, latte_factor.py + normalizar_descritivo.
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { normalizarDescritivo } from '../../_shared/texto.ts';
import { carregarCatIds, isEntradaReal, CAT_OPERACOES_CAPITAL } from '../../_shared/regras.ts';
export { normalizarDescritivo };

// ── helpers de data (UTC, strings YYYY-MM-DD) ──
function diasNoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate(); // mes 1-12
}
function dt(iso: string): number {
  return new Date(iso + 'T00:00:00Z').getTime();
}
function addDias(iso: string, n: number): string {
  return new Date(dt(iso) + n * 86400000).toISOString().slice(0, 10);
}
function diffDias(aIso: string, bIso: string): number {
  return Math.round((dt(aIso) - dt(bIso)) / 86400000);
}

async function catId(nome: string): Promise<number | null> {
  const rows = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = ${nome} LIMIT 1`;
  return rows[0]?.id ?? null;
}

interface RecTrans {
  valor: number; data: Date; descricao: string;
  categoria_id: number | null; cat_nome: string | null; cat_fixa: boolean | null;
  estado_transferencia?: string | null;
}

interface LatteRow {
  valor: number; data: Date; descricao: string; cat_nome: string | null;
}

// ── Recorrencias (porto de recorrencias_detectadas) ──
// deno-lint-ignore no-explicit-any
export async function calcRecorrencias(meses = 6): Promise<any[]> {
  const desde = addDias(hojeISO(), -meses * 31);
  const catTi = await catId('Transferências Internas');
  const catCred = await catId('Créditos');
  const catCap = await catId(CAT_OPERACOES_CAPITAL);
  const trans = await sql<RecTrans[]>`
    SELECT t.valor, t.data, t.descricao, t.categoria_id, t.estado_transferencia,
           c.nome AS cat_nome, c.fixa AS cat_fixa
    FROM transacoes t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.data >= ${desde} AND t.valor < 0
      AND t.categoria_id IS DISTINCT FROM ${catTi}
      AND t.categoria_id IS DISTINCT FROM ${catCred}
      AND t.categoria_id IS DISTINCT FROM ${catCap}
      AND t.estado_transferencia IS DISTINCT FROM 'pendente'
    ORDER BY t.data
  `;
  const grupos = new Map<string, RecTrans[]>();
  for (const t of trans) {
    const norm = normalizarDescritivo(t.descricao);
    if (!norm || norm.length < 4) continue;
    (grupos.get(norm) ?? grupos.set(norm, []).get(norm)!).push(t);
  }

  const [yHoje, mHoje] = hojeISO().split('-').map(Number);
  // deno-lint-ignore no-explicit-any
  const out: any[] = [];
  for (const [norm, lista] of grupos) {
    if (lista.length < 3) continue;
    const mesesDistintos = new Set(lista.map((t) => {
      const d = new Date(t.data);
      return `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
    }));
    if (mesesDistintos.size < 3) continue;
    const valores = lista.map((t) => -t.valor);
    const media = valores.reduce((s, v) => s + v, 0) / valores.length;
    if (media === 0) continue;
    const maxDiff = Math.max(...valores.map((v) => Math.abs(v - media) / media));
    if (maxDiff > 0.20) continue;
    const dias = lista.map((t) => new Date(t.data).getUTCDate());
    const diaMedio = Math.round(dias.reduce((s, v) => s + v, 0) / dias.length);

    let proxima = `${yHoje}-${String(mHoje).padStart(2, '0')}-${String(Math.min(diaMedio, diasNoMes(yHoje, mHoje))).padStart(2, '0')}`;
    if (dt(proxima) < dt(hojeISO())) {
      const mSeg = mHoje < 12 ? mHoje + 1 : 1;
      const aSeg = mHoje < 12 ? yHoje : yHoje + 1;
      proxima = `${aSeg}-${String(mSeg).padStart(2, '0')}-${String(Math.min(diaMedio, diasNoMes(aSeg, mSeg))).padStart(2, '0')}`;
    }
    const ultimo = lista.map((t) => new Date(t.data).toISOString().slice(0, 10)).sort().at(-1)!;
    out.push({
      descritivo: lista[0].descricao,
      norm,
      ocorrencias: lista.length,
      meses_distintos: mesesDistintos.size,
      valor_medio: centimosToEur(Math.trunc(media)),
      valor_medio_centimos: Math.trunc(media),
      dia_tipico: diaMedio,
      proxima_ocorrencia: proxima,
      categoria_id: lista[0].categoria_id,
      categoria_nome: lista[0].cat_nome ?? null,
      categoria_fixa: Boolean(lista[0].cat_fixa),
      ultimo_movimento: ultimo,
    });
  }
  out.sort((a, b) => b.valor_medio_centimos - a.valor_medio_centimos);
  return out;
}

export async function recorrencias(): Promise<Response> {
  return json(await calcRecorrencias(6));
}

// ── Burn rate (porto de burn_rate_mes_actual) ──
export async function forecastMes(): Promise<Response> {
  const hoje = hojeISO();
  const [yHoje, mHoje, dHoje] = hoje.split('-').map(Number);
  const inicio = `${yHoje}-${String(mHoje).padStart(2, '0')}-01`;
  const diasTotal = diasNoMes(yHoje, mHoje);
  const diasDecorridos = dHoje;
  const catTi = await catId('Transferências Internas');
  const catCred = await catId('Créditos');

  const isSaida = (t: { valor: number; categoria_id: number | null; estado_transferencia?: string | null }) =>
    t.valor < 0 && t.categoria_id !== catTi && t.categoria_id !== catCred && t.categoria_id !== ids.operacoesCapital && t.estado_transferencia !== 'pendente';

  const ids = await carregarCatIds();
  const trans = await sql<{ valor: number; categoria_id: number | null; conta: string; estado_transferencia: string | null }[]>`
    SELECT valor, categoria_id, conta, estado_transferencia FROM transacoes_liquidas WHERE data >= ${inicio} AND data <= ${hoje}
  `;
  const gasto = -trans.filter(isSaida).reduce((s, t) => s + t.valor, 0);
  const entradas = trans.filter((t) => isEntradaReal(t, ids)).reduce((s, t) => s + t.valor, 0);
  const ritmoDiario = diasDecorridos > 0 ? gasto / diasDecorridos : 0;
  const projeccao = Math.trunc(ritmoDiario * diasTotal);

  const mesAnt = mHoje > 1 ? mHoje - 1 : 12;
  const anoAnt = mHoje > 1 ? yHoje : yHoje - 1;
  const diasNoMesAnt = diasNoMes(anoAnt, mesAnt);
  const ateDiaAnt = Math.min(diasDecorridos, diasNoMesAnt);
  const inicioAnt = `${anoAnt}-${String(mesAnt).padStart(2, '0')}-01`;
  const fimAnt = addDias(inicioAnt, ateDiaAnt);
  const transAnt = await sql<{ valor: number; categoria_id: number | null; estado_transferencia: string | null }[]>`
    SELECT valor, categoria_id, estado_transferencia FROM transacoes_liquidas WHERE data >= ${inicioAnt} AND data < ${fimAnt}
  `;
  const gastoAnt = -transAnt.filter(isSaida).reduce((s, t) => s + t.valor, 0);
  const diffPct = gastoAnt > 0 ? (gasto - gastoAnt) / gastoAnt * 100 : null;

  return json({
    inicio_mes: inicio, hoje,
    dias_decorridos: diasDecorridos, dias_total: diasTotal, dias_restantes: diasTotal - diasDecorridos,
    gasto_acumulado: centimosToEur(gasto), gasto_acumulado_centimos: gasto,
    ritmo_diario: centimosToEur(Math.trunc(ritmoDiario)),
    projeccao_fim_mes: centimosToEur(projeccao), projeccao_fim_mes_centimos: projeccao,
    entradas_acumuladas: centimosToEur(entradas),
    gasto_mesmo_periodo_mes_anterior: centimosToEur(gastoAnt),
    variacao_pct_vs_mes_anterior: diffPct !== null ? Math.round(diffPct * 10) / 10 : null,
  });
}

// ── Calendario de debitos (porto de calendario_debitos_proximos) ──
export async function calendario(url: URL): Promise<Response> {
  const dias = parseInt(url.searchParams.get('dias') ?? '30');
  const hoje = hojeISO();
  const fim = addDias(hoje, dias);
  // deno-lint-ignore no-explicit-any
  const eventos: any[] = [];

  const facturas = await sql<{ cartao: string; data_debito: Date; valor_centimos: number }[]>`
    SELECT cartao, data_debito, valor_centimos FROM facturas_cartao
    WHERE estado = 'fechada' AND data_debito >= ${hoje} AND data_debito <= ${fim}
  `;
  for (const f of facturas) {
    eventos.push({
      tipo: 'factura_cartao',
      data: new Date(f.data_debito).toISOString().slice(0, 10),
      descricao: `Factura ${f.cartao}`,
      valor: centimosToEur(f.valor_centimos), valor_centimos: f.valor_centimos,
      origem: 'santander',
    });
  }
  for (const r of await calcRecorrencias(6)) {
    if (dt(hoje) <= dt(r.proxima_ocorrencia) && dt(r.proxima_ocorrencia) <= dt(fim)) {
      eventos.push({
        tipo: 'recorrencia', data: r.proxima_ocorrencia, descricao: r.descritivo,
        valor: r.valor_medio, valor_centimos: r.valor_medio_centimos,
        categoria_nome: r.categoria_nome, fixa: r.categoria_fixa,
      });
    }
  }
  eventos.sort((a, b) => a.data.localeCompare(b.data));
  const total = eventos.reduce((s, e) => s + e.valor_centimos, 0);
  return json({ desde: hoje, ate: fim, total: centimosToEur(total), total_centimos: total, eventos });
}

// ── Subscricoes (porto de subscricoes.py) ──
export async function subscricoes(): Promise<Response> {
  const hoje = hojeISO();
  const rec = await calcRecorrencias(12);
  // deno-lint-ignore no-explicit-any
  const activas: any[] = [];
  let totalMensal = 0;
  for (const r of rec) {
    if (diffDias(hoje, r.ultimo_movimento) > 60) continue;
    if (r.valor_medio_centimos > 10000) continue;
    const cat = r.categoria_nome;
    if (!['Subscrições', 'Internet e tele', 'Lazer', null].includes(cat) && !r.categoria_fixa) continue;
    activas.push(r);
    totalMensal += r.valor_medio_centimos;
  }
  activas.sort((a, b) => b.valor_medio_centimos - a.valor_medio_centimos);

  // deno-lint-ignore no-explicit-any
  const esquecidas: any[] = [];
  for (const r of rec) {
    const diasSem = diffDias(hoje, r.ultimo_movimento);
    if (diasSem >= 3 * 30) esquecidas.push({ ...r, dias_sem_movimento: diasSem });
  }

  return json({
    activas: {
      total_subscricoes: activas.length,
      custo_mensal_estimado: centimosToEur(totalMensal),
      custo_anual_estimado: centimosToEur(totalMensal * 12),
      lista: activas,
    },
    esquecidas,
  });
}

// ── Latte factor (porto de latte_factor.py) ──
export async function latteFactor(url: URL): Promise<Response> {
  const meses = parseInt(url.searchParams.get('meses') ?? '6');
  const valorMax = 1500, freqMin = 8;
  const desde = addDias(hojeISO(), -meses * 31);
  const trans = await sql<LatteRow[]>`
    SELECT t.valor, t.data, t.descricao, c.nome AS cat_nome
    FROM transacoes_liquidas t LEFT JOIN categorias c ON c.id = t.categoria_id
    WHERE t.data >= ${desde} AND t.valor < 0 AND t.valor >= ${-valorMax}
      AND (c.nome IS NULL OR c.nome NOT IN ('Transferências Internas', 'Créditos', 'Transferências para Terceiros', 'Operações de Capital'))
      AND t.estado_transferencia IS DISTINCT FROM 'pendente'
  `;
  const grupos = new Map<string, LatteRow[]>();
  for (const t of trans) {
    const norm = normalizarDescritivo(t.descricao);
    if (!norm || norm.length < 3) continue;
    (grupos.get(norm) ?? grupos.set(norm, []).get(norm)!).push(t);
  }

  const r = 0.07 / 12;
  const fv = (anos: number, mensal: number) => mensal * ((Math.pow(1 + r, anos * 12) - 1) / r);
  // deno-lint-ignore no-explicit-any
  const factors: any[] = [];
  for (const [norm, lista] of grupos) {
    if (lista.length < freqMin) continue;
    const totalCent = -lista.reduce((s, t) => s + t.valor, 0);
    if (totalCent === 0) continue;
    const valorMedio = totalCent / lista.length;
    const datas = lista.map((t) => new Date(t.data).toISOString().slice(0, 10)).sort();
    const spreadDias = Math.max(1, diffDias(datas.at(-1)!, datas[0]));
    const ocorrenciasPorMes = lista.length / Math.max(1, spreadDias / 30);
    const custoMensal = valorMedio * ocorrenciasPorMes;
    factors.push({
      descritivo: lista[0].descricao, norm,
      ocorrencias: lista.length, spread_dias: spreadDias,
      valor_medio: centimosToEur(Math.trunc(valorMedio)),
      total_periodo: centimosToEur(totalCent),
      custo_mensal: centimosToEur(Math.trunc(custoMensal)),
      custo_anual: centimosToEur(Math.trunc(custoMensal * 12)),
      projeccao_10y: centimosToEur(Math.trunc(fv(10, custoMensal))),
      projeccao_20y: centimosToEur(Math.trunc(fv(20, custoMensal))),
      projeccao_30y: centimosToEur(Math.trunc(fv(30, custoMensal))),
      categoria_nome: lista[0].cat_nome ?? null,
    });
  }
  factors.sort((a, b) => b.projeccao_30y - a.projeccao_30y);
  const total30y = factors.reduce((s, f) => s + f.projeccao_30y, 0);
  return json({
    meses_analisados: meses,
    total_factors: factors.length,
    impacto_total_30y: total30y,
    lista: factors.slice(0, 15),
    modelo: '7%/ano real composto durante 30 anos (média MSCI World histórica)',
  });
}
