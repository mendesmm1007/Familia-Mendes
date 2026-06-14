// Importação de extractos via Claude — substitui os parsers Python.
// Aceita imagem (Vision), PDF (document) ou CSV/texto; extrai transacções,
// deteta duplicados, e no confirmar insere + auto-categoriza.
import { sql } from '../../_shared/db.ts';
import { json, erro, hojeISO } from '../../_shared/http.ts';
import { eurToCentimos } from '../../_shared/money.ts';
import { emit } from '../../_shared/event_store.ts';
import { categorizarTransacoesPendentes } from '../../_shared/categorizador.ts';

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

function mediaType(buf: Uint8Array): string {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'image/webp';
  return 'text';
}

function systemPrompt(conta: string): string {
  const ano = hojeISO().slice(0, 4);
  return `És um extractor de transacções bancárias portuguesas. Recebes um extracto (imagem, PDF ou CSV) da conta/cartão "${conta}" e extrais TODAS as transacções num JSON estrito.

REGRAS:
- Ano actual ${ano}; se só vires dia/mês, assume ano corrente. Datas YYYY-MM-DD.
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
      body: JSON.stringify({ model: Deno.env.get('ANTHROPIC_MODEL') || MODEL, max_tokens: 4000, system: systemPrompt(conta), messages: [{ role: 'user', content }] }),
    });
    if (!resp.ok) return { erro: `Claude ${resp.status}: ${(await resp.text()).slice(0, 200)}` };
    const data = await resp.json();
    let raw = (data.content?.[0]?.text ?? '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    return JSON.parse(raw);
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

  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.length === 0) return erro('Ficheiro vazio.');
  if (buf.length > 12 * 1024 * 1024) return erro('Ficheiro demasiado grande (>12 MB).');

  const hash = await sha256(buf);
  const [dup] = await sql<{ importada_em: Date; num_transacoes: number }[]>`
    SELECT importada_em, num_transacoes FROM importacoes WHERE hash_ficheiro = ${hash} LIMIT 1`;
  if (dup) return erro(`Este ficheiro já foi importado (${dup.num_transacoes} transacções).`);

  const mt = mediaType(buf);
  const resultado = await chamarClaude(buf, mt, conta);
  if (resultado.erro) return erro(resultado.erro, 400);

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
    INSERT INTO importacoes (nome_ficheiro, tipo, banco, num_transacoes, hash_ficheiro, importada_em)
    VALUES (${nome}, 'ia', ${conta}, 0, ${hash}, NOW()) RETURNING id`;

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
