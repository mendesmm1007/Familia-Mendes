// Orcamento anual (Financas > Orcamento anual): demonstracao de resultados previsional, cenarios,
// pressupostos, controlo orcamental e tesouraria. Dados de /api/orcamento-anual/<ano>.
const OA_RUB = [
  ['estrutura', 'Custos de estrutura', 'Casa, seguros, educação, subscrições'],
  ['operacional', 'Custos operacionais', 'Alimentação, carro, saúde, vestuário'],
  ['discricionario', 'Custos discricionários', 'Viagens, lazer, restauração, ofertas'],
  ['divida', 'Serviço da dívida', 'Prestação do crédito habitação e comissões'],
  ['amortizacao', 'Amortizações extraordinárias', 'Não recorrentes: orçamento a zero por defeito'],
];
const OA_CEN = {
  conservador: {nome: 'Conservador', d: {receitas: -2, inflacao: 1.5, corte_discricionario: -100}},
  base: {nome: 'Base', d: {}},
  optimista: {nome: 'Optimista', d: {receitas: 2, inflacao: -0.5, corte_discricionario: 15}},
};
const OA_DRV = [
  ['receitas', 'Crescimento das receitas', '%'],
  ['inflacao', 'Inflação (estrutura e operacionais)', '%'],
  ['corte_discricionario', 'Redução de discricionários', '%'],
  ['prestacao_casa', 'Prestação do crédito habitação', '€/mês'],
  ['alvo_margem', 'Alvo de margem líquida', '%'],
];
const OA_M = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
let OA = null, oaAbertas = {}, oaTimer = null;

const oaE = v => Math.round(v || 0).toLocaleString('pt-PT', {useGrouping: 'always'});
const oaP = (v, d = 1) => v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : '') + v.toLocaleString('pt-PT', {minimumFractionDigits: d, maximumFractionDigits: d}) + '%';
const oaPc = (v) => v == null || !isFinite(v) ? '—' : v.toLocaleString('pt-PT', {minimumFractionDigits: 1, maximumFractionDigits: 1}) + '%';

function oaDrivers(cen) {
  const d = {...OA.drivers}, a = OA_CEN[cen || OA.cenario].d;
  d.receitas += a.receitas || 0;
  d.inflacao += a.inflacao || 0;
  d.corte_discricionario = a.corte_discricionario === -100 ? 0 : d.corte_discricionario + (a.corte_discricionario || 0);
  return d;
}
function oaAuto(c, d) {
  if (c.rubrica === 'amortizacao') return 0;
  if (c.nome === 'Crédito Casa') return d.prestacao_casa * 12;
  if (c.rubrica === 'divida') return c.real_base;
  if (c.rubrica === 'discricionario') return c.real_base * (1 - d.corte_discricionario / 100);
  return c.real_base * (1 + d.inflacao / 100);
}
function oaCalc(cen) {
  const d = oaDrivers(cen);
  const cats = OA.categorias.map(c => {
    const aj = OA.ajustes[c.id], auto = oaAuto(c, d), orc = aj != null ? aj : auto;
    const mensal = c.mes_pontual != null ? OA_M.map((_, k) => k === c.mes_pontual ? orc : 0) : OA_M.map(() => orc / 12);
    return {...c, auto, orc, ajustado: aj != null, mensal};
  });
  const rub = {};
  OA_RUB.forEach(([k]) => { rub[k] = {base: 0, orc: 0, cats: []}; });
  cats.forEach(c => { const r = rub[c.rubrica]; r.base += c.real_base; r.orc += c.orc; r.cats.push(c); });
  const recBase = OA.receitas_base, rec = recBase * (1 + d.receitas / 100);
  const custosBase = cats.reduce((s, c) => s + c.real_base, 0), custos = cats.reduce((s, c) => s + c.orc, 0);
  return {d, cats, rub, recBase, rec, custosBase, custos, resBase: recBase - custosBase, res: rec - custos};
}

function oaCarregar() {
  const sel = document.getElementById('oaAno');
  if (!sel.options.length) {
    const a = new Date().getFullYear();
    sel.innerHTML = [a + 1, a].map(y => '<option value="' + y + '">' + y + '</option>').join('');
  }
  document.getElementById('oaConteudo').innerHTML = '<div class="ra-sub">A carregar…</div>';
  fetch('/api/orcamento-anual/' + sel.value).then(r => r.json()).then(d => {
    if (d.erro) { document.getElementById('oaConteudo').textContent = d.erro; return; }
    OA = d; oaRender();
  }).catch(() => { document.getElementById('oaConteudo').textContent = 'Erro ao carregar o orçamento.'; });
}

function oaGuardar(body) {
  return fetch('/api/orcamento-anual/' + OA.ano, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
    .then(r => r.json()).then(r => { if (r.estado) { OA.estado = r.estado; OA.versao = r.versao; } return r; });
}
function oaDriver(k, v) {
  const n = Number(String(v).replace(',', '.'));
  if (!isFinite(n)) return;
  OA.drivers[k] = n;
  if (OA.estado === 'aprovado') OA.estado = 'rascunho';
  oaRender();
  clearTimeout(oaTimer);
  oaTimer = setTimeout(() => oaGuardar({drivers: {[k]: n}}), 500);
}
function oaAjuste(id, v) {
  const s = String(v).trim().replace(/\s|\./g, '').replace(',', '.');
  if (s === '') delete OA.ajustes[id]; else if (isFinite(Number(s))) OA.ajustes[id] = Math.round(Number(s)); else return;
  if (OA.estado === 'aprovado') OA.estado = 'rascunho';
  oaRender();
  oaGuardar({ajustes: {[id]: s === '' ? null : Math.round(Number(s))}});
}
function oaCenario(c) { OA.cenario = c; oaRender(); oaGuardar({cenario: c}); }
function oaToggle(k) { oaAbertas[k] = !oaAbertas[k]; oaRender(); }
function oaAprovar() {
  const C = oaCalc();
  if (!confirm('Aprovar o orçamento ' + OA.ano + ' (cenário ' + OA_CEN[OA.cenario].nome + ')?\n\nOs limites mensais de ' + C.cats.length + ' categorias passam para o separador Orçamento, de Jan a Dez ' + OA.ano + '.')) return;
  const limites = {};
  C.cats.forEach(c => { limites[c.id] = c.mensal.map(v => Math.round(v * 100) / 100); });
  const resumo = {cenario: OA.cenario, receitas: Math.round(C.rec), custos: Math.round(C.custos), resultado: Math.round(C.res),
    rubricas: Object.fromEntries(OA_RUB.map(([k]) => [k, Math.round(C.rub[k].orc)]))};
  oaGuardar({aprovar: true, limites, resumo}).then(() => { OA.aprovado = resumo; OA.aprovado_em = new Date().toISOString().slice(0, 10); oaRender(); });
}

function oaRender() {
  document.getElementById('oaTitulo').textContent = OA.ano;
  const C = oaCalc(), D = C.d, alvo = D.alvo_margem;
  const marg = C.rec ? C.res / C.rec * 100 : null, margB = C.recBase ? C.resBase / C.recBase * 100 : null;
  const gap = Math.max(0, C.rec * alvo / 100 - C.res);
  const vp = (a, b) => a ? (b - a) / Math.abs(a) * 100 : null;
  const cls = (v, custo) => !v ? '' : ((v < 0) === custo ? 'ra-ok' : 'ra-bad');
  const st = OA.estado === 'aprovado' ? '<span class="oa-st ok">APROVADO v' + OA.versao + '</span>' : '<span class="oa-st">RASCUNHO' + (OA.versao ? ' (v' + OA.versao + ' aprovada a ' + OA.aprovado_em.split('-').reverse().join('/') + ')' : '') + '</span>';
  document.getElementById('oaEstado').innerHTML = st + '<br>Base: real ' + OA.ano_base + ' (' + OA.meses_base + ' meses, anualizado)<br>Cenário activo: ' + OA_CEN[OA.cenario].nome;

  let h = '<div class="oa-kpi">' +
    '<div><span>Receitas orçadas</span><b>' + oaE(C.rec) + ' €</b><em>' + oaP(vp(C.recBase, C.rec)) + ' vs ' + OA.ano_base + '</em></div>' +
    '<div><span>Custos orçados</span><b>' + oaE(C.custos) + ' €</b><em>' + oaP(vp(C.custosBase, C.custos)) + ' vs ' + OA.ano_base + '</em></div>' +
    '<div><span>Resultado líquido</span><b class="' + (C.res >= 0 ? 'ra-ok' : 'ra-bad') + '">' + oaE(C.res) + ' €</b><em>' + OA.ano_base + ': ' + oaE(C.resBase) + ' €</em></div>' +
    '<div><span>Margem líquida</span><b>' + oaPc(marg) + '</b><em>alvo ' + alvo + '%</em></div>' +
    '<div><span>Gap para o alvo</span><b class="' + (gap ? 'ra-bad' : 'ra-ok') + '">' + oaE(gap) + ' €</b><em>' + (gap ? oaE(gap / 12) + ' €/mês a ajustar' : 'alvo cumprido') + '</em></div></div>';

  // Demonstracao de resultados
  const linha = (nome, a, b, custo, cl, extra) => {
    const v = b - a;
    return '<tr class="' + (cl || '') + '"' + (extra || '') + '><td>' + nome + '</td><td class="n">' + oaE(a) + '</td><td class="n"><b>' + oaE(b) + '</b></td><td class="n ' + cls(v, custo) + '">' + oaE(v) + '</td><td class="n ' + cls(v, custo) + '">' + oaP(vp(a, b)) + '</td><td class="n ra-mute">' + oaPc(C.rec ? b / C.rec * 100 : null) + '</td></tr>';
  };
  h += '<div class="oa-box"><h3>Demonstração de resultados <small>Real ' + OA.ano_base + ' vs Orçamento ' + OA.ano + ' · € por ano</small></h3><div class="table-wrap"><table class="ra-t oa-pl"><thead><tr><th>Rubrica</th><th class="n">Real ' + OA.ano_base + '</th><th class="n">Orçamento ' + OA.ano + '</th><th class="n">Var. €</th><th class="n">Var. %</th><th class="n">% receitas</th></tr></thead><tbody>';
  h += linha('Receitas operacionais (salários)', C.recBase, C.rec, false, 'grp');
  h += '<tr class="g"><td colspan="6">Custos</td></tr>';
  OA_RUB.forEach(([k, nome, desc]) => {
    const r = C.rub[k];
    if (!r.cats.length) return;
    h += linha('<span class="oa-car">' + (oaAbertas[k] ? '▾' : '▸') + '</span>' + nome + ' <span class="ra-sub">' + desc + '</span>', r.base, r.orc, true, 'oa-rub', ' onclick="oaToggle(\'' + k + '\')"');
    if (oaAbertas[k]) r.cats.forEach(c => {
      const v = c.orc - c.real_base;
      h += '<tr class="oa-cat"><td><span class="oa-dot" style="background:' + c.cor + '"></span>' + esc(c.nome) + (c.mes_pontual != null ? ' <span class="ra-sub">anual, em ' + OA_M[c.mes_pontual] + '</span>' : '') + '</td><td class="n">' + oaE(c.real_base) + '</td>' +
        '<td class="n"><input class="oa-in' + (c.ajustado ? ' aj' : '') + '" value="' + oaE(c.orc) + '" title="Automático: ' + oaE(c.auto) + ' €. Apague para voltar ao automático." onchange="oaAjuste(' + c.id + ', this.value)" onclick="event.stopPropagation()"></td>' +
        '<td class="n ' + cls(v, true) + '">' + oaE(v) + '</td><td class="n ' + cls(v, true) + '">' + oaP(vp(c.real_base, c.orc)) + '</td><td class="n ra-mute">' + oaE(c.orc / 12) + '/mês</td></tr>';
    });
  });
  h += linha('Total de custos', C.custosBase, C.custos, true, 'sub');
  h += linha('Resultado líquido (poupança)', C.resBase, C.res, false, 'oa-res');
  h += '<tr class="sub"><td>Margem líquida</td><td class="n">' + oaPc(margB) + '</td><td class="n"><b>' + oaPc(marg) + '</b></td><td class="n">' + (marg != null && margB != null ? (marg - margB > 0 ? '+' : '') + (marg - margB).toLocaleString('pt-PT', {maximumFractionDigits: 1}) + ' pp' : '') + '</td><td></td><td class="n ra-mute">alvo ' + alvo + '%</td></tr>';
  h += '</tbody></table></div><div class="oa-nota">Clique numa rubrica para ver as categorias e ajustar o orçamento de cada uma (a azul, valores ajustados à mão; apague o valor para voltar ao automático). Investimento (XTB, ' + oaE(OA.investido_base) + ' € em ' + OA.ano_base + ') é aplicação do resultado, não custo.</div></div>';

  // Cenarios + pressupostos
  h += '<div class="oa-g2"><div class="oa-box"><h3>Cenários <small>resultado anual</small></h3><div class="oa-cens">' +
    Object.keys(OA_CEN).map(k => {
      const X = oaCalc(k), dd = X.d;
      return '<div class="oa-cen' + (k === OA.cenario ? ' on' : '') + '" onclick="oaCenario(\'' + k + '\')"><div class="ct">' + OA_CEN[k].nome + '</div><div class="cd">Receitas ' + oaP(dd.receitas) + ', inflação ' + oaPc(dd.inflacao) + ', discricionário ' + (dd.corte_discricionario ? '−' + dd.corte_discricionario + '%' : 'igual') + '</div>' +
        '<div class="cr"><span>Resultado</span><b class="' + (X.res >= 0 ? 'ra-ok' : 'ra-bad') + '">' + oaE(X.res) + ' €</b></div><div class="cr"><span>Margem</span><b>' + oaPc(X.rec ? X.res / X.rec * 100 : null) + '</b></div></div>';
    }).join('') + '</div><div class="oa-nota">Os cenários aplicam desvios aos pressupostos. Clique para mudar o cenário activo.</div></div>';
  h += '<div class="oa-box"><h3>Pressupostos <small>cenário Base · editáveis</small></h3><table class="ra-t"><tbody>' +
    OA_DRV.map(([k, n, u]) => '<tr><td>' + n + '</td><td class="n"><input class="oa-in" value="' + String(OA.drivers[k]).replace('.', ',') + '" onchange="oaDriver(\'' + k + '\', this.value)"> ' + u + '</td></tr>').join('') +
    '</tbody></table></div></div>';

  // Controlo orcamental e tesouraria
  const R = OA.real, ix = [...Array(12).keys()].filter(k => R.movimentos[k] >= 20 && R.meses[k] < R.mes_actual);
  h += '<div class="oa-g2"><div class="oa-box"><h3>Controlo orçamental <small>' + (ix.length ? 'acumulado ' + OA_M[ix[0]] + '-' + OA_M[ix[ix.length - 1]] + ' ' + OA.ano : OA.ano) + '</small></h3>';
  if (!ix.length) h += '<div class="oa-nota" style="border:0;">Começa quando o primeiro mês de ' + OA.ano + ' fechar. Mostra o orçado e o real por rubrica, mês a mês e acumulado, com os desvios acima de 5% assinalados.</div>';
  else {
    h += '<div class="table-wrap"><table class="ra-t"><thead><tr><th>Rubrica</th><th class="n">Orçado</th><th class="n">Real</th><th class="n">Desvio</th><th>Execução</th></tr></thead><tbody>';
    const realR = k => C.rub[k].cats.reduce((s, c) => s + ix.reduce((a, i) => a + ((R.categorias[c.id] || [])[i] || 0), 0), 0);
    const orcR = k => C.rub[k].cats.reduce((s, c) => s + ix.reduce((a, i) => a + c.mensal[i], 0), 0);
    const ctl = (nome, o, r, custo) => {
      const ex = o ? r / o : null, dv = r - o, mau = custo ? ex > 1.05 : ex < 0.95, at = custo ? ex > 1 : ex < 1;
      return '<tr><td>' + nome + '</td><td class="n">' + oaE(o) + '</td><td class="n">' + oaE(r) + '</td><td class="n ' + (mau ? 'ra-bad' : at ? 'ra-warn' : 'ra-ok') + '">' + oaE(dv) + '</td><td><div class="oa-bar"><i style="width:' + Math.min(100, (ex || 0) * 80) + '%;background:' + (mau ? 'var(--danger)' : at ? 'var(--warning)' : 'var(--success)') + '"></i><s></s></div> <span class="ra-sub">' + (ex == null ? '—' : Math.round(ex * 100) + '%') + '</span></td></tr>';
    };
    h += ctl('Receitas', C.rec / 12 * ix.length, ix.reduce((a, i) => a + (R.receitas[i] || 0), 0), false);
    OA_RUB.forEach(([k, nome]) => { if (C.rub[k].cats.length) h += ctl(nome, orcR(k), realR(k), true); });
    h += '</tbody></table></div><div class="oa-nota">Execução: real face ao orçado no período. A linha preta marca 100%. Desvio acima de 5% a vermelho.</div>';
  }
  h += '</div><div class="oa-box"><h3>Tesouraria previsional <small>por trimestre · cenário ' + OA_CEN[OA.cenario].nome + '</small></h3><table class="ra-t"><thead><tr><th>Período</th><th class="n">Entradas</th><th class="n">Saídas</th><th class="n">Fluxo</th><th class="n">Acumulado</th></tr></thead><tbody>';
  let acc = 0;
  [0, 1, 2, 3].forEach(q => {
    const ks = [q * 3, q * 3 + 1, q * 3 + 2], ent = C.rec / 4;
    const sai = C.cats.reduce((s, c) => s + ks.reduce((a, k) => a + c.mensal[k], 0), 0), fl = ent - sai;
    acc += fl;
    const pont = C.cats.filter(c => c.mes_pontual != null && ks.includes(c.mes_pontual) && c.orc > 0).map(c => c.nome);
    h += '<tr><td>T' + (q + 1) + ' ' + OA.ano + (pont.length ? '<br><span class="ra-sub">' + esc(pont.join(', ')) + '</span>' : '') + '</td><td class="n">' + oaE(ent) + '</td><td class="n">' + oaE(sai) + '</td><td class="n ' + (fl >= 0 ? 'ra-ok' : 'ra-bad') + '">' + oaE(fl) + '</td><td class="n">' + oaE(acc) + '</td></tr>';
  });
  h += '</tbody></table><div class="oa-nota">Pagamentos anuais no trimestre em que caíram em ' + OA.ano_base + '. Entradas distribuídas por igual.</div></div></div>';
  h += '<div class="oa-acoes no-print"><button class="btn btn-primary" onclick="oaAprovar()">' + (OA.estado === 'aprovado' ? 'Reaprovar' : 'Aprovar orçamento') + '</button><span class="ra-sub">Ao aprovar, os limites mensais passam para o separador Orçamento (Jan a Dez ' + OA.ano + ').</span></div>';
  document.getElementById('oaConteudo').innerHTML = h;
}
