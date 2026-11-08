// Motor unico da projeccao do objectivo (aba Objectivo). Corre no browser (alavancas) e nos
// testes Deno (supabase/functions/_shared/projeccao.test.ts). Mensal, retorno nominal composto,
// valores reais pela inflacao; cobertura = capital real x taxa de retirada / 12.
(function (raiz) {
  function somaMeses(ym, n) {
    const a = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
    const t = a * 12 + (m - 1) + n;
    return Math.floor(t / 12) + '-' + String(t % 12 + 1).padStart(2, '0');
  }
  function mesesEntre(a, b) {
    return (Number(b.slice(0, 4)) * 12 + Number(b.slice(5, 7))) - (Number(a.slice(0, 4)) * 12 + Number(a.slice(5, 7)));
  }

  // p: { inicio, capital, aporte, aporte_temp: {mensal, ate}, retorno, inflacao, swr, alvo_mensal, alvo_ym,
  //      modo: 'fora'|'liquida'|'investida', reserva: {banco, chao, livre}, divida_ref: {ym: saldo},
  //      divida_total: {ym: saldo}, casa, veiculos, idade_actual, ano_actual, marcos: [ym] }
  function projectar(p) {
    const rm = Math.pow(1 + p.retorno, 1 / 12) - 1;
    const r = p.reserva || { banco: 0, chao: 0, livre: 0 };
    const investida = p.modo === 'investida';
    const aporteEm = (m) => (p.aporte_temp && p.aporte_temp.ate && m <= p.aporte_temp.ate ? p.aporte_temp.mensal : p.aporte);
    const dRef = (m) => (p.divida_ref && p.divida_ref[m]) || 0;
    const dTot = (m) => (p.divida_total && p.divida_total[m]) || 0;
    const extra = (m) => p.modo === 'fora' ? 0 : p.modo === 'liquida' ? r.banco - dRef(m) : r.chao - dRef(m);
    const horizonte = Math.max(mesesEntre(p.inicio, p.alvo_ym), 480);
    const marcos = new Set(p.marcos || []);
    let v = p.capital + (investida ? r.livre : 0), aportes = 0, fi = null;
    const out = { serie: [], balanco: [], fi: null, idade_fi: null };
    for (let i = 0; i <= horizonte; i++) {
      const m = somaMeses(p.inicio, i);
      if (i > 0) { const a = aporteEm(m); v = v * (1 + rm) + a; if (m <= p.alvo_ym) aportes += a; }
      const total = v + extra(m);
      const real = total / Math.pow(1 + p.inflacao, i / 12);
      const cobre = real * p.swr / 12;
      if (!fi && cobre >= p.alvo_mensal) fi = m;
      if (m <= p.alvo_ym && (i % 12 === 0 || m === p.alvo_ym)) out.serie.push({ mes: m, carteira: v, total, real, cobre });
      if (marcos.has(m)) {
        const reserva = investida ? r.chao : r.banco;
        const divida = dTot(m);
        out.balanco.push({ mes: m, casa: p.casa, reserva, carteira: v, veiculos: p.veiculos, divida, capital_proprio: p.casa + reserva + v + p.veiculos - divida });
      }
      if (m === p.alvo_ym) Object.assign(out, { carteira_alvo: v, capital_alvo: total, real_alvo: real, cobre_alvo: cobre, aportes, rendimento: v - p.capital - (investida ? r.livre : 0) - aportes, divida_ref_alvo: dRef(m), divida_alvo: dTot(m) });
      if (fi && i >= mesesEntre(p.inicio, p.alvo_ym)) break;
    }
    out.fi = fi;
    out.idade_fi = fi ? p.idade_actual + (Number(fi.slice(0, 4)) - p.ano_actual) : null;
    out.pct_alvo = p.alvo_mensal > 0 ? out.cobre_alvo / p.alvo_mensal * 100 : null;
    return out;
  }

  // Parametros do plano tal como vem de /api/objetivos/plano (sem as alavancas da pagina).
  function paramsPlano(D, modo) {
    const p = D.plano;
    return {
      inicio: D.partida.inicio, capital: D.partida.capital, aporte: p.aporte, aporte_temp: p.aporte_temp,
      retorno: p.retorno, inflacao: p.inflacao, swr: p.swr, alvo_mensal: p.alvo_mensal, alvo_ym: D.partida.alvo_ym,
      modo: modo || 'fora', reserva: D.partida.reserva, divida_ref: D.divida_ref, divida_total: D.divida_total,
      casa: D.partida.casa, veiculos: D.partida.veiculos, idade_actual: p.idade_actual, ano_actual: p.ano_actual, marcos: [],
    };
  }

  // Marcos de capital investido: primeiro mes em que a carteira passa cada valor (40 anos no maximo).
  const LIMIARES = [25000, 50000, 100000, 250000, 500000, 1000000];
  function marcosCapital(p, limiares) {
    const L = (limiares || LIMIARES).slice().sort((a, b) => a - b);
    const rm = Math.pow(1 + p.retorno, 1 / 12) - 1, investida = p.modo === 'investida', r = p.reserva || { livre: 0 };
    const aporteEm = (m) => (p.aporte_temp && p.aporte_temp.ate && m <= p.aporte_temp.ate ? p.aporte_temp.mensal : p.aporte);
    let v = p.capital + (investida ? r.livre : 0);
    const out = L.map((valor) => ({ valor, mes: v >= valor ? p.inicio : null, atingido: v >= valor, idade: null }));
    for (let i = 1; i <= 480 && out.some((x) => !x.mes); i++) {
      const m = somaMeses(p.inicio, i);
      v = v * (1 + rm) + aporteEm(m);
      for (const x of out) if (!x.mes && v >= x.valor) x.mes = m;
    }
    for (const x of out) if (x.mes) x.idade = p.idade_actual + (Number(x.mes.slice(0, 4)) - p.ano_actual);
    return out;
  }

  raiz.Projeccao = { projectar, somaMeses, mesesEntre, paramsPlano, marcosCapital, LIMIARES };
})(typeof globalThis !== 'undefined' ? globalThis : window);
