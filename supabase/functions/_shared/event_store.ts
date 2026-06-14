// Event store append-only — porto de app/services/event_store.py (emit/saldo/listar).
// Nota: o hash usa stringify deterministico proprio (nao tem de bater com o do
// Python, ja que o cutover deixa de usar o backend Flask).
import { sql } from './db.ts';
import { centimosToEur } from './money.ts';

// deno-lint-ignore no-explicit-any
function stableStringify(obj: any): string {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return '[' + obj.map(stableStringify).join(',') + ']';
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function emit(
  tipo: string,
  // deno-lint-ignore no-explicit-any
  payload: Record<string, any>,
  source = 'manual',
  dataEvento: string | null = null,
): Promise<void> {
  const payloadJson = stableStringify(payload);
  const h = await sha256(`${tipo}|${payloadJson}`);
  const existe = await sql<{ id: number }[]>`SELECT id FROM eventos_financeiros WHERE hash_payload = ${h} LIMIT 1`;
  if (existe.length) return;
  let de = dataEvento;
  if (!de && typeof payload.data === 'string') de = payload.data;
  await sql`
    INSERT INTO eventos_financeiros (tipo, timestamp, data_evento, payload_json, hash_payload, source, aplicado_em)
    VALUES (${tipo}, NOW(), ${de}, ${payloadJson}, ${h}, ${source}, NOW())
  `;
}

export async function saldoEmData(conta: string, dataAlvo: string): Promise<number> {
  const snap = await sql<{ saldo_centimos: number; data: Date }[]>`
    SELECT saldo_centimos, data FROM snapshots_saldo
    WHERE conta = ${conta} AND data <= ${dataAlvo}
    ORDER BY data DESC LIMIT 1
  `;
  if (snap.length) {
    const dataSnap = new Date(snap[0].data).toISOString().slice(0, 10);
    const rows = await sql<{ s: number }[]>`
      SELECT COALESCE(SUM(valor), 0)::int AS s FROM transacoes
      WHERE conta = ${conta} AND data > ${dataSnap} AND data <= ${dataAlvo}
    `;
    return snap[0].saldo_centimos + (rows[0]?.s ?? 0);
  }
  const rows = await sql<{ s: number }[]>`
    SELECT COALESCE(SUM(valor), 0)::int AS s FROM transacoes
    WHERE conta = ${conta} AND data <= ${dataAlvo}
  `;
  return rows[0]?.s ?? 0;
}

export async function listarEventos(
  conta: string | null, tipo: string | null, limite = 200,
): Promise<unknown[]> {
  const eventos = tipo
    ? await sql<EvRow[]>`SELECT * FROM eventos_financeiros WHERE tipo = ${tipo} ORDER BY timestamp DESC LIMIT ${limite}`
    : await sql<EvRow[]>`SELECT * FROM eventos_financeiros ORDER BY timestamp DESC LIMIT ${limite}`;
  let lista: EvRow[] = eventos;
  if (conta) lista = lista.filter((e) => e.payload_json.includes(conta));
  return lista.map((e) => ({
    id: e.id, tipo: e.tipo,
    timestamp: new Date(e.timestamp).toISOString(),
    data_evento: e.data_evento ? new Date(e.data_evento).toISOString().slice(0, 10) : null,
    payload: JSON.parse(e.payload_json),
    source: e.source,
    aplicado_em: e.aplicado_em ? new Date(e.aplicado_em).toISOString() : null,
  }));
}

interface EvRow {
  id: number; tipo: string; timestamp: Date; data_evento: Date | null;
  payload_json: string; source: string; aplicado_em: Date | null;
}

export { centimosToEur };
