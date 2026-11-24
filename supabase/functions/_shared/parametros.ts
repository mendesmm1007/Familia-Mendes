// Pressupostos editaveis com fonte e data (pagina Pressupostos). Os valores por defeito ficam aqui;
// o que o utilizador muda grava-se em objetivos.parametros como {chave: {valor, fonte, actualizado_em}}.
import { sql } from './db.ts';

export interface Parametro {
  chave: string; grupo: string; nome: string; valor: number; unidade: '%' | 'x' | 'pts' | 'n';
  fonte: string; actualizado_em: string; descricao: string;
}

const INICIAL = 'Pressuposto inicial da app';
export const PARAMETROS_PADRAO: Parametro[] = [
  { chave: 'retorno_liquidez', grupo: 'Projecções', nome: 'Retorno da liquidez', valor: 0.02, unidade: '%', fonte: INICIAL + ' (média histórica de longo prazo)', actualizado_em: '2026-10-25', descricao: 'Retorno nominal anual usado nos cenários da carteira modelo.' },
  { chave: 'retorno_obrigacoes', grupo: 'Projecções', nome: 'Retorno das obrigações', valor: 0.03, unidade: '%', fonte: INICIAL + ' (média histórica de longo prazo)', actualizado_em: '2026-10-25', descricao: 'Retorno nominal anual das obrigações na carteira modelo.' },
  { chave: 'vol_obrigacoes', grupo: 'Projecções', nome: 'Volatilidade das obrigações', valor: 0.05, unidade: '%', fonte: INICIAL, actualizado_em: '2026-10-25', descricao: 'Desvio-padrão anual.' },
  { chave: 'retorno_accoes', grupo: 'Projecções', nome: 'Retorno das acções globais', valor: 0.07, unidade: '%', fonte: INICIAL + ' (média histórica das acções globais)', actualizado_em: '2026-10-25', descricao: 'Cenário "média histórica" ao lado do retorno alvo do plano.' },
  { chave: 'vol_accoes', grupo: 'Projecções', nome: 'Volatilidade das acções globais', valor: 0.16, unidade: '%', fonte: INICIAL, actualizado_em: '2026-10-25', descricao: 'Desvio-padrão anual; também a do núcleo.' },
  { chave: 'vol_satelite', grupo: 'Projecções', nome: 'Volatilidade do satélite', valor: 0.28, unidade: '%', fonte: INICIAL, actualizado_em: '2026-10-25', descricao: 'Acções individuais e temáticos, mais concentrados.' },
  { chave: 'corr_nucleo_satelite', grupo: 'Projecções', nome: 'Correlação núcleo / satélite', valor: 0.8, unidade: 'n', fonte: INICIAL, actualizado_em: '2026-10-25', descricao: 'Entre 0 e 1.' },
  { chave: 'inflacao_reserva', grupo: 'Projecções', nome: 'Inflação (se o plano não tiver)', valor: 0.025, unidade: '%', fonte: 'Plano de investimento v2', actualizado_em: '2026-11-04', descricao: 'Só se usa quando o plano não define a inflação.' },
  { chave: 'dcf_g_terminal', grupo: 'Empresas', nome: 'Crescimento na perpetuidade (DCF invertido)', valor: 0.03, unidade: '%', fonte: INICIAL + ' (próximo do crescimento nominal de longo prazo)', actualizado_em: '2026-11-06', descricao: 'Crescimento do FCF depois dos 10 anos.' },
  { chave: 'stress_queda_sp', grupo: 'Risco', nome: 'Queda do S&P 500 no teste de stress', valor: 0.30, unidade: '%', fonte: INICIAL + ' (correcção forte; 2008 e 2020 foram maiores)', actualizado_em: '2026-11-06', descricao: 'Choque aplicado com o beta de cada posição.' },
  { chave: 'custodia_max_corretora_pct', grupo: 'Risco', nome: 'Máximo numa só corretora', valor: 0.8, unidade: '%', fonte: INICIAL + ' (convenção: a partir daqui, aviso de concentração)', actualizado_em: '2026-11-07', descricao: 'Percentagem dos investimentos e liquidez de investimento numa só corretora a partir da qual aparece um aviso.' },
  { chave: 'taxa_marginal_irs', grupo: 'Fiscalidade', nome: 'Taxa marginal de IRS', valor: 0.37, unidade: '%', fonte: 'Valor inicial a confirmar na nota de liquidação do último IRS', actualizado_em: '2026-11-24', descricao: 'Usada no cartão IRS do ano para comparar a taxa de 28% com o englobamento.' },
  { chave: 'euribor_6m', grupo: 'Crédito', nome: 'Euribor 6M (se o BCE não responder)', valor: 0.0297, unidade: '%', fonte: 'BCE, média mensal de 2026-10', actualizado_em: '2026-11-07', descricao: 'A app lê a Euribor do BCE; este valor só conta quando o BCE não responde.' },
  { chave: 'score_peso_crescimento', grupo: 'Score de qualidade', nome: 'Peso do crescimento', valor: 30, unidade: 'pts', fonte: 'Aprovado a 2026-11-06', actualizado_em: '2026-11-06', descricao: 'Receita e FCF por acção por ano.' },
  { chave: 'score_peso_rentabilidade', grupo: 'Score de qualidade', nome: 'Peso da rentabilidade', valor: 35, unidade: 'pts', fonte: 'Aprovado a 2026-11-06', actualizado_em: '2026-11-06', descricao: 'ROIC, margem operacional e a sua tendência.' },
  { chave: 'score_peso_solidez', grupo: 'Score de qualidade', nome: 'Peso da solidez', valor: 25, unidade: 'pts', fonte: 'Aprovado a 2026-11-06', actualizado_em: '2026-11-06', descricao: 'Dívida líquida/EBITDA e anos com FCF positivo.' },
  { chave: 'score_peso_accionista', grupo: 'Score de qualidade', nome: 'Peso do accionista', valor: 10, unidade: 'pts', fonte: 'Aprovado a 2026-11-06', actualizado_em: '2026-11-06', descricao: 'Recompras face a diluição.' },
  { chave: 'preco_peso_jf', grupo: 'Categoria de preço', nome: 'Peso do desconto face ao valor JF', valor: 0.5, unidade: 'n', fonte: 'Aprovado a 2026-11-06', actualizado_em: '2026-11-06', descricao: 'Os três pesos são renormalizados quando falta um sinal.' },
  { chave: 'preco_peso_proprio', grupo: 'Categoria de preço', nome: 'Peso dos múltiplos face à mediana própria', valor: 0.25, unidade: 'n', fonte: 'Aprovado a 2026-11-06', actualizado_em: '2026-11-06', descricao: 'P/L, P/FCL e EV/EBITDA face à mediana dos anos guardados.' },
  { chave: 'preco_peso_sector', grupo: 'Categoria de preço', nome: 'Peso dos múltiplos face ao sector', valor: 0.25, unidade: 'n', fonte: 'Aprovado a 2026-11-06', actualizado_em: '2026-11-06', descricao: 'Mediana do grupo de sector, sem a própria empresa.' },
  ...([
    ['niveis_minimo_plano', 'Primeiro nível mínimo (regra do plano)', 0.30, '%', 'Plano de investimento: posição nova pelo menos 30% abaixo do valor justo.'],
    ['niveis_qual_alta', 'Qualidade alta a partir de', 75, 'pts', 'Score a partir do qual a empresa tem 4 níveis a começar no mínimo do plano.'],
    ['niveis_qual_media', 'Qualidade média a partir de', 60, 'pts', 'Abaixo disto a empresa não tem níveis de compra.'],
    ['niveis_inicio_media', 'Primeiro nível da qualidade média', 0.35, '%', 'Qualidade média começa mais fundo e tem 3 níveis.'],
    ['niveis_vol_baixa_ate', 'Volatilidade baixa até', 0.25, '%', 'Volatilidade anual dos fechos mensais a 36 meses.'],
    ['niveis_vol_alta_desde', 'Volatilidade alta a partir de', 0.40, '%', 'Volatilidade anual dos fechos mensais a 36 meses.'],
    ['niveis_esp_alta_vb', 'Espaçamento · qualidade alta, vol. baixa', 0.05, '%', 'Distância entre níveis.'],
    ['niveis_esp_alta_vm', 'Espaçamento · qualidade alta, vol. média', 0.08, '%', 'Distância entre níveis.'],
    ['niveis_esp_alta_va', 'Espaçamento · qualidade alta, vol. alta', 0.12, '%', 'Distância entre níveis.'],
    ['niveis_esp_media_vb', 'Espaçamento · qualidade média, vol. baixa', 0.07, '%', 'Distância entre níveis.'],
    ['niveis_esp_media_vm', 'Espaçamento · qualidade média, vol. média', 0.10, '%', 'Distância entre níveis.'],
    ['niveis_esp_media_va', 'Espaçamento · qualidade média, vol. alta', 0.15, '%', 'Distância entre níveis.'],
  ] as const).map(([chave, nome, valor, unidade, descricao]): Parametro => ({
    chave, grupo: 'Níveis de compra', nome, valor, unidade, fonte: 'Aprovado a 2026-11-23 (opção A)', actualizado_em: '2026-11-23', descricao,
  })),
  { chave: 'comportamento_queda_panico', grupo: 'Comportamento', nome: 'Queda que faz vender em pânico', valor: 0.25, unidade: '%', fonte: 'Aprovado a 2026-11-23', actualizado_em: '2026-11-23', descricao: 'Cenário "vender em pânico": queda do SXR8 desde o máximo que leva a vender tudo.' },
  { chave: 'comportamento_meses_fora', grupo: 'Comportamento', nome: 'Meses fora depois de vender', valor: 12, unidade: 'n', fonte: 'Aprovado a 2026-11-23 (como no exemplo da COVID)', actualizado_em: '2026-11-23', descricao: 'Quanto tempo fica fora do mercado antes de voltar.' },
  { chave: 'comportamento_melhores_dias', grupo: 'Comportamento', nome: 'Melhores dias falhados', valor: 10, unidade: 'n', fonte: 'Aprovado a 2026-11-23', actualizado_em: '2026-11-23', descricao: 'Número de melhores dias do período sem estar investido.' },
];

type Override = { valor: number; fonte?: string; actualizado_em?: string };

async function lerOverrides(): Promise<Record<string, Override>> {
  const [r] = await sql<{ payload_json: string }[]>`SELECT payload_json FROM objetivos WHERE chave = 'parametros'`;
  try { return JSON.parse(r?.payload_json ?? '{}') ?? {}; } catch (_) { return {}; }
}

export async function listarParametros(): Promise<Parametro[]> {
  const o = await lerOverrides();
  return PARAMETROS_PADRAO.map((p) => o[p.chave] ? { ...p, valor: o[p.chave].valor, fonte: o[p.chave].fonte ?? p.fonte, actualizado_em: o[p.chave].actualizado_em ?? p.actualizado_em } : p);
}

export async function lerParametros(): Promise<Record<string, number>> {
  return Object.fromEntries((await listarParametros()).map((p) => [p.chave, p.valor]));
}

export async function gravarParametro(chave: string, b: { valor?: unknown; fonte?: unknown; actualizado_em?: unknown }): Promise<Parametro> {
  const p = PARAMETROS_PADRAO.find((x) => x.chave === chave);
  if (!p) throw new Error('Parâmetro desconhecido');
  const valor = Number(b.valor);
  if (!Number.isFinite(valor)) throw new Error('Valor inválido');
  const fonte = String(b.fonte ?? '').trim();
  if (!fonte) throw new Error('Indica a fonte');
  const data = String(b.actualizado_em ?? new Date().toISOString().slice(0, 10)).slice(0, 10);
  const o = await lerOverrides();
  o[chave] = { valor, fonte, actualizado_em: data };
  await sql`INSERT INTO objetivos (chave, payload_json) VALUES ('parametros', ${JSON.stringify(o)})
    ON CONFLICT (chave) DO UPDATE SET payload_json = EXCLUDED.payload_json`;
  return { ...p, valor, fonte, actualizado_em: data };
}

export async function reporParametro(chave: string): Promise<void> {
  const o = await lerOverrides();
  delete o[chave];
  await sql`INSERT INTO objetivos (chave, payload_json) VALUES ('parametros', ${JSON.stringify(o)})
    ON CONFLICT (chave) DO UPDATE SET payload_json = EXCLUDED.payload_json`;
}
