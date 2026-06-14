// Mapeamento remetente/banco -> conta da app. Espelho de CONTAS_CONHECIDAS
// em app/services/seed.py. O mapeamento NÃO é determinístico (Santander tem
// conta à ordem E cartão), por isso sugerirConta devolve uma SUGESTÃO; a UI
// de revisão permite corrigir antes de confirmar. Se não mapear, devolve null.

export const CONTAS_CONHECIDAS: Record<string, { descritivo: string; tipo: 'asset' | 'credit' }> = {
  santander: { descritivo: 'Santander à ordem', tipo: 'asset' },
  bankinter: { descritivo: 'Bankinter à ordem', tipo: 'asset' },
  trade_republic: { descritivo: 'Trade Republic', tipo: 'asset' },
  credito_santander: { descritivo: 'Cartão Santander', tipo: 'credit' },
  bankinter_cc: { descritivo: 'Cartão Bankinter', tipo: 'credit' },
  cetelem: { descritivo: 'Cartão Cetelem', tipo: 'credit' },
};

// Por banco: conta à ordem e (se existir) o cartão de crédito associado.
const POR_BANCO: { match: RegExp; conta: string; cartao?: string }[] = [
  { match: /santander/i, conta: 'santander', cartao: 'credito_santander' },
  { match: /bankinter/i, conta: 'bankinter', cartao: 'bankinter_cc' },
  { match: /cetelem/i, conta: 'cetelem' }, // Cetelem é só cartão
  { match: /trade\s*republic|traderepublic/i, conta: 'trade_republic' },
];

const SINAIS_CARTAO = /cart[ãa]o|cr[ée]dito|credit\s*card|fatura|factura|extrato\s+do\s+cart/i;

// Devolve a conta sugerida ou null. Prioriza o remetente; desambigua
// conta-à-ordem vs cartão pelo assunto e pelo banco inferido pela IA.
export function sugerirConta(
  remetente: string | null,
  assunto: string | null,
  bancoInferido: string | null,
): string | null {
  const alvo = `${remetente ?? ''} ${bancoInferido ?? ''}`;
  const regra = POR_BANCO.find((r) => r.match.test(alvo));
  if (!regra) {
    // Último recurso: banco_inferido já no formato de uma conta conhecida.
    const b = (bancoInferido ?? '').trim().toLowerCase().replace(/\s+/g, '_');
    return b in CONTAS_CONHECIDAS ? b : null;
  }
  // Se há cartão associado e o assunto/banco indica cartão, sugere o cartão.
  if (regra.cartao && SINAIS_CARTAO.test(`${assunto ?? ''} ${bancoInferido ?? ''}`)) {
    return regra.cartao;
  }
  return regra.conta;
}
