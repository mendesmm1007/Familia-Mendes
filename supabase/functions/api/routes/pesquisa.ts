// Pesquisa semântica (NL -> filtros) — porto de pesquisa_semantica.py.
import { sql } from '../../_shared/db.ts';
import { json, hojeISO } from '../../_shared/http.ts';

const MODEL = 'claude-haiku-4-5-20251001';

export async function pesquisaSemantica(body: Record<string, unknown>): Promise<Response> {
  const query = String(body.query ?? '').trim();
  if (query.length < 3) return json({ erro: 'Query demasiado curta', filtros: {} });
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ erro: 'ANTHROPIC_API_KEY não configurada', filtros: {} });

  const cats = await sql<{ id: number; nome: string; tipo: string }[]>`SELECT id, nome, tipo FROM categorias`;
  const hoje = hojeISO();
  const system = `És um interpretador de pesquisas em PT-PT sobre transacções bancárias. Recebes uma query em linguagem natural e devolves JSON estrito com filtros.

Categorias (id, nome, tipo):
${JSON.stringify(cats)}

Hoje: ${hoje}.

Devolves SEMPRE este JSON, sem texto adicional:
{"categoria_ids":[<int>],"tipo":"entrada"|"saida"|null,"data_inicio":"YYYY-MM-DD"|null,"data_fim":"YYYY-MM-DD"|null,"valor_min":<float>|null,"valor_max":<float>|null,"descricao_contains":"<texto>"|null,"conta":"<conta>"|null,"explicacao":"<frase curta>"}

Regras: "alimentação" = Alimentação E Restaurantes/Cafés; "fora de casa" reforça Restaurantes/Cafés; "este mês" = mês corrente; "último trimestre" = 3 meses anteriores; "este ano" = ano corrente; valores em euros.`;

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('ANTHROPIC_MODEL') || MODEL, max_tokens: 500,
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: `Query: ${query}` }],
      }),
    });
    if (!resp.ok) return json({ erro: `Claude ${resp.status}`, filtros: {} });
    const data = await resp.json();
    let raw = (data.content?.[0]?.text ?? '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    return json({ filtros: JSON.parse(raw) });
  } catch (e) {
    return json({ erro: String(e).slice(0, 150), filtros: {} });
  }
}
