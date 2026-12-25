// Relatorio, modo Ano: leitura do ano inteiro nas mesmas 12 seccoes do relatorio mensal, sem comparacoes.
// Usa os helpers do relatorio mensal (raEur, raPct, raSpark, raGrupos, raDerivar...) definidos em dashboard.html.
let RA_MODO = 'mes', raShOrig = null;
// Elementos fora dos cabecalhos que o modo Ano reescreve (legendas e titulos de cartoes).
const RA_EXTRA = ['#ra7 .ra-g32 > .ra-card:nth-child(1) .ra-legend', '#ra7 .ra-g32 > .ra-card:nth-child(2) .ra-legend', '#ra8 .ra-g2 > .ra-card:nth-child(2) .ra-ct', '#ra11 .ra-g32 > .ra-card:nth-child(2) .ra-ct'];
const RA_SH_ANUAL = {
  ra2: 'Cada rubrica no total do ano, em média por mês e em peso no rendimento. A linha mostra a evolução mês a mês; mínimo e máximo mensais ao lado.',
  ra3: 'Rácios calculados sobre os totais do ano. A zona colorida vai até ao limite de referência.',
  ra4: 'Para onde foi o rendimento do ano: cada bloco de despesa desconta ao rendimento até à poupança.',
  ra5: 'Cada célula tem a cor do desvio face à média da própria categoria no ano. O CV (coeficiente de variação) mede a volatilidade: acima de 30% é difícil de orçamentar.',
  ra6: 'Categorias variáveis: quantas compras, quanto custou cada uma em média e quanto pesam no ano.',
  ra11: 'Resumo do Orçamento anual do próximo ano.',
};
const RA_TIT_ANUAL = {ra4: 'Do rendimento à poupança', ra6: 'Frequência e valor por compra', ra7: 'Ritmo de gasto ao longo do ano', ra8: 'Comerciantes e maiores movimentos', ra11: 'Próximo ano'};

function raSetModo(m) {
  if (m === RA_MODO) return;
  RA_MODO = m;
  document.querySelectorAll('#raModo button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  const sel = document.getElementById('mesSelect');
  if (!raShOrig) {
    raShOrig = {};
    document.querySelectorAll('#tabRelatorio .ra-sec').forEach(s => { raShOrig[s.id] = s.querySelector('.ra-sh').innerHTML; });
    raShOrig._toc = document.querySelector('.ra-toc').innerHTML;
    raShOrig._extra = RA_EXTRA.map(q => document.querySelector(q).innerHTML);
    raShOrig._sel = sel.innerHTML; raShOrig._val = sel.value;
  }
  document.querySelectorAll('.ra-base-ctl').forEach(e => { e.style.display = m === 'ano' ? 'none' : ''; });
  if (m === 'ano') {
    raShOrig._val = sel.value;
    const a = new Date().getFullYear(), anos = [];
    for (let y = a; y >= 2026; y--) anos.push(y);
    sel.innerHTML = anos.map(y => '<option value="' + y + '">' + y + '</option>').join('');
    sel.value = String(Math.min(a, Number(raShOrig._val.slice(0, 4))));
    document.querySelectorAll('#tabRelatorio .ra-sec').forEach(s => {
      const sh = s.querySelector('.ra-sh'), h3 = sh.querySelector('h3'), p = sh.querySelector('p');
      if (RA_TIT_ANUAL[s.id]) h3.textContent = RA_TIT_ANUAL[s.id];
      if (RA_SH_ANUAL[s.id]) { if (p) p.textContent = RA_SH_ANUAL[s.id]; else h3.insertAdjacentHTML('afterend', '<p>' + RA_SH_ANUAL[s.id] + '</p>'); }
    });
    const toc = document.querySelector('.ra-toc');
    toc.querySelector('a[href="#ra4"]').textContent = '4 Do rendimento à poupança';
    toc.querySelector('a[href="#ra6"]').textContent = '6 Frequência e valor';
    toc.querySelector('a[href="#ra11"]').textContent = '11 Próximo ano';
  } else {
    document.querySelectorAll('#tabRelatorio .ra-sec').forEach(s => { s.querySelector('.ra-sh').innerHTML = raShOrig[s.id]; });
    document.querySelector('.ra-toc').innerHTML = raShOrig._toc;
    RA_EXTRA.forEach((q, i) => { document.querySelector(q).innerHTML = raShOrig._extra[i]; });
    sel.innerHTML = raShOrig._sel; sel.value = raShOrig._val;
  }
  history.replaceState(null, '', '?tab=relatorio' + (m === 'ano' ? '&modo=ano' : ''));
  loadRelatorio();
}

function loadRelatorioAnual() {
  const ano = document.getElementById('mesSelect').value;
  document.getElementById('rmPeriodo').textContent = 'A carregar…';
  Promise.all([
    fetch('/api/relatorio-anual/' + ano + '/leitura').then(r => r.json().catch(() => ({erro: 'Resposta inválida do servidor (HTTP ' + r.status + ').'}))),
    fetch('/api/orcamento-anual/' + (Number(ano) + 1)).then(r => r.ok ? r.json() : null).catch(() => null),
  ]).then(([d, orc]) => {
    if (!d || !d.meses) { document.getElementById('rmPeriodo').textContent = 'Erro: ' + ((d && d.erro) || 'sem dados'); return; }
    RA = d; RA_D = raDerivar(d);
    raRenderAnual(d, RA_D, orc, ano);
    lucide.createIcons();
  }).catch(e => { document.getElementById('rmPeriodo').textContent = 'Não foi possível carregar o relatório: ' + (e && e.message ? e.message : 'erro de rede') + '.'; });
}

function raRenderAnual(d, D, orc, ano) {
  const set = (id, html) => { document.getElementById(id).innerHTML = html; };
  const N = D.N, tot = a => raSum(a), med = a => raSum(a) / N, alvo = d.alvo_taxa;
  const R = tot(D.inc), Ex = tot(D.exp), P = R - Ex, T = R ? P / R * 100 : null;
  const fd = s => s.split('-').reverse().join('/');
  const mesNome = i => raMesCurto(d.meses[i]);
  document.getElementById('rmTitulo').textContent = 'Ano ' + ano;
  document.getElementById('rmPeriodo').textContent = fd(d.periodo.inicio) + ' a ' + fd(d.periodo.fim) + ' · ' + N + ' meses' + (d.parcial ? ' · ano em curso' : '') +
    (d.meses[0] > ano + '-01' ? ' · começa a ' + fd(d.periodo.inicio) + ' (sem extractos do mês anterior)' : '');

  // ── 1. Sumário ──
  const inv = tot(d.destino.investido), resv = tot(d.destino.reserva), liq = tot(D.liq);
  const iMax = D.exp.indexOf(Math.max(...D.exp)), iMin = D.exp.indexOf(Math.min(...D.exp));
  const pNeg = D.poup.filter(x => x < 0).length;
  const catTot = d.categorias.map(c => ({n: c.nome, v: tot(c.valores)})).sort((a, b) => b.v - a.v);
  let v = 'Em ' + N + ' meses entraram <b>' + raEur(R) + '</b> e saíram <b>' + raEur(Ex) + '</b>: poupança de <b class="' + (P >= 0 ? 'ra-ok' : 'ra-bad') + '">' + raEur(P) + '</b> (' + raPct(T) + ' do rendimento; alvo ' + alvo + '%). ';
  v += 'As maiores despesas foram <b>' + catTot.slice(0, 3).map(c => esc(c.n) + ' (' + raEur(c.v) + ')').join(', ') + '</b>. ';
  v += 'O mês mais caro foi <b>' + esc(mesNome(iMax)) + '</b> (' + raEur(D.exp[iMax]) + ') e o mais barato <b>' + esc(mesNome(iMin)) + '</b> (' + raEur(D.exp[iMin]) + ')' + (pNeg ? '; ' + pNeg + ' de ' + N + ' meses fecharam com poupança negativa' : '') + '. ';
  if (inv > 0 || resv) {
    v += 'Foram para investimento <b>' + raEur(inv) + '</b>' + (resv ? ' e para reserva <b>' + raEur(resv) + '</b>' : '') + '. ';
    if (liq < -1) v += 'Com isso, o ano consumiu <b class="ra-warn">' + raEur(-liq) + '</b> de liquidez acumulada. ';
  }
  const ext = d.extraordinarias ? tot(d.extraordinarias.valores) : 0, capE = tot(d.capital.entradas), capS = tot(d.capital.saidas);
  if (ext > 0) v += 'Entraram <b>' + raEur(ext) + '</b> de receitas extraordinárias, fora do resultado. ';
  if (capE + capS > 0) v += 'Ficaram fora do resultado <b>' + raEur(capE) + '</b> de entradas e <b>' + raEur(capS) + '</b> de saídas de operações de capital (secção 12).';
  set('raVerdict', v);
  const K = [['Rendimentos', D.inc, 'eur'], ['Despesas', D.exp, 'eur'], ['Poupança', D.poup, 'eur'], ['Taxa de poupança', D.taxa, 'pct'], ['Necessidades', D.nec, 'eur'], ['Estilo de vida', D.est, 'eur']];
  set('raKpis', K.map(([l, a, t]) => {
    const val = t === 'pct' ? T : tot(a);
    const extra = t === 'pct' ? ' <span class="ra-pill ' + (T >= alvo ? 'ra-ok' : 'ra-bad') + '">alvo ' + alvo + '%</span>' : '';
    const sub = t === 'pct' ? 'melhor mês ' + raPct(Math.max(...a)) + ' · pior ' + raPct(Math.min(...a)) : raEur(med(a)) + ' por mês';
    return '<div class="ra-kpi"><span class="l">' + l + extra + '</span><span class="v">' + (t === 'pct' ? raPct(val) : raEur(val)) + '</span>' +
      '<span class="d">' + sub + '</span><span class="b">' + N + ' meses</span>' + raSpark(a, 160, 28, {}) + '</div>';
  }).join(''));

  // ── 2. Demonstração de resultados ──
  const row = (nome, a, cls, ind) => '<tr class="' + (cls || '') + '"><td class="' + (ind ? 'ind' : '') + '">' + nome + '</td><td class="n">' + raEur(tot(a)) + '</td>' +
    '<td class="n ra-mute">' + raEur(med(a)) + '</td><td class="n ra-mute">' + (R ? raPct(tot(a) / R * 100) : '—') + '</td>' +
    '<td class="n ra-mute">' + raNum(Math.min(...a)) + '</td><td class="n ra-mute">' + raNum(Math.max(...a)) + '</td>' +
    '<td class="n">' + (N > 1 ? raSpark(a, 72, 18, {cls: 'sp'}) : '') + '</td></tr>';
  let h = '<thead><tr><th>Rubrica</th><th class="n">Ano</th><th class="n">Média/mês</th><th class="n">% rend.</th><th class="n">Mín. mês</th><th class="n">Máx. mês</th><th class="n">' + esc(raAbrev(d.meses[0])) + '–' + esc(raAbrev(d.meses[N - 1])) + '</th></tr></thead><tbody>';
  h += '<tr class="g"><td colspan="7">Rendimentos</td></tr>';
  const rG = d.rendimentos.filter(r => tot(r.valores) >= 100), rP = d.rendimentos.filter(r => tot(r.valores) < 100);
  rG.forEach(r => { h += row(esc(r.nome), r.valores, '', true); });
  if (rP.length) h += row('Outros rendimentos <span class="ra-sub">(' + rP.map(r => esc(r.nome)).join(', ') + ')</span>', rP.reduce((a, r) => a.map((x, i) => x + r.valores[i]), new Array(N).fill(0)), '', true);
  h += row('Total rendimentos', D.inc, 'sub');
  raGrupos(d).forEach(g => {
    const cats = g.cats.filter(c => Math.abs(tot(c.valores)) >= 1).sort((a, b) => tot(b.valores) - tot(a.valores));
    if (!cats.length) return;
    h += '<tr class="g"><td colspan="7">' + esc(g.nome) + '</td></tr>';
    cats.forEach(c => { h += row(esc(c.nome) + (c.fixa ? ' <span class="ra-sub">fixa</span>' : ''), c.valores, '', true); });
    h += row('Subtotal', g.total, 'sub');
  });
  h += row('Total despesas', D.exp, 'tot');
  h += row('Resultado (poupança)', D.poup, 'res');
  h += '<tr class="sub"><td>Taxa de poupança <span class="ra-sub">alvo ' + alvo + '%</span></td><td class="n ' + (T >= alvo ? 'ra-ok' : 'ra-bad') + '">' + raPct(T) + '</td><td colspan="5"></td></tr>';
  h += '<tr class="g"><td colspan="7">Destino da poupança</td></tr>';
  h += row('Investido (XTB)', d.destino.investido, '', true);
  h += row('Reserva (BPI e Trade Republic)', d.destino.reserva, '', true);
  h += row('Ficou à ordem <span class="ra-sub">(negativo = saiu de liquidez anterior)</span>', D.liq, '', true);
  if (ext) { h += '<tr class="g"><td colspan="7">Receitas extraordinárias (fora do resultado)</td></tr>'; h += row('Receitas extraordinárias', d.extraordinarias.valores, '', true); }
  if (capE + capS) {
    h += '<tr class="g"><td colspan="7">Operações de capital (fora do resultado)</td></tr>';
    h += row('Entradas de capital', d.capital.entradas, '', true);
    h += row('Saídas de capital', d.capital.saidas, '', true);
  }
  set('raPl', h + '</tbody>');

  // ── 3. Rácios ──
  const despRef = (d.indicadores.fe_objetivo && d.indicadores.fe_objetivo.despesa_mensal) || med(D.nec);
  const feAlvo = (d.indicadores.fe_objetivo && d.indicadores.fe_objetivo.meses) || 6;
  const feMeses = despRef ? d.indicadores.liquidez_propria / despRef : null;
  const pr = a => R ? tot(a) / R * 100 : null, gd = Ex / d.dias;
  const RT = [
    ['Taxa de poupança', T, alvo, 50, 'min', 'alvo ≥ ' + alvo + '%', '%'],
    ['Necessidades / rendimento', pr(D.nec), 50, 90, 'max', '≤ 50% (essencial + correntes)', '%'],
    ['Estilo de vida / rendimento', pr(D.est), 20, 50, 'max', '≤ 20% para poupar ' + alvo + '%', '%'],
    ['Esforço de dívida', pr(D.div), 35, 60, 'max', '≤ 35% · limite BdP 50%', '%'],
    ['Custos fixos / rendimento', pr(D.fix), 50, 90, 'max', '≤ 50% (categorias fixas)', '%'],
    ['Fundo de emergência', feMeses, feAlvo, Math.max(feAlvo * 1.5, (feMeses || 0) * 1.1), 'min', 'alvo ' + feAlvo + ' meses · liquidez própria hoje ' + raEur(d.indicadores.liquidez_propria), ' meses'],
    ['Meses com poupança positiva', N - pNeg, N, N * 1.1, 'min', 'de ' + N + ' meses no ano', ''],
    ['Gasto médio diário', gd, null, gd * 1.6, 'max', raEur(Ex) + ' em ' + d.dias + ' dias', ' €/dia'],
  ];
  set('raRatios', RT.map(([l, val, lim, scale, mode, ref, u]) => {
    if (val == null || !isFinite(val)) return '<div class="ra-ratio"><div class="top"><span class="l">' + l + '</span></div><span class="v ra-mute">—</span><span class="s">' + ref + '</span></div>';
    let cls = 'ra-mute', txt = 'Informação';
    if (lim != null) {
      const ok = mode === 'min' ? val >= lim : val <= lim, perto = mode === 'min' ? val >= lim * 0.85 : val <= lim * 1.08;
      cls = ok ? 'ra-ok' : perto ? 'ra-warn' : 'ra-bad'; txt = ok ? 'Dentro' : perto ? 'Perto' : 'Fora';
    }
    const Pc = x => Math.max(0, Math.min(100, x / scale * 100)), fv = x => u === '%' ? raPct(x) : u ? raN1.format(x) + u : raNum(x);
    const zona = lim == null ? '' : '<i style="width:' + Pc(lim) + '%;background:color-mix(in srgb, var(--' + (mode === 'min' ? 'danger' : 'success') + ') 22%, var(--bg-tertiary))"></i>';
    return '<div class="ra-ratio"><div class="top"><span class="l">' + l + '</span><span class="ra-pill ' + cls + '">' + txt + '</span></div>' +
      '<span class="v">' + fv(val) + '</span><div class="ra-gauge">' + zona + '<b style="left:calc(' + Pc(val) + '% - 1px)"></b></div><span class="s">' + ref + '</span></div>';
  }).join(''));

  // ── 4. Do rendimento à poupança (cascata) ──
  {
    const grupos = raGrupos(d).map(g => ({n: g.nome, v: -tot(g.total)})).filter(g => Math.abs(g.v) >= 1).sort((a, b) => a.v - b.v);
    const steps = [{n: 'Rendimentos', v: R, t: 1}].concat(grupos, [{n: 'Poupança do ano', v: P, t: 1}]);
    let cum = 0, lo = 0, hi = 0;
    steps.forEach(s => { if (s.t) cum = s.v; else cum += s.v; lo = Math.min(lo, cum, s.t ? s.v : lo); hi = Math.max(hi, cum, s.t ? s.v : hi); });
    const W = 960, H = 300, Tp = 30, Bt = 54, span = (hi - lo) || 1, sc = x => Tp + (H - Tp - Bt) * (1 - (x - (lo - span * 0.04)) / (span * 1.12)), bw = W / steps.length;
    let o = '<line x1="0" x2="' + W + '" y1="' + sc(0) + '" y2="' + sc(0) + '" stroke="var(--text-4)" stroke-width="1"/>';
    cum = 0;
    steps.forEach((s, i) => {
      const x = i * bw + 8, w = bw - 16; let a, b, f;
      if (s.t) { a = 0; b = s.v; cum = s.v; f = i ? (s.v >= 0 ? 'var(--accent)' : 'var(--danger)') : 'var(--success)'; } else { a = cum; b = cum + s.v; cum = b; f = 'color-mix(in srgb, var(--danger) 70%, var(--bg-card))'; }
      const y1 = sc(Math.max(a, b)), y2 = sc(Math.min(a, b));
      o += '<rect x="' + x + '" y="' + y1 + '" width="' + w + '" height="' + Math.max(y2 - y1, 2) + '" rx="3" fill="' + f + '"/>';
      if (i < steps.length - 1) o += '<line x1="' + (x + w) + '" x2="' + (x + bw + 8) + '" y1="' + sc(cum) + '" y2="' + sc(cum) + '" stroke="var(--text-4)" stroke-dasharray="2 2"/>';
      const lab = s.t ? raNum(s.v) : raSg(s.v), ly = s.t ? (s.v >= 0 ? y1 - 7 : y2 + 14) : y2 + 14;
      o += '<text x="' + (x + w / 2) + '" y="' + ly + '" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text-1)">' + lab + '</text>';
      const wd = s.n.split(' '), half = Math.ceil(wd.length / 2), l1 = wd.length > 1 ? wd.slice(0, half).join(' ') : s.n, l2 = wd.length > 1 ? wd.slice(half).join(' ') : '';
      o += '<text x="' + (x + w / 2) + '" y="' + (H - Bt + 20) + '" text-anchor="middle" font-size="11" fill="var(--text-3)">' + esc(l1) + '</text>';
      if (l2) o += '<text x="' + (x + w / 2) + '" y="' + (H - Bt + 34) + '" text-anchor="middle" font-size="11" fill="var(--text-3)">' + esc(l2) + '</text>';
    });
    const svg = document.getElementById('raWf'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.innerHTML = o;
    const g0 = grupos[0];
    set('raWfIns', g0 ? 'O maior bloco de despesa foi <b>' + esc(g0.n) + '</b>: ' + raEur(-g0.v) + ', ' + raPct(-g0.v / R * 100, 0) + ' do rendimento do ano. ' + (P < 0 ? 'A despesa superou o rendimento em <b class="ra-bad">' + raEur(-P) + '</b>.' : 'Ficaram <b class="ra-ok">' + raEur(P) + '</b> de poupança.') : '');
  }

  // ── 5. Mapa de desvios ──
  let hm = '<thead><tr><th>Categoria</th>' + d.meses.map(m => '<th>' + esc(raAbrev(m)) + '</th>').join('') + '<th>Ano</th><th>Média</th><th>CV</th></tr></thead><tbody>';
  const cel = (x, m, s) => {
    const z = s ? (x - m) / s : 0, a = Math.min(Math.abs(z) / 2.5, 1) * 60;
    const bg = Math.abs(z) < 0.5 ? 'var(--bg-tertiary)' : 'color-mix(in srgb, var(--' + (z > 0 ? 'danger' : 'success') + ') ' + a.toFixed(0) + '%, var(--bg-card))';
    return '<td style="background:' + bg + '" title="z ' + raN1.format(z) + '">' + raNum(x) + '</td>';
  };
  raGrupos(d).forEach(g => {
    const cats = g.cats.filter(c => raMean(c.valores) >= 5).sort((a, b) => tot(b.valores) - tot(a.valores));
    if (!cats.length) return;
    hm += '<tr class="g"><td class="nm" style="background:var(--bg-tertiary)" colspan="' + (N + 4) + '">' + esc(g.nome) + '</td></tr>';
    cats.forEach(c => {
      const m = raMean(c.valores), s = raSd(c.valores) || 0;
      hm += '<tr><td class="nm">' + esc(c.nome) + '</td>' + c.valores.map(x => cel(x, m, s)).join('') + '<td class="st">' + raNum(tot(c.valores)) + '</td><td class="st">' + raNum(m) + '</td><td class="st ' + (m && s / m > 0.3 ? 'ra-warn' : '') + '">' + (m ? raPct(s / m * 100, 0) : '—') + '</td></tr>';
    });
  });
  const mT = raMean(D.exp), sT = raSd(D.exp) || 0;
  hm += '<tr><td class="nm" style="font-weight:700;">Total despesas</td>' + D.exp.map(x => cel(x, mT, sT)).join('') + '<td class="st">' + raNum(Ex) + '</td><td class="st">' + raNum(mT) + '</td><td class="st">' + (mT ? raPct(sT / mT * 100, 0) : '—') + '</td></tr>';
  set('raHm', hm + '</tbody>');
  document.getElementById('raHmNota').textContent = RA_SH_ANUAL.ra5;

  // ── 6. Frequência e valor por compra ──
  const FV = d.categorias.filter(c => !c.fixa && raSum(c.n) >= 6).map(c => {
    const n = raSum(c.n), v2 = tot(c.valores), ativos = c.n.filter(x => x > 0).length;
    return {n: c.nome, q: n, t: v2 / n, v: v2, qm: n / N, ativos};
  }).sort((a, b) => b.v - a.v).slice(0, 10);
  if (!FV.length) { set('raPv', ''); set('raPvIns', 'Sem compras suficientes no ano.'); }
  else {
    const mxV = Math.max(...FV.map(x => x.v)) || 1;
    set('raPv', '<thead><tr><th>Categoria</th><th class="n">Compras</th><th class="n">Por mês</th><th class="n">Valor médio</th><th class="n">Total do ano</th><th>Peso</th><th class="n">% despesa</th></tr></thead><tbody>' +
      FV.map(x => '<tr><td>' + esc(x.n) + '</td><td class="n">' + x.q + '</td><td class="n ra-mute">' + raN1.format(x.qm) + '</td><td class="n">' + raEur(x.t, 1) + '</td><td class="n" style="font-weight:700;">' + raEur(x.v) + '</td>' +
        '<td><div class="ra-pv"><div><i style="left:0;width:' + (x.v / mxV * 100) + '%;background:var(--accent)"></i></div></div></td><td class="n ra-mute">' + raPct(x.v / Ex * 100) + '</td></tr>').join('') + '</tbody>');
    const fr = FV.slice().sort((a, b) => b.qm - a.qm)[0], tk = FV.slice().sort((a, b) => b.t - a.t)[0];
    set('raPvIns', 'Mais frequente: <b>' + esc(fr.n) + '</b>, ' + raN1.format(fr.qm) + ' compras por mês a ' + raEur(fr.t, 1) + '. Valor por compra mais alto: <b>' + esc(tk.n) + '</b> (' + raEur(tk.t, 1) + ' em média, ' + tk.q + ' compras). Na primeira a alavanca é a frequência; na segunda, o valor de cada compra.');
  }

  // ── 7. Ritmo de gasto ao longo do ano ──
  {
    const cumA = a => { let s = 0; return a.map(x => s += x); };
    const cc = cumA(D.exp), ci = cumA(D.inc), W = 640, H = 240, l = 56, r = 24, t = 14, bm = 26, mx = Math.max(cc[N - 1], ci[N - 1], 1) * 1.06;
    const X = k => l + k * (W - l - r) / Math.max(N - 1, 1), Y = val => t + (H - t - bm) * (1 - val / mx);
    const passo = mx > 60000 ? 20000 : mx > 30000 ? 10000 : 5000;
    let o = '';
    for (let g = 0; g < mx; g += passo) o += '<line x1="' + l + '" x2="' + (W - r) + '" y1="' + Y(g) + '" y2="' + Y(g) + '" stroke="var(--border)"/><text x="' + (l - 6) + '" y="' + (Y(g) + 4) + '" text-anchor="end" font-size="10" fill="var(--text-4)">' + raNum(g) + '</text>';
    d.meses.forEach((m, k) => { o += '<text x="' + X(k) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="10" fill="var(--text-4)">' + esc(raAbrev(m)) + '</text>'; });
    o += '<polyline fill="none" stroke="var(--success)" stroke-width="2" stroke-dasharray="5 4" points="' + ci.map((v2, k) => X(k) + ',' + Y(v2)).join(' ') + '"/>';
    o += '<polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="' + cc.map((v2, k) => X(k) + ',' + Y(v2)).join(' ') + '"/>';
    o += '<circle cx="' + X(N - 1) + '" cy="' + Y(cc[N - 1]) + '" r="4" fill="var(--accent)"/><text x="' + (X(N - 1) - 8) + '" y="' + (Y(cc[N - 1]) + (cc[N - 1] > ci[N - 1] ? -9 : 16)) + '" text-anchor="end" font-size="11" font-weight="700" fill="var(--text-1)">' + raEur(cc[N - 1]) + '</text>';
    const svg = document.getElementById('raCum'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.innerHTML = o;
    const metade = cc.findIndex(x => x >= cc[N - 1] / 2);
    document.getElementById('raCumHint').textContent = 'despesa acumulada (azul) vs rendimento acumulado (verde) · metade da despesa em ' + mesNome(metade);
    const leg = document.querySelector(RA_EXTRA[0]);
    if (leg) leg.innerHTML = '<span><i style="background:var(--accent)"></i>Despesa acumulada</span><span><i style="background:var(--success)"></i>Rendimento acumulado</span>';
  }
  {
    const sem = d.semana.reduce((a, s) => a.map((x, k) => x + s[k]), [0, 0, 0, 0, 0, 0, 0]), sS = raSum(sem) || 1, dc = sem.map(x => x / sS * 100);
    const DN = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'], W = 360, H = 200, pl = 8, bm = 22, t = 18, mx = Math.max(...dc) * 1.15 || 1, gw = (W - pl * 2) / 7;
    let o = '';
    DN.forEach((n, i) => {
      const x = pl + i * gw, hC = (H - t - bm) * dc[i] / mx;
      o += '<rect x="' + (x + 8) + '" y="' + (H - bm - hC) + '" width="' + (gw - 16) + '" height="' + hC + '" rx="2" fill="var(--accent)"/>';
      o += '<text x="' + (x + gw / 2) + '" y="' + (H - bm - hC - 4) + '" text-anchor="middle" font-size="10" fill="var(--text-2)">' + raNum(dc[i]) + '</text>';
      o += '<text x="' + (x + gw / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" fill="var(--text-3)">' + n + '</text>';
    });
    const svg = document.getElementById('raDow'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.innerHTML = o;
    const leg = document.querySelector(RA_EXTRA[1]);
    if (leg) leg.innerHTML = '<span><i style="background:var(--accent)"></i>Ano</span>';
    set('raDowIns', 'Sexta a domingo: <b>' + raPct(dc[4] + dc[5] + dc[6], 0) + '</b> do gasto variável. Gasto variável do ano: ' + raEur(sS) + ' (' + raEur(sS / N) + '/mês).');
  }

  // ── 8. Comerciantes e maiores movimentos ──
  document.getElementById('raMerchHint').textContent = 'total do ano';
  set('raMerch', '<thead><tr><th>Comerciante</th><th class="n">Nº</th><th class="n">Ano</th><th class="n">Por mês</th><th class="n">% despesa</th></tr></thead><tbody>' +
    d.comerciantes.map(c => '<tr><td style="white-space:normal;min-width:180px;">' + esc(c.nome.slice(0, 48)) + '<div class="ra-sub">' + esc(c.categoria) + '</div></td><td class="n">' + raSum(c.n) + '</td><td class="n" style="font-weight:700;">' + raEur(tot(c.valores)) + '</td><td class="n ra-mute">' + raEur(tot(c.valores) / N) + '</td><td class="n ra-mute">' + raPct(tot(c.valores) / Ex * 100) + '</td></tr>').join('') + '</tbody>');
  const outCt = document.querySelector(RA_EXTRA[2]);
  if (outCt) outCt.innerHTML = 'Maiores movimentos do ano<span>saídas individuais</span>';
  set('raOut', d.maiores.length ? '<thead><tr><th>Data</th><th>Movimento</th><th class="n">Valor</th></tr></thead><tbody>' +
    d.maiores.map(a => '<tr><td class="ra-mute">' + a.data.slice(8, 10) + '/' + a.data.slice(5, 7) + '</td><td style="white-space:normal;min-width:180px;">' + esc(a.descricao.slice(0, 48)) + '<div class="ra-sub">' + esc(a.categoria) + '</div></td><td class="n" style="font-weight:600;">' + raEur(a.valor, 1) + '</td></tr>').join('') + '</tbody>'
    : '<tbody><tr><td class="ra-vazio">Sem movimentos.</td></tr></tbody>');

  // ── 9. Recorrentes e custos financeiros ──
  const totRec = raSum(d.recorrentes.map(r => r.valor));
  document.getElementById('raRecHint').textContent = raEur(totRec, 1) + '/mês · ' + raEur(totRec * 12) + '/ano' + (d.recorrentes_esquecidas ? ' · ' + d.recorrentes_esquecidas + ' sem débito há 3+ meses' : '');
  set('raRec', '<thead><tr><th>Débito</th><th class="n">€/mês</th><th class="n">€/ano</th><th>Estado</th></tr></thead><tbody>' +
    d.recorrentes.map(r => {
      const est = r.estado === 'subiu' ? '<span class="ra-pill ra-warn">Subiu de ' + raEur(r.antes, 1) + '</span>' : r.estado === 'recente' ? '<span class="ra-pill ra-bad">Nova desde ' + r.desde.slice(8, 10) + '/' + r.desde.slice(5, 7) + '</span>' : '<span class="ra-mute">Estável</span>';
      return '<tr><td style="white-space:normal;min-width:170px;">' + esc(r.descritivo.slice(0, 44)) + '<div class="ra-sub">' + esc(r.categoria || 'Sem categoria') + '</div></td><td class="n">' + raEur(r.valor, 1) + '</td><td class="n ra-mute">' + raEur(r.valor * 12) + '</td><td>' + est + '</td></tr>';
    }).join('') + '</tbody>');
  {
    const fin = d.custos_financeiros.mensal, W = 360, H = 120, mx = Math.max(...fin, 1) * 1.2, gw = W / fin.length;
    let o = '';
    fin.forEach((x, i) => { const hh = (H - 34) * x / mx; o += '<rect x="' + (i * gw + 4) + '" y="' + (H - 18 - hh) + '" width="' + (gw - 8) + '" height="' + hh + '" rx="2" fill="var(--accent)"/><text x="' + (i * gw + gw / 2) + '" y="' + (H - 22 - hh) + '" text-anchor="middle" font-size="9.5" fill="var(--text-2)">' + raNum(x) + '</text><text x="' + (i * gw + gw / 2) + '" y="' + (H - 4) + '" text-anchor="middle" font-size="9.5" fill="var(--text-4)">' + esc(raAbrev(d.meses[i])) + '</text>'; });
    const svg = document.getElementById('raFinC'); svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.innerHTML = o;
    document.getElementById('raFinHint').textContent = raEur(raSum(fin)) + ' no ano';
    set('raFinT', '<thead><tr><th>Origem</th><th class="n">Total</th><th class="n">Nº</th></tr></thead><tbody>' +
      d.custos_financeiros.lista.map(g => '<tr><td style="white-space:normal;">' + esc(g.descricao.slice(0, 48)) + '</td><td class="n">' + raEur(g.total, 1) + '</td><td class="n ra-mute">' + g.n + '</td></tr>').join('') + '</tbody>');
  }

  // ── 10. Oportunidades ──
  const op = d.oportunidades, falta = R * alvo / 100 - P;
  document.getElementById('raOppNota').textContent = 'Medidas ordenadas por impacto anual, calculadas sobre os meses completos desde ' + raMesCurto(d.media_desde) + '.';
  set('raOppSum', '<div><span class="l">Para chegar aos ' + alvo + '% no ano</span><span class="v ' + (falta > 0 ? 'ra-bad' : 'ra-ok') + '">' + (falta > 0 ? 'faltaram ' + raEur(falta) : 'alvo cumprido') + '</span></div>' +
    '<div><span class="l">Potencial das medidas</span><span class="v ra-ok">' + raEur(op.potencial_anual) + '/ano</span></div>' +
    '<div><span class="l">Por mês</span><span class="v">' + raEur(op.potencial_anual / 12) + '</span></div>' +
    (R ? '<div><span class="l">Taxa de poupança com as medidas</span><span class="v">' + raPct(T) + ' → ' + raPct((P + op.potencial_anual * N / 12) / R * 100) + '</span></div>' : ''));
  set('raOpp', '<thead><tr><th>#</th><th>Medida</th><th>Evidência</th><th class="n">€/mês</th><th class="n">€/ano</th></tr></thead><tbody>' +
    op.medidas.map((m, i) => '<tr><td class="ra-mute">' + (i + 1) + '</td><td style="font-weight:600;white-space:normal;min-width:160px;">' + esc(m.titulo) + '</td><td class="wrap ra-mute">' + esc(m.detalhe) + '</td>' +
      '<td class="n">' + (m.poupanca_anual > 0 ? raEur(m.poupanca_anual / 12) : '—') + '</td><td class="n ra-ok" style="font-weight:700;">' + (m.poupanca_anual > 0 ? raEur(m.poupanca_anual) : '—') + '</td></tr>').join('') + '</tbody>');

  // ── 11. Próximo ano (Orçamento anual) ──
  const prox = Number(ano) + 1;
  document.getElementById('raProjTit').textContent = 'Próximo ano: orçamento ' + prox;
  if (!orc || !orc.categorias) {
    set('raProj', '<tbody><tr><td class="ra-vazio">Sem orçamento para ' + prox + '. <a href="/?tab=plano">Abrir o Orçamento anual</a></td></tr></tbody>');
    set('raDeb', ''); document.getElementById('raDebHint').textContent = '';
  } else {
    const oaAntes = OA; OA = orc;
    const C = oaCalc(), mg = C.rec ? C.res / C.rec * 100 : null;
    set('raProj', '<thead><tr><th>Rubrica</th><th class="n">Orçamento ' + prox + '</th><th class="n">Por mês</th></tr></thead><tbody>' +
      '<tr><td>Receitas</td><td class="n">' + raEur(C.rec) + '</td><td class="n ra-mute">' + raEur(C.rec / 12) + '</td></tr>' +
      OA_RUB.filter(([k]) => C.rub[k].cats.length).map(([k, nome]) => '<tr><td>' + nome + '</td><td class="n">' + raEur(-C.rub[k].orc) + '</td><td class="n ra-mute">' + raEur(-C.rub[k].orc / 12) + '</td></tr>').join('') +
      '<tr class="res"><td>Resultado previsto</td><td class="n">' + raEur(C.res) + '</td><td>' + raPct(mg) + ' · <span class="' + (mg >= orc.drivers.alvo_margem ? 'ra-ok' : 'ra-bad') + '">alvo ' + orc.drivers.alvo_margem + '%</span></td></tr>' +
      '<tr><td colspan="3" class="ra-sub">Estado: ' + (orc.estado === 'aprovado' ? 'aprovado (v' + orc.versao + ')' : 'rascunho') + ' · cenário ' + OA_CEN[orc.cenario].nome + ' · <a href="/?tab=plano">abrir o Orçamento anual</a></td></tr></tbody>');
    const pont = C.cats.filter(c => c.mes_pontual != null && c.orc > 0).sort((a, b) => a.mes_pontual - b.mes_pontual);
    document.getElementById('raDebHint').textContent = pont.length ? raEur(raSum(pont.map(c => c.orc))) + ' em ' + pont.length + ' pagamentos' : '';
    const debCt = document.querySelector(RA_EXTRA[3]);
    if (debCt) debCt.firstChild.textContent = 'Pagamentos anuais previstos';
    set('raDeb', pont.length ? '<thead><tr><th>Mês</th><th>Pagamento</th><th class="n">Valor</th></tr></thead><tbody>' +
      pont.map(c => '<tr><td class="ra-mute">' + OA_M[c.mes_pontual] + '</td><td>' + esc(c.nome) + '</td><td class="n">' + raEur(c.orc) + '</td></tr>').join('') + '</tbody>'
      : '<tbody><tr><td class="ra-vazio">Sem pagamentos anuais detectados.</td></tr></tbody>');
    OA = oaAntes;
  }

  // ── 12. Qualidade ──
  const q = d.qualidade, catPct = q.movimentos ? (q.movimentos - q.sem_categoria) / q.movimentos * 100 : 100;
  const xtbDif = inv - tot(d.destino.xtb_banco);
  const nomeConta = c => (typeof CONTAS_NOMES !== 'undefined' && CONTAS_NOMES[c]) || c;
  set('raDq',
    '<div><span class="l">Cobertura de extractos no ano</span>' + q.cobertura.map(c => '<span><span class="ra-pill ' + (c.pct >= 97 ? 'ra-ok' : c.pct >= 70 ? 'ra-warn' : 'ra-bad') + '">' + (c.pct == null ? '—' : c.pct + '%') + '</span> <span style="font-size:12px;">' + esc(nomeConta(c.conta)) + '</span></span>').join('') + '</div>' +
    '<div><span class="l">Movimentos categorizados</span><span class="v ' + (catPct >= 99 ? 'ra-ok' : 'ra-warn') + '">' + raPct(catPct) + '</span><span class="ra-sub">' + q.sem_categoria + ' de ' + q.movimentos + ' por categorizar</span></div>' +
    '<div><span class="l">Transferências por emparelhar</span><span class="v ' + (q.transferencias_pendentes ? 'ra-warn' : 'ra-ok') + '">' + q.transferencias_pendentes + '</span><span class="ra-sub">ficam fora dos totais até serem confirmadas</span></div>' +
    '<div><span class="l">Investido vs bancos</span><span class="v ' + (Math.abs(xtbDif) < 1 ? 'ra-ok' : 'ra-warn') + '">' + (Math.abs(xtbDif) < 1 ? 'Bate' : raSg(xtbDif) + ' €') + '</span><span class="ra-sub">depósitos no extracto da XTB ' + raEur(inv) + ' · transferências nos bancos ' + raEur(tot(d.destino.xtb_banco)) + '</span></div>');
  set('raCapital', d.capital.movimentos.length ? '<div class="ra-card" style="margin-top:10px;"><div class="ra-ct">Operações de capital do ano<span>fora dos rendimentos, despesas e médias</span></div><div class="ra-tw"><table class="ra-t"><tbody>' +
    d.capital.movimentos.map(m => '<tr><td class="ra-mute">' + m.data.slice(8, 10) + '/' + m.data.slice(5, 7) + '</td><td style="white-space:normal;">' + esc(m.descricao) + '<div class="ra-sub">' + esc(nomeConta(m.conta)) + '</div></td><td class="n ' + (m.valor >= 0 ? 'ra-ok' : '') + '" style="font-weight:600;">' + raEur(m.valor, 1) + '</td></tr>').join('') + '</tbody></table></div></div>' : '');
  document.getElementById('rmNarrativa').textContent = 'A leitura automática só existe por mês. Escolha um mês no modo Mês.';
}
