// Workolic Recomendações — resumo IA de PDFs (subscrição Patreon), sem
// extracção estruturada de movimentos. Reaproveita a preparação de PDF
// (desencriptação/sanitização) e o arquivo em Storage de importacao.ts.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { guardarFicheiro, urlAssinado } from '../../_shared/storage.ts';
import { sanitizarPdf, prepararPdf, mediaType, b64, sha256 } from './importacao.ts';

const MODEL = 'claude-haiku-4-5-20251001';

// Manter em sincronia com app/services/workolic.py (SYSTEM_PROMPT)
const SYSTEM_PROMPT = `És um analista financeiro que resume relatórios de investimento em PT-PT para uso pessoal (não é aconselhamento financeiro formal). Recebes um PDF de um relatório periódico de carteira de investimentos (marca "Workolic", proveniente de uma subscrição paga), com aquisições recentes de acções/ETFs/cripto/REITs, lucro/prejuízo, diversificação por categoria e histórico de movimentos (compras/vendas).

O formato exacto pode variar ligeiramente entre relatórios — secções podem faltar, mudar de nome ou aparecer por outra ordem. Adapta-te ao que encontrares no documento, não assumas que todas as secções abaixo estão sempre presentes.

Escreve um resumo em texto simples (sem markdown, sem títulos com #, sem emojis, sem traços longos), organizado em parágrafos curtos, cobrindo o que estiver disponível:

1. Data ou período do relatório.
2. Portfolio total e lucro/prejuízo total (valor e percentagem).
3. Principais compras e vendas recentes, agrupadas por categoria (ex: FIRE ETFs, Dividendos, Top Acções, Cripto, REITs, Emerging Markets, Opções, ETFs para os Filhos, etc.) — ticker, quantidade e/ou valor investido quando disponível.
4. Alertas relevantes: posições assinaladas como "cuidado", downside/upside negativo significativo, ou anotações negativas nos últimos movimentos.
5. Nota sobre diversificação por categoria, se a tabela existir (valor investido vs valor de portfolio vs lucro/prejuízo vs dividendos por categoria).

Tom directo, factual, accionável — como se estivesses a passar a informação a alguém que não teve tempo de ler o relatório completo. Sem floreados, sem "Claro!", sem introduções desnecessárias. Se uma secção esperada não existir no documento, ignora-a silenciosamente (não escrevas "esta secção não está disponível"). Máximo 400-500 palavras.`;

function fmtData(d: Date | null): string | null {
  if (!d) return null;
  const dt = new Date(d);
  return `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${dt.getUTCFullYear()} ${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}`;
}

export async function listarWorkolic(): Promise<Response> {
  const docs = await sql<{ id: number; nome_ficheiro: string; resumo: string; modelo: string | null; criado_em: Date; tem_ficheiro: boolean }[]>`
    SELECT id, nome_ficheiro, resumo, modelo, criado_em, (ficheiro_path IS NOT NULL) as tem_ficheiro
    FROM documentos_workolic ORDER BY criado_em DESC LIMIT 200`;
  return json(docs.map((d) => ({
    id: d.id, nome_ficheiro: d.nome_ficheiro, resumo: d.resumo, modelo: d.modelo,
    criado_em: fmtData(d.criado_em), tem_ficheiro: d.tem_ficheiro,
  })));
}

export async function importarWorkolic(req: Request): Promise<Response> {
  let form: FormData;
  try { form = await req.formData(); } catch { return erro('Esperado multipart/form-data com "ficheiro".'); }
  const file = form.get('ficheiro');
  if (!(file instanceof File)) return erro('Nenhum ficheiro enviado (campo "ficheiro").');

  const prep = await prepararPdf(sanitizarPdf(new Uint8Array(await file.arrayBuffer())));
  const buf = prep.buf;
  if (buf.length === 0) return erro('Ficheiro vazio.');
  if (buf.length > 12 * 1024 * 1024) return erro('Ficheiro demasiado grande (>12 MB).');
  if (mediaType(buf) !== 'application/pdf') return erro('Só é suportado ficheiro PDF.');

  const hash = await sha256(buf);
  const [dup] = await sql<{ criado_em: Date }[]>`SELECT criado_em FROM documentos_workolic WHERE hash_ficheiro = ${hash} LIMIT 1`;
  if (dup) return erro(`Este ficheiro já foi importado em ${fmtData(dup.criado_em)}.`);

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return erro('ANTHROPIC_API_KEY não configurada');

  let resumo: string, custoUsd: number;
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('ANTHROPIC_MODEL') || MODEL,
        max_tokens: 1800,
        system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: [
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64(buf) } },
          { type: 'text', text: 'Resume este relatório.' },
        ] }],
      }),
    });
    if (!resp.ok) return erro(`Claude ${resp.status}: ${(await resp.text()).slice(0, 200)}`, 400);
    const data = await resp.json();
    resumo = String(data.content?.[0]?.text ?? '').trim();
    if (!resumo) return erro('Resposta vazia do Claude.', 400);
    const usage = data.usage ?? {};
    custoUsd = ((usage.input_tokens ?? 0) / 1_000_000) * 1.0 + ((usage.output_tokens ?? 0) / 1_000_000) * 5.0;
  } catch (e) {
    return erro(String(e).slice(0, 200), 400);
  }

  const path = `workolic/${hash}`;
  const arquivado = await guardarFicheiro(path, buf, 'application/pdf');

  const [doc] = await sql<{ id: number; nome_ficheiro: string; resumo: string; modelo: string; criado_em: Date }[]>`
    INSERT INTO documentos_workolic (nome_ficheiro, hash_ficheiro, resumo, modelo, custo_usd, ficheiro_path, criado_em)
    VALUES (${file.name || 'workolic.pdf'}, ${hash}, ${resumo}, ${MODEL}, ${custoUsd}, ${arquivado ? path : null}, NOW())
    RETURNING id, nome_ficheiro, resumo, modelo, criado_em`;

  return json({ id: doc.id, nome_ficheiro: doc.nome_ficheiro, resumo: doc.resumo, modelo: doc.modelo, criado_em: fmtData(doc.criado_em), tem_ficheiro: arquivado });
}

export async function apagarWorkolic(id: number): Promise<Response> {
  const [doc] = await sql<{ id: number }[]>`SELECT id FROM documentos_workolic WHERE id = ${id}`;
  if (!doc) return json({ erro: 'Documento não encontrado' }, 404);
  await sql`DELETE FROM documentos_workolic WHERE id = ${id}`;
  return json({ ok: true });
}

export async function ficheiroWorkolic(id: number): Promise<Response> {
  const [doc] = await sql<{ ficheiro_path: string | null; nome_ficheiro: string }[]>`
    SELECT ficheiro_path, nome_ficheiro FROM documentos_workolic WHERE id = ${id}`;
  if (!doc) return json({ erro: 'Documento não encontrado' }, 404);
  if (!doc.ficheiro_path) return json({ erro: 'Sem ficheiro original arquivado para este documento.' }, 404);
  const url = await urlAssinado(doc.ficheiro_path, doc.nome_ficheiro);
  if (!url) return json({ erro: 'Não foi possível gerar o link do ficheiro.' }, 500);
  return json({ url });
}
