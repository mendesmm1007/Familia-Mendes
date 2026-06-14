// Core de extracção de transacções via Claude — partilhado entre a importação
// manual (routes/importacao.ts) e o poller de email (gmail-sync).
// Substitui os parsers Python: aceita imagem (Vision), PDF (document) ou CSV/texto.
import { sql } from './db.ts';
import { hojeISO } from './http.ts';
import { eurToCentimos } from './money.ts';

export const MODEL = 'claude-haiku-4-5-20251001';

export async function sha256(buf: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', buf as unknown as ArrayBuffer);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function b64(buf: Uint8Array): string {
  let s = '';
  for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
  return btoa(s);
}

export function mediaType(buf: Uint8Array): string {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'image/webp';
  return 'text';
}

export function systemPrompt(conta: string): string {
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
export async function chamarClaude(buf: Uint8Array, mt: string, conta: string): Promise<any> {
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
    const raw = (data.content?.[0]?.text ?? '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    return JSON.parse(raw);
  } catch (e) {
    return { erro: String(e).slice(0, 200) };
  }
}

export interface LinhaExtracto {
  data: string;
  descricao: string;
  valor: number;
  conta: string;
  duplicado?: boolean;
  duplicado_id?: number | null;
}

export interface ResultadoExtracto {
  hash: string;
  tipo_detectado: string;
  transacoes: LinhaExtracto[];
  saldo_final_detectado: number | null;
  data_extrato_detectada: string | null;
  banco_inferido: string | null;
}

// Valida e normaliza as transacções devolvidas pela IA. NÃO faz dedup (isso é
// opcional via marcarDuplicados, para o fluxo manual). Devolve {erro} se falhar.
export async function parsearExtracto(buf: Uint8Array, conta: string): Promise<ResultadoExtracto | { erro: string }> {
  const hash = await sha256(buf);
  const mt = mediaType(buf);
  const resultado = await chamarClaude(buf, mt, conta);
  if (resultado.erro) return { erro: resultado.erro };

  const transacoes: LinhaExtracto[] = [];
  for (const t of resultado.transacoes ?? []) {
    if (!t.data || t.valor === null || t.valor === undefined || !t.descricao) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.data)) continue;
    transacoes.push({ data: t.data, descricao: String(t.descricao).trim(), valor: Number(t.valor), conta });
  }

  return {
    hash,
    tipo_detectado: mt,
    transacoes,
    saldo_final_detectado: resultado.saldo_final_detectado ?? null,
    data_extrato_detectada: resultado.data_extrato_detectada ?? null,
    banco_inferido: resultado.banco_inferido ?? null,
  };
}

// Marca duplicados de transacção (mesma conta, mesmo valor, data ±2 dias).
// Muta as linhas in-place e devolve-as.
export async function marcarDuplicados(transacoes: LinhaExtracto[], conta: string): Promise<LinhaExtracto[]> {
  for (const t of transacoes) {
    const valorCent = eurToCentimos(Number(t.valor));
    const [ex] = await sql<{ id: number }[]>`
      SELECT id FROM transacoes
      WHERE conta = ${conta} AND valor = ${valorCent}
        AND data >= (${t.data}::date - 2) AND data <= (${t.data}::date + 2) LIMIT 1`;
    t.duplicado = Boolean(ex);
    t.duplicado_id = ex?.id ?? null;
  }
  return transacoes;
}
