// Contas divididas: regras puras das devolucoes (sem BD), para poderem ser testadas.
export interface Linha { id: number; data: string; valor: number; ligado: number; a_receber: number | null; descricao: string }

const dias = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
export const livre = (l: { valor: number; ligado: number }) => Math.max(0, Math.abs(l.valor) - l.ligado);

// Quanto se liga: nunca mais do que falta na despesa nem do que sobra na devolucao.
// O que a pessoa devolver a mais fica na propria transferencia e conta como receita.
export function valorALigar(devolucao: Linha, despesa: Linha, pedido: number | null): number | string {
  if (devolucao.valor <= 0) return 'A devolução tem de ser uma entrada.';
  if (despesa.valor >= 0) return 'A despesa tem de ser uma saída.';
  const max = Math.min(livre(devolucao), livre(despesa));
  if (max <= 0) return livre(despesa) <= 0 ? 'Esta despesa já foi toda devolvida.' : 'Esta devolução já está toda ligada.';
  if (pedido === null) return max;
  if (!Number.isFinite(pedido) || pedido <= 0) return 'Valor inválido.';
  return pedido > max ? `O máximo que podes ligar é ${(max / 100).toFixed(2).replace('.', ',')} €.` : pedido;
}

// Pontuacao de uma despesa candidata a uma devolucao (menor = melhor): valor igual ao que
// falta receber, valor igual ao total, ou uma fraccao certa (conta dividida por 2 a 10); depois a data.
export function pontuar(devolucao: Linha, despesa: Linha): number {
  const v = livre(devolucao), t = Math.abs(despesa.valor), resta = livre(despesa);
  const espera = (despesa.a_receber ?? 0) - despesa.ligado;
  let p = Math.abs(dias(devolucao.data, despesa.data));
  if (espera > 0 && Math.abs(espera - v) <= 1) p -= 60;
  else if (espera > 0 && v <= espera) p -= 40;
  if (Math.abs(resta - v) <= 1) p -= 50;
  else {
    for (let n = 2; n <= 10; n++) if (Math.abs(t / n - v) <= 2) { p -= 25; break; }
  }
  if (v > resta) p += 20;
  return p;
}
