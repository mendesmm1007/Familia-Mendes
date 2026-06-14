// Auditoria / event sourcing — porto de api.py (eventos, saldo em data).
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { centimosToEur } from '../../_shared/money.ts';
import { listarEventos, saldoEmData } from '../../_shared/event_store.ts';

// Replay: no novo backend as projeções (transacoes/saldos/facturas) são a fonte
// da verdade — não reaplicamos eventos para evitar risco de corrupção. Devolve
// um sumário honesto para o botão da UI.
export async function replay(): Promise<Response> {
  const [{ n }] = await sql<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM eventos_financeiros`;
  return json({ aplicados: 0, total_eventos: n, aviso: 'No backend Supabase as projeções são a fonte da verdade; o replay de eventos não é reaplicado.' });
}

export async function eventos(url: URL): Promise<Response> {
  const conta = url.searchParams.get('conta');
  const tipo = url.searchParams.get('tipo');
  const limite = parseInt(url.searchParams.get('limite') ?? '200');
  return json(await listarEventos(conta, tipo, limite));
}

export async function saldoEmDataEndpoint(conta: string, url: URL): Promise<Response> {
  const dataStr = url.searchParams.get('data');
  if (!dataStr || !/^\d{4}-\d{2}-\d{2}$/.test(dataStr)) {
    return erro('parâmetro data=YYYY-MM-DD obrigatório');
  }
  const cents = await saldoEmData(conta, dataStr);
  return json({ conta, data: dataStr, saldo: centimosToEur(cents), saldo_centimos: cents });
}
