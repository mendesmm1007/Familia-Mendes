// Pesquisa · Empresas: calendario de resultados (4 semanas, por semana) e "Ultimos resultados" na ficha.
// Dados de /api/investimentos/resultados (Yahoo + texto da rotina semanal). Depende de investir.js e fundamentais.js.
let rsDados = null, rsPedido = null, rsFalhou = false, rsChart = null;
const RS_AV = {positivo: ['Positivo', 'rd-pos'], neutro: ['Neutro', 'rd-neu'], negativo: ['Negativo', 'rd-neg']};
const RS_GUIA = {subiu: ['Subiu', 'rd-pos'], manteve: ['Manteve', 'rd-neu'], baixou: ['Baixou', 'rd-neg'], sem: ['Sem guidance', 'rd-cin']};
const RS_DIA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function rsCarregar() {
  if (rsDados) return Promise.resolve(rsDados);
  return rsPedido ??= fetch('/api/investimentos/resultados').then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))
    .then(d => { rsDados = d; rsFalhou = false; return d; })
    .catch(e => { rsFalhou = true; throw e; })
    .finally(() => { rsPedido = null; });
}

const rsData = d => d.slice(8, 10) + '/' + d.slice(5, 7);
const rsSegunda = d => { const x = new Date(d + 'T12:00:00Z'), w = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - w); return x.toISOString().slice(0, 10); };
const rsSoma = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// Marcas: tenho (posicao), acompanho (ficha de analise), concorrente (mesmo grupo de sector de uma posicao).
function rsMarcas(t) {
  const L = (pqDados && pqDados.linhas) || [], x = L.find(l => l.t === t), G = (rsDados && rsDados.grupos) || {};
  const grupo = Object.keys(G).find(g => G[g].includes(t));
  const meus = new Set(L.filter(l => l.tens != null).map(l => Object.keys(G).find(g => G[g].includes(l.t))));
  const m = [];
  if (x && x.tens != null) m.push(['tenho', 'Tenho']);
  else if (grupo && meus.has(grupo)) m.push(['conc', 'Concorrente']);
  if (x && x.ficha) m.push(['acomp', 'Acompanho']);
  return m;
}

function rsRenderCal() {
  const el = document.getElementById('rsCal');
  if (!el) return;
  if (!rsDados) {
    el.innerHTML = '<div class="card rs-cal"><div class="cx-head"><div class="card-title">Próximos resultados</div></div><div class="q">' + (rsFalhou ? 'Não foi possível ler o calendário.' : 'A ler o calendário…') + '</div></div>';
    if (!rsFalhou && !rsPedido) rsCarregar().then(rsRenderCal, rsRenderCal);
    return;
  }
  const hoje = new Date().toISOString().slice(0, 10), fim = rsSoma(hoje, 28), C = rsDados.calendario || [];
  let h = '';
  for (let a = rsSegunda(hoje); a <= fim; a = rsSoma(a, 7)) {
    const b = rsSoma(a, 6), L = C.filter(c => c.data >= a && c.data <= b && c.data >= hoje && c.data <= fim);
    h += '<div class="rs-sem">Semana de ' + rsData(a) + '</div>' + (L.length ? L.map(c => {
      const nm = (pqDados.linhas.find(l => l.t === c.ticker) || {}).nome || c.nome;
      return '<div class="rs-lin" role="button" tabindex="0" onclick="rsAbrir(\'' + esc(c.ticker) + '\')" onkeydown="if(event.key===\'Enter\')rsAbrir(\'' + esc(c.ticker) + '\')">' +
        '<span class="dt">' + rsData(c.data) + ' <small>' + RS_DIA[new Date(c.data + 'T12:00:00Z').getUTCDay()] + '</small></span>' +
        '<span class="tk">' + esc(c.ticker) + '</span><span class="nm">' + esc(nm) + rsMarcas(c.ticker).map(([k, n]) => ' <span class="rs-m ' + k + '">' + n + '</span>').join('') + '</span>' +
        '<span class="est">' + (c.eps_est != null ? 'EPS est. ' + fdNum(c.eps_est, 2) : '') + (c.estimada ? '<small title="' + esc(c.fonte || '') + '">data estimada</small>' : '') + '</span></div>';
    }).join('') : '<div class="rs-vaz">Sem resultados.</div>');
  }
  el.innerHTML = '<div class="card rs-cal"><div class="cx-head"><div class="card-title">Próximos resultados</div><span>4 semanas · ' + C.filter(c => c.data >= hoje).length + ' empresas do universo</span></div>' + h + '</div>';
}
function rsAbrir(t) {
  pqVista = 'lista';
  renderEmpresas();
  pqAbrir(t);
  setTimeout(() => { const s = document.getElementById('rsSec'); if (s) s.scrollIntoView({block: 'start', behavior: 'smooth'}); }, 50);
}

// ── Ficha ──
const rsFrase = i => {
  if (i.v == null) return i.k === 'receita_surpresa' ? 'sem estimativa guardada para este trimestre' : 'sem dados';
  return i.k === 'margem_op_var' ? (i.v >= 0 ? '+' : '') + fdNum(i.v * 100, 1) + ' pp' : fdPs(i.v);
};
function rsSeccaoFicha(x) {
  if (!rsDados) {
    if (!rsFalhou) rsCarregar().then(() => pqFicha(), () => pqFicha());
    return '<div class="rdd-sec" id="rsSec"><h4>Últimos resultados</h4><div class="q">' + (rsFalhou ? 'Não foi possível ler os resultados.' : 'A ler os resultados…') + '</div></div>';
  }
  const E = rsDados.empresas[x.t];
  let h = '<div class="rdd-sec" id="rsSec"><h4>Últimos resultados</h4>';
  if (!E) return h + '<div class="q">Sem dados de resultados.</div></div>';
  if (E.sem_trimestres) return h + '<div class="q">O Yahoo não tem contas trimestrais desta empresa (reporta por semestre).' + (E.proxima ? ' Próximos resultados: ' + p2data(E.proxima.data) + (E.proxima.estimada ? ' (estimada)' : '') + '.' : '') + '</div></div>';
  const U = E.ultimo, m = E.moeda, V = E.valuation, T = E.texto, I = Object.fromEntries((U ? U.indicadores : []).map(i => [i.k, i]));
  h += '<div class="q" style="margin:-4px 0 8px;">Trimestre até ' + p2data(U.fim) + (E.divulgado_em && !E.atraso ? ' · divulgado a ' + p2data(E.divulgado_em) : '') +
    (E.proxima ? ' · próximos a ' + p2data(E.proxima.data) + (E.proxima.estimada ? ' (estimada)' : '') : '') + '</div>';
  if (E.atraso) h += '<div class="cx-alert dash" style="margin:0 0 10px;">O Yahoo já tem o EPS do trimestre até ' + p2data(E.atraso.fim) + ' (' + fdNum(E.atraso.eps_real, 2) + ' face a ' + (E.atraso.eps_est != null ? fdNum(E.atraso.eps_est, 2) : '—') + ' estimado), mas ainda não as restantes contas. Mostra-se o trimestre anterior.</div>';
  const kv = (l, v, sub, av) => '<div><span class="q">' + l + '</span><b' + (av ? ' class="rs-' + av + '"' : '') + '>' + v + '</b><span class="q">' + sub + '</span></div>';
  h += '<div class="pq-kv">' +
    kv('EPS', U.eps_ajustado != null ? fdNum(U.eps_ajustado, 2) : fdU(U.eps, m), U.eps_est != null ? 'estimado ' + fdNum(U.eps_est, 2) + ' · ' + rsFrase(I.eps_surpresa) : 'sem estimativa', I.eps_surpresa && I.eps_surpresa.av) +
    kv('Receita', fdM(U.receita, m), (U.receita_est != null ? 'estimada ' + fdM(U.receita_est, m) + ' · ' : '') + rsFrase(I.receita_yoy) + ' no ano', I.receita_yoy && I.receita_yoy.av) +
    kv('Margem operacional', fdP(U.margem_op), U.margem_op_homologo != null ? rsFrase(I.margem_op_var) + ' face a ' + fdP(U.margem_op_homologo) : 'sem ano anterior', I.margem_op_var && I.margem_op_var.av) +
    kv('Free cash flow', fdM(U.fcf, m), rsFrase(I.fcf_yoy) + ' no ano', I.fcf_yoy && I.fcf_yoy.av) + '</div>';
  const PR = E.promessa;
  if (PR && (PR.n || PR.guidance.length)) h += '<div class="rs-prom"><span class="pq-sub" style="margin:0;">Promessa vs entrega</span>' +
    (PR.n ? '<span>EPS acima da estimativa em <b>' + PR.batidas + ' de ' + PR.n + '</b> trimestres</span><span class="rs-pts">' + PR.trimestres.map(t => '<i class="' + (t.bateu ? 'ok' : 'nao') + '" title="' + p2data(t.fim) + ': ' + (t.surpresa == null ? '' : fdPs(t.surpresa)) + '"></i>').join('') + '</span>' : '') +
    (PR.guidance.length ? '<span>guidance: ' + PR.guidance.map(g => '<b class="rd-pill ' + (RS_GUIA[g.estado] || ['', 'rd-cin'])[1] + '">' + (RS_GUIA[g.estado] || [g.estado])[0] + '</b>').join(' ') + '</span>' : '') +
    '<span class="q">o histórico acumula a cada trimestre</span></div>';
  h += '<div class="rs-ind">' + U.indicadores.map(i => '<div class="an-row"><span>' + esc(i.nome) + '</span><span class="rs-iv">' + rsFrase(i) +
    (i.av ? ' <b class="rd-pill ' + RS_AV[i.av][1] + '">' + RS_AV[i.av][0] + '</b>' : '') + '</span></div>').join('') + '</div>';
  h += '<div class="fd-chart fd-chart-s"><canvas id="rsChart" role="img" aria-label="Receita e margem operacional por trimestre"></canvas></div>' +
    '<div class="q">' + E.trimestres.length + ' trimestres (o Yahoo dá 5; os seguintes ficam guardados). EPS e estimativas como o Yahoo os publica; a estimativa da receita é guardada antes de cada divulgação.</div>';
  if (V) {
    const r = fdP(rsDados.retorno_alvo);
    h += '<div class="pq-sub" style="margin-top:14px;">Valuation no dia seguinte à divulgação · ' + p2data(V.data) + '</div><div class="pq-kv">' +
      kv('Preço', pqPx(V.preco, V.moeda_preco), '') + kv('P/L', fdX(V.pl), V.mediana_pl != null ? 'mediana ' + fdX(V.mediana_pl) : '') +
      kv('P/FCL', fdX(V.p_fcf), V.mediana_p_fcf != null ? 'mediana ' + fdX(V.mediana_p_fcf) : '') +
      kv('Crescimento exigido', V.g_exigido != null ? (V.limite === 'acima' ? '> ' : '') + fdP(V.g_exigido) + '/ano' : '—', 'FCF, para render ' + r) + '</div>';
  }
  if (T) {
    const G = T.guidance && RS_GUIA[T.guidance.estado];
    if (G) h += '<div class="pq-sub" style="margin-top:14px;">Guidance</div><div class="an-row" style="align-items:flex-start;"><span class="rd-txt">' + esc(T.guidance.texto || '') + '</span><b class="rd-pill ' + G[1] + '">' + G[0] + '</b></div>';
    if (T.segmentos && T.segmentos.length) h += '<div class="pq-sub" style="margin-top:14px;">Segmentos</div>' + T.segmentos.map(s => '<div class="an-row"><span>' + esc(s.nome) + (s.nota ? '<div class="q">' + esc(s.nota) + '</div>' : '') + '</span><b>' + esc(s.valor || '') + (s.variacao_pct != null ? ' <span class="' + (s.variacao_pct >= 0 ? 'cx-pos' : 'cx-neg') + '">' + (s.variacao_pct >= 0 ? '+' : '') + fdNum(s.variacao_pct, 0) + '%</span>' : '') + '</b></div>').join('');
    if (T.indicadores && T.indicadores.length) h += '<div class="pq-sub" style="margin-top:14px;">Indicadores do negócio</div>' + T.indicadores.map(i => '<div class="an-row" style="align-items:flex-start;"><span>' + esc(i.nome) + ' · <b>' + esc(i.valor || '') + '</b><div class="q">' + esc(i.frase || '') + '</div></span>' + (RS_AV[i.avaliacao] ? '<b class="rd-pill ' + RS_AV[i.avaliacao][1] + '">' + RS_AV[i.avaliacao][0] + '</b>' : '') + '</div>').join('');
    if (T.riscos && T.riscos.length) h += '<div class="pq-sub" style="margin-top:14px;">Riscos</div>' + T.riscos.map(r => '<div class="ob-crit">' + esc(typeof r === 'string' ? r : (r.titulo ? r.titulo + '. ' : '') + (r.texto || '')) + '</div>').join('');
    if (T.swot) h += '<div class="pq-sub" style="margin-top:14px;">SWOT</div><div class="rs-swot">' + [['forcas', 'Forças'], ['fraquezas', 'Fraquezas'], ['oportunidades', 'Oportunidades'], ['ameacas', 'Ameaças']]
      .map(([k, n]) => '<div class="' + k + '"><b>' + n + '</b>' + (T.swot[k] || []).map(t => '<div>' + esc(t) + '</div>').join('') + '</div>').join('') + '</div>';
    if (T.conclusao) h += '<div class="pq-sub" style="margin-top:14px;">Conclusão</div><div class="rd-txt">' + esc(T.conclusao) + '</div>';
    if (T.impacto_tese) h += '<div class="cx-alert gold"><b>Para a tese:</b> ' + esc(T.impacto_tese) + ' <span class="q">É contexto: não muda o valor intrínseco nem as regras do plano.</span></div>';
    if (T.fontes && T.fontes.length) h += '<div class="q" style="margin-top:6px;">Fontes: ' + T.fontes.map(f => pqLink(f.titulo, f.url)).join(' · ') + ' · leitura automática, por rever</div>';
  } else h += '<div class="cx-alert dash">Leitura da rotina em falta. A rotina semanal escreve o guidance, os segmentos, os riscos, a SWOT e a conclusão das empresas que divulgaram nos últimos 7 dias.</div>';
  return h + '</div>';
}
function rsDesenharFicha(x) {
  if (rsChart) { rsChart.destroy(); rsChart = null; }
  const c = document.getElementById('rsChart'), E = rsDados && rsDados.empresas[x.t];
  if (!c || !E || !E.trimestres.length) return;
  const Q = E.trimestres, lab = q => q.fim.slice(5, 7) + '/' + q.fim.slice(2, 4);
  rsChart = new Chart(c, {data: {labels: Q.map(lab), datasets: [
    {type: 'bar', label: 'Receita', data: Q.map(q => q.receita == null ? null : q.receita / 1e9), backgroundColor: 'rgba(59,110,143,0.55)', borderRadius: 4, yAxisID: 'y'},
    {type: 'line', label: 'Margem operacional', data: Q.map(q => q.receita && q.res_operacional != null ? q.res_operacional / q.receita * 100 : null), borderColor: '#C9A84C', backgroundColor: '#C9A84C', borderWidth: 2, pointRadius: 3, tension: .25, yAxisID: 'y2'},
  ]}, options: {responsive: true, maintainAspectRatio: false, interaction: {mode: 'index', intersect: false},
    plugins: {legend: {labels: {boxWidth: 10, font: {size: 11}}}, tooltip: {callbacks: {label: k => ' ' + k.dataset.label + ': ' + (k.dataset.yAxisID === 'y2' ? fdNum(k.raw, 1) + '%' : fdNum(k.raw, 1) + ' MM' + fdSim(E.moeda))}}},
    scales: {x: {grid: {display: false}}, y: {ticks: {font: {size: 10}, callback: v => fdNum(v, 0) + ' MM'}}, y2: {position: 'right', grid: {display: false}, ticks: {font: {size: 10}, callback: v => fdNum(v, 0) + '%'}}}}});
}
