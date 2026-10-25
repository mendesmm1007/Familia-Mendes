// Reconciliação, checklist de importações e regras de categoria.
// Porto de reconciliacao.py, api.py (checklist), RegraCategoria.
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { urlAssinado } from '../../_shared/storage.ts';

async function catId(nome: string): Promise<number | null> {
  const r = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = ${nome} LIMIT 1`;
  return r[0]?.id ?? null;
}

// Σ valores de transacoes da conta em (inicioExcl, fimIncl].
async function somaMovimentos(conta: string, inicioExcl: string | null, fimIncl: string): Promise<number> {
  if (inicioExcl) {
    const [{ s }] = await sql<{ s: number }[]>`
      SELECT COALESCE(SUM(valor), 0)::int AS s FROM transacoes
      WHERE conta = ${conta} AND data > ${inicioExcl} AND data <= ${fimIncl}`;
    return s;
  }
  const [{ s }] = await sql<{ s: number }[]>`
    SELECT COALESCE(SUM(valor), 0)::int AS s FROM transacoes WHERE conta = ${conta} AND data <= ${fimIncl}`;
  return s;
}

interface SnapRow { data: Date; saldo_centimos: number }

// deno-lint-ignore no-explicit-any
async function reconciliarTemporal(conta: string): Promise<any> {
  const snaps = await sql<SnapRow[]>`SELECT data, saldo_centimos FROM snapshots_saldo WHERE conta = ${conta} ORDER BY data`;
  if (!snaps.length) return { conta, estado: 'sem_snapshots', delta_centimos: 0 };
  const iso = (d: Date) => new Date(d).toISOString().slice(0, 10);
  if (snaps.length === 1) {
    const s = snaps[0];
    const soma = await somaMovimentos(conta, null, iso(s.data));
    return { conta, estado: 'unico_snapshot', snapshot_data: iso(s.data), snapshot_saldo: centimosToEur(s.saldo_centimos), soma_movimentos_ate: centimosToEur(soma), delta_centimos: 0, delta: 0 };
  }
  const sa = snaps[snaps.length - 2], sn = snaps[snaps.length - 1];
  const soma = await somaMovimentos(conta, iso(sa.data), iso(sn.data));
  const esperado = sa.saldo_centimos + soma;
  const delta = sn.saldo_centimos - esperado;
  return {
    conta, estado: Math.abs(delta) <= 1 ? 'ok' : 'gap',
    snapshot_anterior_data: iso(sa.data), snapshot_anterior_saldo: centimosToEur(sa.saldo_centimos),
    snapshot_actual_data: iso(sn.data), snapshot_actual_saldo: centimosToEur(sn.saldo_centimos),
    soma_movimentos: centimosToEur(soma), esperado: centimosToEur(esperado), delta_centimos: delta, delta: centimosToEur(delta),
  };
}

// deno-lint-ignore no-explicit-any
async function reconciliarHistorico(conta: string): Promise<any> {
  const [sc] = await sql<{ saldo_centimos: number }[]>`SELECT saldo_centimos FROM saldos_conta WHERE conta = ${conta} LIMIT 1`;
  if (!sc) return { conta, estado: 'sem_conta', delta_centimos: 0 };
  const [snap] = await sql<SnapRow[]>`SELECT data, saldo_centimos FROM snapshots_saldo WHERE conta = ${conta} ORDER BY data LIMIT 1`;
  if (!snap) return { conta, estado: 'sem_snapshots', delta_centimos: 0 };
  const iso = new Date(snap.data).toISOString().slice(0, 10);
  const soma = await somaMovimentos(conta, iso, hojeISO());
  const esperado = snap.saldo_centimos + soma;
  const delta = sc.saldo_centimos - esperado;
  return {
    conta, estado: Math.abs(delta) <= 1 ? 'ok' : 'drift',
    snapshot_inicial_data: iso, snapshot_inicial_saldo: centimosToEur(snap.saldo_centimos),
    soma_movimentos_desde_entao: centimosToEur(soma), esperado: centimosToEur(esperado),
    saldo_actual: centimosToEur(sc.saldo_centimos), delta_centimos: delta, delta: centimosToEur(delta),
  };
}

// deno-lint-ignore no-explicit-any
async function reconciliarCruzado(): Promise<any> {
  const catCred = await catId('Créditos');
  if (!catCred) return [];
  const pagamentos = await sql<{ valor: number; factura_cartao_id: number | null }[]>`
    SELECT valor, factura_cartao_id FROM transacoes WHERE categoria_id = ${catCred} AND valor < 0`;
  const relevantes = pagamentos.filter((p) => -p.valor >= 100);
  const somaPag = -relevantes.reduce((s, p) => s + p.valor, 0);
  const facturas = await sql<{ valor_centimos: number; valor_pago_centimos: number; estado: string }[]>`
    SELECT valor_centimos, valor_pago_centimos, estado FROM facturas_cartao`;
  const somaAloc = facturas.reduce((s, f) => s + f.valor_pago_centimos, 0);
  const somaPagas = facturas.filter((f) => f.estado === 'paga').reduce((s, f) => s + f.valor_centimos, 0);
  const delta = somaPag - somaAloc;
  const credito = Math.max(0, delta);
  const estado = Math.abs(delta) <= 100 ? 'ok' : (delta > 0 ? 'credito_adiantado' : 'gap');
  return {
    soma_pagamentos_centimos: somaPag, soma_pagamentos: centimosToEur(somaPag),
    soma_alocado_a_facturas_centimos: somaAloc, soma_alocado_a_facturas: centimosToEur(somaAloc),
    soma_facturas_totalmente_pagas: centimosToEur(somaPagas),
    delta_centimos: delta, delta: centimosToEur(delta), estado,
    num_pagamentos_por_emparelhar: relevantes.filter((p) => p.factura_cartao_id === null).length,
    credito_adiantado_centimos: credito, credito_adiantado: centimosToEur(credito),
  };
}

export async function reconciliarConta(conta: string): Promise<Response> {
  return json({ temporal: await reconciliarTemporal(conta), historico: await reconciliarHistorico(conta) });
}

// Saude dos dados, a partir dos extractos importados (a validacao linha a linha e feita
// na importacao e por scripts/auditoria_transacoes.py). Mostra o que e accionavel:
// extractos em falta entre periodos, contas sem extracto recente, saldo da app diferente
// do ultimo extracto e facturas de cartao vencidas por pagar.
const NOMES_CONTA_SAUDE: Record<string, string> = {
  santander: 'Santander à ordem', bankinter: 'Bankinter à ordem', trade_republic: 'Trade Republic', bpi: 'BPI ordem',
  credito_santander: 'Cartão Santander', cetelem: 'Cartão Cetelem', bankinter_cc: 'Cartão Bankinter',
};
export async function saudeGlobal(): Promise<Response> {
  const fmt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const hoje = hojeISO();
  const [imps, saldos, snaps, vencidas] = await Promise.all([
    sql<{ banco: string; ini: string; fim: string }[]>`
      SELECT banco, to_char(periodo_inicio, 'YYYY-MM-DD') AS ini, to_char(periodo_fim, 'YYYY-MM-DD') AS fim
      FROM importacoes WHERE periodo_inicio IS NOT NULL AND COALESCE(tipo, '') <> 'xtb' ORDER BY banco, periodo_inicio`,
    sql<{ conta: string; saldo_centimos: number }[]>`SELECT conta, saldo_centimos FROM saldos_conta`,
    sql<{ conta: string; data: string; saldo_centimos: number }[]>`
      SELECT DISTINCT ON (conta) conta, to_char(data, 'YYYY-MM-DD') AS data, saldo_centimos
      FROM snapshots_saldo WHERE origem = 'extracto' ORDER BY conta, data DESC`,
    sql<{ cartao: string; fecho: string; venc: string; valor: number; pago: number }[]>`
      SELECT cartao, to_char(data_fecho, 'YYYY-MM-DD') AS fecho, to_char(data_debito, 'YYYY-MM-DD') AS venc,
             valor_centimos AS valor, valor_pago_centimos AS pago
      FROM facturas_cartao WHERE estado <> 'paga' AND data_debito < ${hoje}`,
  ]);
  // deno-lint-ignore no-explicit-any
  const problemas: any[] = [];
  // deno-lint-ignore no-explicit-any
  const detalhes: Record<string, any> = {};
  let pior = 'verde';
  const subir = (n: string) => { if (n === 'vermelho' || (n === 'amarelo' && pior === 'verde')) pior = n; };
  for (const conta of Object.keys(NOMES_CONTA_SAUDE)) {
    const ps = imps.filter((i) => i.banco === conta);
    if (!ps.length) continue;
    const lacunas: { de: string; ate: string }[] = [];
    let cobertoAte = ps[0].fim;
    for (const p of ps.slice(1)) {
      if ((Date.parse(p.ini) - Date.parse(cobertoAte)) / 86400000 > 3) lacunas.push({ de: cobertoAte, ate: p.ini });
      if (p.fim > cobertoAte) cobertoAte = p.fim;
    }
    const diasSem = Math.round((Date.parse(hoje) - Date.parse(cobertoAte)) / 86400000);
    const snap = snaps.find((x) => x.conta === conta);
    const sc = saldos.find((x) => x.conta === conta);
    const saldoBate = !snap || !sc || conta === 'bankinter_cc' || snap.saldo_centimos === sc.saldo_centimos;
    detalhes[conta] = {
      nome: NOMES_CONTA_SAUDE[conta], ultimo_extracto: cobertoAte, dias_sem_extracto: diasSem, lacunas,
      saldo_app: sc ? centimosToEur(sc.saldo_centimos) : null, saldo_extracto: snap ? centimosToEur(snap.saldo_centimos) : null, saldo_bate: saldoBate,
    };
    for (const l of lacunas) {
      problemas.push({ conta, tipo: 'lacuna', estado: 'amarelo', mensagem: `${NOMES_CONTA_SAUDE[conta]}: falta o extracto de ${fmt(l.de)} a ${fmt(l.ate)}` });
      subir('amarelo');
    }
    if (diasSem > 40) {
      problemas.push({ conta, tipo: 'desactualizado', estado: 'amarelo', mensagem: `${NOMES_CONTA_SAUDE[conta]}: sem extracto desde ${fmt(cobertoAte)} (${diasSem} dias)` });
      subir('amarelo');
    }
    if (!saldoBate) {
      problemas.push({ conta, tipo: 'saldo', estado: 'vermelho', mensagem: `${NOMES_CONTA_SAUDE[conta]}: saldo na app difere do último extracto` });
      subir('vermelho');
    }
  }
  for (const f of vencidas) {
    problemas.push({ conta: f.cartao, tipo: 'factura_vencida', estado: 'vermelho',
      mensagem: `${NOMES_CONTA_SAUDE[f.cartao] ?? f.cartao}: factura de ${fmt(f.fecho)} vencida a ${fmt(f.venc)} por pagar (${centimosToEur(f.valor - f.pago).toFixed(2)} €)` });
    subir('vermelho');
  }
  return json({ estado: pior, problemas, detalhes });
}

// ── Checklist de importações ──
const CONTAS_CHECKLIST = [
  { key: 'santander', label: 'Santander (conta)' }, { key: 'credito_santander', label: 'Santander (CC)' },
  { key: 'bankinter', label: 'Bankinter (conta)' }, { key: 'bankinter_cc', label: 'Bankinter (CC)' },
  { key: 'cetelem', label: 'Cetelem Black' }, { key: 'trade_republic', label: 'Trade Republic' },
  { key: 'bpi', label: 'BPI ordem' },
  { key: 'xtb_eur', label: 'XTB (EUR)' }, { key: 'xtb_usd', label: 'XTB (USD)' },
];

export async function checklistImportacoes(url: URL): Promise<Response> {
  const ano = parseInt(url.searchParams.get('ano') ?? hojeISO().slice(0, 4));
  const iniAno = `${ano}-01-01`, fimAno = `${ano + 1}-01-01`;
  const banco = await sql<{ data: Date; conta: string }[]>`
    SELECT data, conta FROM transacoes WHERE importada = true AND data >= ${iniAno} AND data < ${fimAno}`;
  const xtb = await sql<{ data: Date; moeda: string }[]>`
    SELECT ti.data, a.moeda FROM transacoes_investimento ti JOIN ativos a ON a.id = ti.ativo_id
    WHERE ti.data >= ${iniAno} AND ti.data < ${fimAno}`;
  const importados: Record<string, string[]> = {};
  for (const t of banco) {
    const d = new Date(t.data);
    const k = `${ano}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    (importados[k] ??= []);
    if (!importados[k].includes(t.conta)) importados[k].push(t.conta);
  }
  for (const t of xtb) {
    const d = new Date(t.data);
    const k = `${ano}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const xk = `xtb_${t.moeda.toLowerCase()}`;
    (importados[k] ??= []);
    if (!importados[k].includes(xk)) importados[k].push(xk);
  }
  const [yHoje] = hojeISO().split('-').map(Number);
  const ultimoMes = ano === yHoje ? parseInt(hojeISO().slice(5, 7)) : 12;
  const meses = [];
  for (let m = ultimoMes; m >= 1; m--) meses.push(`${ano}-${String(m).padStart(2, '0')}`);
  const sem_movimentos: Record<string, string[]> = {};
  for (const k of await semMovimentos()) {
    const [conta, mes] = k.split('|');
    if (mes.startsWith(`${ano}-`)) (sem_movimentos[mes] ??= []).push(conta);
  }
  return json({ contas: CONTAS_CHECKLIST, meses, importados, sem_movimentos, ano });
}

// ── Detector de extractos em falta (porto de checklist_extratos.py) ──
const CONTAS_EXTRATO: { key: string; descritivo: string }[] = [
  { key: 'santander', descritivo: 'Santander à ordem' },
  { key: 'bankinter', descritivo: 'Bankinter à ordem' },
  { key: 'trade_republic', descritivo: 'Trade Republic' },
  { key: 'bpi', descritivo: 'BPI ordem' },
  { key: 'credito_santander', descritivo: 'Cartão Santander' },
  { key: 'bankinter_cc', descritivo: 'Cartão Bankinter' },
  { key: 'cetelem', descritivo: 'Cartão Cetelem' },
];
const MESES_PT_EXT = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function _labelMesPt(ym: string): string {
  const [a, m] = ym.split('-');
  return `${MESES_PT_EXT[parseInt(m) - 1]} ${a}`;
}
function _proximoMes(ym: string): string {
  const [a, m] = ym.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}
function _gerarMeses(inicio: string, fim: string): string[] {
  const meses: string[] = [];
  let actual = inicio;
  while (actual <= fim) { meses.push(actual); actual = _proximoMes(actual); }
  return meses;
}
// Bloco contínuo mais recente (tolera gap ≤ 2 meses) — ignora ilhas antigas.
function _blocoContinuoMaisRecente(cobertos: string[]): string[] {
  if (!cobertos.length) return [];
  const ord = [...cobertos].sort();
  let bloco: string[] = [ord[0]];
  const blocos: string[][] = [bloco];
  for (const ym of ord.slice(1)) {
    const ant = bloco[bloco.length - 1];
    const [a1, m1] = ant.split('-').map(Number);
    const [a2, m2] = ym.split('-').map(Number);
    const dist = (a2 - a1) * 12 + (m2 - m1);
    if (dist <= 2) { bloco.push(ym); }
    else { bloco = [ym]; blocos.push(bloco); }
  }
  return blocos[blocos.length - 1];
}

// Meses que o utilizador marcou como "sem movimentos" (ex: cartao nao usado):
// deixam de contar como extracto em falta. Tabela criada a pedido porque a BD
// nao tem migracoes versionadas; RLS activo para nao ficar exposta via PostgREST.
let _semMovPronta: Promise<void> | null = null;
function garantirSemMov(): Promise<void> {
  return (_semMovPronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS extratos_sem_movimentos (
      conta text NOT NULL, mes text NOT NULL, criado_em timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (conta, mes))`;
    await sql`ALTER TABLE extratos_sem_movimentos ENABLE ROW LEVEL SECURITY`;
  })().catch((e) => { _semMovPronta = null; throw e; }));
}

async function semMovimentos(): Promise<Set<string>> {
  await garantirSemMov();
  const rows = await sql<{ conta: string; mes: string }[]>`SELECT conta, mes FROM extratos_sem_movimentos`;
  return new Set(rows.map((r) => `${r.conta}|${r.mes}`));
}

// So meses ja fechados: no mes em curso ainda podem surgir movimentos.
export async function marcarSemMovimentos(conta: string, mes: string, marcar: boolean): Promise<Response> {
  if (!CONTAS_EXTRATO.some((c) => c.key === conta)) return json({ erro: 'Conta desconhecida.' }, 400);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return json({ erro: 'Mês inválido (YYYY-MM).' }, 400);
  await garantirSemMov();
  if (!marcar) {
    await sql`DELETE FROM extratos_sem_movimentos WHERE conta = ${conta} AND mes = ${mes}`;
    return json({ ok: true });
  }
  if (mes >= hojeISO().slice(0, 7)) return json({ erro: 'Só é possível marcar meses já fechados.' }, 400);
  await sql`INSERT INTO extratos_sem_movimentos (conta, mes) VALUES (${conta}, ${mes}) ON CONFLICT DO NOTHING`;
  return json({ ok: true });
}

// Cobertura por dias dos periodos dos extractos importados (nao pelas datas das transaccoes):
// um mes so conta como completo se os extractos cobrirem os seus dias.
export async function coberturaExtractos(url: URL): Promise<Response> {
  const hoje = hojeISO();
  const ano = parseInt(url.searchParams.get('ano') ?? hoje.slice(0, 4));
  const DIA = 86400000;
  const dia = (iso: string) => Math.round(Date.parse(iso) / DIA);
  const isoDe = (n: number) => new Date(n * DIA).toISOString().slice(0, 10);
  const fmt = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const nHoje = dia(hoje);
  const [imps, semMov] = await Promise.all([
    sql<{ banco: string; ini: string; fim: string; em: Date | null }[]>`
      SELECT banco, to_char(periodo_inicio, 'YYYY-MM-DD') AS ini, to_char(periodo_fim, 'YYYY-MM-DD') AS fim, importada_em AS em
      FROM importacoes WHERE periodo_inicio IS NOT NULL AND COALESCE(tipo, '') <> 'xtb'`,
    semMovimentos(),
  ]);
  const anos = new Set<number>();
  // deno-lint-ignore no-explicit-any
  const contas: any[] = [];
  // deno-lint-ignore no-explicit-any
  const faltas: any[] = [];
  for (const { key: conta, descritivo } of CONTAS_EXTRATO) {
    const ps = imps.filter((i) => i.banco === conta);
    if (!ps.length) continue;
    const cobertos = new Set<number>();
    for (const p of ps) for (let n = dia(p.ini); n <= dia(p.fim); n++) cobertos.add(n);
    const primeiro = Math.min(...cobertos);
    // Um mes marcado "sem movimentos" conta como coberto: nao gera buraco nem atraso.
    for (const k of semMov) {
      const [c, ym] = k.split('|');
      if (c !== conta) continue;
      const [y, mm] = ym.split('-').map(Number);
      const fim = dia(mm === 12 ? `${y + 1}-01-01` : `${y}-${String(mm + 1).padStart(2, '0')}-01`) - 1;
      for (let n = dia(`${ym}-01`); n <= fim; n++) if (n >= primeiro) cobertos.add(n);
    }
    const ultimo = Math.max(...cobertos);
    for (let a = +isoDe(primeiro).slice(0, 4); a <= +hoje.slice(0, 4); a++) anos.add(a);

    const lacunas: { de: string; ate: string; dias: number }[] = [];
    let run: number | null = null;
    for (let n = primeiro; n <= ultimo + 1; n++) {
      if (n <= ultimo && !cobertos.has(n)) { run ??= n; continue; }
      if (run !== null && n - run > 3) lacunas.push({ de: isoDe(run), ate: isoDe(n - 1), dias: n - run });
      run = null;
    }
    const diasSem = nHoje - ultimo;
    const estado = diasSem <= 3 ? 'em_dia' : diasSem <= 33 ? 'a_chegar' : 'atrasado';

    const meses = [];
    for (let m = 1; m <= 12; m++) {
      const ym = `${ano}-${String(m).padStart(2, '0')}`;
      const ini = dia(`${ym}-01`);
      const fimMes = dia(m === 12 ? `${ano + 1}-01-01` : `${ano}-${String(m + 1).padStart(2, '0')}-01`) - 1;
      if (ini > nHoje) { meses.push({ mes: ym, estado: 'futuro', pct: 0 }); continue; }
      if (fimMes < primeiro) { meses.push({ mes: ym, estado: 'antes', pct: 0 }); continue; }
      const de = Math.max(ini, primeiro), ate = Math.min(fimMes, nHoje);
      let cob = 0;
      for (let n = de; n <= ate; n++) if (cobertos.has(n)) cob++;
      const total = ate - de + 1, pct = Math.round((cob / total) * 100);
      let est: string;
      if (semMov.has(`${conta}|${ym}`)) est = 'sem_movimentos';
      else if (total - cob <= 3) est = 'completo';
      else if (fimMes >= nHoje) est = 'em_curso';
      else est = cob > 0 ? 'parcial' : 'em_falta';
      meses.push({ mes: ym, estado: est, pct });
    }
    const ultImp = ps.reduce<Date | null>((acc, p) => (p.em && (!acc || p.em > acc) ? p.em : acc), null);
    contas.push({ conta, nome: descritivo, estado, ultimo_dia: isoDe(ultimo), dias_sem_extracto: diasSem,
      n_extractos: ps.length, ultima_importacao: ultImp ? new Date(ultImp).toISOString() : null, lacunas, meses });

    for (const l of lacunas) faltas.push({ tipo: 'buraco', conta, nome: descritivo, periodo: `${fmt(l.de)} a ${fmt(l.ate)}`,
      nota: `Buraco entre extractos (${l.dias} dias)`, mes: l.de.slice(0, 7), de: l.de });
    if (estado !== 'em_dia') {
      const de = isoDe(ultimo + 1);
      faltas.push({ tipo: estado, conta, nome: descritivo, periodo: `desde ${fmt(de)}`, de, mes: de.slice(0, 7),
        nota: estado === 'atrasado' ? `${diasSem} dias sem extracto` : 'Período ainda a decorrer' });
    }
  }
  const ordem: Record<string, number> = { buraco: 0, atrasado: 1, a_chegar: 2 };
  faltas.sort((a, b) => ordem[a.tipo] - ordem[b.tipo] || a.de.localeCompare(b.de));
  const ultima = contas.filter((c) => c.ultima_importacao).sort((a, b) => b.ultima_importacao.localeCompare(a.ultima_importacao))[0];
  return json({
    ano, anos: [...anos].sort(), hoje, contas, faltas,
    resumo: {
      contas_sem_falhas: contas.filter((c) => c.estado !== 'atrasado' && !c.lacunas.length).map((c) => c.nome),
      total_contas: contas.length,
      atrasados: faltas.filter((f) => f.tipo === 'atrasado').length,
      buracos: faltas.filter((f) => f.tipo === 'buraco').length,
      total_extractos: imps.length,
      ultima_importacao: ultima ? { nome: ultima.nome, em: ultima.ultima_importacao } : null,
    },
  });
}

export async function extratosEmFalta(): Promise<Response> {
  const ymHoje = hojeISO().slice(0, 7);
  const semMov = await semMovimentos();
  const rows = await sql<{ conta: string; ym: string; n: number }[]>`
    SELECT conta, to_char(data, 'YYYY-MM') AS ym, COUNT(id)::int AS n
    FROM transacoes WHERE importada = true GROUP BY conta, to_char(data, 'YYYY-MM')`;
  const cobertura: Record<string, Record<string, number>> = {};
  for (const r of rows) { (cobertura[r.conta] ??= {})[r.ym] = r.n; }

  type Item = { conta: string; descritivo_conta: string; mes: string; label_mes: string; estado: string; prioridade: string; titulo: string; url_importar: string };
  const lista: Item[] = [];
  let totalUrgente = 0, totalEmCurso = 0, totalGaps = 0;

  for (const { key: conta, descritivo } of CONTAS_EXTRATO) {
    const cobertosTodos = Object.keys(cobertura[conta] ?? {}).sort();
    const cobertos = _blocoContinuoMaisRecente(cobertosTodos);
    if (!cobertos.length) continue;
    const primeiro = cobertos[0];
    const ultimo = cobertos[cobertos.length - 1];
    for (const ym of _gerarMeses(primeiro, ymHoje)) {
      const n = cobertura[conta]?.[ym] ?? 0;
      if (n > 0 || semMov.has(`${conta}|${ym}`)) continue;
      let estado: string, prioridade: string;
      if (ym <= ultimo) { estado = 'gap_no_meio'; prioridade = 'critica'; totalGaps++; }
      else if (ym === ymHoje) { estado = 'em_curso'; prioridade = 'em_curso'; totalEmCurso++; }
      else { estado = 'em_falta_urgente'; prioridade = 'urgente'; totalUrgente++; }
      const labelMes = _labelMesPt(ym);
      lista.push({ conta, descritivo_conta: descritivo, mes: ym, label_mes: labelMes, estado, prioridade, titulo: `${descritivo} · ${labelMes}`, url_importar: `/importar?banco=${conta}` });
    }
  }
  const ordem: Record<string, number> = { critica: 0, urgente: 1, em_curso: 2 };
  lista.sort((a, b) => (ordem[a.prioridade] ?? 9) - (ordem[b.prioridade] ?? 9) || a.mes.localeCompare(b.mes));

  return json({ total_em_falta_urgente: totalUrgente, total_em_curso: totalEmCurso, total_gaps_no_meio: totalGaps, lista_accionavel: lista });
}

// ── Importações (histórico) ──
export async function importacoesList(): Promise<Response> {
  const imps = await sql<{ id: number; nome_ficheiro: string; tipo: string; banco: string | null; num_transacoes: number; importada_em: Date; ficheiro_path: string | null }[]>`
    SELECT id, nome_ficheiro, tipo, banco, num_transacoes, importada_em, ficheiro_path FROM importacoes ORDER BY importada_em DESC LIMIT 200`;
  return json(imps.map((i) => {
    const d = i.importada_em ? new Date(i.importada_em) : null;
    const fmt = d ? `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}` : null;
    return { id: i.id, nome_ficheiro: i.nome_ficheiro, tipo: i.tipo, banco: i.banco, num_transacoes: i.num_transacoes, importada_em: fmt, tem_ficheiro: Boolean(i.ficheiro_path) };
  }));
}

// Devolve um URL assinado temporário para abrir o ficheiro original arquivado.
export async function ficheiroImportacao(id: number): Promise<Response> {
  const [imp] = await sql<{ ficheiro_path: string | null; nome_ficheiro: string }[]>`
    SELECT ficheiro_path, nome_ficheiro FROM importacoes WHERE id = ${id}`;
  if (!imp) return json({ erro: 'Importação não encontrada' }, 404);
  if (!imp.ficheiro_path) return json({ erro: 'Sem ficheiro original arquivado para esta importação.' }, 404);
  const url = await urlAssinado(imp.ficheiro_path, imp.nome_ficheiro);
  if (!url) return json({ erro: 'Não foi possível gerar o link do ficheiro.' }, 500);
  return json({ url });
}

export async function apagarImportacao(id: number): Promise<Response> {
  const [imp] = await sql<{ id: number }[]>`SELECT id FROM importacoes WHERE id = ${id}`;
  if (!imp) return json({ erro: 'Importação não encontrada' }, 404);
  const t = await sql`DELETE FROM transacoes WHERE importacao_id = ${id}`;
  const ti = await sql`DELETE FROM transacoes_investimento WHERE importacao_id = ${id}`;
  await sql`DELETE FROM importacoes WHERE id = ${id}`;
  return json({ ok: true, transacoes_apagadas: t.count, investimentos_apagados: ti.count });
}

// ── Regras de categoria ──
export async function regrasCategoria(): Promise<Response> {
  const regras = await sql<{ id: number; padrao_norm: string; categoria_id: number; origem: string; confianca: number; vezes_aplicada: number }[]>`
    SELECT id, padrao_norm, categoria_id, origem, confianca, vezes_aplicada FROM regras_categoria
    ORDER BY vezes_aplicada DESC LIMIT 500`;
  return json(regras);
}
