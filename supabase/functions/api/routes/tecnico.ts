// Grafico da ficha: preco diario a 2 anos, medias de 50/100/200 dias e pontos de entrada com os niveis de hoje.
// Os fechos ficam em precos_diarios (12 horas). Os niveis chegam do browser (calculados em fundamentais.ts).
import { sql } from '../../_shared/db.ts';
import { json } from '../../_shared/http.ts';
import { obterFechosDiarios } from '../../_shared/market_data.ts';
import { analisar, type Serie } from '../../_shared/tecnico.ts';

const VALIDADE_MS = 12 * 3600e3;

export async function tecnico(ticker: string, url: URL): Promise<Response> {
  await sql`CREATE TABLE IF NOT EXISTS precos_diarios (ticker text PRIMARY KEY, serie jsonb NOT NULL, actualizado_em timestamptz NOT NULL DEFAULT now())`;
  await sql`ALTER TABLE precos_diarios ENABLE ROW LEVEL SECURITY`;
  const [g] = await sql<{ serie: Serie; actualizado_em: Date }[]>`SELECT serie, actualizado_em FROM precos_diarios WHERE ticker = ${ticker}`;
  let serie = g?.serie ?? null;
  if (!serie || Date.now() - new Date(g.actualizado_em).getTime() > VALIDADE_MS) {
    const [f] = await sql<{ ficha: { yahoo?: string } }[]>`SELECT ficha FROM radar_empresas WHERE ticker = ${ticker}`.catch(() => []);
    try {
      const novo = (await obterFechosDiarios(f?.ficha?.yahoo ?? ticker, '3y')).filter((p) => p.c != null && Number.isFinite(p.c));
      if (novo.length) {
        serie = novo;
        await sql`INSERT INTO precos_diarios (ticker, serie) VALUES (${ticker}, ${JSON.stringify(novo)}::text::jsonb)
          ON CONFLICT (ticker) DO UPDATE SET serie = EXCLUDED.serie, actualizado_em = now()`;
      }
    } catch (e) { console.error('tecnico', ticker, e); }
  }
  if (!serie?.length) return json({ erro: 'Sem cotações do Yahoo' }, 404);
  const niveis = (url.searchParams.get('niveis') ?? '').split(',').map(Number).filter((x) => x > 0);
  return json({ ticker, ...analisar(serie, niveis) });
}
