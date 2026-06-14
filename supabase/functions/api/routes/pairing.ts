// Pairing de pagamentos a facturas de cartão (conta-corrente FIFO) — porto de cartoes.py.
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { emit } from '../../_shared/event_store.ts';

const MAPEAMENTO: [string, string][] = [
  ['31005126737670011', 'credito_santander'],
  ['CARTOES BKCF', 'bankinter_cc'],
  ['PAG.CTA.CART.', 'credito_santander'],
  ['CETELEM', 'cetelem'],
  ['*5551 20839', 'cetelem'],
];
const NAO_PAGAMENTO = ['PAG. ANTECIPADO', 'PAG ANTECIPADO', 'JUROS ULTRAP', 'IMPOSTO SELO'];

function detectarCartao(desc: string): string | null {
  const d = (desc ?? '').toUpperCase();
  for (const [chave, cartao] of MAPEAMENTO) if (d.includes(chave.toUpperCase())) return cartao;
  return null;
}

interface Pag { id: number; data: Date; valor: number; descricao: string; factura_cartao_id: number | null }
interface Fact { id: number; cartao: string; data_fecho: Date; valor_centimos: number; valor_pago_centimos: number; estado: string; transacao_pagamento_id: number | null }

export async function pairingAutomatico(): Promise<Response> {
  const [cat] = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = 'Créditos' LIMIT 1`;
  if (!cat) return json({ pareados: 0, parcial: 0, sem_factura_destino: 0, cartoes_processados: 0, detalhe: [] });

  let pagamentos: Pag[] = await sql<Pag[]>`
    SELECT id, data, valor, descricao, factura_cartao_id FROM transacoes
    WHERE categoria_id = ${cat.id} AND valor < 0 ORDER BY data`;
  pagamentos = pagamentos.filter((p) => -p.valor >= 100)
    .filter((p) => !NAO_PAGAMENTO.some((x) => (p.descricao ?? '').toUpperCase().includes(x)));

  const facturas = await sql<Fact[]>`SELECT id, cartao, data_fecho, valor_centimos, valor_pago_centimos, estado, transacao_pagamento_id FROM facturas_cartao`;

  // Reset suave (em memória; escrito no fim)
  for (const f of facturas) { f.valor_pago_centimos = 0; f.transacao_pagamento_id = null; if (f.estado === 'paga' || f.estado === 'parcialmente_paga') f.estado = 'fechada'; }
  const pagFactura = new Map<number, number | null>(); // pagamento_id -> factura_id
  for (const p of pagamentos) pagFactura.set(p.id, null);

  const porCartao = new Map<string, Pag[]>();
  let semDestino = 0;
  for (const p of pagamentos) {
    const cartao = detectarCartao(p.descricao);
    if (!cartao) { semDestino += 1; continue; }
    (porCartao.get(cartao) ?? porCartao.set(cartao, []).get(cartao)!).push(p);
  }

  let pareados = 0, parcial = 0;
  // deno-lint-ignore no-explicit-any
  const detalhe: any[] = [];
  const dias = (a: Date, b: Date) => Math.round((new Date(a).getTime() - new Date(b).getTime()) / 86400000);

  for (const [cartao, pagts] of porCartao) {
    const fats = facturas.filter((f) => f.cartao === cartao).sort((a, b) => new Date(a.data_fecho).getTime() - new Date(b.data_fecho).getTime());
    if (!fats.length) continue;
    let idx = 0, credito = 0;
    for (const pgto of pagts) {
      let restante = -pgto.valor + credito; credito = 0;
      let primeira: Fact | null = null;
      while (restante > 0 && idx < fats.length) {
        const f = fats[idx];
        if (dias(pgto.data, f.data_fecho) < -30) break;
        const emAberto = f.valor_centimos - f.valor_pago_centimos;
        if (emAberto <= 0) { idx += 1; continue; }
        const aplicar = Math.min(restante, emAberto);
        f.valor_pago_centimos += aplicar; restante -= aplicar;
        if (!primeira) primeira = f;
        if (f.valor_pago_centimos >= f.valor_centimos) {
          f.estado = 'paga'; pareados += 1;
          detalhe.push({ pagamento_id: pgto.id, data: new Date(pgto.data).toISOString().slice(0, 10), valor: -pgto.valor / 100, factura_id: f.id, cartao: f.cartao, tipo: 'cobertura_total' });
          idx += 1;
        } else f.estado = 'parcialmente_paga';
      }
      if (primeira) { pagFactura.set(pgto.id, primeira.id); if (primeira.transacao_pagamento_id === null) primeira.transacao_pagamento_id = pgto.id; }
      if (restante > 0) { credito = restante; detalhe.push({ pagamento_id: pgto.id, data: new Date(pgto.data).toISOString().slice(0, 10), valor_excedente_eur: restante / 100, cartao, tipo: 'pagamento_antecipado_ou_excedente' }); }
    }
    for (const f of fats) if (f.estado === 'parcialmente_paga') parcial += 1;
  }

  // Persistir
  for (const f of facturas) {
    await sql`UPDATE facturas_cartao SET valor_pago_centimos = ${f.valor_pago_centimos}, transacao_pagamento_id = ${f.transacao_pagamento_id}, estado = ${f.estado} WHERE id = ${f.id}`;
  }
  for (const [pid, fid] of pagFactura) {
    await sql`UPDATE transacoes SET factura_cartao_id = ${fid} WHERE id = ${pid}`;
  }

  return json({ pareados, parcial, sem_factura_destino: semDestino, cartoes_processados: porCartao.size, detalhe });
}

export async function pairingManual(body: Record<string, unknown>): Promise<Response> {
  const transacaoId = body.transacao_id;
  const facturaId = body.factura_id;
  if (!transacaoId || !facturaId) return erro('transacao_id e factura_id são obrigatórios');
  const [p] = await sql<{ id: number }[]>`SELECT id FROM transacoes WHERE id = ${Number(transacaoId)}`;
  const [f] = await sql<{ id: number }[]>`SELECT id FROM facturas_cartao WHERE id = ${Number(facturaId)}`;
  if (!p || !f) return erro('Pagamento ou factura não encontrados', 404);
  await sql`UPDATE transacoes SET factura_cartao_id = ${Number(facturaId)} WHERE id = ${Number(transacaoId)}`;
  await sql`UPDATE facturas_cartao SET transacao_pagamento_id = ${Number(transacaoId)}, estado = 'paga' WHERE id = ${Number(facturaId)}`;
  await emit('pairing_cc_estabelecido', { transacao_id: Number(transacaoId), factura_id: Number(facturaId), manual: true }, 'manual');
  return json({ ok: true });
}
