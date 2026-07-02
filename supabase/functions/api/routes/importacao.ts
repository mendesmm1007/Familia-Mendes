// Importação de extractos via Claude — substitui os parsers Python.
// Aceita imagem (Vision), PDF (document) ou CSV/texto; extrai transacções,
// deteta duplicados, e no confirmar insere + auto-categoriza.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { eurToCentimos } from '../../_shared/money.ts';
import { emit } from '../../_shared/event_store.ts';
import { categorizarTransacoesPendentes } from '../../_shared/categorizador.ts';
import { guardarFicheiro } from '../../_shared/storage.ts';

function contentTypeDe(mt: string): string {
  return mt === 'text' ? 'text/csv' : mt;
}

const MODEL = 'claude-haiku-4-5-20251001';

async function sha256(buf: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', buf as unknown as ArrayBuffer);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function b64(buf: Uint8Array): string {
  let s = '';
  for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
  return btoa(s);
}

// Alguns bancos exportam o PDF embrulhado num cabecalho de serializacao Java
// (magic ac ed 00 05 ... [B ...), pelo que o ficheiro nao comeca em %PDF e a
// API da Anthropic rejeita-o ("PDF was not valid"). Corta tudo antes do %PDF
// e apara o que vier depois do ultimo %%EOF. No-op se ja for um PDF limpo.
function sanitizarPdf(buf: Uint8Array): Uint8Array {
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

// Extractos protegidos por password (ex: Cetelem): a API da Anthropic rejeita
// PDFs encriptados ("PDF specified is password protected"). Desencriptamos com
// as passwords em PDF_PASSWORDS antes de enviar. mupdf so e carregado quando o
// PDF esta mesmo encriptado (custo de cold start fica no caso raro).
async function desencriptarPdf(buf: Uint8Array): Promise<Uint8Array> {
  if (!(buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46)) return buf;
  // procura barata pelo marcador /Encrypt (7 bytes) sem decodificar tudo
  const alvo = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74]; // "/Encrypt"
  let encriptado = false;
  for (let k = 0; k <= buf.length - alvo.length && !encriptado; k++) {
    let ok = true;
    for (let m = 0; m < alvo.length; m++) if (buf[k + m] !== alvo[m]) { ok = false; break; }
    encriptado = ok;
  }
  if (!encriptado) return buf;
  const pwds = (Deno.env.get('PDF_PASSWORDS') || '').split(',').map((p) => p.trim()).filter(Boolean);
  try {
    const mupdf = await import('npm:mupdf@1.26.4');
    // deno-lint-ignore no-explicit-any
    const doc: any = (mupdf as any).PDFDocument.openDocument(buf, 'application/pdf');
    if (!doc.needsPassword()) return buf; // so owner-password: legivel na mesma
    for (const pw of pwds) {
      if (doc.authenticatePassword(pw)) return doc.saveToBuffer('encrypt=none').asUint8Array();
    }
  } catch (_e) { /* segue com o buffer original; o Claude devolve erro claro */ }
  return buf;
}

function mediaType(buf: Uint8Array): string {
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

function systemPrompt(conta: string): string {
  const ano = hojeISO().slice(0, 4);
  return `És um extractor de transacções bancárias portuguesas. Recebes um extracto (imagem, PDF ou CSV) da conta/cartão "${conta}" e extrais TODAS as transacções num JSON estrito.

REGRAS:
- Datas em formato PORTUGUÊS dia-primeiro: DD/MM/AA, DD/MM/AAAA ou DD.MM.AA. O primeiro número é sempre o DIA, o segundo o MÊS. Ex: 01/05/26 = 2026-05-01 (1 de Maio, NUNCA Janeiro); 06/05/26 = 2026-05-06; 03/06/2026 = 2026-06-03. NUNCA interpretes como mês-primeiro (formato US).
- Ano actual ${ano}; se só vires dia/mês, assume ano corrente. Converte SEMPRE para YYYY-MM-DD.
- Valores em EUROS com ponto decimal (12.34), nunca vírgula.
- Sinal: positivo = entrada, negativo = saída. Pagamento/Compra/Débito -> negativo; Recebimento/Transferência recebida/Devolução -> positivo.
- Descritivos literais, como aparecem.
- IGNORAR linhas de saldo, totais e cabeçalhos. Só transacções.

Devolve EXCLUSIVAMENTE este JSON, sem texto adicional:
{"transacoes":[{"data":"YYYY-MM-DD","descricao":"<literal>","valor":<float com sinal>}],"saldo_final_detectado":<float ou null>,"data_extrato_detectada":"YYYY-MM-DD" ou null,"banco_inferido":"<banco>" ou null}`;
}

// deno-lint-ignore no-explicit-any
async function chamarClaude(buf: Uint8Array, mt: string, conta: string): Promise<any> {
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
      body: JSON.stringify({ model: Deno.env.get('ANTHROPIC_MODEL') || MODEL, max_tokens: 8000, system: systemPrompt(conta), messages: [{ role: 'user', content }] }),
    });
    if (!resp.ok) return { erro: `Claude ${resp.status}: ${(await resp.text()).slice(0, 200)}` };
    const data = await resp.json();
    return extrairJson(data.content?.[0]?.text ?? '');
  } catch (e) {
    return { erro: String(e).slice(0, 200) };
  }
}

export async function importarIA(req: Request): Promise<Response> {
  let form: FormData;
  try { form = await req.formData(); } catch { return erro('Esperado multipart/form-data com "ficheiro".'); }
  const file = form.get('ficheiro');
  // Aceita 'conta' (fluxo foto) ou 'banco' (fluxo extrato) — compatibilidade frontend.
  const conta = String(form.get('conta') ?? form.get('banco') ?? '').trim();
  if (!(file instanceof File)) return erro('Nenhum ficheiro enviado (campo "ficheiro").');
  if (!conta) return erro('Campo "conta" obrigatório.');

  const buf = await desencriptarPdf(sanitizarPdf(new Uint8Array(await file.arrayBuffer())));
  if (buf.length === 0) return erro('Ficheiro vazio.');
  if (buf.length > 12 * 1024 * 1024) return erro('Ficheiro demasiado grande (>12 MB).');

  const hash = await sha256(buf);
  const [dup] = await sql<{ importada_em: Date; num_transacoes: number }[]>`
    SELECT importada_em, num_transacoes FROM importacoes WHERE hash_ficheiro = ${hash} LIMIT 1`;
  if (dup) return erro(`Este ficheiro já foi importado (${dup.num_transacoes} transacções).`);

  const mt = mediaType(buf);
  if (mt === 'application/vnd.spreadsheet') return erro('Formato XLSX/XLS nao suportado pela leitura IA. Exporta o extracto em PDF ou CSV.', 400);
  const resultado = await chamarClaude(buf, mt, conta);
  if (resultado.erro) return erro(resultado.erro, 400);

  // Arquivar o ficheiro original (best-effort; chave = hash).
  await guardarFicheiro(hash, buf, contentTypeDe(mt));

  // Validar + detectar duplicados
  // deno-lint-ignore no-explicit-any
  const transacoes: any[] = [];
  for (const t of resultado.transacoes ?? []) {
    if (!t.data || t.valor === null || t.valor === undefined || !t.descricao) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.data)) continue;
    const valorCent = eurToCentimos(Number(t.valor));
    const [ex] = await sql<{ id: number; descricao: string }[]>`
      SELECT id, descricao FROM transacoes
      WHERE conta = ${conta} AND valor = ${valorCent}
        AND data >= (${t.data}::date - 2) AND data <= (${t.data}::date + 2) LIMIT 1`;
    transacoes.push({ data: t.data, descricao: String(t.descricao).trim(), valor: Number(t.valor), conta, duplicado: Boolean(ex), duplicado_id: ex?.id ?? null });
  }

  return json({
    transacoes,
    linhas: transacoes, // alias p/ o fluxo importar.html (banco)
    saldo_final_detectado: resultado.saldo_final_detectado ?? null,
    saldo_final: resultado.saldo_final_detectado ?? null,
    data_extrato_detectada: resultado.data_extrato_detectada ?? null,
    data_extrato: resultado.data_extrato_detectada ?? null,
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

  const [dup] = await sql<{ id: number }[]>`SELECT id FROM importacoes WHERE hash_ficheiro = ${hash} LIMIT 1`;
  if (dup) return erro('Este ficheiro já foi importado anteriormente.');

  const [imp] = await sql<{ id: number }[]>`
    INSERT INTO importacoes (nome_ficheiro, tipo, banco, num_transacoes, hash_ficheiro, ficheiro_path, importada_em)
    VALUES (${nome}, 'ia', ${conta}, 0, ${hash}, ${hash}, NOW()) RETURNING id`;

  let importadas = 0;
  const novas: { id: number; data: string; valor: number; descricao: string; cat: number | null }[] = [];
  for (const linha of linhas) {
    if (linha.skip) continue;
    const valorCent = eurToCentimos(Number(linha.valor));
    const dataT = String(linha.data);
    const descricao = String(linha.descricao);
    const catId = (linha.categoria_id as number) || null;
    const [t] = await sql<{ id: number }[]>`
      INSERT INTO transacoes (data, descricao, valor, categoria_id, conta, importada, importacao_id, tipo)
      VALUES (${dataT}, ${descricao}, ${valorCent}, ${catId}, ${conta}, true, ${imp.id}, 'normal') RETURNING id`;
    importadas += 1;
    novas.push({ id: t.id, data: dataT, valor: valorCent, descricao, cat: catId });
  }
  await sql`UPDATE importacoes SET num_transacoes = ${importadas} WHERE id = ${imp.id}`;

  // Auto-categorização (cache + Claude) das que ficaram sem categoria
  const relatorioCat = await categorizarTransacoesPendentes(importadas);

  for (const n of novas) {
    await emit('transacao_importada', {
      transacao_id: n.id, data: n.data, descricao: n.descricao, valor_centimos: n.valor,
      categoria_id: n.cat, conta, importacao_id: imp.id, tipo: 'normal', origem: 'ia',
    }, 'parser', n.data);
  }

  return json({ ok: true, importadas, importacao_id: imp.id, categorizacao: relatorioCat });
}

// ── Importação XTB (investimentos) via Claude ──
const ETF_PREFIXES = ['EUNL', 'SXR8', 'XAIX', 'GOAI', 'EXUS', 'SEC0', 'VVSM', 'IMAE'];

function systemXtb(): string {
  const ano = hojeISO().slice(0, 4);
  return `És um extractor de movimentos de investimentos de extractos da corretora XTB (PT). Recebes um extracto (PDF ou CSV) e extrais TODAS as transacções de compra/venda num JSON estrito.

REGRAS:
- Ano actual ${ano}. Datas YYYY-MM-DD.
- ticker no formato XTB (ex: NVDA.US, EUNL.DE, SXR8.DE).
- tipo: "compra" | "venda" | "dividendo".
- quantidade e preco como floats (ponto decimal). preco = preço unitário na moeda do activo.
- Inclui o nome do activo se visível.
- SALDO/CASH DISPONÍVEL: procura o saldo de dinheiro (cash) disponível na conta e captura-o em "saldo" (float) com a moeda em "moeda_conta". Rótulos possíveis: "Saldo", "Balance", "Free funds", "Fundos livres", "Cash", "Dinheiro disponível", "Saldo de fecho", "Closing balance", "Valor de liquidez". Usa o valor de FECHO (mais recente). Se não existir na fonte, "saldo": null.

Devolve EXCLUSIVAMENTE este JSON:
{"linhas":[{"data":"YYYY-MM-DD","ticker":"<XTB>","tipo":"compra|venda|dividendo","quantidade":<float>,"preco":<float>,"nome":"<nome>"}],"saldo":<float ou null>,"moeda_conta":"EUR"}`;
}

export async function importarXtbIA(req: Request): Promise<Response> {
  let form: FormData;
  try { form = await req.formData(); } catch { return erro('Esperado multipart/form-data com "ficheiro".'); }
  const file = form.get('ficheiro');
  if (!(file instanceof File)) return erro('Nenhum ficheiro enviado (campo "ficheiro").');
  const buf = await desencriptarPdf(sanitizarPdf(new Uint8Array(await file.arrayBuffer())));
  if (buf.length === 0) return erro('Ficheiro vazio.');
  if (buf.length > 12 * 1024 * 1024) return erro('Ficheiro demasiado grande (>12 MB).');

  const mt = mediaType(buf);
  if (mt !== 'application/pdf' && mt !== 'text') {
    return erro('Para XTB usa o export em PDF ou CSV. XLSX não é suportado pela leitura IA (converte para CSV primeiro).', 400);
  }
  const hash = await sha256(buf);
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
      body: JSON.stringify({ model: Deno.env.get('ANTHROPIC_MODEL') || MODEL, max_tokens: 8000, system: systemXtb(), messages: [{ role: 'user', content }] }),
    });
    if (!resp.ok) return erro(`Claude ${resp.status}`, 400);
    const data = await resp.json();
    const parsed = extrairJson(data.content?.[0]?.text ?? '');
    // Dividendos podem nao ter quantidade/preco; exigir isso so para compra/venda.
    // deno-lint-ignore no-explicit-any
    const linhas = (parsed.linhas ?? []).filter((l: any) =>
      l.ticker && l.data && (l.tipo === 'dividendo' || (l.quantidade != null && l.preco != null)));
    return json({ linhas, saldo: parsed.saldo ?? null, moeda_conta: parsed.moeda_conta ?? 'EUR', hash, nome_ficheiro: file.name || 'xtb' });
  } catch (e) {
    return erro(String(e).slice(0, 200), 400);
  }
}

export async function confirmarXtbIA(body: Record<string, unknown>): Promise<Response> {
  const linhas = (body.linhas as Record<string, unknown>[]) ?? [];
  const hash = body.hash as string | undefined;
  const nome = (body.nome_ficheiro as string) ?? 'xtb';

  let impId: number | null = null;
  if (hash) {
    const [imp] = await sql<{ id: number }[]>`
      INSERT INTO importacoes (nome_ficheiro, tipo, banco, num_transacoes, hash_ficheiro, ficheiro_path, importada_em)
      VALUES (${nome}, 'xtb', 'xtb', 0, ${hash}, ${hash}, NOW()) RETURNING id`;
    impId = imp.id;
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
      const tipoA = ETF_PREFIXES.some((x) => ticker.includes(x)) ? 'etf' : 'acao';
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
    // data, tipo, quantidade e preco). Exclui o proprio lote.
    const [existe] = await sql<{ id: number }[]>`
      SELECT id FROM transacoes_investimento
      WHERE ativo_id = ${ativo.id} AND data = ${String(l.data)} AND tipo = ${tipo}
        AND quantidade = ${qtdOk} AND preco_unitario = ${precoOk}
        AND (${impId}::int IS NULL OR importacao_id IS DISTINCT FROM ${impId})
      LIMIT 1`;
    if (existe) { duplicadas += 1; continue; }
    await sql`
      INSERT INTO transacoes_investimento (ativo_id, data, tipo, quantidade, preco_unitario, moeda, comissao, notas, importacao_id)
      VALUES (${ativo.id}, ${String(l.data)}, ${tipo}, ${qtdOk}, ${precoOk}, ${ativo.moeda}, 0, ${(l.comment as string) ?? ''}, ${impId})`;
    importadas += 1;
  }

  const saldo = body.saldo;
  const moedaConta = (body.moeda_conta as string) ?? 'EUR';
  if (saldo !== undefined && saldo !== null) {
    const [ex] = await sql<{ id: number }[]>`SELECT id FROM saldos_corretora WHERE corretora='xtb' AND moeda=${moedaConta} LIMIT 1`;
    if (ex) await sql`UPDATE saldos_corretora SET saldo=${Number(saldo)}, atualizado_em=NOW() WHERE id=${ex.id}`;
    else await sql`INSERT INTO saldos_corretora (corretora, moeda, saldo, atualizado_em) VALUES ('xtb', ${moedaConta}, ${Number(saldo)}, NOW())`;
  }

  if (impId !== null) {
    if (importadas === 0) await sql`DELETE FROM importacoes WHERE id = ${impId}`;
    else await sql`UPDATE importacoes SET num_transacoes = ${importadas} WHERE id = ${impId}`;
  }
  return json({ importadas, duplicadas, ativos_criados: ativosCriados, saldo_guardado: saldo !== undefined && saldo !== null });
}
