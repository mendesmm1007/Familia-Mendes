// Importação de extractos via Claude — substitui os parsers Python.
// Aceita imagem (Vision), PDF (document) ou CSV/texto; extrai transacções,
// deteta duplicados, e no confirmar insere + auto-categoriza.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { eurToCentimos, centimosToEur } from '../../_shared/money.ts';
import { emit } from '../../_shared/event_store.ts';
import { categorizarTransacoesPendentes, aprenderRegra } from '../../_shared/categorizador.ts';
import { guardarFicheiro } from '../../_shared/storage.ts';
import { lerExtractoConhecido, validarLeitura, type Controlo } from './extratos_conhecidos.ts';
import { cartaoDoPagamento, garantirDataProcessamento, processarPagamentosCartoes } from './pairing.ts';
import { CONTAS_PROPRIAS as CONTAS_PROPRIAS_TRANSFERENCIA, pairingAutomatico as pairingAutomaticoTransferencias } from './transferencias.ts';

function contentTypeDe(mt: string): string {
  return mt === 'text' ? 'text/csv' : mt;
}

const MODEL = 'claude-haiku-4-5-20251001';

export async function sha256(buf: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', buf as unknown as ArrayBuffer);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function b64(buf: Uint8Array): string {
  let s = '';
  for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
  return btoa(s);
}

// Alguns bancos exportam o PDF embrulhado num cabecalho de serializacao Java
// (magic ac ed 00 05 ... [B ...), pelo que o ficheiro nao comeca em %PDF e a
// API da Anthropic rejeita-o ("PDF was not valid"). Corta tudo antes do %PDF
// e apara o que vier depois do ultimo %%EOF. No-op se ja for um PDF limpo.
export function sanitizarPdf(buf: Uint8Array): Uint8Array {
  if (buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return buf;
  const limite = Math.min(buf.length - 4, 4096);
  let i = -1;
  for (let k = 0; k <= limite; k++) {
    if (buf[k] === 0x25 && buf[k + 1] === 0x50 && buf[k + 2] === 0x44 && buf[k + 3] === 0x46) { i = k; break; }
  }
  if (i <= 0) return buf;
  const eof = [0x25, 0x25, 0x45, 0x4f, 0x46];
  let fim = buf.length;
  for (let k = buf.length - eof.length; k >= i; k--) {
    let ok = true;
    for (let m = 0; m < eof.length; m++) if (buf[k + m] !== eof[m]) { ok = false; break; }
    if (ok) { fim = k + eof.length; break; }
  }
  return buf.slice(i, fim);
}

// Reconstroi as linhas visuais do PDF: agrupa os fragmentos de texto cuja altura
// (centro vertical) esta a menos de 2,5 pt da linha em construcao e ordena-os por X.
// Da linhas do tipo "DD/MM/AA DESCRICAO ... VALOR SALDO". Antes usava faixas fixas
// de 3 pt, que partiam em duas as linhas que caiam na fronteira de uma faixa
// (descricao numa linha, data e valores noutra).
// deno-lint-ignore no-explicit-any
function extrairLinhas(doc: any): string | null {
  const paginas: string[] = [];
  const n = doc.countPages();
  for (let i = 0; i < n; i++) {
    const page = doc.loadPage(i);
    const data = JSON.parse(page.toStructuredText('preserve-whitespace').asJSON());
    const spans: { yc: number; x: number; t: string }[] = [];
    for (const b of data.blocks ?? []) {
      for (const l of b.lines ?? []) {
        const t = String(l.text ?? '').trim();
        const w = l.bbox?.w ?? 0, h = l.bbox?.h ?? 0;
        // texto rodado (ex.: rodape legal do Santander ao longo da margem) cruza
        // varias linhas e engoliria uma transaccao
        if (h > 30 && h > 3 * w) continue;
        if (t) spans.push({ yc: (l.bbox?.y ?? 0) + h / 2, x: l.bbox?.x ?? 0, t });
      }
    }
    spans.sort((a, b) => a.yc - b.yc || a.x - b.x);
    const linhas: { yc: number; itens: { x: number; t: string }[] }[] = [];
    for (const s of spans) {
      const ult = linhas[linhas.length - 1];
      if (ult && Math.abs(s.yc - ult.yc) <= 2.5) ult.itens.push(s);
      else linhas.push({ yc: s.yc, itens: [s] });
    }
    paginas.push(linhas.map((l) => l.itens.sort((a, b) => a.x - b.x).map((s) => s.t).join(' ')).join('\n'));
  }
  const texto = paginas.join('\n').trim();
  // < 40 chars => PDF digitalizado (sem camada de texto): deixar o Claude fazer OCR
  return texto.length > 40 ? texto : null;
}

// Prepara um PDF para a IA: desencripta com a password enviada pelo frontend
// (pwExtra) ou com as de PDF_PASSWORDS (ex:
// Cetelem — a API da Anthropic rejeita PDFs encriptados) e extrai o texto
// linearizado. Devolve o buffer (desencriptado) para fallback OCR e o texto.
// mupdf so e carregado para PDFs (custo de cold start fica no import de PDF).
export async function prepararPdf(buf: Uint8Array, pwExtra?: string): Promise<{ buf: Uint8Array; texto: string | null; protegido?: boolean }> {
  if (!(buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46)) return { buf, texto: null };
  try {
    const mupdf = await import('npm:mupdf@1.26.4');
    // deno-lint-ignore no-explicit-any
    const doc: any = (mupdf as any).PDFDocument.openDocument(buf, 'application/pdf');
    let saida = buf;
    if (doc.needsPassword()) {
      const pwds = [pwExtra ?? '', ...(Deno.env.get('PDF_PASSWORDS') || '').split(',')].map((p) => p.trim()).filter(Boolean);
      let ok = false;
      for (const pw of pwds) { if (doc.authenticatePassword(pw)) { ok = true; break; } }
      if (!ok) return { buf, texto: null, protegido: true }; // o frontend pede a password e reenvia
      saida = doc.saveToBuffer('encrypt=none').asUint8Array();
    }
    return { buf: saida, texto: extrairLinhas(doc) };
  } catch (_e) {
    return { buf, texto: null };
  }
}

export function mediaType(buf: Uint8Array): string {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'image/webp';
  // XLSX/DOCX (zip, "PK") e XLS antigo (OLE) — binarios nao legiveis como texto.
  if (buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07)) return 'application/vnd.spreadsheet';
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'application/vnd.spreadsheet';
  return 'text';
}

// Extrai JSON da resposta do Claude de forma robusta: remove fences ```json e,
// se falhar, tenta o primeiro bloco { ... } (caso a IA acrescente prosa).
// deno-lint-ignore no-explicit-any
function extrairJson(txt: string): any {
  const raw = (txt ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(raw); } catch { /* tenta fallback */ }
  const i = raw.indexOf('{'), j = raw.lastIndexOf('}');
  if (i >= 0 && j > i) { try { return JSON.parse(raw.slice(i, j + 1)); } catch { /* noop */ } }
  throw new Error('A resposta da IA nao veio em JSON valido (pode ter sido truncada). Tenta um extracto com menos meses.');
}

// Valor monetario PT: "1.234,56" (PT) / "1,234.56" (EN) / "85,30" / "85.30".
function parseValorPt(val: string): number {
  let s = String(val).replace(/[€$\s]/g, '');
  const c = s.includes(','), d = s.includes('.');
  if (c && d) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c && !d) s = s.replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

// Parser deterministico do extracto Cetelem Black. Opera sobre o texto ja
// linearizado por extrairLinhas. Cada linha de movimento:
//   DD/MM/AA DD/MM/AA DESCRITIVO [cashback] - - - - VALOR [SALDO]
// (ha uma variante com o ano em 4 digitos e so 3 tracos depois do cashback)
// Sinal pelo tipo de movimento: compras sao gasto (negativo); pagamentos,
// anulacoes, cashback e a apresentacao da mensalidade baixam a divida (positivo);
// a devolucao da mensalidade (debito directo devolvido) volta a subi-la. O saldo
// impresso nao serve de fonte: nos dias da mensalidade o banco reordena-o.
// Inclui os pagamentos, para o razao do cartao fechar com o extracto. Devolve o
// mesmo formato que chamarClaude.
export function ehExtratoCetelem(texto: string): boolean {
  return /Cart.o de Cr.dito Black/i.test(texto) && /Detalhes de Movimento/i.test(texto);
}

// deno-lint-ignore no-explicit-any
export function parseCetelem(texto: string): any {
  const lines = texto.split('\n');
  const transacoes: { data: string; descricao: string; valor: number }[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    // "Valores Antecipados" repete a parte ja paga em linhas com o formato das compras
    if (/^Valores Antecipados/i.test(line)) break;
    const dm = line.match(/^(\d{2})\/(\d{2})\/(?:20)?(\d{2}) \d{2}\/\d{2}\/(?:20)?\d{2}\s+(.+)$/);
    if (!dm) continue;
    const resto = dm[4];
    const partes = resto.split(/(?:\s-){3,}\s/);
    const numeros = [...(partes.length > 1 ? partes[partes.length - 1] : resto).matchAll(/(\d[\d.]*,\d{2})/g)].map((m) => m[1]);
    if (resto.includes('FECHO EXTRATO ANTERIOR')) continue;
    if (!numeros.length) continue;
    const descricao = partes[0].replace(/\s+\d[\d.]*,\d{2}$/, '').replace(/\s+/g, ' ').trim();
    if (!descricao || descricao.length < 2) continue;
    const valor = parseValorPt(numeros[0]);
    if (valor === 0) continue;
    const du = descricao.toUpperCase();
    const credito = ['PAGAMENTO', 'APRESENTACAO', 'ANULA', 'CASHBACK'].some((k) => du.includes(k));
    const v = credito ? valor : -valor;
    transacoes.push({ data: `20${dm[3]}-${dm[2]}-${dm[1]}`, descricao, valor: Math.round(v * 100) / 100 });
  }
  if (transacoes.length === 0) return { erro: 'Nao foi possivel extrair transaccoes do PDF Cetelem (password ou formato).' };
  // Saldo anterior/em divida (negativos) e data de emissao, dos cabecalhos.
  let saldo: number | null = null, saldoAnterior: number | null = null, dataExtrato: string | null = null, header = false;
  for (const line of lines) {
    if (line.toLowerCase().includes('saldo em d') && line.toLowerCase().includes('limite')) { header = true; continue; }
    if (header && line.includes('€')) {
      const vals = [...line.matchAll(/([\d.,]+)\s*€/g)].map((m) => m[1]);
      if (vals.length) saldo = -parseValorPt(vals[vals.length - 1]);
      header = false;
    }
    const m1 = line.match(/Saldo Anterior\s+([\d.,]+)\s*€/) ?? line.match(/FECHO EXTRATO ANTERIOR[\s-]*([\d.]+,\d{2})/);
    if (m1) saldoAnterior = -parseValorPt(m1[1]);
    const m2 = line.match(/Data Emiss.o Extrato:\s*(\d{2})\/(\d{2})\/(\d{4})/);
    if (m2) dataExtrato = `${m2[3]}-${m2[2]}-${m2[1]}`;
  }
  // "Data de Pagamento ... Valor Total a Pagar" seguido (uma ou duas linhas abaixo) de "dd/mm/aaaa DEBITO DIRETO x €"
  const pg = texto.match(/Data de Pagamento[\s\S]{0,200}?(\d{2})\/(\d{2})\/(\d{4})\s+DEBITO DIRETO/);
  const per = texto.match(/Extrato Atual:\s*(\d{2})\/(\d{2})\/(\d{4}) a (\d{2})\/(\d{2})\/(\d{4})/);
  return {
    transacoes, saldo_inicial_detectado: saldoAnterior, saldo_final_detectado: saldo, data_extrato_detectada: dataExtrato, banco_inferido: 'cetelem',
    periodo_inicio: per ? `${per[3]}-${per[2]}-${per[1]}` : null, periodo_fim: per ? `${per[6]}-${per[5]}-${per[4]}` : null,
    data_limite_pagamento: pg ? `${pg[3]}-${pg[2]}-${pg[1]}` : null,
  };
}

function systemPrompt(conta: string): string {
  const ano = hojeISO().slice(0, 4);
  return `És um extractor de transacções bancárias portuguesas. Recebes um extracto (imagem, PDF ou CSV) da conta/cartão "${conta}" e extrais TODAS as transacções num JSON estrito.

REGRAS:
- Datas em formato PORTUGUÊS dia-primeiro: DD/MM/AA, DD/MM/AAAA ou DD.MM.AA. O primeiro número é sempre o DIA, o segundo o MÊS. Ex: 01/05/26 = 2026-05-01 (1 de Maio, NUNCA Janeiro); 06/05/26 = 2026-05-06; 03/06/2026 = 2026-06-03. NUNCA interpretes como mês-primeiro (formato US).
- Ano actual ${ano}; se só vires dia/mês, assume ano corrente. Converte SEMPRE para YYYY-MM-DD.
- Valores em EUROS com ponto decimal (12.34), nunca vírgula.
- Sinal: positivo = entrada, negativo = saída. Pagamento/Compra/Débito -> negativo; Recebimento/Transferência recebida/Devolução -> positivo.
- Descritivos literais, como aparecem.
- PERÍODO: se o documento indicar o período do extracto ("Período", "De ... a ...", "Movimentos de ... até ..."), devolve-o em periodo_inicio/periodo_fim. Se não indicar, null.
- IGNORAR linhas de saldo, totais e cabeçalhos ao listar transacções — mas usa-as para preencher saldo_inicial_detectado/saldo_final_detectado.
- SALDO INICIAL: procura o saldo ANTES da primeira transacção do período (rótulos: "Saldo Inicial", "Saldo Anterior", "Opening balance", "Previous balance"). Captura em saldo_inicial_detectado.
- SALDO FINAL: procura o saldo DEPOIS da última transacção do período (rótulos: "Saldo Final", "Saldo Contabilístico Final", "Saldo em Dívida", "Closing balance"). Captura em saldo_final_detectado.
- SALDO POR LINHA: se o extracto mostrar o saldo depois de cada movimento (coluna "Saldo"), copia-o para "saldo" em cada transacção, na mesma ordem do documento. Se não mostrar, "saldo": null.
- TOTAIS DO RESUMO: se o extracto tiver o total de entradas/créditos e o total de saídas/débitos do período, devolve-os em total_entradas e total_saidas (valores positivos). Se não tiver, null.
- Lista as transacções pela ordem em que aparecem no documento.
- Extrai TODAS as transacções sem excepção — a soma delas tem de bater exactamente com saldo_final_detectado menos saldo_inicial_detectado. Não omitas pagamentos, comissões, impostos de selo ou taxas de câmbio associadas a uma compra: cada linha do extracto com o seu próprio valor é uma transacção própria (ou soma-a ao valor da compra a que pertence, nunca a ignores).

Devolve EXCLUSIVAMENTE este JSON, sem texto adicional:
{"transacoes":[{"data":"YYYY-MM-DD","descricao":"<literal>","valor":<float com sinal>,"saldo":<float ou null>}],"saldo_inicial_detectado":<float ou null>,"total_entradas":<float ou null>,"total_saidas":<float ou null>,"saldo_final_detectado":<float ou null>,"data_extrato_detectada":"YYYY-MM-DD" ou null,"periodo_inicio":"YYYY-MM-DD" ou null,"periodo_fim":"YYYY-MM-DD" ou null,"banco_inferido":"<banco>" ou null}`;
}

// deno-lint-ignore no-explicit-any
async function chamarClaude(buf: Uint8Array, mt: string, conta: string, anterior: { texto: string; falhas: string[] } | null = null): Promise<any> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return { erro: 'ANTHROPIC_API_KEY não configurada' };
  // deno-lint-ignore no-explicit-any
  let content: any;
  if (mt.startsWith('image/')) {
    content = [{ type: 'image', source: { type: 'base64', media_type: mt, data: b64(buf) } }, { type: 'text', text: 'Extrai todas as transacções visíveis.' }];
  } else if (mt === 'application/pdf') {
    content = [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64(buf) } }, { type: 'text', text: 'Extrai todas as transacções deste extracto.' }];
  } else {
    const texto = new TextDecoder().decode(buf).slice(0, 60000);
    content = [{ type: 'text', text: `Extracto (texto/CSV):\n\n${texto}\n\nExtrai todas as transacções.` }];
  }
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: Deno.env.get('ANTHROPIC_MODEL') || MODEL, max_tokens: 8000, system: systemPrompt(conta), messages: [{ role: 'user', content }, ...(anterior ? [
        { role: 'assistant', content: anterior.texto },
        { role: 'user', content: `A tua leitura não bate com as contas do próprio extracto: ${anterior.falhas.join('; ')}. Revê o documento linha a linha (valores, sinais, movimentos em falta ou repetidos, saldos inicial e final) e devolve a leitura COMPLETA corrigida, no mesmo JSON.` },
      ] : [])] }),
    });
    if (!resp.ok) return { erro: `Claude ${resp.status}: ${(await resp.text()).slice(0, 200)}` };
    const data = await resp.json();
    const texto = data.content?.[0]?.text ?? '';
    const r = extrairJson(texto);
    if (r && typeof r === 'object' && !r.erro) Object.defineProperty(r, '_texto', { value: texto, enumerable: false });
    return r;
  } catch (e) {
    return { erro: String(e).slice(0, 200) };
  }
}

// ── Anti-duplicacao de extractos ──
// Tres camadas, aplicadas no preview e outra vez no confirmar:
//  1. impressao digital do CONTEUDO (texto do PDF), nao dos bytes: o mesmo
//     extracto com outro nome, outra encriptacao ou outro embrulho e reconhecido;
//  2. periodo do extracto (lido do documento) igual a um ja importado na conta;
//  3. transaccao a transaccao: cada linha que ja existe na conta (mesmo valor,
//     data proxima, descritivo semelhante) e emparelhada 1-para-1 e nao entra.
let _periodoPronto: Promise<void> | null = null;
function garantirPeriodoImportacoes(): Promise<void> {
  return (_periodoPronto ??= (async () => {
    await sql`ALTER TABLE importacoes ADD COLUMN IF NOT EXISTS periodo_inicio date, ADD COLUMN IF NOT EXISTS periodo_fim date`;
  })().catch((e) => { _periodoPronto = null; throw e; }));
}

export async function hashConteudo(texto: string): Promise<string> {
  // 60 hex para caber em importacoes.hash_ficheiro varchar(64) com o prefixo.
  return 'txt:' + (await sha256(new TextEncoder().encode(texto.replace(/\s+/g, ' ').trim()))).slice(0, 60);
}

// Formatos vistos: "Período Extrato 15/07/2026 - 17/08/2026" (Santander credito),
// "Período Extrato Atual: 17/08/2026 a 16/09/2026" (Cetelem),
// "PERÍODO DE 2026-07-01 A 2026-07-31" (Santander a ordem), "DATE 01 May 2026 - 29 Aug 2026" (Trade Republic).
const MESES_ABREV: Record<string, string> = {
  jan: '01', feb: '02', fev: '02', mar: '03', apr: '04', abr: '04', may: '05', mai: '05', jun: '06',
  jul: '07', aug: '08', ago: '08', sep: '09', set: '09', oct: '10', out: '10', nov: '11', dec: '12', dez: '12',
};
const RE_DATA = String.raw`(\d{2}[\/.-]\d{2}[\/.-]\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-zç]{3,9}\.?\s+\d{4})`;
function dataIsoDe(t: string): string | null {
  let m = t.match(/^(\d{2})[\/.-](\d{2})[\/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return t;
  m = t.match(/^(\d{1,2})\s+([A-Za-zç]{3})[A-Za-zç]*\.?\s+(\d{4})$/);
  const mes = m ? MESES_ABREV[m[2].toLowerCase()] : undefined;
  return m && mes ? `${m[3]}-${mes}-${m[1].padStart(2, '0')}` : null;
}
export function periodoDoTexto(texto: string): { inicio: string; fim: string } | null {
  const re = new RegExp(String.raw`(?:Per[ií]odo|Period|\bDATE\b)[^\d\n]{0,40}?` + RE_DATA + String.raw`\s*(?:a|-|–|at[ée])\s*` + RE_DATA, 'i');
  const m = texto.match(re);
  if (!m) return null;
  const inicio = dataIsoDe(m[1].trim()), fim = dataIsoDe(m[2].trim());
  return inicio && fim && inicio <= fim ? { inicio, fim } : null;
}

function tokensDesc(d: string): Set<string> {
  return new Set(d.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().split(/[^A-Z0-9]+/)
    .filter((t) => t.length >= 3 && /[A-Z]/.test(t)));
}
function semelhanca(a: string, b: string): number {
  const ta = tokensDesc(a), tb = tokensDesc(b);
  if (!ta.size || !tb.size) return a.trim().toUpperCase() === b.trim().toUpperCase() ? 1 : 0;
  let comuns = 0;
  for (const t of ta) if (tb.has(t)) comuns++;
  return comuns / (ta.size + tb.size - comuns);
}

// Devolve, para cada linha, o id da transaccao existente que a duplica (ou null).
// Emparelhamento 1-para-1: compras repetidas legitimas (5 capsulas no mesmo dia)
// so contam como duplicadas ate ao numero que ja existe na conta.
export async function detectarDuplicados(conta: string, linhas: { data: string; valor: number; descricao: string }[], periodo: { inicio: string; fim: string } | null = null): Promise<(number | null)[]> {
  const out: (number | null)[] = linhas.map(() => null);
  if (!linhas.length) return out;
  const datas = linhas.map((l) => l.data).sort();
  const existentes = await sql<{ id: number; data: string; valor: number; descricao: string }[]>`
    SELECT id, to_char(data, 'YYYY-MM-DD') AS data, valor::int AS valor, descricao FROM transacoes
    WHERE conta = ${conta} AND data >= (${datas[0]}::date - 4) AND data <= (${datas[datas.length - 1]}::date + 4)`;
  const usados = new Set<number>();
  const dias = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
  // 1.ª passagem so com correspondencias exactas, para nao "roubarem" pares umas as outras.
  for (const exacta of [true, false]) {
    linhas.forEach((l, i) => {
      if (out[i] !== null) return;
      const cent = eurToCentimos(Number(l.valor));
      let melhor: number | null = null, melhorScore = -1;
      for (const e of existentes) {
        if (usados.has(e.id) || e.valor !== cent) continue;
        const d = dias(e.data, l.data);
        if (d > 3) continue;
        // compra igual uns dias antes, ja no extracto vizinho: e outra compra, nao um duplicado
        if (d > 0 && periodo && (e.data < periodo.inicio || e.data > periodo.fim)) continue;
        const sim = semelhanca(e.descricao, String(l.descricao));
        const ok = exacta ? (d === 0 && sim >= 0.5) : (sim >= 0.5 || (d <= 1 && sim >= 0.25));
        if (ok && sim - d * 0.1 > melhorScore) { melhor = e.id; melhorScore = sim - d * 0.1; }
      }
      if (melhor !== null) { usados.add(melhor); out[i] = melhor; }
    });
  }
  return out;
}

function fmtDataPt(d: Date | string): string {
  const x = new Date(d);
  return `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}/${x.getUTCFullYear()}`;
}

// Mensagem de bloqueio se o extracto ja foi importado (por conteudo ou periodo), senao null.
export async function extratoJaImportado(conta: string, hashes: string[], periodo: { inicio: string; fim: string } | null): Promise<string | null> {
  await garantirPeriodoImportacoes();
  const [h] = await sql<{ nome_ficheiro: string; importada_em: Date }[]>`
    SELECT nome_ficheiro, importada_em FROM importacoes WHERE hash_ficheiro = ANY(${hashes}) LIMIT 1`;
  if (h) return `Este extracto já foi importado em ${fmtDataPt(h.importada_em)} (ficheiro "${h.nome_ficheiro}").`;
  if (!periodo) return null;
  const [p] = await sql<{ nome_ficheiro: string; importada_em: Date }[]>`
    SELECT nome_ficheiro, importada_em FROM importacoes
    WHERE banco = ${conta} AND periodo_inicio IS NOT NULL
      AND abs(periodo_inicio - ${periodo.inicio}::date) <= 1 AND abs(periodo_fim - ${periodo.fim}::date) <= 1
    LIMIT 1`;
  if (p) return `O extracto desta conta para ${fmtDataPt(periodo.inicio)} a ${fmtDataPt(periodo.fim)} já foi importado em ${fmtDataPt(p.importada_em)} (ficheiro "${p.nome_ficheiro}").`;
  return null;
}

// ── Saldo das contas a partir dos extractos ──
// O saldo final de cada extracto importado e a fonte da verdade do saldo da conta
// ("Onde esta o dinheiro"): fica um snapshot por extracto e saldos_conta passa a
// ter o do extracto mais recente (um extracto antigo nao sobrepoe um mais novo).
const CONTAS_CREDITO = ['credito_santander', 'bankinter_cc', 'cetelem'];
const NOMES_CONTA: Record<string, string> = {
  santander: 'Santander à ordem', bankinter: 'Bankinter à ordem', trade_republic: 'Trade Republic', bpi: 'BPI ordem',
  credito_santander: 'Cartão Santander', bankinter_cc: 'Cartão Bankinter', cetelem: 'Cartão Cetelem',
};

// Cartoes: divida sempre negativa, venha o "Saldo em Divida" do extracto com ou sem sinal.
export function saldoNormalizado(conta: string, v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return CONTAS_CREDITO.includes(conta) ? -Math.abs(n) : n;
}

async function registarSaldoExtrato(conta: string, saldo: number | null, data: string | null, impId: number): Promise<boolean> {
  if (saldo === null || !data) return false;
  const cent = eurToCentimos(saldo);
  await sql`DELETE FROM snapshots_saldo WHERE conta = ${conta} AND data = ${data} AND origem = 'extracto'`;
  await sql`INSERT INTO snapshots_saldo (conta, data, saldo_centimos, origem, importacao_id, criada_em)
            VALUES (${conta}, ${data}, ${cent}, 'extracto', ${impId}, NOW())`;
  const [atual] = await sql<{ id: number; data_extrato: string | null }[]>`
    SELECT id, to_char(data_extrato, 'YYYY-MM-DD') AS data_extrato FROM saldos_conta WHERE conta = ${conta} LIMIT 1`;
  if (!atual) {
    await sql`INSERT INTO saldos_conta (conta, saldo, saldo_centimos, tipo, descritivo, data_extrato, atualizado_em)
              VALUES (${conta}, ${centimosToEur(cent)}, ${cent}, ${CONTAS_CREDITO.includes(conta) ? 'credit' : 'asset'},
                      ${NOMES_CONTA[conta] ?? conta}, ${data}, NOW())`;
    return true;
  }
  if (atual.data_extrato && data < atual.data_extrato) return false;
  await sql`UPDATE saldos_conta SET saldo = ${centimosToEur(cent)}, saldo_centimos = ${cent}, data_extrato = ${data}, atualizado_em = NOW()
            WHERE id = ${atual.id}`;
  return true;
}

// Pagamentos de cartao (nos dois lados) e a mecanica da mensalidade Cetelem vao
// sempre para 'Créditos': nao sao despesa nem receita (regras.ts exclui-os).
// 20839 = entidade Multibanco da Cetelem; CARTOES BK = cartao Bankinter.
export function eMovimentoDeCartao(conta: string, descricao: string): boolean {
  const d = descricao.toUpperCase();
  if (CONTAS_CREDITO.includes(conta)) return /^PAGAMENTO|MENSALIDADE|^ADIAMENTO/.test(d);
  return cartaoDoPagamento(descricao) !== null;
}

// Cartao Bankinter: o extracto (Excel) nao traz saldo, por isso a divida e o
// ultimo saldo conhecido (snapshot) mais as utilizacoes menos os pagamentos feitos
// a partir da conta Bankinter desde essa data.
export async function recalcularSaldoBankinterCC(): Promise<void> {
  const [catCred] = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = 'Créditos' LIMIT 1`;
  if (!catCred) return;
  const [base] = await sql<{ data: string; saldo_centimos: number }[]>`
    SELECT to_char(data, 'YYYY-MM-DD') AS data, saldo_centimos FROM snapshots_saldo
    WHERE conta = 'bankinter_cc' ORDER BY data DESC LIMIT 1`;
  const desde = base?.data ?? '1900-01-01';
  const [r] = await sql<{ uso: number; pag: number; ult: string | null }[]>`
    SELECT
      (SELECT COALESCE(SUM(valor), 0)::int FROM transacoes WHERE conta = 'bankinter_cc' AND data > ${desde}) AS uso,
      (SELECT COALESCE(SUM(-valor), 0)::int FROM transacoes
        WHERE conta = 'bankinter' AND categoria_id = ${catCred.id} AND descricao ~* '^(CARTOES BK|COBRANCA MENSAL CARTAO)' AND data > ${desde}) AS pag,
      (SELECT to_char(MAX(data), 'YYYY-MM-DD') FROM transacoes
        WHERE (conta = 'bankinter_cc' OR (conta = 'bankinter' AND descricao ~* '^(CARTOES BK|COBRANCA MENSAL CARTAO)')) AND data > ${desde}) AS ult`;
  const cent = (base?.saldo_centimos ?? 0) + r.uso + r.pag;
  await sql`UPDATE saldos_conta SET saldo = ${centimosToEur(cent)}, saldo_centimos = ${cent}, data_extrato = ${r.ult ?? desde}, atualizado_em = NOW()
            WHERE conta = 'bankinter_cc'`;
}

// Interpretacao de um extracto: o mesmo caminho usado na importacao e nos testes
// de regressao (scripts/validar_importacao.ts).
// Cetelem: tabela densa onde qualquer modelo (Haiku/Sonnet) desalinha as datas.
// Parse deterministico do texto extraido (datas nunca vem do LLM). Restantes
// bancos: leitura IA do PDF/imagem/CSV. O drop directo envia 'santander' como
// dica por omissao, por isso o Cetelem e reconhecido pelo conteudo.
// Formatos conhecidos (Cetelem, Santander, Trade Republic, Bankinter) sao lidos de
// forma deterministica e a conta vem do conteudo; a IA so le formatos novos. Em
// qualquer caso, "falhas" lista o que nao bate com as contas do proprio extracto:
// com falhas, a importacao e recusada.
// deno-lint-ignore no-explicit-any
const cents = (x: number | null) => (x === null ? null : Math.round(x * 100));
const somaDias = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86400000).toISOString().slice(0, 10);

// Verificacao passo a passo da leitura da IA: nao basta o saldo final bater (erros que se anulam
// passam); confere tambem o saldo de cada linha, os totais do resumo e as datas face ao periodo.
// Uma leitura sem nenhum controlo possivel e recusada.
// deno-lint-ignore no-explicit-any
export function verificarLeituraIA(conta: string, r: any): string[] {
  // deno-lint-ignore no-explicit-any
  const tx: any[] = r.transacoes ?? [];
  if (!tx.length) return ['a leitura não encontrou movimentos'];
  const si = cents(saldoNormalizado(conta, r.saldo_inicial_detectado)), sf = cents(saldoNormalizado(conta, r.saldo_final_detectado));
  const falhas: string[] = [];
  let controlos = 0;
  if (si !== null && sf !== null) { controlos++; falhas.push(...validarLeitura(tx, { saldo_inicial: si, saldo_final: sf })); }

  const linhas = tx.map((t) => cents(saldoNormalizado(conta, t.saldo)));
  if (si !== null && linhas.every((x) => x !== null)) {
    controlos++;
    const direito = validarLeitura(tx, { saldo_inicial: si, saldo_final: null, saldos_linha: linhas as number[] });
    // extractos do mais recente para o mais antigo: o saldo corre na ordem inversa
    const inverso = validarLeitura([...tx].reverse(), { saldo_inicial: si, saldo_final: null, saldos_linha: [...linhas].reverse() as number[] });
    if (direito.length && inverso.length) falhas.push(...direito);
  }

  const te = Number(r.total_entradas), ts = Number(r.total_saidas);
  if (r.total_entradas != null && r.total_saidas != null && Number.isFinite(te) && Number.isFinite(ts)) {
    controlos++;
    falhas.push(...validarLeitura(tx, { saldo_inicial: null, saldo_final: null, entradas: Math.round(Math.abs(te) * 100), saidas: Math.round(Math.abs(ts) * 100) }));
  }

  if (!controlos) falhas.push('o extracto não tem saldo inicial e final, saldo por linha nem totais que permitam confirmar a leitura');

  const hoje = hojeISO();
  const ini = r.periodo_inicio && /^\d{4}-\d{2}-\d{2}$/.test(r.periodo_inicio) ? r.periodo_inicio : null;
  const fim = r.periodo_fim && /^\d{4}-\d{2}-\d{2}$/.test(r.periodo_fim) ? r.periodo_fim : null;
  // cartoes trazem compras anteriores ao periodo (processadas depois): margem de 45 dias antes
  const foraDatas = tx.filter((t) => {
    const d = String(t.data ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) return true;
    if (d > somaDias(hoje, 1)) return true;
    if (fim && d > somaDias(fim, 3)) return true;
    if (ini && d < somaDias(ini, -45)) return true;
    return false;
  });
  if (foraDatas.length) falhas.push(`${foraDatas.length} movimento(s) com data inválida ou fora do período do extracto (ex.: ${foraDatas[0].data} "${String(foraDatas[0].descricao ?? '').slice(0, 40)}")`);
  return [...new Set(falhas)];
}

export async function interpretarExtracto(buf: Uint8Array, mt: string, texto: string | null, conta: string): Promise<{ conta: string; resultado: any; falhas: string[] }> {
  const txt = texto ?? (mt === 'text' ? new TextDecoder().decode(buf) : null);
  if (txt && ehExtratoCetelem(txt)) {
    const r = parseCetelem(txt);
    if (r.erro) return { conta: 'cetelem', resultado: r, falhas: [] };
    const c: Controlo = { saldo_inicial: Math.round((r.saldo_inicial_detectado ?? 0) * 100), saldo_final: r.saldo_final_detectado === null ? null : Math.round(r.saldo_final_detectado * 100) };
    return { conta: 'cetelem', resultado: { ...r, leitor: 'deterministico' }, falhas: validarLeitura(r.transacoes, c) };
  }
  const conhecido = txt ? lerExtractoConhecido(txt) : null;
  if (conhecido) return { conta: conhecido.conta, resultado: conhecido.resultado, falhas: validarLeitura(conhecido.resultado.transacoes, conhecido.controlo) };
  // Formato novo: a IA le e o verificador confirma. Se nao bater, a IA recebe as falhas e
  // volta a ler (ate 3 tentativas); so uma leitura que passe a validacao pode entrar.
  // deno-lint-ignore no-explicit-any
  let ultimo: { resultado: any; falhas: string[] } | null = null;
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    const anterior = ultimo && ultimo.resultado._texto ? { texto: ultimo.resultado._texto as string, falhas: ultimo.falhas } : null;
    if (tentativa > 1 && !anterior) break;
    const r = await chamarClaude(buf, mt, conta, anterior);
    if (r.erro) return ultimo ? { conta, ...ultimo } : { conta, resultado: r, falhas: [] };
    const falhas = verificarLeituraIA(conta, r);
    const resultado = { ...r, leitor: 'ia', tentativas: tentativa };
    Object.defineProperty(resultado, '_texto', { value: r._texto, enumerable: false });
    ultimo = { resultado, falhas };
    if (!falhas.length) break;
  }
  return { conta, ...ultimo! };
}

export async function importarIA(req: Request): Promise<Response> {
  let form: FormData;
  try { form = await req.formData(); } catch { return erro('Esperado multipart/form-data com "ficheiro".'); }
  const file = form.get('ficheiro');
  // Aceita 'conta' (fluxo foto) ou 'banco' (fluxo extrato) — compatibilidade frontend.
  let conta = String(form.get('conta') ?? form.get('banco') ?? '').trim();
  if (!(file instanceof File)) return erro('Nenhum ficheiro enviado (campo "ficheiro").');
  if (!conta) return erro('Campo "conta" obrigatório.');

  const prep = await prepararPdf(sanitizarPdf(new Uint8Array(await file.arrayBuffer())), String(form.get('pdf_password') ?? ''));
  if (prep.protegido) return json({ erro: 'O PDF está protegido por password.', pdf_protegido: true }, 422);
  const buf = prep.buf;
  if (buf.length === 0) return erro('Ficheiro vazio.');
  if (buf.length > 12 * 1024 * 1024) return erro('Ficheiro demasiado grande (>12 MB).');

  const hashBytes = await sha256(buf);
  const hash = prep.texto ? await hashConteudo(prep.texto) : hashBytes;
  const periodoTexto = prep.texto ? periodoDoTexto(prep.texto) : null;
  const jaFoi = await extratoJaImportado(conta, [hash, hashBytes], periodoTexto);
  if (jaFoi) return erro(jaFoi);

  const mt = mediaType(buf);
  if (mt === 'application/vnd.spreadsheet') return erro('Formato XLSX/XLS nao suportado pela leitura IA. Exporta o extracto em PDF ou CSV.', 400);
  const interp = await interpretarExtracto(buf, mt, prep.texto, conta);
  conta = interp.conta;
  const resultado = interp.resultado;
  if (resultado.erro) return erro(resultado.erro, 400);
  if (interp.falhas.length) {
    return erro(`O extracto não foi importado porque a leitura não bate com as contas do próprio extracto: ${interp.falhas.join('; ')}. `
      + (resultado.leitor === 'ia' ? 'Este formato é lido por IA; envie-me o ficheiro para acrescentar um leitor próprio.' : 'Envie-me o ficheiro para corrigir o leitor.'), 422);
  }

  // Periodo: o do texto do PDF; senao o que a IA leu do documento (so se for valido).
  const iso = (x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null;
  const periodoIA = iso(resultado.periodo_inicio) && iso(resultado.periodo_fim) && resultado.periodo_inicio <= resultado.periodo_fim
    ? { inicio: resultado.periodo_inicio as string, fim: resultado.periodo_fim as string } : null;
  const periodo = periodoTexto ?? periodoIA;
  if (!periodoTexto && periodo) {
    const jaFoiPeriodo = await extratoJaImportado(conta, [], periodo);
    if (jaFoiPeriodo) return erro(jaFoiPeriodo);
  }

  // Arquivar o ficheiro original (best-effort; chave = hash).
  await guardarFicheiro(hash, buf, contentTypeDe(mt));

  // deno-lint-ignore no-explicit-any
  const validas = (resultado.transacoes ?? []).filter((t: any) =>
    t.data && t.valor !== null && t.valor !== undefined && t.descricao && /^\d{4}-\d{2}-\d{2}$/.test(t.data))
    // deno-lint-ignore no-explicit-any
    .map((t: any) => ({ data: t.data as string, descricao: String(t.descricao).trim(), valor: Number(t.valor), ...(t.data_processamento ? { data_processamento: t.data_processamento } : {}) }));
  const dupIds = await detectarDuplicados(conta, validas, periodo);
  const transacoes = validas.map((t: { data: string; descricao: string; valor: number }, i: number) =>
    ({ ...t, conta, duplicado: dupIds[i] !== null, duplicado_id: dupIds[i] }));
  const nDup = dupIds.filter((x) => x !== null).length;
  if (transacoes.length && nDup === transacoes.length) {
    return erro(`Todas as ${nDup} transacções deste extracto já existem na conta (importadas anteriormente). Nada a importar.`);
  }

  const saldoIni = saldoNormalizado(conta, resultado.saldo_inicial_detectado);
  const saldoFim = saldoNormalizado(conta, resultado.saldo_final_detectado);
  return json({
    transacoes,
    linhas: transacoes, // alias p/ o fluxo importar.html (banco)
    saldo_inicial_detectado: saldoIni,
    saldo_inicial: saldoIni,
    saldo_final_detectado: saldoFim,
    saldo_final: saldoFim,
    data_extrato_detectada: resultado.data_extrato_detectada ?? null,
    data_extrato: resultado.data_extrato_detectada ?? null,
    periodo_inicio: periodo?.inicio ?? null, periodo_fim: periodo?.fim ?? null, duplicados: nDup,
    data_limite_pagamento: iso(resultado.data_limite_pagamento) ?? null,
    banco_inferido: resultado.banco_inferido ?? null,
    banco_detectado: resultado.banco_inferido ?? null,
    iban_detectado: null,
    custo_usd: 0,
    hash, nome_ficheiro: file.name || 'extracto', tamanho_bytes: buf.length, tipo_detectado: mt,
  });
}

export async function confirmarIA(body: Record<string, unknown>): Promise<Response> {
  const linhas = (body.linhas as Record<string, unknown>[]) ?? [];
  const conta = body.conta as string;
  const hash = body.hash as string;
  const nome = (body.nome_ficheiro as string) ?? 'extracto';
  if (!conta || !hash || !linhas.length) return erro('conta, hash e linhas obrigatórios.');

  const iso = (x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null;
  const pIni = iso(body.periodo_inicio), pFim = iso(body.periodo_fim);
  const periodo = pIni && pFim ? { inicio: pIni, fim: pFim } : null;
  const jaFoi = await extratoJaImportado(conta, [hash], periodo);
  if (jaFoi) return erro(jaFoi);

  // Reconciliação: soma das transacções tem de bater com saldo_final - saldo_inicial
  // declarados no próprio extracto. Apanha o que os totais por si só escondem
  // (transacções em falta, valores mal lidos) — só avança sem aviso se baterem certo.
  const saldoInicial = saldoNormalizado(conta, body.saldo_inicial);
  const saldoFinal = saldoNormalizado(conta, body.saldo_final);
  if (saldoInicial != null && saldoFinal != null && Number.isFinite(saldoInicial) && Number.isFinite(saldoFinal)) {
    const somaCent = linhas.filter((l) => !l.skip).reduce((s, l) => s + eurToCentimos(Number(l.valor)), 0);
    const esperadoCent = Math.round((saldoFinal - saldoInicial) * 100);
    const diferencaCent = somaCent - esperadoCent;
    // Sem excepcoes: um extracto que nao fecha nunca e gravado (era assim que leituras
    // erradas entravam na BD quando se escolhia "importar mesmo assim").
    if (diferencaCent !== 0) {
      return json({
        erro: `Nada foi importado: a soma das transacções (${centimosToEur(somaCent).toFixed(2)}€) não bate com a variação de saldo do extracto `
          + `(${saldoInicial.toFixed(2)}€ → ${saldoFinal.toFixed(2)}€ = ${centimosToEur(esperadoCent).toFixed(2)}€). `
          + `Diferença: ${centimosToEur(diferencaCent).toFixed(2)}€.`,
        reconciliacao_falhou: true,
        soma_calculada: centimosToEur(somaCent),
        variacao_esperada: centimosToEur(esperadoCent),
        diferenca: centimosToEur(diferencaCent),
      }, 409);
    }
  }

  // Verificacao autoritativa no servidor: linhas que ja existem na conta nunca
  // sao gravadas, independentemente do que o preview/utilizador marcou.
  const aConsiderar = linhas.filter((l) => !l.skip);
  const dupIds = await detectarDuplicados(conta, aConsiderar.map((l) => ({ data: String(l.data), valor: Number(l.valor), descricao: String(l.descricao) })), periodo);
  const aGravar = aConsiderar.filter((_, i) => dupIds[i] === null);
  const duplicadasIgnoradas = aConsiderar.length - aGravar.length;
  if (!aGravar.length) return erro(`Todas as ${duplicadasIgnoradas} transacções já existem na conta. Nada foi importado.`);

  const [imp] = await sql<{ id: number }[]>`
    INSERT INTO importacoes (nome_ficheiro, tipo, banco, num_transacoes, hash_ficheiro, ficheiro_path, importada_em, periodo_inicio, periodo_fim)
    VALUES (${nome}, 'ia', ${conta}, 0, ${hash}, ${hash}, NOW(), ${periodo?.inicio ?? null}, ${periodo?.fim ?? null}) RETURNING id`;

  await garantirDataProcessamento();
  const [cc] = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = 'Créditos' LIMIT 1`;
  const catCreditos = cc?.id ?? null;
  let importadas = 0;
  const novas: { id: number; data: string; valor: number; descricao: string; cat: number | null }[] = [];
  for (const linha of aGravar) {
    const valorCent = eurToCentimos(Number(linha.valor));
    const dataT = String(linha.data);
    const descricao = String(linha.descricao);
    const catId = (linha.categoria_id as number) || (eMovimentoDeCartao(conta, descricao) ? catCreditos : null);
    const dp = iso(linha.data_processamento);
    const [t] = await sql<{ id: number }[]>`
      INSERT INTO transacoes (data, descricao, valor, categoria_id, conta, importada, importacao_id, tipo, data_processamento)
      VALUES (${dataT}, ${descricao}, ${valorCent}, ${catId}, ${conta}, true, ${imp.id}, 'normal', ${dp}) RETURNING id`;
    if (catId) await aprenderRegra(descricao, catId, 'manual', 100);
    importadas += 1;
    novas.push({ id: t.id, data: dataT, valor: valorCent, descricao, cat: catId });
  }
  // Sem periodo no documento: fica o intervalo das transaccoes, para o historico.
  await sql`UPDATE importacoes SET num_transacoes = ${importadas},
    periodo_inicio = COALESCE(periodo_inicio, (SELECT min(data) FROM transacoes WHERE importacao_id = ${imp.id})),
    periodo_fim = COALESCE(periodo_fim, (SELECT max(data) FROM transacoes WHERE importacao_id = ${imp.id}))
    WHERE id = ${imp.id}`;

  // Data do saldo: fim do periodo do extracto; senao a data do extracto; senao o ultimo movimento.
  const dataSaldo = periodo?.fim ?? iso(body.data_extrato) ?? aConsiderar.map((l) => String(l.data)).sort().pop() ?? null;
  const saldoActualizado = await registarSaldoExtrato(conta, saldoFinal, dataSaldo, imp.id);

  // Auto-categorização (cache + Claude) das que ficaram sem categoria
  const relatorioCat = await categorizarTransacoesPendentes(importadas, novas.map((n) => n.id));

  for (const n of novas) {
    await emit('transacao_importada', {
      transacao_id: n.id, data: n.data, descricao: n.descricao, valor_centimos: n.valor,
      categoria_id: n.cat, conta, importacao_id: imp.id, tipo: 'normal', origem: 'ia',
    }, 'parser', n.data);
  }

  if (conta === 'bankinter' || conta === 'bankinter_cc') await recalcularSaldoBankinterCC();

  // Extracto de cartao (Santander/Cetelem): a divida no fecho e a factura do ciclo.
  if ((conta === 'credito_santander' || conta === 'cetelem') && periodo && saldoFinal !== null) {
    const valor = Math.round(Math.abs(saldoFinal) * 100);
    const venc = iso(body.data_limite_pagamento);
    const [ex] = await sql<{ id: number }[]>`SELECT id FROM facturas_cartao WHERE cartao = ${conta} AND data_fecho = ${periodo.fim} LIMIT 1`;
    if (ex) await sql`UPDATE facturas_cartao SET valor_centimos = ${valor}, data_debito = ${venc}, importacao_id = ${imp.id} WHERE id = ${ex.id}`;
    else await sql`INSERT INTO facturas_cartao (cartao, data_fecho, data_debito, valor_centimos, valor_pago_centimos, estado, importacao_id, criada_em)
                   VALUES (${conta}, ${periodo.fim}, ${venc}, ${valor}, 0, 'fechada', ${imp.id}, NOW())`;
    await sql`UPDATE transacoes SET factura_cartao_id = (SELECT id FROM facturas_cartao WHERE cartao = ${conta} AND data_fecho = ${periodo.fim})
              WHERE importacao_id = ${imp.id} AND valor < 0`;
  }
  // Pagamentos dos cartoes: emparelhar saida da conta a ordem com a entrada no cartao
  // e imputar as facturas (corre em qualquer importacao das contas envolvidas).
  let pagamentosCartoes: unknown = null;
  if (['santander', 'bankinter', 'credito_santander', 'cetelem', 'bankinter_cc'].includes(conta)) {
    pagamentosCartoes = await processarPagamentosCartoes();
  }

  // Contas próprias (à ordem/investimento) → tentar parear transferências entre elas
  let transferenciasInfo: unknown = null;
  if (CONTAS_PROPRIAS_TRANSFERENCIA.includes(conta)) {
    transferenciasInfo = await (await pairingAutomaticoTransferencias()).json();
  }

  return json({ ok: true, importadas, duplicadas_ignoradas: duplicadasIgnoradas, saldo_actualizado: saldoActualizado ? saldoFinal : null, pagamentos_cartoes: pagamentosCartoes, importacao_id: imp.id, categorizacao: relatorioCat, transferencias: transferenciasInfo });
}

// Produtos alavancados (CFD, swap/rollover de posicoes alavancadas): so se assinalam, nunca se importam em silencio.
export function produtosAlavancados(texto: string): string[] {
  return texto.split(/\r?\n/).filter((l) => /\bCFDs?\b|alavanc|leverag|\bswap\b|rollover|overnight fee|stop ?out|margin call|\b[2-5]x\b|\binverse\b|\bshort\b.*\b(ETF|ETP|daily)\b/i.test(l))
    .map((l) => l.trim().slice(0, 160)).slice(0, 5);
}

// ── Importação XTB (investimentos) via Claude ──
const ETF_PREFIXES = ['EUNL', 'SXR8', 'XAIX', 'GOAI', 'EXUS', 'SEC0', 'VVSM', 'IMAE'];

// ── Operações de caixa da XTB (depósitos, juros, impostos, compras...) ──
// A XTB exporta a folha/CSV "cash operations" com colunas ID, Type, Time,
// Comment, Symbol/Ticker, Amount (ordem e idioma dos tipos variam). Lida aqui de forma
// deterministica: e a fonte do saldo de caixa (soma dos Amount) e das
// compras/vendas/dividendos, sem depender da IA.
export type MovCaixa = { id_externo: string; data: string; tipo: string; valor: number; simbolo: string; descricao: string; produto?: string };
type LinhaXtb = { data: string; ticker: string; tipo: string; quantidade: number; preco: number; nome: string; categoria?: string; comment?: string };

function celulasCsv(linha: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '', aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (aspas) {
      if (ch === '"' && linha[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') aspas = false;
      else cur += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === delim) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function semAcentos(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Imposto primeiro: "Imposto sobre os juros..." e "Withholding tax" (dividendos)
// contem as palavras das outras classes.
function tipoCaixa(tipoOriginal: string): string {
  const t = semAcentos(tipoOriginal);
  if (/imposto|tax|sec fee|stamp/.test(t)) return 'imposto';
  if (/compra|purchase/.test(t)) return 'compra';
  if (/venda|sale/.test(t)) return 'venda';
  if (/dividen/.test(t)) return 'dividendo';
  if (/juro|interest/.test(t)) return 'juros';
  if (/transfer/.test(t)) return 'transferencia';
  if (/deposit/.test(t)) return 'deposito';
  if (/levantamento|withdraw/.test(t)) return 'levantamento';
  if (/comiss|commission|fee/.test(t)) return 'comissao';
  return 'outro';
}

function dataCaixa(v: string): string | null {
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = v.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

export function parseCaixaXtb(texto: string): { movimentos: MovCaixa[] } | null {
  const linhas = texto.replace(/^﻿/, '').split(/\r?\n/);
  for (let h = 0; h < linhas.length; h++) {
    const delim = linhas[h].split(';').length > linhas[h].split(',').length ? ';' : ',';
    const cab = celulasCsv(linhas[h], delim).map(semAcentos);
    const col = (...nomes: string[]) => cab.findIndex((c) => nomes.includes(c));
    const iId = col('id'), iTipo = col('type', 'tipo'), iData = col('time', 'data', 'hora', 'date');
    const iValor = col('amount', 'montante', 'valor'), iSimb = col('symbol', 'simbolo', 'ticker'), iCom = col('comment', 'comentario');
    const iProd = col('product', 'produto');
    if (iId < 0 || iTipo < 0 || iData < 0 || iValor < 0) continue;

    const movimentos: MovCaixa[] = [];
    for (let k = h + 1; k < linhas.length; k++) {
      if (linhas[k].startsWith('### Folha:')) break;
      const c = celulasCsv(linhas[k], delim);
      const data = dataCaixa(c[iData] ?? '');
      if (!/^\d+$/.test(c[iId] ?? '') || !data) continue;
      movimentos.push({
        id_externo: c[iId], data, tipo: tipoCaixa(c[iTipo] ?? ''),
        valor: Math.round(parseValorPt(c[iValor] ?? '0') * 100) / 100,
        simbolo: iSimb >= 0 ? (c[iSimb] ?? '') : '',
        descricao: [c[iTipo], iCom >= 0 ? c[iCom] : ''].filter(Boolean).join(' · '),
        produto: iProd >= 0 && /investment plan|plano/.test(semAcentos(c[iProd] ?? '')) ? 'plano' : '',
      });
    }
    return movimentos.length ? { movimentos } : null;
  }
  return null;
}

// Folha "Open Positions" do relatorio da XTB: fotografia da carteira no momento
// do export. Linhas-pai trazem o nome do instrumento; as filhas (id numerico da
// posicao) trazem volume, preco e data de abertura. null = folha ausente.
export function parsePosicoesXtb(texto: string, conta: string): LinhaXtb[] | null {
  const linhas = texto.split(/\r?\n/);
  for (let h = 0; h < linhas.length; h++) {
    const cab = celulasCsv(linhas[h], ',').map(semAcentos);
    const iPos = cab.indexOf('instrument/position'), iTicker = cab.indexOf('ticker'), iVol = cab.indexOf('volume');
    const iPreco = cab.indexOf('open price'), iData = cab.findIndex((c) => c.startsWith('open time'));
    const iTipo = cab.indexOf('type'), iCat = cab.indexOf('category');
    if (iPos < 0 || iTicker < 0 || iVol < 0 || iPreco < 0 || iData < 0) continue;

    const out: LinhaXtb[] = [];
    const info: Record<string, { nome: string; categoria: string }> = {};
    for (let k = h + 1; k < linhas.length; k++) {
      if (linhas[k].startsWith('### Folha:')) break;
      const c = celulasCsv(linhas[k], ',');
      const ticker = c[iTicker] ?? '';
      if (!ticker) continue;
      if (!/^\d+$/.test(c[iPos] ?? '')) { info[ticker] = { nome: c[iPos] ?? ticker, categoria: iCat >= 0 ? (c[iCat] ?? '') : '' }; continue; }
      const data = dataCaixa(c[iData] ?? ''), qtd = Number(c[iVol]), preco = Number(c[iPreco]);
      if (!data || !(qtd > 0) || !isFinite(preco) || (iTipo >= 0 && (c[iTipo] ?? '').toUpperCase() !== 'BUY')) continue;
      out.push({ data, ticker, tipo: 'compra', quantidade: qtd, preco, nome: info[ticker]?.nome ?? ticker, categoria: info[ticker]?.categoria ?? '', comment: `xtb:${conta}:pos:${c[iPos]}` });
    }
    return out;
  }
  return null;
}

// "OPEN BUY 1/2.5 @ 85.30": executou 1 (de uma ordem de 2.5) a 85.30.
// soDividendos: quando ha fotografia das posicoes abertas, as compras/vendas vem de la.
export function linhasDeCaixa(movimentos: MovCaixa[], soDividendos = false): LinhaXtb[] {
  const out: LinhaXtb[] = [];
  for (const m of movimentos) {
    if (!m.simbolo) continue;
    if (m.tipo === 'dividendo') { out.push({ data: m.data, ticker: m.simbolo, tipo: 'dividendo', quantidade: 0, preco: m.valor, nome: m.simbolo, comment: `xtb:caixa:${m.id_externo}` }); continue; }
    if (soDividendos || (m.tipo !== 'compra' && m.tipo !== 'venda')) continue;
    const x = m.descricao.match(/(?:OPEN|CLOSE)\s+(?:BUY|SELL)\s+([\d.]+)(?:\/[\d.]+)?\s*@\s*([\d.]+)/i);
    if (!x) continue;
    out.push({ data: m.data, ticker: m.simbolo, tipo: m.tipo, quantidade: Number(x[1]), preco: Number(x[2]), nome: m.simbolo });
  }
  return out;
}

// Tabela criada a pedido (a BD nao tem migracoes versionadas); RLS activo para
// nao ficar exposta via PostgREST. O id da operacao na XTB e a chave de dedup.
let _movCorretoraPronta: Promise<void> | null = null;
function garantirMovCorretora(): Promise<void> {
  return (_movCorretoraPronta ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS movimentos_corretora (
      id serial PRIMARY KEY, corretora text NOT NULL, id_externo text NOT NULL, data date NOT NULL,
      tipo text NOT NULL, valor numeric(14,2) NOT NULL, moeda text NOT NULL DEFAULT 'EUR',
      simbolo text, descricao text,
      importacao_id integer REFERENCES importacoes(id) ON DELETE CASCADE,
      criada_em timestamptz NOT NULL DEFAULT now(), UNIQUE (corretora, id_externo))`;
    await sql`ALTER TABLE movimentos_corretora ENABLE ROW LEVEL SECURITY`;
    await sql`ALTER TABLE movimentos_corretora ADD COLUMN IF NOT EXISTS produto text NOT NULL DEFAULT ''`;
    // Duas confirmacoes em simultaneo (duplo clique) nao podem gravar a mesma posicao duas vezes.
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS ux_transacoes_inv_xtb ON transacoes_investimento (notas) WHERE notas LIKE 'xtb:%'`;
  })().catch((e) => { _movCorretoraPronta = null; throw e; }));
}

// Saldo de caixa = soma de TODAS as operacoes de caixa conhecidas (as ja
// guardadas mais as deste ficheiro, sem repetir ids). So e exacto se o
// historico importado cobrir a conta desde a abertura.
async function saldoPorMovimentos(movimentos: MovCaixa[], moeda: string): Promise<{ saldo: number; novos: number; desde: string | null }> {
  await garantirMovCorretora();
  const guardados = await sql<{ id_externo: string; valor: number; data: string }[]>`
    SELECT id_externo, valor::float8 AS valor, to_char(data, 'YYYY-MM-DD') AS data FROM movimentos_corretora WHERE corretora = 'xtb' AND moeda = ${moeda}`;
  const noFicheiro = new Set(movimentos.map((m) => m.id_externo));
  const conhecidos = new Set(guardados.map((g) => g.id_externo));
  let cent = 0;
  for (const g of guardados) if (!noFicheiro.has(g.id_externo)) cent += Math.round(g.valor * 100);
  for (const m of movimentos) cent += Math.round(m.valor * 100);
  const datas = [...guardados.map((g) => g.data), ...movimentos.map((m) => m.data)].sort();
  return { saldo: cent / 100, novos: movimentos.filter((m) => !conhecidos.has(m.id_externo)).length, desde: datas[0] ?? null };
}

function systemXtb(): string {
  const ano = hojeISO().slice(0, 4);
  return `És um extractor de movimentos de investimentos de extractos da corretora XTB (PT). Recebes um extracto (PDF ou CSV) e extrais TODAS as transacções de compra/venda num JSON estrito.

REGRAS:
- Ano actual ${ano}. Datas YYYY-MM-DD.
- ticker no formato XTB (ex: NVDA.US, EUNL.DE, SXR8.DE).
- tipo: "compra" | "venda" | "dividendo".
- quantidade e preco como floats (ponto decimal). preco = preço unitário na moeda do activo.
- Inclui o nome do activo se visível.
- EXPORT EXCEL DA XTB: o texto pode trazer várias folhas, cada uma iniciada por "### Folha: <nome>", com linhas de cabeçalho da conta antes da tabela. Se existir a folha de operações de caixa ("CASH OPERATION HISTORY"), usa-a como ÚNICA fonte das transacções e ignora as folhas de posições abertas/fechadas (descrevem as mesmas operações; usá-las duplicaria tudo). Nessa folha: Type "Stock purchase" = compra e "Stock sale" = venda, com quantidade e preço no Comment ("OPEN BUY 3 @ 73.25" -> quantidade 3, preco 73.25; "CLOSE BUY 1/3 @ 80.10" -> quantidade 1, preco 80.10; fracções como "0.4521" são válidas); Type "DIVIDENT"/"Dividend" = dividendo. Ignora depósitos, levantamentos, juros, impostos retidos, comissões e conversões cambiais. Sem folha de caixa, usa as posições: cada posição aberta é uma compra (data e preço de abertura) e cada posição fechada é uma compra mais uma venda.
- Datas já em YYYY-MM-DD mantêm-se; "DD.MM.YYYY" ou "DD/MM/YYYY" são dia-primeiro.
- SALDO/CASH DISPONÍVEL: procura o saldo de dinheiro (cash) disponível na conta e captura-o em "saldo" (float) com a moeda em "moeda_conta". Rótulos possíveis: "Saldo", "Balance", "Free funds", "Fundos livres", "Cash", "Dinheiro disponível", "Saldo de fecho", "Closing balance", "Valor de liquidez". Usa o valor de FECHO (mais recente). Se não existir na fonte, "saldo": null.

Devolve EXCLUSIVAMENTE este JSON:
{"linhas":[{"data":"YYYY-MM-DD","ticker":"<XTB>","tipo":"compra|venda|dividendo","quantidade":<float>,"preco":<float>,"nome":"<nome>"}],"saldo":<float ou null>,"moeda_conta":"EUR"}`;
}

export async function importarXtbIA(req: Request): Promise<Response> {
  let form: FormData;
  try { form = await req.formData(); } catch { return erro('Esperado multipart/form-data com "ficheiro".'); }
  const file = form.get('ficheiro');
  if (!(file instanceof File)) return erro('Nenhum ficheiro enviado (campo "ficheiro").');
  const prep = await prepararPdf(sanitizarPdf(new Uint8Array(await file.arrayBuffer())), String(form.get('pdf_password') ?? ''));
  if (prep.protegido) return json({ erro: 'O PDF está protegido por password.', pdf_protegido: true }, 422);
  const buf = prep.buf;
  if (buf.length === 0) return erro('Ficheiro vazio.');
  if (buf.length > 12 * 1024 * 1024) return erro('Ficheiro demasiado grande (>12 MB).');

  const mt = mediaType(buf);
  if (mt !== 'application/pdf' && mt !== 'text') {
    return erro('Para XTB usa o export em PDF ou CSV. XLSX não é suportado pela leitura IA (converte para CSV primeiro).', 400);
  }
  const hash = await sha256(buf);

  // Relatorio da XTB (Excel convertido no browser, ou CSV): leitura deterministica,
  // sem IA. Reimportar e idempotente (ids de operacao e de posicao), por isso nao
  // e bloqueado pelo hash. PDFs e outros formatos seguem para a IA.
  const texto = mt === 'text' ? new TextDecoder().decode(buf) : '';
  const contaXtb = texto.match(/Account number,(\d+)/)?.[1] ?? '';
  const caixa = texto ? parseCaixaXtb(texto) : null;
  const posicoes = texto ? parsePosicoesXtb(texto, contaXtb) : null;
  if (caixa || posicoes) {
    await guardarFicheiro(hash, buf, contentTypeDe(mt));
    const moeda = texto.match(/Open position value,[-\d.]+,([A-Z]{3})/)?.[1] ?? (file.name || '').match(/^(EUR|USD|GBP|PLN)_/)?.[1] ?? 'EUR';
    const movs = caixa?.movimentos ?? [];
    const { saldo, novos, desde } = await saldoPorMovimentos(movs, moeda);
    const linhas = posicoes ? [...posicoes, ...linhasDeCaixa(movs, true)] : linhasDeCaixa(movs);
    return json({
      linhas, caixa: movs, caixa_novos: novos, conta_xtb: contaXtb, snapshot: posicoes !== null, alerta_alavancados: produtosAlavancados(texto),
      saldo: movs.length ? saldo : null, saldo_origem: 'movimentos', saldo_desde: desde, saldo_suspeito: false, moeda_conta: moeda,
      hash, nome_ficheiro: file.name || 'xtb',
    });
  }

  const [dup] = await sql<{ id: number }[]>`SELECT id FROM importacoes WHERE hash_ficheiro = ${hash} LIMIT 1`;
  if (dup) return erro('Este ficheiro XTB já foi importado.');

  // Arquivar o ficheiro original (best-effort; chave = hash).
  await guardarFicheiro(hash, buf, contentTypeDe(mt));

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return erro('ANTHROPIC_API_KEY não configurada');
  // deno-lint-ignore no-explicit-any
  let content: any;
  if (mt === 'application/pdf') content = [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64(buf) } }, { type: 'text', text: 'Extrai os movimentos de investimento.' }];
  else content = [{ type: 'text', text: `Extracto XTB (CSV/texto):\n\n${new TextDecoder().decode(buf).slice(0, 60000)}\n\nExtrai os movimentos.` }];

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: Deno.env.get('ANTHROPIC_MODEL') || MODEL, max_tokens: 16000, system: systemXtb(), messages: [{ role: 'user', content }] }),
    });
    if (!resp.ok) return erro(`Claude ${resp.status}`, 400);
    const data = await resp.json();
    const parsed = extrairJson(data.content?.[0]?.text ?? '');
    // Dividendos podem nao ter quantidade/preco; exigir isso so para compra/venda.
    // deno-lint-ignore no-explicit-any
    const linhas = (parsed.linhas ?? []).filter((l: any) =>
      l.ticker && l.data && (l.tipo === 'dividendo' || (l.quantidade != null && l.preco != null)));
    // Sanidade: o saldo devolvido pela IA tem de aparecer literalmente no texto do
    // extracto (evita saldos inventados — ja aconteceu a IA devolver um numero que
    // nao existe em lado nenhum do documento).
    let saldoSuspeito = false;
    if (parsed.saldo != null && prep.texto) {
      const alvo = Number(parsed.saldo).toFixed(2);
      const variantes = [alvo, alvo.replace('.', ','), Math.trunc(Number(parsed.saldo)).toString()];
      saldoSuspeito = !variantes.some((v) => prep.texto!.includes(v));
    }
    const textoXtb = prep.texto ?? (mt === 'application/pdf' ? '' : new TextDecoder().decode(buf));
    return json({ linhas, saldo: parsed.saldo ?? null, saldo_suspeito: saldoSuspeito, moeda_conta: parsed.moeda_conta ?? 'EUR', hash, nome_ficheiro: file.name || 'xtb', alerta_alavancados: produtosAlavancados(textoXtb) });
  } catch (e) {
    return erro(String(e).slice(0, 200), 400);
  }
}

export async function confirmarXtbIA(body: Record<string, unknown>): Promise<Response> {
  const linhas = (body.linhas as Record<string, unknown>[]) ?? [];
  const hash = body.hash as string | undefined;
  const nome = (body.nome_ficheiro as string) ?? 'xtb';
  await garantirMovCorretora();

  let impId: number | null = null, impCriada = false;
  if (hash) {
    const [ja] = await sql<{ id: number }[]>`SELECT id FROM importacoes WHERE hash_ficheiro = ${hash} LIMIT 1`;
    if (ja) impId = ja.id;
    else {
      const [imp] = await sql<{ id: number }[]>`
        INSERT INTO importacoes (nome_ficheiro, tipo, banco, num_transacoes, hash_ficheiro, ficheiro_path, importada_em)
        VALUES (${nome}, 'xtb', 'xtb', 0, ${hash}, ${hash}, NOW()) RETURNING id`;
      impId = imp.id; impCriada = true;
    }
  }

  // Fotografia das posicoes abertas: substitui a fotografia anterior dessa conta
  // (posicoes entretanto fechadas ou reduzidas deixam de contar). So toca nas
  // linhas criadas por este mecanismo (notas "xtb:<conta>:pos:<id>").
  const contaXtb = String(body.conta_xtb ?? '');
  if (body.snapshot === true && /^\d+$/.test(contaXtb)) {
    await sql`DELETE FROM transacoes_investimento WHERE notas LIKE ${`xtb:${contaXtb}:pos:%`}`;
  }

  let importadas = 0, ativosCriados = 0, duplicadas = 0;
  for (const l of linhas) {
    const ticker = String(l.ticker ?? '').trim();
    if (!ticker) continue;
    const tipo = String(l.tipo ?? 'compra');
    // Dividendo entra como movimento (tipo 'dividendo'); o calculo de posicao
    // em investimentos.ts ignora tudo o que nao seja compra/venda, por isso
    // nao corrompe a quantidade da carteira.
    const qtd = Number(l.quantidade);
    const preco = Number(l.preco);
    const qtdOk = isFinite(qtd) ? qtd : 0;
    const precoOk = isFinite(preco) ? preco : 0;

    let [ativo] = await sql<{ id: number; moeda: string; nome: string; ticker: string }[]>`SELECT id, moeda, nome, ticker FROM ativos WHERE ticker = ${ticker} LIMIT 1`;
    if (!ativo) {
      const moeda = ticker.endsWith('.US') ? 'USD' : 'EUR';
      let nomeA = String(l.nome ?? ticker);
      if (nomeA === 'nan' || !nomeA) nomeA = ticker;
      const tipoA = (l.categoria === 'ETF' || ETF_PREFIXES.some((x) => ticker.includes(x))) ? 'etf' : 'acao';
      [ativo] = await sql<{ id: number; moeda: string; nome: string; ticker: string }[]>`
        INSERT INTO ativos (ticker, nome, tipo, moeda, ativo) VALUES (${ticker}, ${nomeA}, ${tipoA}, ${moeda}, true)
        RETURNING id, moeda, nome, ticker`;
      ativosCriados += 1;
    } else {
      const nomeA = String(l.nome ?? '');
      if (nomeA && nomeA !== 'nan' && nomeA !== ativo.ticker && ativo.nome === ativo.ticker) {
        await sql`UPDATE ativos SET nome = ${nomeA} WHERE id = ${ativo.id}`;
      }
    }
    // Dedup autoritativo: nao reinserir movimentos ja conhecidos (mesmo activo,
    // data, tipo, quantidade e preco). Exclui o proprio lote, salvo linhas gravadas
    // antes de haver identificador da operacao nas notas.
    const nota = String(l.comment ?? '');
    const [existe] = await sql<{ id: number }[]>`
      SELECT id FROM transacoes_investimento
      WHERE ativo_id = ${ativo.id} AND data = ${String(l.data)} AND tipo = ${tipo}
        AND quantidade = ${qtdOk} AND preco_unitario = ${precoOk}
        AND (${impId}::int IS NULL OR importacao_id IS DISTINCT FROM ${impId}
             OR (${nota}::text LIKE 'xtb:%' AND coalesce(notas, '') = ''))
      LIMIT 1`;
    if (existe) { duplicadas += 1; continue; }
    const gravada = await sql`
      INSERT INTO transacoes_investimento (ativo_id, data, tipo, quantidade, preco_unitario, moeda, comissao, notas, importacao_id)
      VALUES (${ativo.id}, ${String(l.data)}, ${tipo}, ${qtdOk}, ${precoOk}, ${ativo.moeda}, 0, ${nota}, ${impId})
      ON CONFLICT (notas) WHERE notas LIKE 'xtb:%' DO NOTHING`;
    if (gravada.count) importadas += 1; else duplicadas += 1;
  }

  const moedaConta = (body.moeda_conta as string) ?? 'EUR';
  const caixa = (body.caixa as MovCaixa[] | undefined) ?? [];
  let caixaNovos = 0;
  if (caixa.length) {
    await garantirMovCorretora();
    for (const m of caixa) {
      if (!/^\d+$/.test(String(m.id_externo)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(m.data)) || !isFinite(Number(m.valor))) continue;
      const r = await sql`
        INSERT INTO movimentos_corretora (corretora, id_externo, data, tipo, valor, moeda, simbolo, descricao, importacao_id, produto)
        VALUES ('xtb', ${String(m.id_externo)}, ${String(m.data)}, ${String(m.tipo ?? 'outro')}, ${Number(m.valor)}, ${moedaConta},
                ${String(m.simbolo ?? '')}, ${String(m.descricao ?? '')}, ${impId}, ${m.produto === 'plano' ? 'plano' : ''})
        ON CONFLICT (corretora, id_externo) DO UPDATE SET moeda = EXCLUDED.moeda, tipo = EXCLUDED.tipo, valor = EXCLUDED.valor, simbolo = EXCLUDED.simbolo, produto = EXCLUDED.produto
        RETURNING (xmax = 0) AS novo`;
      if (r[0]?.novo) caixaNovos += 1;
    }
  }

  const saldo = body.saldo;
  if (saldo !== undefined && saldo !== null) {
    const [ex] = await sql<{ id: number }[]>`SELECT id FROM saldos_corretora WHERE corretora='xtb' AND moeda=${moedaConta} LIMIT 1`;
    if (ex) await sql`UPDATE saldos_corretora SET saldo=${Number(saldo)}, atualizado_em=NOW() WHERE id=${ex.id}`;
    else await sql`INSERT INTO saldos_corretora (corretora, moeda, saldo, atualizado_em) VALUES ('xtb', ${moedaConta}, ${Number(saldo)}, NOW())`;
  }

  if (impId !== null) {
    if (importadas === 0 && caixaNovos === 0) { if (impCriada) await sql`DELETE FROM importacoes WHERE id = ${impId}`; }
    else await sql`UPDATE importacoes SET num_transacoes = ${importadas || caixaNovos} WHERE id = ${impId}`;
  }
  return json({ importadas, duplicadas, ativos_criados: ativosCriados, caixa_novos: caixaNovos, saldo_guardado: saldo !== undefined && saldo !== null });
}
