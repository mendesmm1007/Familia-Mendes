// Pagamentos dos cartoes de credito a partir das contas a ordem.
//
// Dinamica real (confirmada nos extractos):
// - Cartao Santander: pago da conta Santander ("PAG.CTA.CART.31005126737670011"); no
//   extracto do cartao aparece no mesmo dia como "PAGAMENTO CTA_CARTAO".
// - Cetelem: no dia 1 a mensalidade e apresentada a debito directo e devolvida
//   ("APRESENTACAO"/"DEVOLUCAO MENSALIDADE"); o pagamento e feito por referencia
//   Multibanco a partir do Santander ("PAG SERVICOS *nnnn 20839-961591846"), que no
//   extracto Cetelem aparece como "PAGAMENTO POR ENT E REF".
// - Cartao Bankinter: pago da conta Bankinter, por debito mensal no dia 20 do total
//   processado no mes anterior ("CARTOES BKCF - DEB. MENSAL-COB") ou antecipadamente
//   ("CARTOES BK(CF) - PAG. ANTECIPADO"). O Excel do cartao nao mostra os pagamentos.
//
// O valor de cada factura e a divida no fecho, ja liquida dos pagamentos anteriores;
// por isso a factura N e paga pelos pagamentos entre o fecho N e o fecho N+1 (a ultima,
// pelos pagamentos depois do fecho, incluindo os que ainda nao aparecem num extracto
// do cartao: "em transito").
import { sql } from '../../_shared/db.ts';
import { json, erro } from '../../_shared/http.ts';
import { emit } from '../../_shared/event_store.ts';

export const REGRAS_PAGAMENTO: { cartao: string; banco: RegExp; noCartao: RegExp | null }[] = [
  { cartao: 'credito_santander', banco: /PAG\.?CTA\.?CART\.?\s*31005126737670011/i, noCartao: /^PAGAMENTO CTA_CART/i },
  { cartao: 'cetelem', banco: /PAG SERVICOS.*\b20839-961591846/i, noCartao: /^PAGAMENTO POR ENT E REF/i },
  { cartao: 'bankinter_cc', banco: /^CARTOES BK(CF)?\s*-\s*(DEB\. MENSAL|PAG\. ANTECIPADO)/i, noCartao: null },
];
const CONTAS_ORDEM = ['santander', 'bankinter', 'trade_republic'];

export function cartaoDoPagamento(descricao: string): string | null {
  return REGRAS_PAGAMENTO.find((r) => r.banco.test(descricao ?? ''))?.cartao ?? null;
}

interface Mov { id: number; conta: string; data: string; valor: number; descricao: string; transferencia_par_id: number | null }
interface Fact { id: number; cartao: string; data_fecho: string; valor_centimos: number }

const dias = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);

export async function processarPagamentosCartoes(): Promise<Record<string, unknown>> {
  const [cat] = await sql<{ id: number }[]>`SELECT id FROM categorias WHERE nome = 'Créditos' LIMIT 1`;
  if (!cat) return { erro: "categoria 'Créditos' em falta" };
  const mov = await sql<Mov[]>`
    SELECT id, conta, to_char(data, 'YYYY-MM-DD') AS data, valor::int AS valor, descricao, transferencia_par_id
    FROM transacoes WHERE conta = ANY(${[...CONTAS_ORDEM, ...REGRAS_PAGAMENTO.map((r) => r.cartao)]}) ORDER BY data, id`;

  // 1. Saidas das contas a ordem que pagam cartoes (por cartao) e entradas no extracto do cartao.
  const banco = new Map<string, Mov[]>(), noCartao = new Map<string, Mov[]>();
  for (const r of REGRAS_PAGAMENTO) { banco.set(r.cartao, []); noCartao.set(r.cartao, []); }
  for (const t of mov) {
    if (CONTAS_ORDEM.includes(t.conta) && t.valor < 0) {
      const c = cartaoDoPagamento(t.descricao);
      if (c) banco.get(c)!.push(t);
    } else {
      const r = REGRAS_PAGAMENTO.find((x) => x.cartao === t.conta);
      if (r?.noCartao && t.valor > 0 && r.noCartao.test(t.descricao)) noCartao.get(t.conta)!.push(t);
    }
  }
  const idsBanco = [...banco.values()].flat().map((t) => t.id);
  if (idsBanco.length) await sql`UPDATE transacoes SET categoria_id = ${cat.id} WHERE id = ANY(${idsBanco}) AND categoria_id IS DISTINCT FROM ${cat.id}`;

  // 2. Emparelhar os dois lados (mesmo valor, ate 4 dias).
  let pares = 0;
  for (const r of REGRAS_PAGAMENTO) {
    const livres = [...banco.get(r.cartao)!];
    for (const c of noCartao.get(r.cartao)!) {
      const i = livres.findIndex((b) => -b.valor === c.valor && Math.abs(dias(b.data, c.data)) <= 4);
      if (i < 0) continue;
      const b = livres.splice(i, 1)[0];
      if (b.transferencia_par_id !== c.id || c.transferencia_par_id !== b.id) {
        await sql`UPDATE transacoes SET transferencia_par_id = ${c.id}, estado_transferencia = 'confirmada' WHERE id = ${b.id}`;
        await sql`UPDATE transacoes SET transferencia_par_id = ${b.id}, estado_transferencia = 'confirmada' WHERE id = ${c.id}`;
        await emit('pagamento_cartao_emparelhado', { cartao: r.cartao, saida_id: b.id, entrada_id: c.id, valor_centimos: c.valor, data: c.data }, 'pairing', c.data);
      }
      pares += 1;
    }
  }

  // 3. Imputar pagamentos as facturas. Fonte: o extracto do cartao (entradas) e, depois do
  //    ultimo extracto do cartao, as saidas da conta a ordem ainda sem par ("em transito").
  //    No cartao Bankinter o extracto nao mostra pagamentos: usam-se sempre as saidas.
  const fact = await sql<Fact[]>`
    SELECT id, cartao, to_char(data_fecho, 'YYYY-MM-DD') AS data_fecho, valor_centimos FROM facturas_cartao ORDER BY data_fecho`;
  const resumo: Record<string, unknown> = {};
  for (const r of REGRAS_PAGAMENTO) {
    const fs = fact.filter((f) => f.cartao === r.cartao);
    const [ult] = await sql<{ fim: string | null }[]>`
      SELECT to_char(MAX(periodo_fim), 'YYYY-MM-DD') AS fim FROM importacoes WHERE banco = ${r.cartao}`;
    const fimCartao = ult?.fim ?? '1900-01-01';
    const pagos: { id: number; data: string; valor: number; transito: boolean }[] = [];
    if (r.noCartao) {
      for (const c of noCartao.get(r.cartao)!) pagos.push({ id: c.id, data: c.data, valor: c.valor, transito: false });
      const comPar = new Set(noCartao.get(r.cartao)!.map((c) => c.transferencia_par_id));
      for (const b of banco.get(r.cartao)!) if (b.data > fimCartao && !comPar.has(b.id)) pagos.push({ id: b.id, data: b.data, valor: -b.valor, transito: true });
    } else {
      for (const b of banco.get(r.cartao)!) pagos.push({ id: b.id, data: b.data, valor: -b.valor, transito: false });
    }
    pagos.sort((a, b) => a.data.localeCompare(b.data));
    let pagas = 0, emTransito = 0;
    const estados: { f: Fact; pago: number; estado: string; primeiro: number | null }[] = [];
    for (let k = 0; k < fs.length; k++) {
      const f = fs[k], seguinte = fs[k + 1]?.data_fecho ?? '9999-12-31';
      const doCiclo = pagos.filter((p) => p.data > f.data_fecho && p.data <= seguinte);
      const total = doCiclo.reduce((s, p) => s + p.valor, 0);
      const pago = Math.min(total, f.valor_centimos);
      const estado = f.valor_centimos === 0 || pago >= f.valor_centimos ? 'paga' : pago > 0 ? 'parcialmente_paga' : 'fechada';
      estados.push({ f, pago, estado, primeiro: doCiclo[0]?.id ?? null });
      if (doCiclo.length) await sql`UPDATE transacoes SET factura_cartao_id = ${f.id} WHERE id = ANY(${doCiclo.map((p) => p.id)})`;
      if (doCiclo.some((p) => p.transito)) emTransito += 1;
    }
    // O que fica por pagar num ciclo transita para a divida do ciclo seguinte (o extracto
    // seguinte abre com esse saldo): quando a factura seguinte fica paga, esta tambem.
    for (let k = estados.length - 2; k >= 0; k--) {
      if (estados[k].estado !== 'paga' && estados[k + 1].estado === 'paga') { estados[k].estado = 'paga'; estados[k].pago = estados[k].f.valor_centimos; }
    }
    for (const e of estados) {
      await sql`UPDATE facturas_cartao SET valor_pago_centimos = ${e.pago}, estado = ${e.estado}, transacao_pagamento_id = ${e.primeiro} WHERE id = ${e.f.id}`;
      if (e.estado === 'paga') pagas += 1;
    }
    resumo[r.cartao] = { facturas: fs.length, pagas, com_pagamento_em_transito: emTransito, pagamentos: pagos.length };
  }
  return { pares, cartoes: resumo };
}

export async function pairingAutomatico(): Promise<Response> {
  return json(await processarPagamentosCartoes());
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
