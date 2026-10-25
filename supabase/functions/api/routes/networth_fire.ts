// Net Worth, Objetivos, Fundo de Emergencia e FIRE — porto de app/services/fire_networth.py.
import { liquidezPropria } from '../../_shared/liquidez.ts';
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { eurToCentimos, centimosToEur } from '../../_shared/money.ts';

interface SnapRow {
  mes: string;
  grupo: string;
  rubrica: string;
  valor_centimos: number;
}

// ── Net Worth ──
export async function networthActual(): Promise<Response> {
  const snaps = await sql<SnapRow[]>`SELECT mes, grupo, rubrica, valor_centimos FROM networth_snapshots`;
  if (snaps.length === 0) return json({ ativos: 0, passivos: 0, total: 0, mes: null });
  const ult = snaps.map((s) => s.mes).sort().at(-1)!;
  const rows = snaps.filter((s) => s.mes === ult);
  const ativos = rows.filter((s) => s.grupo === 'ativo').reduce((a, s) => a + s.valor_centimos, 0);
  const passivos = rows.filter((s) => s.grupo === 'passivo').reduce((a, s) => a + s.valor_centimos, 0);
  return json({
    ativos: centimosToEur(ativos),
    passivos: centimosToEur(passivos),
    total: centimosToEur(ativos - passivos),
    mes: ult,
  });
}

export async function networthSerie(): Promise<Response> {
  const snaps = await sql<SnapRow[]>`SELECT mes, grupo, valor_centimos FROM networth_snapshots`;
  const meses = [...new Set(snaps.map((s) => s.mes))].sort();
  const serie = meses.map((m) => {
    const rows = snaps.filter((s) => s.mes === m);
    const ativos = rows.filter((s) => s.grupo === 'ativo').reduce((a, s) => a + s.valor_centimos, 0);
    const passivos = rows.filter((s) => s.grupo === 'passivo').reduce((a, s) => a + s.valor_centimos, 0);
    return {
      mes: m,
      ativos: centimosToEur(ativos),
      passivos: centimosToEur(passivos),
      total: centimosToEur(ativos - passivos),
    };
  });
  return json(serie);
}

export async function networthMes(mes: string): Promise<Response> {
  const snaps = await sql<SnapRow[]>`
    SELECT mes, grupo, rubrica, valor_centimos FROM networth_snapshots WHERE mes = ${mes}
  `;
  const ativos = snaps.filter((s) => s.grupo === 'ativo');
  const passivos = snaps.filter((s) => s.grupo === 'passivo');
  const lista = (arr: SnapRow[]) =>
    arr.map((s) => ({ rubrica: s.rubrica, valor: centimosToEur(s.valor_centimos), valor_centimos: s.valor_centimos }))
      .sort((a, b) => b.valor_centimos - a.valor_centimos);
  const somaA = ativos.reduce((a, s) => a + s.valor_centimos, 0);
  const somaP = passivos.reduce((a, s) => a + s.valor_centimos, 0);
  return json({
    mes,
    ativos_lista: lista(ativos),
    passivos_lista: lista(passivos),
    ativos: centimosToEur(somaA),
    passivos: centimosToEur(somaP),
    total: centimosToEur(somaA - somaP),
  });
}

export async function networthUpsert(body: Record<string, unknown>): Promise<Response> {
  for (const k of ['mes', 'grupo', 'rubrica', 'valor']) {
    if (!(k in body)) return erro('mes, grupo, rubrica e valor são obrigatórios');
  }
  if (body.grupo !== 'ativo' && body.grupo !== 'passivo') {
    return erro('grupo deve ser "ativo" ou "passivo"');
  }
  const vc = eurToCentimos(body.valor as number);
  const [snap] = await sql<SnapRow[]>`
    INSERT INTO networth_snapshots (mes, grupo, rubrica, valor_centimos)
    VALUES (${body.mes as string}, ${body.grupo as string}, ${body.rubrica as string}, ${vc})
    ON CONFLICT (mes, rubrica) DO UPDATE
      SET valor_centimos = EXCLUDED.valor_centimos, grupo = EXCLUDED.grupo
    RETURNING mes, grupo, rubrica, valor_centimos
  `;
  return json({
    mes: snap.mes, grupo: snap.grupo, rubrica: snap.rubrica,
    valor: centimosToEur(snap.valor_centimos), valor_centimos: snap.valor_centimos,
  }, 201);
}

export async function networthApagar(mes: string, rubrica: string): Promise<Response> {
  const res = await sql`DELETE FROM networth_snapshots WHERE mes = ${mes} AND rubrica = ${rubrica}`;
  if (res.count === 0) return erro('Rubrica não encontrada', 404);
  return json({ ok: true });
}

// ── Objetivos ──
function objetivosPadrao(): Record<string, unknown> {
  const ano = parseInt(hojeISO().slice(0, 4));
  return {
    fundo_emergencia: { meses: 6, despesa_mensal: 2000, poupado: 0 },
    fire: {
      ano_actual: ano, idade: 30, saldo_actual: 0, contribuicao_anual: 12000,
      aumento_anual: 0.02, gastos_anuais: 24000, swr: 0.04, retorno: 0.07, inflacao: 0.025,
    },
    net_worth_objetivo: 500000,
  };
}

// deno-lint-ignore no-explicit-any
export async function objetivoGet(chave: string): Promise<any> {
  const [obj] = await sql<{ payload_json: string }[]>`
    SELECT payload_json FROM objetivos WHERE chave = ${chave}
  `;
  if (obj) return JSON.parse(obj.payload_json);
  const def = (objetivosPadrao() as Record<string, unknown>)[chave] ?? {};
  await sql`INSERT INTO objetivos (chave, payload_json) VALUES (${chave}, ${JSON.stringify(def)})`;
  return def;
}

export async function objetivoSet(chave: string, payload: unknown): Promise<Response> {
  await sql`
    INSERT INTO objetivos (chave, payload_json) VALUES (${chave}, ${JSON.stringify(payload)})
    ON CONFLICT (chave) DO UPDATE SET payload_json = EXCLUDED.payload_json
  `;
  return json(payload);
}

export async function objetivosTodos(): Promise<Response> {
  for (const chave of Object.keys(objetivosPadrao())) await objetivoGet(chave);
  const objs = await sql<{ chave: string; payload_json: string }[]>`SELECT chave, payload_json FROM objetivos`;
  const out: Record<string, unknown> = {};
  for (const o of objs) out[o.chave] = JSON.parse(o.payload_json);
  return json(out);
}

// ── Fundo de Emergencia ──
export async function fundoEmergencia(): Promise<Response> {
  const fe = await objetivoGet('fundo_emergencia');
  const meses = Number(fe.meses ?? 6);
  const despesa = Number(fe.despesa_mensal ?? 0);
  // Automatico: liquidez propria (bancos + XTB, sem a reserva do credito).
  const poupado = (await liquidezPropria()).propria;
  const objetivo = meses * despesa;
  const progresso = objetivo > 0 ? poupado / objetivo : 0;
  return json({
    meses_cobertura: meses,
    despesa_mensal: despesa,
    poupado,
    origem: 'liquidez propria (bancos + XTB, sem a reserva para oportunidades)',
    objetivo,
    falta: Math.max(0, Math.round((objetivo - poupado) * 100) / 100),
    progresso_pct: Math.round(Math.min(progresso * 100, 100) * 10) / 10,
  });
}

// ── FIRE ──
// deno-lint-ignore no-explicit-any
export function projecaoFire(params: any) {
  const swr = Number(params.swr ?? 0.04);
  const gastos = Number(params.gastos_anuais ?? 0);
  const fireNumber = swr > 0 ? gastos / swr : 0;
  let saldo = Number(params.saldo_actual ?? 0);
  let contrib = Number(params.contribuicao_anual ?? 0);
  const retorno = Number(params.retorno ?? 0.07);
  const aumento = Number(params.aumento_anual ?? 0.02);
  const anoActual = parseInt(String(params.ano_actual ?? hojeISO().slice(0, 4)));
  const idade = parseInt(String(params.idade ?? 30));
  const rows = [];
  let anosParaFi: number | null = null;
  for (let i = 0; i < 40; i++) {
    const inicio = saldo;
    const crescimento = inicio * retorno;
    const fim = inicio + contrib + crescimento;
    rows.push({
      ano: anoActual + i,
      idade: idade + i,
      inicio: Math.round(inicio * 100) / 100,
      contrib: Math.round(contrib * 100) / 100,
      crescimento: Math.round(crescimento * 100) / 100,
      fim: Math.round(fim * 100) / 100,
      fi_ratio: fireNumber > 0 ? Math.round(fim / fireNumber * 10000) / 10000 : 0,
    });
    if (anosParaFi === null && fireNumber > 0 && fim >= fireNumber) anosParaFi = i;
    saldo = fim;
    contrib = contrib * (1 + aumento);
  }
  return {
    fire_number: Math.round(fireNumber * 100) / 100,
    anos_para_fi: anosParaFi,
    idade_fi: anosParaFi !== null ? idade + anosParaFi : null,
    rows,
  };
}

export async function fire(): Promise<Response> {
  const p = await objetivoGet('fire');
  return json(projecaoFire(p));
}

// Monte Carlo (Box-Muller) — porto de monte_carlo_fire.
export async function monteCarlo(body: Record<string, unknown>): Promise<Response> {
  const p = await objetivoGet('fire');
  const n = parseInt(String(body.n ?? 1000));
  const sigma = Number(body.sigma ?? 0.16);
  const horizonte = parseInt(String(body.horizonte ?? 40));
  const base = Number(p.saldo_actual ?? 0);
  const contrib0 = Number(p.contribuicao_anual ?? 0);
  const retorno = Number(p.retorno ?? 0.07);
  const aumento = Number(p.aumento_anual ?? 0.02);
  const finais: number[] = [];
  for (let s = 0; s < n; s++) {
    let saldo = base, contrib = contrib0;
    for (let ano = 0; ano < horizonte; ano++) {
      const u1 = Math.random() || 1e-10;
      const u2 = Math.random();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const r = Math.max(-0.95, retorno + sigma * z);
      saldo = saldo * (1 + r) + contrib;
      contrib *= (1 + aumento);
    }
    finais.push(saldo);
  }
  finais.sort((a, b) => a - b);
  const pct = (q: number) => Math.round(finais[Math.floor(n * q)] * 100) / 100;
  return json({ p10: pct(0.10), p50: pct(0.50), p90: pct(0.90), simulacoes: n, sigma, horizonte });
}
