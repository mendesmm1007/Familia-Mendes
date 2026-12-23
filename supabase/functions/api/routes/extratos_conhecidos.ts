// Leitores deterministicos dos extractos conhecidos (Santander a ordem e credito,
// Trade Republic, Bankinter conta e cartao, BPI a ordem). A IA so e usada para formatos novos.
// Validados contra os extractos reais em tres metodos (scripts/reconciliar_extratos.py
// validar): qualquer alteracao aqui tem de manter esse resultado.
//
// Todos devolvem o formato de chamarClaude: transacoes com valor no sinal da BD
// (gasto negativo), saldos como aparecem no extracto (divida dos cartoes positiva;
// saldoNormalizado trata do sinal) e "controlo" com as contas do proprio extracto.

type Tx = { data: string; descricao: string; valor: number; data_processamento?: string };
export type Controlo = {
  saldo_inicial: number | null; saldo_final: number | null; // no sinal da BD (cartao: divida negativa)
  saldos_linha?: number[]; // saldo impresso em cada linha (contas a ordem)
  debitos?: number; creditos?: number; // totais do resumo (cartao Santander)
  entradas?: number; saidas?: number; // totais do resumo (Trade Republic)
  total?: number; // montante total (cartao Bankinter)
  soma_controlada?: number; // soma (positiva) dos movimentos das folhas que trazem total
};
// deno-lint-ignore no-explicit-any
export type Lido = { conta: string; resultado: any; controlo: Controlo };

const cent = (s: string): number => {
  let t = s.replace(/[€\s ]/g, '');
  const neg = t.startsWith('-');
  t = t.replace(/^[-+]/, '');
  if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (t.includes(',')) t = t.replace(',', '.');
  const v = Math.round(parseFloat(t) * 100);
  return neg ? -v : v;
};
const eur = (c: number) => Math.round(c) / 100;
const iso = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// Ano de uma data dd/mm dentro do periodo [ini, fim] (extractos que atravessam o ano).
function anoPara(dia: number, mes: number, ini: string, fim: string): string {
  const lo = new Date(ini + 'T00:00:00Z').getTime() - 10 * 86400000, hi = new Date(fim + 'T00:00:00Z').getTime() + 10 * 86400000;
  for (const a of [Number(fim.slice(0, 4)), Number(ini.slice(0, 4))]) {
    const t = Date.UTC(a, mes - 1, dia);
    if (t >= lo && t <= hi) return iso(a, mes, dia);
  }
  return iso(Number(fim.slice(0, 4)), mes, dia);
}

function resultado(conta: string, tx: Tx[], ini: number | null, fim: number | null, periodo: [string, string] | null, extra: Record<string, unknown> = {}) {
  return {
    transacoes: tx.map((t) => ({ ...t, valor: eur(t.valor) })),
    saldo_inicial_detectado: ini === null ? null : eur(ini),
    saldo_final_detectado: fim === null ? null : eur(fim),
    data_extrato_detectada: periodo?.[1] ?? null,
    periodo_inicio: periodo?.[0] ?? null, periodo_fim: periodo?.[1] ?? null,
    banco_inferido: conta, leitor: 'deterministico', ...extra,
  };
}

// ── Santander conta a ordem (PDF) ──
export function lerSantanderDebito(texto: string): Lido | null {
  const per = texto.match(/PER[IÍ]ODO DE (\d{4}-\d{2}-\d{2}) A (\d{4}-\d{2}-\d{2})/);
  const si = texto.match(/Saldo Inicial EUR\s+(-?[\d.]+,\d{2})/);
  if (!per || !si) return null;
  const [ini, fim] = [per[1], per[2]];
  const tx: Tx[] = [], saldos: number[] = [];
  for (const raw of texto.split('\n')) {
    const m = raw.trim().match(/^(\d{2})-(\d{2}) (\d{2})-(\d{2}) (.+?) (-?[\d.]+,\d{2}) (-?[\d.]+,\d{2})$/);
    if (!m) continue;
    tx.push({ data: anoPara(+m[1], +m[2], ini, fim), descricao: m[5].trim(), valor: cent(m[6]) });
    saldos.push(cent(m[7]));
  }
  if (!tx.length) return null;
  const sf = texto.match(/Saldo Contabil[ií]stico Final EUR\s+(-?[\d.]+,\d{2})/);
  const s0 = cent(si[1]), s1 = sf ? cent(sf[1]) : saldos[saldos.length - 1];
  return { conta: 'santander', resultado: resultado('santander', tx, s0, s1, [ini, fim]), controlo: { saldo_inicial: s0, saldo_final: s1, saldos_linha: saldos } };
}

// ── Cartao de credito Santander (PDF) ──
// Comissoes e imposto do selo das compras no estrangeiro vem em linhas sem data por
// baixo da compra ("Com. Trans. Internacional 0,89 €", "I. S.(17.3.4) 4,00% 0,04 €"):
// somam-se a compra, para cada linha ser o custo real dessa compra.
export function lerSantanderCredito(texto: string): Lido | null {
  const per = texto.match(/Per[ií]odo Extrato (\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2})\/(\d{2})\/(\d{4})/);
  const r = texto.match(/Saldo Anterior\s+(-?[\d.]+,\d{2})\s*€\s*\+\s*D[ée]bitos\s+([\d.]+,\d{2})\s*€\s*-\s*Cr[ée]ditos\s+([\d.]+,\d{2})\s*€\s*=\s*Saldo em D[ií]vida\s+(-?[\d.]+,\d{2})/);
  if (!per || !r || !/Conta Cart[ãa]o/.test(texto)) return null;
  const ini = iso(+per[3], +per[2], +per[1]), fim = iso(+per[6], +per[5], +per[4]);
  const tx: Tx[] = [];
  for (const raw of texto.split('\n')) {
    const t = raw.trim();
    const m = t.match(/^(\d{2})\/(\d{2}) (\d{2})\/(\d{2}) (.+?) (-?[\d.]+,\d{2})\s*€$/);
    if (m) { tx.push({ data: anoPara(+m[1], +m[2], ini, fim), descricao: m[5].trim(), valor: -cent(m[6]) }); continue; }
    const f = t.match(/^((?:Com\.|Comiss[aã]o|I\. ?S\.|IS \().*?) (-?[\d.]+,\d{2})\s*€$/);
    if (f && tx.length && cent(f[2]) !== 0) tx[tx.length - 1].valor -= cent(f[2]);
  }
  if (!tx.length) return null;
  const venc = texto.match(/Data Limite Pag\.\s*(\d{2})\/(\d{2})\/(\d{4})/);
  const s0 = cent(r[1]), s1 = cent(r[4]);
  return {
    conta: 'credito_santander',
    resultado: resultado('credito_santander', tx, s0, s1, [ini, fim], { data_limite_pagamento: venc ? iso(+venc[3], +venc[2], +venc[1]) : null }),
    controlo: { saldo_inicial: -s0, saldo_final: -s1, debitos: cent(r[2]), creditos: cent(r[3]) },
  };
}

// ── Trade Republic (PDF) ──
export function lerTradeRepublic(texto: string): Lido | null {
  const sm = texto.match(/Checking Account €([\d,]+\.\d{2}) €([\d,]+\.\d{2}) €([\d,]+\.\d{2}) €([\d,]+\.\d{2})/);
  const per = texto.match(/DATE (\d{2}) (\w{3}) (\d{4}) - (\d{2}) (\w{3}) (\d{4})/);
  if (!sm || !per) return null;
  const MES: Record<string, number> = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const c = (x: string) => Math.round(parseFloat(x.replace(/,/g, '')) * 100);
  const ini = iso(+per[3], MES[per[2]], +per[1]), fim = iso(+per[6], MES[per[5]], +per[4]);
  const linhas = texto.split('\n');
  const i0 = linhas.findIndex((l) => l.startsWith('DATE TYPE'));
  let prev = c(sm[1]), data: string | null = null, descAnt = '';
  const tx: Tx[] = [];
  for (const l of linhas.slice(i0 + 1)) {
    if (l.startsWith('BALANCE OVERVIEW')) break;
    const dm = l.match(/^(\d{2}) (\w{3})\b ?(.*)$/);
    if (dm && MES[dm[2]]) { data = anoPara(+dm[1], MES[dm[2]], ini, fim); descAnt = dm[3]; continue; }
    const val = [...l.matchAll(/€([\d,]+\.\d{2})/g)].map((m) => m[1]);
    if (val.length >= 2 && data) {
      const saldo = c(val[val.length - 1]);
      tx.push({ data, descricao: `${descAnt} ${l.split('€')[0]}`.replace(/\s+/g, ' ').trim(), valor: saldo - prev });
      prev = saldo;
    }
  }
  if (!tx.length) return null;
  return {
    conta: 'trade_republic', resultado: resultado('trade_republic', tx, c(sm[1]), c(sm[4]), [ini, fim]),
    controlo: { saldo_inicial: c(sm[1]), saldo_final: c(sm[4]), entradas: c(sm[2]), saidas: c(sm[3]) },
  };
}

// ── Trade Republic em portugues (PDF da sucursal, desde Dez/2026) ──
// Cada movimento ocupa 2-3 linhas: "02 set. Transferencia Outgoing...", "160,84 € 0,00 €", "2026 (PT50...)".
// O valor sai da diferenca de saldos e tem de coincidir com o que esta impresso na linha.
export function lerTradeRepublicPt(original: string): Lido | null {
  const texto = original.replace(/[\u00a0\u202f]/g, ' ');
  const N = String.raw`-?\d{1,3}(?:[ .]?\d{3})*,\d{2}`;
  const sm = texto.match(new RegExp(`Conta corrente (${N}) € (${N}) € (${N}) € (${N}) €`));
  const per = texto.match(/DATA (\d{1,2}) ([a-zç]{3})[a-zç]*\.? (\d{4}) - (\d{1,2}) ([a-zç]{3})[a-zç]*\.? (\d{4})/i);
  if (!sm || !per || !/TRADE REPUBLIC/.test(texto)) return null;
  const MES: Record<string, number> = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
  const ini = iso(+per[3], MES[per[2].toLowerCase()], +per[1]), fim = iso(+per[6], MES[per[5].toLowerCase()], +per[4]);
  const linhas = texto.split('\n').map((l) => l.trim());
  const i0 = linhas.indexOf('TRANSAÇÕES');
  if (i0 < 0) return null;
  let prev = cent(sm[1]);
  const tx: Tx[] = [], saldos: number[] = [];
  let mov: { dia: number; mes: number; desc: string[]; valor: number | null; ano: number | null } | null = null;
  const fechar = () => {
    if (!mov) return;
    if (mov.valor === null || mov.ano === null) throw new Error('movimento incompleto');
    tx.push({ data: iso(mov.ano, mov.mes, mov.dia), descricao: mov.desc.join(' ').replace(/^(Juros|Transferência) (?=\S)/, '').replace(/\s+/g, ' ').trim(), valor: mov.valor });
    mov = null;
  };
  const RE_VALORES = new RegExp(`^(.*?)(${N}) €$`);
  for (const l of linhas.slice(i0 + 1)) {
    if (l.startsWith('SÍNTESE DO BALANÇO')) break;
    let resto = l;
    const dm = l.match(/^(\d{1,2}) ([a-zç]{3})[a-zç]*\.?(?: (20\d{2}))?(?: (.*))?$/);
    if (dm && MES[dm[2]]) {
      fechar();
      mov = { dia: +dm[1], mes: MES[dm[2]], desc: [], valor: null, ano: dm[3] ? +dm[3] : null };
      resto = dm[4] ?? '';
    }
    if (!mov || !resto) continue;
    const ano = mov.ano === null ? resto.match(/^(20\d{2})(?: (.*))?$/) : null;
    if (ano) { mov.ano = +ano[1]; resto = ano[2] ?? ''; }
    const v = mov.valor === null ? resto.match(RE_VALORES) : null;
    if (v && /€\s*$/.test(v[1])) {
      const saldo = cent(v[2]), valor = saldo - prev;
      const impresso = (Math.abs(valor) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' €';
      const antes = v[1].trim();
      if (!antes.endsWith(impresso)) throw new Error('valor diferente da variacao do saldo');
      mov.valor = valor; prev = saldo; saldos.push(saldo);
      resto = antes.slice(0, -impresso.length).trim();
    }
    if (resto) mov.desc.push(resto);
    if (mov.valor !== null && mov.ano !== null) fechar();
  }
  fechar();
  if (!tx.length) return null;
  return {
    conta: 'trade_republic', resultado: resultado('trade_republic', tx, cent(sm[1]), cent(sm[4]), [ini, fim]),
    controlo: { saldo_inicial: cent(sm[1]), saldo_final: cent(sm[4]), entradas: cent(sm[2]), saidas: cent(sm[3]), saldos_linha: saldos },
  };
}

// ── Excel Bankinter (convertido para CSV no browser por folhasParaCsv) ──
function linhasCsv(texto: string): string[][] {
  return texto.split(/\r?\n/).map((linha) => {
    const out: string[] = [];
    let cur = '', q = false;
    for (let i = 0; i < linha.length; i++) {
      const ch = linha[i];
      if (q) { if (ch === '"' && linha[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  });
}
const dataPt = (s: string) => { const m = s.match(/^(\d{2})-(\d{2})-(\d{4})$/); return m ? iso(+m[3], +m[2], +m[1]) : null; };
function periodoBankinter(texto: string): [string, string] | null {
  const m = texto.match(/(\d{2}-\d{2}-\d{4})\s*a\s*(\d{2}-\d{2}-\d{4})/);
  return m ? [dataPt(m[1])!, dataPt(m[2])!] : null;
}

export function lerBankinterConta(texto: string): Lido | null {
  if (!/Conta . Ordem/.test(texto) || !texto.includes('Data Movimento')) return null;
  const tx: Tx[] = [], saldos: number[] = [];
  for (const r of linhasCsv(texto)) {
    const d = dataPt(r[0] ?? '');
    if (!d || r.length < 7 || !/\d/.test(r[4] ?? '') || !/\d/.test(r[6] ?? '')) continue;
    tx.push({ data: d, descricao: r[2], valor: cent(r[4]) });
    saldos.push(cent(r[6]));
  }
  if (!tx.length) return null;
  if (tx.length > 1 && tx[0].data > tx[tx.length - 1].data) { tx.reverse(); saldos.reverse(); }
  const s0 = saldos[0] - tx[0].valor, s1 = saldos[saldos.length - 1];
  return { conta: 'bankinter', resultado: resultado('bankinter', tx, s0, s1, periodoBankinter(texto)), controlo: { saldo_inicial: s0, saldo_final: s1, saldos_linha: saldos } };
}

// O Excel do cartao nao traz saldo: o controlo e o "Montante Total" de cada folha (o
// .xls em HTML traz um total para os processados e outro para os pendentes; o .xls
// antigo poe as "Autorizacoes em curso" numa folha propria, sem total). As compras
// pendentes contam como transaccoes. Sem saldo, nao mexe no saldo da conta.
export function lerBankinterCartao(texto: string): Lido | null {
  if (!texto.includes('Data de Movimento') || !texto.includes('Montante Total')) return null;
  const tx: Tx[] = [];
  let total = 0, controlada = 0;
  for (const folha of texto.split(/^### Folha:.*$/m)) {
    const totais = [...folha.matchAll(/Montante Total:\s*(-?[\d.]+,\d{2})/g)].map((m) => cent(m[1]));
    let soma = 0;
    for (const r of linhasCsv(folha)) {
      const d = dataPt(r[0] ?? '');
      if (!d || r.length < 5 || !/\d/.test(r[4] ?? '')) continue;
      tx.push({ data: d, descricao: r[3], valor: -cent(r[4]), data_processamento: dataPt(r[1] ?? '') ?? d });
      soma += cent(r[4]);
    }
    if (totais.length) { total += totais.reduce((a, b) => a + b, 0); controlada += soma; }
  }
  if (!tx.length) return null;
  return {
    conta: 'bankinter_cc', resultado: resultado('bankinter_cc', tx, null, null, periodoBankinter(texto)),
    controlo: { saldo_inicial: null, saldo_final: null, total, soma_controlada: controlada },
  };
}

// ── Excel BPI Net conta a ordem ("extmovs_bpi...xlsx") ──
// Sem periodo no ficheiro: vai do 1.o movimento a data da exportacao. Linhas do mais
// recente para o mais antigo; o saldo da linha mais recente tem de bater com o
// "Saldo a Ordem Contabilistico" do cabecalho.
export function lerBpiConta(texto: string): Lido | null {
  if (!texto.includes('BPI Net') || !texto.includes('EXTRACTO MOVIMENTOS') || !texto.includes('Data Mov.')) return null;
  const tx: Tx[] = [], saldos: number[] = [];
  let contab: number | null = null, exportado: string | null = null;
  for (const r of linhasCsv(texto)) {
    if (/^Saldo . Ordem Contabil/.test(r[0] ?? '')) contab = cent((r[2] ?? '').replace(/EUR/, ''));
    if (r[0] === 'Data/Hora') exportado = dataPt((r[2] ?? '').slice(0, 10));
    const d = dataPt(r[0] ?? '');
    if (!d || r.length < 5 || !/\d/.test(r[3] ?? '') || !/\d/.test(r[4] ?? '')) continue;
    tx.push({ data: d, descricao: r[2].replace(/\s+/g, ' ').trim(), valor: cent(r[3]) });
    saldos.push(cent(r[4]));
  }
  if (!tx.length) return null;
  if (tx.length > 1 && tx[0].data > tx[tx.length - 1].data) { tx.reverse(); saldos.reverse(); }
  const s0 = saldos[0] - tx[0].valor, s1 = contab ?? saldos[saldos.length - 1];
  return {
    conta: 'bpi', resultado: resultado('bpi', tx, s0, s1, [tx[0].data, exportado ?? tx[tx.length - 1].data]),
    controlo: { saldo_inicial: s0, saldo_final: s1, saldos_linha: saldos },
  };
}

// Identifica o extracto pelo conteudo e le-o; null = formato desconhecido (vai para a IA).
export function lerExtractoConhecido(texto: string): Lido | null {
  for (const ler of [lerSantanderDebito, lerSantanderCredito, lerTradeRepublic, lerTradeRepublicPt, lerBankinterConta, lerBankinterCartao, lerBpiConta]) {
    try {
      const r = ler(texto);
      if (r) return r;
    } catch (_) { /* formato parecido mas diferente: tenta o seguinte */ }
  }
  return null;
}

// Contas do proprio extracto. Lista vazia = o que foi lido bate com o extracto.
export function validarLeitura(transacoes: { valor: number }[], c: Controlo): string[] {
  const falhas: string[] = [];
  const v = transacoes.map((t) => Math.round(Number(t.valor) * 100));
  const soma = v.reduce((a, b) => a + b, 0);
  const f = (x: number) => (x / 100).toFixed(2).replace('.', ',');
  if (c.saldo_inicial !== null && c.saldo_final !== null && c.saldo_inicial + soma !== c.saldo_final) {
    falhas.push(`saldo inicial ${f(c.saldo_inicial)} € + movimentos ${f(soma)} € não dá o saldo final ${f(c.saldo_final)} €`);
  }
  if (c.saldos_linha && c.saldo_inicial !== null) {
    let s = c.saldo_inicial;
    for (let i = 0; i < v.length; i++) {
      s += v[i];
      if (s !== c.saldos_linha[i]) { falhas.push(`o saldo linha a linha deixa de bater na linha ${i + 1}`); break; }
    }
  }
  if (c.debitos !== undefined) {
    const deb = -v.filter((x) => x < 0).reduce((a, b) => a + b, 0), cre = v.filter((x) => x > 0).reduce((a, b) => a + b, 0);
    if (deb !== c.debitos || cre !== c.creditos) falhas.push(`débitos ${f(deb)} € / créditos ${f(cre)} € não batem com o resumo do extracto (${f(c.debitos)} € / ${f(c.creditos ?? 0)} €)`);
  }
  if (c.entradas !== undefined) {
    const ent = v.filter((x) => x > 0).reduce((a, b) => a + b, 0), sai = -v.filter((x) => x < 0).reduce((a, b) => a + b, 0);
    if (ent !== c.entradas || sai !== c.saidas) falhas.push(`entradas ${f(ent)} € / saídas ${f(sai)} € não batem com o resumo do extracto`);
  }
  const somaTotal = c.soma_controlada ?? -soma;
  if (c.total !== undefined && somaTotal !== c.total) falhas.push(`a soma dos movimentos (${f(somaTotal)} €) não bate com o montante total do extracto (${f(c.total)} €)`);
  return falhas;
}
