// Helpers de resposta HTTP (JSON + CORS).
import { corsHeaders } from './cors.ts';

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export function erro(mensagem: string, status = 400): Response {
  return json({ erro: mensagem }, status);
}

// Datas: 'YYYY-MM-DD' <-> Date. Mantemos strings para evitar fusos.
export function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

// Limites de um mes [inicio, fim) a partir de (ano, mes).
export function boundsMes(ano: number, mes: number): [string, string] {
  const ini = `${ano}-${String(mes).padStart(2, '0')}-01`;
  const fimAno = mes === 12 ? ano + 1 : ano;
  const fimMes = mes === 12 ? 1 : mes + 1;
  const fim = `${fimAno}-${String(fimMes).padStart(2, '0')}-01`;
  return [ini, fim];
}
