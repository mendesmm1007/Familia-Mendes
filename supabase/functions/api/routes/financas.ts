// Finanças — porto de savings_rate.py, maslow.py, anomalias.py.
import { sql } from '../../_shared/db.ts';
import { json, hojeISO, boundsMes } from '../../_shared/http.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { normalizarDescritivo } from '../../_shared/texto.ts';
import { dadosConsumoMes } from './orcamentos.ts';

interface TRow { valor: number; categoria_id: number | null; descricao: string; estado_transferencia: string | null }
interface CatFull {
  id: number; nome: string; cor: string;
  camada_maslow: number; peso_hedonico: number;
}

async function catId(nome: string): Promise<number | null> {
  const rows = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = ${nome} LIMIT 1`;
  return rows[0]?.id ?? null;
}

function anoMesParts(anoMes: string): [number, number] {
  const [a, m] = anoMes.split('-').map(Number);
  return [a, m];
}

// ── Savings rate (porto de savings_rate.py) ──
async function calcularPeriodo(inicio: string, fim: string, catTi: number | null, catCred: number | null) {
  const trans = await sql<{ valor: number; categoria_id: number | null; estado_transferencia: string | null }[]>`
    SELECT valor, categoria_id, estado_transferencia FROM transacoes WHERE data >= ${inicio} AND data < ${fim}
  `;
  const entradas = trans.filter((t) => t.valor > 0 && t.categoria_id !== catTi && t.estado_transferencia !== 'pendente').reduce((s, t) => s + t.valor, 0);
  const saidas = -trans.filter((t) => t.valor < 0 && t.categoria_id !== catTi && t.categoria_id !== catCred && t.estado_transferencia !== 'pendente').reduce((s, t) => s + t.valor, 0);
  const poupanca = entradas - saidas;
  const taxa = entradas > 0 ? poupanca / entradas * 100 : null;
  return {
    entradas_centimos: entradas, saidas_centimos: saidas, poupanca_centimos: poupanca,
    entradas: centimosToEur(entradas), saidas: centimosToEur(saidas), poupanca: centimosToEur(poupanca),
    taxa: taxa !== null ? Math.round(taxa * 10) / 10 : null,
  };
}

export async function savingsRate(url: URL): Promise<Response> {
  const anoMes = url.searchParams.get('periodo') ?? hojeISO().slice(0, 7);
  const incluirSerie = url.searchParams.get('serie') === '1';
  const catTi = await catId('Transferências Internas');
  const catCred = await catId('Créditos');
  const [ano, mes] = anoMesParts(anoMes);
  const [ini, fim] = boundsMes(ano, mes);
  const actual = await calcularPeriodo(ini, fim, catTi, catCred);

  async function mediaNMeses(n: number) {
    const taxas: number[] = [];
    let totE = 0, totS = 0;
    for (let i = 1; i <= n; i++) {
      let m = mes - i, a = ano;
      while (m <= 0) { m += 12; a -= 1; }
      const [ii, ff] = boundsMes(a, m);
      const res = await calcularPeriodo(ii, ff, catTi, catCred);
      if (res.taxa !== null) taxas.push(res.taxa);
      totE += res.entradas_centimos; totS += res.saidas_centimos;
    }
    return {
      taxa_media: taxas.length ? Math.round(taxas.reduce((a, b) => a + b, 0) / taxas.length * 10) / 10 : null,
      meses_com_dados: taxas.length,
      entradas_total: centimosToEur(totE), saidas_total: centimosToEur(totS),
    };
  }

  // deno-lint-ignore no-explicit-any
  const res: any = { ano_mes: anoMes, ...actual, media_3m: await mediaNMeses(3), media_12m: await mediaNMeses(12) };
  if (incluirSerie) {
    const [yHoje, mHoje] = hojeISO().split('-').map(Number);
    const serie = [];
    for (let i = 11; i >= 0; i--) {
      let m = mHoje - i, a = yHoje;
      while (m <= 0) { m += 12; a -= 1; }
      const [ii, ff] = boundsMes(a, m);
      const r = await calcularPeriodo(ii, ff, catTi, catCred);
      serie.push({ ano_mes: `${a}-${String(m).padStart(2, '0')}`, taxa: r.taxa, entradas: r.entradas, poupanca: r.poupanca });
    }
    res.serie_12m = serie;
  }
  return json(res);
}

// ── Pirâmide de Maslow (porto de maslow.py) ──
const CAMADAS_NOMES: Record<number, string> = { 1: 'Sobrevivência', 2: 'Dignidade', 3: 'Discricionário hedónico', 4: 'Investimento futuro', 5: 'Dívida (custo)' };
const CAMADAS_CORES: Record<number, string> = { 1: '#dc2626', 2: '#f59e0b', 3: '#fbbf24', 4: '#10b981', 5: '#7c3aed' };

function classificaHu(racio: number | null): string {
  if (racio === null) return 'sem_dados';
  if (racio < 10) return 'austero';
  if (racio <= 25) return 'equilibrado';
  if (racio <= 35) return 'gastador';
  return 'desequilibrado';
}

export async function maslow(url: URL): Promise<Response> {
  const anoMes = url.searchParams.get('mes') ?? hojeISO().slice(0, 7);
  const [ano, mes] = anoMesParts(anoMes);
  const [inicio, fim] = boundsMes(ano, mes);
  const cats = await sql<CatFull[]>`SELECT id, nome, cor, camada_maslow, peso_hedonico FROM categorias`;
  const catsById = new Map(cats.map((c) => [c.id, c]));
  const catsByNome = new Map(cats.map((c) => [c.nome, c]));
  const catTi = (await catId('Transferências Internas'));

  const trans = await sql<TRow[]>`
    SELECT valor, categoria_id, descricao, estado_transferencia FROM transacoes WHERE data >= ${inicio} AND data < ${fim}
  `;
  const entradasTotal = trans.filter((t) => t.valor > 0 && t.categoria_id !== catTi && t.estado_transferencia !== 'pendente').reduce((s, t) => s + t.valor, 0);

  type Camada = { centimos: number; transacoes: number; categorias: Map<string, number> };
  const porCamada = new Map<number, Camada>();
  const getC = (n: number): Camada => {
    let c = porCamada.get(n);
    if (!c) { c = { centimos: 0, transacoes: 0, categorias: new Map() }; porCamada.set(n, c); }
    return c;
  };
  let saidasTotal = 0;
  for (const t of trans) {
    if (t.valor >= 0) continue;
    if (t.estado_transferencia === 'pendente') continue;
    const cat = catsById.get(t.categoria_id as number);
    if (!cat) continue;
    if (cat.id === catTi) continue;
    const camada = cat.camada_maslow || 3;
    const valorAbs = -t.valor;
    const c = getC(camada);
    c.centimos += valorAbs; c.transacoes += 1;
    c.categorias.set(cat.nome, (c.categorias.get(cat.nome) ?? 0) + valorAbs);
    saidasTotal += valorAbs;
  }

  // Investimento futuro via transferencias internas para corretora
  let invest = 0;
  for (const t of trans) {
    if (t.categoria_id === catTi && t.valor < 0) {
      const d = (t.descricao ?? '').toLowerCase();
      if (['trade republic', 'xtb', 'corretora', 'invest'].some((k) => d.includes(k))) invest += -t.valor;
    }
  }
  if (invest > 0) {
    const c = getC(4);
    c.centimos += invest;
    c.categorias.set('Investimento (transferência)', (c.categorias.get('Investimento (transferência)') ?? 0) + invest);
  }

  // Racio H/U sobre camadas 1-3
  let hedonico = 0, utilitario = 0;
  for (const camada of [1, 2, 3]) {
    const c = getC(camada);
    for (const [nomeCat, val] of c.categorias) {
      const peso = catsByNome.get(nomeCat)?.peso_hedonico ?? 0.5;
      hedonico += val * peso;
      utilitario += val * (1 - peso);
    }
  }
  const racioHu = utilitario > 0 ? hedonico / utilitario * 100 : null;

  const camadasLista = [1, 2, 3, 4, 5].map((cn) => {
    const det = getC(cn);
    const pctSaidas = saidasTotal > 0 ? det.centimos / saidasTotal * 100 : 0;
    const pctRend = entradasTotal > 0 ? det.centimos / entradasTotal * 100 : null;
    const top = [...det.categorias.entries()]
      .map(([nome, v]) => ({ nome, valor: centimosToEur(v), centimos: v }))
      .sort((a, b) => b.centimos - a.centimos).slice(0, 5);
    return {
      camada: cn, nome: CAMADAS_NOMES[cn], cor: CAMADAS_CORES[cn],
      valor: centimosToEur(det.centimos), centimos: det.centimos, transacoes: det.transacoes,
      pct_saidas: Math.round(pctSaidas * 10) / 10,
      pct_rendimento: pctRend !== null ? Math.round(pctRend * 10) / 10 : null,
      top_categorias: top,
    };
  });

  const pct1 = camadasLista[0].pct_saidas, pct4 = camadasLista[3].pct_saidas, pct5 = camadasLista[4].pct_saidas;
  let saude: string, msg: string;
  if (pct1 > 70) { saude = 'precario'; msg = `${Math.round(pct1)}% das saídas vão para Sobrevivência. Modo precário.`; }
  else if (pct4 < 5) { saude = 'frágil'; msg = 'Pouco investimento futuro — base de poupança fina.'; }
  else if (pct5 > 8) { saude = 'sangrante'; msg = `${Math.round(pct5)}% em Dívida — o "imposto da pobreza" está caro.`; }
  else if (pct4 >= 20) { saude = 'construtor'; msg = `${Math.round(pct4)}% para Investimento futuro — estás a construir.`; }
  else { saude = 'estavel'; msg = 'Distribuição equilibrada.'; }

  return json({
    ano_mes: anoMes,
    entradas: centimosToEur(entradasTotal),
    saidas: centimosToEur(saidasTotal),
    saidas_centimos: saidasTotal,
    camadas: camadasLista,
    racio_hu: {
      hedonico: centimosToEur(Math.trunc(hedonico)),
      utilitario: centimosToEur(Math.trunc(utilitario)),
      racio_pct: racioHu !== null ? Math.round(racioHu * 10) / 10 : null,
      estado: classificaHu(racioHu),
      referencia: '15-25% (classe média PT equilibrada)',
    },
    saude, mensagem: msg,
  });
}

// ── Anomalias (porto de anomalias.py) ──
export async function anomalias(url: URL): Promise<Response> {
  return json(await dadosAnomalias(parseInt(url.searchParams.get('meses') ?? '6')));
}

// deno-lint-ignore no-explicit-any
export async function dadosAnomalias(meses = 6): Promise<any[]> {
  const [yHoje, mHoje] = hojeISO().split('-').map(Number);
  const catTi = await catId('Transferências Internas');
  const catCred = await catId('Créditos');

  let a = yHoje, m = mHoje;
  for (let i = 0; i < meses; i++) {
    if (m > 1) { m -= 1; } else { m = 12; a -= 1; }
  }
  const desde = `${a}-${String(m).padStart(2, '0')}-01`;

  const trans = await sql<{ valor: number; categoria_id: number | null; data: Date; estado_transferencia: string | null }[]>`
    SELECT valor, categoria_id, data, estado_transferencia FROM transacoes WHERE data >= ${desde} AND valor < 0
  `;
  const cats = await sql<{ id: number; nome: string; cor: string }[]>`SELECT id, nome, cor FROM categorias`;
  const catsById = new Map(cats.map((c) => [c.id, c]));

  const gastos = new Map<number, Map<string, number>>();
  for (const t of trans) {
    if (t.categoria_id === null || t.categoria_id === catTi || t.categoria_id === catCred) continue;
    if (t.estado_transferencia === 'pendente') continue;
    const d = new Date(t.data);
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    let porMes = gastos.get(t.categoria_id);
    if (!porMes) { porMes = new Map(); gastos.set(t.categoria_id, porMes); }
    porMes.set(ym, (porMes.get(ym) ?? 0) + (-t.valor));
  }

  const ymActual = `${yHoje}-${String(mHoje).padStart(2, '0')}`;
  const out = [];
  for (const [catIdN, porMes] of gastos) {
    const actual = porMes.get(ymActual) ?? 0;
    const historico = [...porMes.entries()].filter(([k]) => k !== ymActual).map(([, v]) => v);
    if (historico.length < 3 || actual < 3000) continue;
    const media = historico.reduce((s, v) => s + v, 0) / historico.length;
    const variancia = historico.reduce((s, v) => s + (v - media) ** 2, 0) / historico.length;
    const sigma = Math.sqrt(variancia);
    if (sigma === 0) continue;
    const z = (actual - media) / sigma;
    if (z >= 2.0 && actual > media) {
      const cat = catsById.get(catIdN);
      out.push({
        categoria_id: catIdN,
        categoria_nome: cat?.nome ?? '?',
        categoria_cor: cat?.cor ?? '#94a3b8',
        gasto_actual: centimosToEur(actual),
        media: centimosToEur(Math.trunc(media)),
        desvio: centimosToEur(Math.trunc(sigma)),
        z_score: Math.round(z * 100) / 100,
        severidade: z >= 3 ? 'alta' : 'media',
        delta_eur: centimosToEur(actual - Math.trunc(media)),
      });
    }
  }
  out.sort((x, y) => y.z_score - x.z_score);
  return out;
}

// ── Resumo enriquecido de categorias do mês (porto de api_categorias_resumo_mes) ──
const EXCLUIR_RESUMO = ['Transferências Internas', 'Créditos', 'Transferências para Terceiros', 'Reembolsos', 'Ajuste de Reconciliação'];

export async function resumoMes(anoMes: string): Promise<Response> {
  const catsExcl = (await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = ANY(${EXCLUIR_RESUMO})`).map((c) => c.id);
  const base = await dadosConsumoMes(anoMes);
  const [ano, mes] = anoMes.split('-').map(Number);
  const [inicioMes, fimMes] = boundsMes(ano, mes);

  // NOT (categoria_id = ANY(excl)) replica ~in_ do Python (null tambem excluido).
  async function somaReal(ini: string, fim: string): Promise<number> {
    const [{ s }] = await sql<{ s: number }[]>`
      SELECT COALESCE(SUM(valor), 0)::int AS s FROM transacoes
      WHERE data >= ${ini} AND data < ${fim} AND valor < 0 AND NOT (categoria_id = ANY(${catsExcl}))`;
    return -s;
  }

  const [pAno, pMes] = mes > 1 ? [ano, mes - 1] : [ano - 1, 12];
  const [iniPrev] = boundsMes(pAno, pMes);
  const gastoPrev = await somaReal(iniPrev, inicioMes);

  // Média 3M por categoria
  let i3 = inicioMes;
  for (let k = 0; k < 3; k++) { const d = new Date(i3 + 'T00:00:00Z'); const y = d.getUTCMonth() === 0 ? d.getUTCFullYear() - 1 : d.getUTCFullYear(); const mm = d.getUTCMonth() === 0 ? 12 : d.getUTCMonth(); i3 = `${y}-${String(mm).padStart(2, '0')}-01`; }
  const rows3m = await sql<{ categoria_id: number | null; s: number }[]>`
    SELECT categoria_id, SUM(valor)::int AS s FROM transacoes
    WHERE data >= ${i3} AND data < ${inicioMes} AND valor < 0 GROUP BY categoria_id`;
  const media3m = new Map<number | null, number>();
  for (const r of rows3m) media3m.set(r.categoria_id, -(r.s ?? 0) / 3);

  // Top 3 comerciantes por categoria
  const trans = await sql<{ categoria_id: number | null; valor: number; descricao: string }[]>`
    SELECT categoria_id, valor, descricao FROM transacoes WHERE data >= ${inicioMes} AND data < ${fimMes} AND valor < 0`;
  const grupos = new Map<number, Map<string, number>>();
  for (const t of trans) {
    if (t.categoria_id === null || catsExcl.includes(t.categoria_id)) continue;
    const g = grupos.get(t.categoria_id) ?? new Map<string, number>();
    const norm = normalizarDescritivo(t.descricao);
    g.set(norm, (g.get(norm) ?? 0) + Math.abs(t.valor));
    grupos.set(t.categoria_id, g);
  }
  const topPorCat = new Map<number, { comerciante: string; valor: number }[]>();
  for (const [cid, g] of grupos) {
    const top = [...g.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, v]) => ({ comerciante: k ? (k.charAt(0).toUpperCase() + k.slice(1)).slice(0, 35) : '(sem nome)', valor: centimosToEur(v) }));
    topPorCat.set(cid, top);
  }

  const cats = await sql<{ id: number; camada_maslow: number; peso_hedonico: number }[]>`SELECT id, camada_maslow, peso_hedonico FROM categorias`;
  const catsById = new Map(cats.map((c) => [c.id, c]));

  // deno-lint-ignore no-explicit-any
  const filtradas = (base.categorias as any[]).filter((c) => !catsExcl.includes(c.categoria_id));
  // deno-lint-ignore no-explicit-any
  const fixas: any[] = [], variaveis: any[] = [];
  for (const c of filtradas) {
    const cdb = catsById.get(c.categoria_id);
    const m3 = media3m.get(c.categoria_id) ?? 0;
    c.camada_maslow = cdb?.camada_maslow ?? 3;
    c.peso_hedonico = cdb?.peso_hedonico ?? 0.5;
    c.media_3m = centimosToEur(Math.trunc(m3));
    c.delta_pct = m3 > 0 ? Math.round((c.gasto_centimos - m3) / m3 * 100) : null;
    c.top_comerciantes = topPorCat.get(c.categoria_id) ?? [];
    (c.fixa ? fixas : variaveis).push(c);
  }
  fixas.sort((a, b) => b.gasto - a.gasto);
  variaveis.sort((a, b) => b.gasto - a.gasto);
  const totalReal = centimosToEur(await somaReal(inicioMes, fimMes));
  const totalPrev = centimosToEur(Math.trunc(gastoPrev));

  return json({
    ano_mes: anoMes, total_gasto: totalReal, total_gasto_anterior: totalPrev,
    delta_total_pct: totalPrev > 0 ? Math.round((totalReal - totalPrev) / totalPrev * 100) : null,
    fixas, variaveis,
    total_fixas: fixas.reduce((s, c) => s + c.gasto, 0),
    total_variaveis: variaveis.reduce((s, c) => s + c.gasto, 0),
  });
}
