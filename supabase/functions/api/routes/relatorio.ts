// Relatorio mensal analitico. Devolve series mensais desde MEDIA_DESDE (o cliente calcula a base
// escolhida: media 3M, 6M ou mes anterior), o destino da poupanca, o ritmo diario, comerciantes,
// transaccoes atipicas, recorrentes, custos financeiros, oportunidades, projeccao e qualidade dos dados.
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { mesFinanceiroBounds, mesFinanceiroRotulo, mesFinanceiroSeguinte, labelMesFinanceiroPt } from '../../_shared/periodo.ts';
import { carregarCatIds, isEntradaReal, isSaidaReal } from '../../_shared/regras.ts';
import { normalizarDescritivo } from '../../_shared/texto.ts';
import { EMPREGADA_MENSAL_CENTIMOS, catsEmpregada, mesesComEmpregada } from '../../_shared/empregada.ts';
import { liquidezPropria, objectivoEmergencia } from '../../_shared/liquidez.ts';
import { maslow } from './financas.ts';
import { subscricoes as subscricoesResp, calcRecorrencias } from './forecast.ts';
import { narrativaMes } from './narrativa.ts';
import { otimizacao } from './analise.ts';

// Antes de Junho/2026 os dados nao sao comparaveis (extractos incompletos, outra estrutura de gastos).
export const MEDIA_DESDE = '2026-06';
export const TAXA_POUPANCA_ALVO = 30;

// Destino da poupanca: a Trade Republic e o BPI sao reserva; o investido vem do extracto da XTB.
const CONTAS_RESERVA = ['bpi', 'trade_republic'];
const CONTAS_ORDEM = ['santander', 'bankinter'];
const XTB_DESCRITIVO = '50422508-';
const BLOCOS: Record<number, string> = {
  1: 'Essencial', 2: 'Necessidades correntes', 3: 'Estilo de vida', 4: 'Negócio e investimento', 5: 'Dívida e custos financeiros',
};
const DIVIDA = ['Crédito Casa', 'Empréstimos'];
// Credito habitacao transferido em Out/2026: o contrato antigo (Santander ...183096) foi liquidado.
// Ate aparecer o primeiro debito do contrato novo, a projeccao usa a prestacao indicada.
const PRESTACOES_PREVISTAS = [{ categoria: 'Crédito Casa', valor: 1068, desde: '2026-10-15', contratoAntigo: '317896183096' }];
const TAXAS = /^(Comissões Bancárias|Imposto Selo Cartão)$/;

const r2 = (n: number) => Math.round(n * 100) / 100;
const eur = (c: number) => r2(c / 100);
const isoDe = (d: Date) => new Date(d).toISOString().slice(0, 10);
const nDia = (iso: string) => Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000);

interface Tx {
  id: number; data: Date; valor: number; conta: string; descricao: string;
  categoria_id: number | null; estado_transferencia: string | null; extraordinaria: boolean;
}
interface Cat { id: number; nome: string; cor: string; camada_maslow: number | null; fixa: boolean | null; grupo: string | null }
interface Serie { v: number[]; n: number[] }

// Leitura anual: mesmo calculo, com a serie desde opts.desde e os totais (comerciantes, maiores movimentos,
// qualidade, operacoes de capital) sobre todos os meses em vez do mes seleccionado.
export async function relatorioMensal(anoMes: string, opts: { desde?: string; anual?: boolean } = {}): Promise<Response> {
  const anual = Boolean(opts.anual);
  const hoje = hojeISO();
  const actual = mesFinanceiroRotulo(hoje);
  const meses: string[] = [];
  for (let m = opts.desde ?? (anoMes < MEDIA_DESDE ? anoMes : MEDIA_DESDE); m <= anoMes; m = mesFinanceiroSeguinte(m)) meses.push(m);
  const N = meses.length, S = N - 1;
  const bounds = meses.map((m) => mesFinanceiroBounds(m));
  const [ini0] = bounds[0];
  const [iniSel, fimSel] = bounds[S];
  const idx = new Map(meses.map((m, i) => [m, i]));
  const zeros = () => new Array(N).fill(0);
  const mesDe = (d: Date) => idx.get(mesFinanceiroRotulo(isoDe(d)));

  const [trans, cats, ids, ce, depXtb] = await Promise.all([
    sql<Tx[]>`SELECT id, data, valor, conta, descricao, categoria_id, estado_transferencia, extraordinaria FROM transacoes_liquidas
      WHERE data >= ${ini0} AND data < ${fimSel} ORDER BY data, id`,
    sql<Cat[]>`SELECT id, nome, cor, camada_maslow, fixa, grupo FROM categorias`,
    carregarCatIds(),
    catsEmpregada(),
    sql<{ data: Date; valor: number }[]>`SELECT data, valor::float AS valor FROM movimentos_corretora
      WHERE tipo = 'deposito' AND moeda = 'EUR' AND data >= ${ini0} AND data < ${fimSel}`,
  ]);
  const catById = new Map(cats.map((c) => [c.id, c]));

  const rend = new Map<string, number[]>();
  const desp = new Map<number | null, Serie>();
  const serieDe = (id: number | null) => desp.get(id) ?? desp.set(id, { v: zeros(), n: zeros() }).get(id)!;
  const capital = { entradas: zeros(), saidas: zeros() };
  const capitalMov: { data: string; descricao: string; conta: string; valor: number }[] = [];
  const extra = zeros(), extraMov: { data: string; descricao: string; conta: string; valor: number }[] = [];
  const investido = zeros(), reserva = zeros(), xtbBanco = zeros(), taxasMes = zeros();
  const nDias = bounds.map(([a, b]) => nDia(b) - nDia(a));
  const diario = meses.map((_, i) => ({ fixo: new Array(nDias[i]).fill(0), variavel: new Array(nDias[i]).fill(0) }));
  const semana = meses.map(() => new Array(7).fill(0));
  const comerc = new Map<string, { nome: string; cat: number | null } & Serie>();
  const taxasLista = new Map<string, { descricao: string; total: number; n: number }>();
  const saidasSel: { data: string; descricao: string; categoria_id: number | null; valor: number }[] = [];
  const qual = { total: 0, sem_categoria: 0, pendentes: 0 };

  for (const t of trans) {
    const i = mesDe(t.data);
    if (i === undefined) continue;
    if (i === S || anual) {
      qual.total++;
      if (t.categoria_id == null) qual.sem_categoria++;
      if (t.estado_transferencia === 'pendente') qual.pendentes++;
    }
    if (ids.operacoesCapital && t.categoria_id === ids.operacoesCapital) {
      if (t.valor > 0) capital.entradas[i] += t.valor; else capital.saidas[i] += -t.valor;
      if (i === S || anual) capitalMov.push({ data: isoDe(t.data), descricao: t.descricao, conta: t.conta, valor: eur(t.valor) });
      continue;
    }
    if (t.categoria_id === ids.transferenciasInternas && t.estado_transferencia !== 'pendente') {
      if (CONTAS_RESERVA.includes(t.conta)) reserva[i] += t.valor;
      if (t.valor < 0 && CONTAS_ORDEM.includes(t.conta) && (t.descricao ?? '').includes(XTB_DESCRITIVO)) xtbBanco[i] += -t.valor;
      continue;
    }
    if (isEntradaReal(t, ids)) {
      // Marcada a mao como extraordinaria: fora do resultado e das medias, mostrada a parte.
      if (t.extraordinaria) {
        extra[i] += t.valor;
        if (i === S || anual) extraMov.push({ data: isoDe(t.data), descricao: t.descricao, conta: t.conta, valor: eur(t.valor) });
        continue;
      }
      const nome = catById.get(t.categoria_id as number)?.nome ?? 'Sem categoria';
      (rend.get(nome) ?? rend.set(nome, zeros()).get(nome)!)[i] += t.valor;
      continue;
    }
    if (!isSaidaReal(t, ids)) continue;
    const v = -t.valor, cat = catById.get(t.categoria_id as number);
    const s = serieDe(t.categoria_id);
    s.v[i] += v; s.n[i] += 1;
    if (TAXAS.test(cat?.nome ?? '') || /\bJUROS\b/i.test(t.descricao)) {
      taxasMes[i] += v;
      const k = normalizarDescritivo(t.descricao) || t.descricao;
      const g = taxasLista.get(k) ?? taxasLista.set(k, { descricao: t.descricao, total: 0, n: 0 }).get(k)!;
      g.total += v; g.n += 1;
    }
    const d = nDia(isoDe(t.data)) - nDia(bounds[i][0]);
    if (d >= 0 && d < nDias[i]) {
      if (cat?.fixa) diario[i].fixo[d] += v;
      else { diario[i].variavel[d] += v; semana[i][(new Date(t.data).getUTCDay() + 6) % 7] += v; }
    }
    const norm = normalizarDescritivo(t.descricao) || t.descricao;
    const c = comerc.get(norm) ?? comerc.set(norm, { nome: t.descricao, cat: t.categoria_id, v: zeros(), n: zeros() }).get(norm)!;
    c.v[i] += v; c.n[i] += 1;
    if (i === S || anual) saidasSel.push({ data: isoDe(t.data), descricao: t.descricao, categoria_id: t.categoria_id, valor: v });
  }
  for (const d of depXtb) {
    const i = mesDe(d.data);
    if (i !== undefined) investido[i] += Math.round(Number(d.valor) * 100);
  }
  // Empregada paga em numerario: valor fixo mensal passa dos Levantamentos para a Empregada.
  if (ce) bounds.forEach(([a, b], i) => {
    const val = EMPREGADA_MENSAL_CENTIMOS * mesesComEmpregada(a, b);
    if (!val) return;
    serieDe(ce.empregada.id).v[i] += val;
    serieDe(ce.levantamentos.id).v[i] -= val;
  });

  const nomeCat = (id: number | null) => (id != null ? catById.get(id)?.nome : null) ?? 'Sem categoria';
  const categorias = [...desp.entries()].map(([id, s]) => {
    const c = id != null ? catById.get(id) : undefined;
    const camada = c?.camada_maslow || 3;
    return {
      id, nome: c?.nome ?? 'Sem categoria', cor: c?.cor ?? '#94a3b8', camada, bloco: BLOCOS[camada] ?? BLOCOS[3], grupo: c?.grupo ?? 'Outros',
      fixa: Boolean(c?.fixa), divida: DIVIDA.includes(c?.nome ?? ''), valores: s.v.map(eur), n: s.n,
    };
  }).filter((c) => c.valores.some((v) => Math.abs(v) >= 0.01))
    .sort((a, b) => a.camada - b.camada || b.valores[S] - a.valores[S]);

  // Base para atipicas: meses completos anteriores ao seleccionado (ate 6).
  const baseIdx = meses.map((m, i) => ({ m, i })).filter((x) => x.i < S && x.m < actual).slice(-6).map((x) => x.i);
  const atipicas: { tipo: string; data: string | null; descricao: string; categoria: string; valor: number; sinal: string; peso: number }[] = [];
  if (baseIdx.length && !anual) {
    for (const t of saidasSel) {
      const c = t.categoria_id != null ? catById.get(t.categoria_id) : undefined;
      if (c?.fixa) continue;
      const s = desp.get(t.categoria_id);
      const n = s ? baseIdx.reduce((a, i) => a + s.n[i], 0) : 0;
      if (!s || n < 3) continue;
      const ticket = baseIdx.reduce((a, i) => a + s.v[i], 0) / n;
      if (t.valor >= 3000 && t.valor >= 2 * ticket) {
        atipicas.push({ tipo: 'valor', data: t.data, descricao: t.descricao, categoria: nomeCat(t.categoria_id), valor: eur(t.valor),
          sinal: `${(t.valor / ticket).toFixed(1).replace('.', ',')}× o ticket médio`, peso: t.valor / ticket });
      }
    }
    for (const c of comerc.values()) {
      const media = baseIdx.reduce((a, i) => a + c.n[i], 0) / baseIdx.length;
      if (c.n[S] >= 4 && c.n[S] >= 2 * Math.max(media, 1)) {
        atipicas.push({ tipo: 'frequencia', data: null, descricao: c.nome, categoria: nomeCat(c.cat), valor: eur(c.v[S]),
          sinal: `${c.n[S]} vezes (média ${media.toFixed(1).replace('.', ',')})`, peso: c.n[S] / Math.max(media, 0.5) });
      }
    }
    atipicas.sort((a, b) => b.peso - a.peso);
  }

  const somaV = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const comerciantes = [...comerc.values()].filter((c) => (anual ? somaV(c.v) : c.v[S]) > 0)
    .sort((a, b) => anual ? somaV(b.v) - somaV(a.v) : b.v[S] - a.v[S]).slice(0, anual ? 12 : 10)
    .map((c) => ({ nome: c.nome, categoria: nomeCat(c.cat), valores: c.v.map(eur), n: c.n }));

  // Recorrentes activas, com variacao de preco e inicio recente (pela serie desde MEDIA_DESDE).
  const subs = await (await subscricoesResp()).json();
  const historico = new Map<string, { data: string; v: number }[]>();
  for (const t of trans) {
    if (t.valor >= 0) continue;
    const k = normalizarDescritivo(t.descricao);
    (historico.get(k) ?? historico.set(k, []).get(k)!).push({ data: isoDe(t.data), v: -t.valor });
  }
  const recentes = mesFinanceiroBounds(meses[Math.max(0, N - 3)])[0];
  const recorrentes = (subs.activas?.lista ?? []).map((r: { descritivo: string; norm: string; valor_medio: number; categoria_nome: string | null; ultimo_movimento: string }) => {
    const h = historico.get(r.norm) ?? [];
    const ult = h.at(-1), ant = h.at(-2);
    let estado = '', antes: number | null = null, desde: string | null = null;
    if (ult && ant && ult.v > ant.v * 1.01) { estado = 'subiu'; antes = eur(ant.v); }
    else if (h.length && h[0].data >= recentes && meses[0] < recentes) { estado = 'recente'; desde = h[0].data; }
    return { descritivo: r.descritivo, categoria: r.categoria_nome, valor: ult ? eur(ult.v) : r.valor_medio, ultimo: r.ultimo_movimento, estado, antes, desde };
  });

  // Proximo mes: debitos recorrentes com data prevista dentro dele.
  const prox = mesFinanceiroSeguinte(anoMes);
  const [iniP, fimP] = mesFinanceiroBounds(prox);
  const debitos = prox >= actual && !anual
    ? (await calcRecorrencias(6)).filter((r) => r.proxima_ocorrencia >= iniP && r.proxima_ocorrencia < fimP
        && (r.categoria_fixa || r.categoria_nome === 'Subscrições') && r.valor_medio >= 1)
      .map((r) => ({ data: r.proxima_ocorrencia, descritivo: r.descritivo, categoria: r.categoria_nome, valor: r.valor_medio }))
      .sort((a, b) => a.data.localeCompare(b.data))
    : [];

  // Prestacoes de contratos novos: valor previsto ate ao primeiro debito real.
  const projecaoAjustes = anual ? [] : await Promise.all(PRESTACOES_PREVISTAS.map(async (p) => {
    const debitos = await sql<{ data: Date; valor: number; descricao: string }[]>`
      SELECT t.data, t.valor, t.descricao FROM transacoes t JOIN categorias c ON c.id = t.categoria_id
      WHERE c.nome = ${p.categoria} AND t.valor < 0 AND t.data >= ${p.desde} ORDER BY t.data`;
    const novos = debitos.filter((t) => !(t.descricao ?? '').includes(p.contratoAntigo));
    if (!novos.length) return { categoria: p.categoria, valor: p.valor, origem: 'previsto' };
    const ultimoMes = mesFinanceiroRotulo(isoDe(novos[novos.length - 1].data));
    const doMes = debitos.filter((t) => mesFinanceiroRotulo(isoDe(t.data)) === ultimoMes);
    return { categoria: p.categoria, valor: eur(-doMes.reduce((a, t) => a + t.valor, 0)), origem: 'real', mes: ultimoMes };
  }));

  // Qualidade: % dos dias do mes cobertos pelos extractos de cada conta.
  const fimCob = fimSel < hoje ? fimSel : hoje;
  const [imps, facturas] = await Promise.all([
    sql<{ banco: string; ini: string; fim: string }[]>`
      SELECT banco, to_char(periodo_inicio, 'YYYY-MM-DD') AS ini, to_char(periodo_fim, 'YYYY-MM-DD') AS fim FROM importacoes
      WHERE periodo_inicio IS NOT NULL AND COALESCE(tipo, '') <> 'xtb'`,
    sql<{ cartao: string; estado: string; valor_centimos: number }[]>`
      SELECT cartao, estado, valor_centimos FROM facturas_cartao WHERE data_fecho >= ${anual ? ini0 : iniSel} AND data_fecho < ${fimSel} ORDER BY cartao`,
  ]);
  // So contas com extracto recente (acaba ate 45 dias antes do inicio do mes, ou depois): as fechadas nao contam.
  const iniCob = anual ? ini0 : iniSel;
  const limiteActivas = nDia(iniCob) - 45;
  const activas = [...new Set(imps.filter((p) => nDia(p.fim) >= limiteActivas).map((p) => p.banco))].sort();
  const cobertura = activas.map((banco) => {
    const dias = new Set<number>();
    for (const p of imps.filter((x) => x.banco === banco)) for (let d = nDia(p.ini); d <= nDia(p.fim); d++) dias.add(d);
    let cob = 0, total = 0;
    for (let d = nDia(iniCob); d < nDia(fimCob); d++) { total++; if (dias.has(d)) cob++; }
    return { conta: banco, pct: total ? Math.round(cob / total * 100) : null };
  });

  const feP = await objectivoEmergencia();
  const feObjetivo: { meses: number; despesa_mensal: number } | null = feP.alvo > 0 ? { meses: feP.meses, despesa_mensal: feP.despesa_mensal } : null;

  const [liq, mas, narr, otim] = await Promise.all([
    liquidezPropria(),
    anual ? Promise.resolve({}) : maslow(new URL(`http://x/?mes=${anoMes}`)).then((r) => r.json()),
    anual ? Promise.resolve({}) : narrativaMes(new URL(`http://x/?mes=${anoMes}`)).then((r) => r.json()).catch(() => ({})),
    otimizacao(MEDIA_DESDE).then((r) => r.json()),
  ]);

  return json({
    ano_mes: anoMes,
    label: labelMesFinanceiroPt(anoMes),
    periodo: { inicio: anual ? ini0 : iniSel, fim: isoDe(new Date(Date.parse(fimSel + 'T00:00:00Z') - 86400000)) },
    dias: anual ? nDias.reduce((a, b) => a + b, 0) : nDias[S],
    parcial: anoMes >= actual,
    media_desde: MEDIA_DESDE,
    alvo_taxa: TAXA_POUPANCA_ALVO,
    meses,
    meses_base: meses.filter((m, i) => i < S && m < actual),
    rendimentos: [...rend.entries()].map(([nome, v]) => ({ nome, valores: v.map(eur) }))
      .filter((r) => r.valores.some((v) => v !== 0)).sort((a, b) => b.valores[S] - a.valores[S]),
    categorias,
    capital: { entradas: capital.entradas.map(eur), saidas: capital.saidas.map(eur), movimentos: capitalMov },
    extraordinarias: { valores: extra.map(eur), movimentos: extraMov },
    destino: { investido: investido.map(eur), reserva: reserva.map(eur), xtb_banco: xtbBanco.map(eur) },
    diario: diario.map((d) => ({ fixo: d.fixo.map(eur), variavel: d.variavel.map(eur) })),
    semana: semana.map((s) => s.map(eur)),
    comerciantes,
    atipicas: atipicas.slice(0, 8),
    anual,
    maiores: anual ? saidasSel.slice().sort((a, b) => b.valor - a.valor).slice(0, 10)
      .map((t) => ({ data: t.data, descricao: t.descricao, categoria: nomeCat(t.categoria_id), valor: eur(t.valor) })) : [],
    recorrentes,
    recorrentes_esquecidas: (subs.esquecidas ?? []).length,
    custos_financeiros: {
      mensal: taxasMes.map(eur),
      lista: [...taxasLista.values()].sort((a, b) => b.total - a.total).slice(0, 8)
        .map((g) => ({ descricao: g.descricao, total: eur(g.total), n: g.n })),
    },
    oportunidades: { medidas: otim.medidas ?? [], potencial_anual: otim.potencial_anual ?? 0, base_meses: otim.base_meses ?? [] },
    proximo: { ano_mes: prox, label: labelMesFinanceiroPt(prox), debitos, ajustes: projecaoAjustes },
    indicadores: { liquidez_propria: liq.propria, fe_objetivo: feObjetivo, racio_hu: mas.racio_hu ?? null },
    qualidade: {
      cobertura, movimentos: qual.total, sem_categoria: qual.sem_categoria, transferencias_pendentes: qual.pendentes,
      facturas: facturas.map((f) => ({ cartao: f.cartao, estado: f.estado, valor: eur(f.valor_centimos) })),
    },
    narrativa: narr.texto ?? null,
  });
}
