// Workolic Recomendações — arquivo de PDFs (subscrição Patreon), sem resumo
// nem extracção estruturada. Reaproveita a preparação de PDF (desencriptação/
// sanitização) e o arquivo em Storage de importacao.ts.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { guardarFicheiro, urlAssinado } from '../../_shared/storage.ts';
import { sanitizarPdf, prepararPdf, mediaType, sha256 } from './importacao.ts';

function fmtData(d: Date | null): string | null {
  if (!d) return null;
  const dt = new Date(d);
  return `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${dt.getUTCFullYear()} ${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}`;
}

export async function listarWorkolic(): Promise<Response> {
  const docs = await sql<{ id: number; nome_ficheiro: string; criado_em: Date; tem_ficheiro: boolean }[]>`
    SELECT id, nome_ficheiro, criado_em, (ficheiro_path IS NOT NULL) as tem_ficheiro
    FROM documentos_workolic ORDER BY criado_em DESC LIMIT 200`;
  return json(docs.map((d) => ({
    id: d.id, nome_ficheiro: d.nome_ficheiro, criado_em: fmtData(d.criado_em), tem_ficheiro: d.tem_ficheiro,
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

  const path = `workolic/${hash}`;
  const arquivado = await guardarFicheiro(path, buf, 'application/pdf');

  const [doc] = await sql<{ id: number; nome_ficheiro: string; criado_em: Date }[]>`
    INSERT INTO documentos_workolic (nome_ficheiro, hash_ficheiro, ficheiro_path, criado_em)
    VALUES (${file.name || 'workolic.pdf'}, ${hash}, ${arquivado ? path : null}, NOW())
    RETURNING id, nome_ficheiro, criado_em`;

  return json({ id: doc.id, nome_ficheiro: doc.nome_ficheiro, criado_em: fmtData(doc.criado_em), tem_ficheiro: arquivado });
}

export async function renomearWorkolic(id: number, body: Record<string, unknown>): Promise<Response> {
  const nome = String(body.nome_ficheiro ?? '').trim();
  if (!nome) return erro('Nome não pode ficar vazio.');
  const [doc] = await sql<{ id: number; nome_ficheiro: string; criado_em: Date; ficheiro_path: string | null }[]>`
    UPDATE documentos_workolic SET nome_ficheiro = ${nome} WHERE id = ${id}
    RETURNING id, nome_ficheiro, criado_em, ficheiro_path`;
  if (!doc) return json({ erro: 'Documento não encontrado' }, 404);
  return json({ id: doc.id, nome_ficheiro: doc.nome_ficheiro, criado_em: fmtData(doc.criado_em), tem_ficheiro: Boolean(doc.ficheiro_path) });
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
