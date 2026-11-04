// Partilhado por Investimentos, Objectivo e Pesquisa: fichas de observacao, Radar de investidores,
// painel lateral, plano de investimento, realocacao e situacao/baldes do plano.
// ── Acções em observação ──
let observacaoCarregada = false;
function carregarObservacao() {
  observacaoCarregada = true;
  fetch('/api/investimentos/observacao').then(r => r.json()).then(renderObservacao)
    .catch(() => { observacaoCarregada = false; document.getElementById('obConteudo').innerHTML = '<div class="card" style="padding:18px 20px;color:var(--danger);">Não foi possível carregar a lista.</div>'; });
}
function renderObservacao(d) {
  const el = document.getElementById('obConteudo');
  if (!d.acoes || !d.acoes.length) { el.innerHTML = '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">Ainda não há acções em observação.</div>'; return; }
  const usd = v => v == null ? '—' : v.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' $';
  const ESTADO = {acima_valor_justo: 'Acima do valor justo', abaixo_valor_justo: 'Abaixo do valor justo', zona_compra: 'Zona de compra', sem_preco: 'Sem cotação', sem_valor_justo: 'Sem valor justo'};
  const corEst = {ok: 'var(--success)', aviso: 'var(--warning)', falha: 'var(--danger)'};
  el.innerHTML = d.acoes.map((a, i) => {
    const preco = a.cotacao ? a.cotacao.preco : null;
    // Escala do preço de compra (esquerda) a valor justo + 30% (direita); a marca é a cotação.
    let marca = '', fundo = '';
    if (a.valor_justo && a.preco_compra != null) {
      const vjPos = (a.valor_justo - a.preco_compra) / (a.valor_justo * 1.3 - a.preco_compra) * 100;
      fundo = ' style="background:linear-gradient(90deg,var(--success) 0,var(--warning) ' + vjPos.toFixed(1) + '%,var(--danger) ' + vjPos.toFixed(1) + '%);"';
    }
    if (preco != null && a.valor_justo && a.preco_compra != null) {
      const lo = a.preco_compra, hi = a.valor_justo * 1.3;
      const pos = Math.max(0, Math.min(100, (preco - lo) / (hi - lo) * 100));
      marca = '<i style="left:calc(' + pos.toFixed(1) + '% - 1px);" title="' + usd(preco) + '"></i>';
    }
    const desc = a.desconto_pct;
    let h = '<div class="card ob-card" id="ob-' + i + '">' +
      '<div class="ob-head" onclick="document.getElementById(\'ob-' + i + '\').classList.toggle(\'aberto\')">' +
        '<div><div class="ob-tk">' + esc(a.ticker) + '</div><div class="ob-nm">' + esc(a.nome) + (a.sector ? ' · ' + esc(a.sector) : '') + '</div>' +
        '<span class="ob-badge ' + a.estado + '">' + ESTADO[a.estado] + '</span></div>' +
        '<div class="ob-nums">' +
          '<div><div class="l">Cotação</div><div class="v">' + usd(preco) + '</div>' + (a.cotacao ? '<div style="font-size:10px;color:' + (a.cotacao.variacao_dia_pct >= 0 ? 'var(--success)' : 'var(--danger)') + ';">' + (a.cotacao.variacao_dia_pct >= 0 ? '+' : '') + a.cotacao.variacao_dia_pct.toFixed(2) + '% · ' + a.cotacao.data + '</div>' : '') + '</div>' +
          '<div><div class="l">Valor justo</div><div class="v">' + usd(a.valor_justo) + '</div></div>' +
          '<div><div class="l">Desconto</div><div class="v" style="color:' + (desc == null ? 'var(--text-4)' : desc >= (a.margem_exigida_pct || 30) ? 'var(--success)' : desc >= 0 ? 'var(--warning)' : 'var(--danger)') + ';">' + (desc == null ? '—' : (desc > 0 ? '+' : '') + desc.toFixed(1) + '%') + '</div></div>' +
          '<div><div class="l">Compra ≤</div><div class="v">' + usd(a.preco_compra) + '</div><div style="font-size:10px;color:var(--text-4);">margem ' + (a.margem_exigida_pct || 30) + '%</div></div>' +
        '</div></div>' +
      (a.valor_justo ? '<div class="ob-escala"' + fundo + '>' + marca + '</div>' +
      '<div class="ob-escala-l"><span>compra ' + usd(a.preco_compra) + '</span><span>valor justo ' + usd(a.valor_justo) + '</span><span>+30%</span></div>' : '<div style="height:6px;"></div>');
    if (a.veredicto) h += '<div style="margin:0 18px 14px;font-size:12.5px;font-weight:600;color:var(--text-2);">' + esc(a.veredicto) + ' <span style="color:var(--accent);font-weight:500;cursor:pointer;" onclick="document.getElementById(\'ob-' + i + '\').classList.toggle(\'aberto\')">Ver ficha</span></div>';

    h += '<div class="ob-body"><div class="ob-grid"><div>';
    if (a.resumo) h += '<div class="ob-h">Resumo</div><div class="ob-txt">' + esc(a.resumo) + '</div>';
    if (a.metricas) h += '<div class="ob-h">Números</div>' + a.metricas.map(m => '<div class="ob-row"><span>' + esc(m.nome) + (m.nota ? '<span class="s">' + esc(m.nota) + '</span>' : '') + '</span><b>' + esc(m.valor) + '</b></div>').join('');
    if (a.pilares) h += '<div class="ob-h">5 pilares de qualidade</div>' + a.pilares.map(p => '<div class="ob-row"><span>' + esc(p.nome) + '</span><b style="color:var(--gold, #fbbf24);letter-spacing:1px;">' + '★'.repeat(p.nota) + '<span style="color:var(--border);">' + '★'.repeat(5 - p.nota) + '</span></b></div>').join('');
    if (a.checklist) h += '<div class="ob-h">Checklist quantitativa</div>' + a.checklist.map(c => '<div class="ob-row"><span><span class="ob-dot" style="background:' + (corEst[c.estado] || 'var(--text-4)') + ';"></span>' + esc(c.criterio) + '</span><b>' + esc(c.resultado) + '</b></div>').join('');
    h += '</div><div>';
    if (a.tese_fonte) h += '<div class="ob-h">Tese da fonte</div><div class="ob-txt">' + esc(a.tese_fonte) + '</div>';
    if (a.leitura_critica) h += '<div class="ob-h">Leitura crítica</div>' + a.leitura_critica.map(c => '<div class="ob-crit"><b>' + esc(c.titulo) + '.</b> ' + esc(c.texto) + '</div>').join('');
    if (a.encaixe) h += '<div class="ob-h">Encaixe na carteira</div><ul class="ob-list">' + a.encaixe.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>';
    if (a.gatilhos) h += '<div class="ob-h">Gatilhos</div>' + a.gatilhos.map(g => '<div class="ob-row"><span>' + (g.tipo === 'preco_max' ? 'Preço ≤ ' + usd(g.valor) : esc(g.condicao || '')) + '<span class="s">' + esc(g.accao) + '</span></span><b style="color:' + (g.activo ? 'var(--success)' : 'var(--text-4)') + ';">' + (g.tipo === 'preco_max' ? (g.activo ? 'Activo' : 'Inactivo') : 'Vigiar') + '</b></div>').join('');
    h += '</div></div>' +
      '<div style="font-size:11px;color:var(--text-4);margin-top:14px;line-height:1.6;">Fonte: ' + esc(a.fonte || '—') + (a.documento ? ' · ' + esc(a.documento) : '') + (a.compilado_em ? ' · compilado em ' + esc(a.compilado_em) : '') + '<br><b>' + esc(a.aviso || '') + '</b></div>' +
      '</div></div>';
    return h;
  }).join('');
}

// ── Radar de investidores ──
let radarDados = null, radarVista = 'empresas', radarFiltro = 'todas';
const RD_POSTURA = {
  reforcar: ['Reforçar', 'rd-pos'], nova: ['Nova', 'rd-pos'], manter: ['Manter', 'rd-neu'], cautela: ['Cautela', 'rd-avi'],
  reduzir: ['Reduziu', 'rd-avi'], vendida: ['Vendida', 'rd-neg'], estudo: ['Em estudo', 'rd-cin'],
};
const RD_TOM = {positivo: ['Menção +', 'rd-pos'], risco: ['Menção: risco', 'rd-neg'], neutro: ['Menção', 'rd-cin']};
const RD_SINAL = {
  divergencia: ['Divergência', 'var(--warning)'], saida_tens: ['Saída', 'var(--danger)'], zona_compra: ['Zona de compra', 'var(--success)'],
  reforco_tens: ['Reforço', 'var(--success)'], cara_tens: ['Cara', 'var(--warning)'], risco_tens: ['Risco', 'var(--danger)'],
  consenso_tens: ['Consenso', 'var(--accent)'], candidata: ['Candidata', 'var(--text-3)'],
};
const RD_POSTURA_TEMA = {
  alerta: 'Alerta', contradicao: 'Mercado contraditório', oportunidade: 'Oportunidade', ceptico_do_alarmismo: 'Céptico do alarmismo',
  ignorar_o_incontrolavel: 'Ignorar o incontrolável', caso_a_caso: 'Caso a caso', justifica_se: 'Investimento justifica-se', optimizar: 'Optimizar',
  comprar: 'Comprar', arrendar: 'Arrendar', priorizar: 'Prioridade', paciencia: 'Paciência',
};
const rdPc = v => v == null ? '' : v.toLocaleString('pt-PT', {minimumFractionDigits: 1, maximumFractionDigits: 2}) + '%';
const rdPreco = (v, m) => v == null ? '—' : v.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (m === 'EUR' ? ' €' : ' $');
const rdPer = p => p ? p.replace(/^(\d{4})-T(\d)$/, '$2.º trim. $1') : '';

function carregarRadar() {
  radarDados = {};
  fetch('/api/investimentos/radar').then(r => r.json()).then(d => { radarDados = d; renderRadar(); })
    .catch(e => { radarDados = null; errorState('rdConteudo', e, carregarRadar, 'Não foi possível carregar o radar'); });
}
function rdVista(v) { radarVista = v; renderRadar(); }
function rdFiltro(f) { radarFiltro = f; renderRadar(); }
function rdAbrir(t) {
  if (radarDados && radarDados.empresas) return rdPainel(t);
  fetch('/api/investimentos/radar').then(r => r.json()).then(d => { radarDados = d; rdPainel(t); }).catch(() => {});
}

// Tom de uma leitura (posicao, saida, estudo ou mencao): pos | neu | avi | neg | cin
function rdTom(a) {
  if (!a) return 'cin';
  if (a.tipo === 'mencao') return {positivo: 'pos', risco: 'neg'}[a.tom] || 'cin';
  if (a.tipo === 'saida') return 'neg';
  if (a.tipo === 'estudo') return 'cin';
  return {reforcar: 'pos', nova: 'pos', manter: 'neu', cautela: 'avi', reduzir: 'avi'}[a.postura] || 'neu';
}
function rdRotulo(a) {
  if (a.tipo === 'mencao') return (RD_TOM[a.tom] || RD_TOM.neutro)[0];
  return (RD_POSTURA[a.postura] || [a.postura])[0];
}
const rdIniciais = n => n.split(' ').filter(Boolean).map(p => p[0]).slice(0, 2).join('').toUpperCase();
const RD_SINAL_TOM = {divergencia: 'avi', saida_tens: 'neg', zona_compra: 'pos', reforco_tens: 'pos', cara_tens: 'avi', risco_tens: 'neg', consenso_tens: 'neu', candidata: 'cin'};

function rdVjInfo(e) {
  const o = e.observacao, c = e.cotacao;
  if (!o || !o.valor_justo || !c) return '';
  const ratio = c.preco / o.valor_justo, pos = Math.max(0, Math.min(100, (ratio - 0.6) / 0.9 * 100));
  const desc = (1 - ratio) * 100;
  const cor = desc >= 30 ? 'var(--success)' : desc >= 0 ? 'var(--warning)' : 'var(--danger)';
  return '<span class="rdc-vj" title="Valor justo da ficha JF: ' + rdPreco(o.valor_justo, e.moeda) + '"><span class="bar"><i style="left:calc(' + pos.toFixed(1) + '% - 1px);"></i></span>' +
    '<span>VJ ' + rdPreco(o.valor_justo, e.moeda) + ' · <b style="color:' + cor + ';">' + Math.abs(desc).toFixed(0) + '% ' + (desc >= 0 ? 'abaixo' : 'acima') + '</b></span></span>';
}

function rdCartao(e, d) {
  const c = e.cotacao, sinal = d.sinais.find(s => s.ticker === e.ticker);
  let h = '<div class="rdc" onclick="rdAbrir(\'' + esc(e.ticker) + '\')">' +
    '<div class="rdc-h"><div><div class="rdc-tk">' + esc(e.ticker) + '</div><div class="rdc-nm">' + esc(e.nome) + '</div></div>' +
    '<div class="rdc-px"><b>' + rdPreco(c ? c.preco : null, e.moeda) + '</b>' +
    (c ? '<span style="color:' + (c.variacao_dia_pct >= 0 ? 'var(--success)' : 'var(--danger)') + ';">' + (c.variacao_dia_pct >= 0 ? '+' : '') + rdPc(c.variacao_dia_pct) + '</span>' : '') + '</div></div>';
  if (sinal) h += '<div class="rdc-sig ' + (RD_SINAL_TOM[sinal.tipo] || 'neu') + '"><i></i><span>' + esc(sinal.texto) + '</span></div>';
  const linhas = d.investidores.map(inv => {
    const a = e.por_investidor[inv.id] && e.por_investidor[inv.id].actual;
    if (!a) return '';
    const ultima = inv.cartas[inv.cartas.length - 1].periodo;
    return '<div class="rdc-inv"><span class="rdc-av ' + rdTom(a) + '">' + rdIniciais(inv.nome) + '</span>' +
      '<span><span class="n">' + esc(inv.nome.split(' ')[0]) + '</span> <span class="s">· ' + rdRotulo(a) + (a.periodo && a.periodo !== ultima ? ' (' + rdPer(a.periodo) + ')' : '') + '</span></span>' +
      '<span class="p">' + (a.tipo === 'posicao' && a.peso != null ? rdPc(a.peso) : '') + '</span></div>';
  }).join('');
  h += '<div class="rdc-invs">' + (linhas || '<span class="rdc-vazio">Nenhum investidor fala desta empresa.</span>') + '</div>';
  const vj = rdVjInfo(e);
  if (vj || e.tu) h += '<div class="rdc-f">' + (vj || '<span></span>') + (e.tu ? '<span class="rdc-tens">Tens ' + rdPc(e.tu.peso) + '</span>' : '') + '</div>';
  return h + '</div>';
}

function rdEmpresas(d) {
  const passa = e => {
    const acts = Object.values(e.por_investidor).map(v => v.actual).filter(Boolean);
    if (radarFiltro === 'tenho') return !!e.tu;
    if (radarFiltro === 'reforcar') return acts.some(a => a.postura === 'reforcar' || a.postura === 'nova');
    if (radarFiltro === 'alerta') return acts.some(a => rdTom(a) === 'neg' || rdTom(a) === 'avi' || a.valor_intrinseco === 'acima');
    return true;
  };
  const prio = t => { const s = d.sinais.find(x => x.ticker === t); return s ? s.prioridade : 9; };
  const lista = d.empresas.filter(passa).sort((a, b) => prio(a.ticker) - prio(b.ticker) || b.detentores - a.detentores || a.ticker.localeCompare(b.ticker));
  const chips = [['todas', 'Todas'], ['tenho', 'As que tenho'], ['reforcar', 'A reforçar'], ['alerta', 'Com alertas']];
  let h = '<div class="rd-chips">' + chips.map(c => '<button class="rd-chip' + (radarFiltro === c[0] ? ' on' : '') + '" onclick="rdFiltro(\'' + c[0] + '\')">' + c[1] + '</button>').join('') + '</div>';
  h += lista.length ? '<div class="rdc-grid">' + lista.map(e => rdCartao(e, d)).join('') + '</div>'
    : '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">Nenhuma empresa neste filtro.</div>';
  h += '<div class="rdc-leg"><span><i style="background:var(--success);"></i>Reforça ou nova</span><span><i style="background:var(--accent-ink);"></i>Mantém</span>' +
    '<span><i style="background:var(--warning);"></i>Cautela ou reduziu</span><span><i style="background:var(--danger);"></i>Vendeu ou alerta</span><span><i style="background:var(--text-4);"></i>Estudo ou menção</span></div>';
  return h;
}

function rdPainel(t) {
  const d = radarDados, e = d.empresas.find(x => x.ticker === t);
  if (!e) return;
  const c = e.cotacao, sinais = d.sinais.filter(s => s.ticker === t);
  let h = '<div class="rdd-h"><div><div class="rdc-tk" style="font-size:22px;">' + esc(e.ticker) + '</div><div class="rdc-nm" style="font-size:12.5px;">' + esc(e.nome) + (e.sector ? ' · ' + esc(e.sector) : '') + '</div></div>' +
    '<button class="rdd-x" onclick="rdFechar()" aria-label="Fechar">×</button></div><div class="rdd-b">';
  h += '<div class="rdd-kv"><div><div class="l">Cotação</div><div class="v">' + rdPreco(c ? c.preco : null, e.moeda) + '</div></div>' +
    '<div><div class="l">Valor justo JF</div><div class="v">' + (e.observacao && e.observacao.valor_justo ? rdPreco(e.observacao.valor_justo, e.moeda) : '—') + '</div></div>' +
    '<div><div class="l">Tu (XTB)</div><div class="v" style="color:' + (e.tu ? 'var(--accent-secondary)' : 'var(--text-4)') + ';">' + (e.tu ? rdPc(e.tu.peso) : 'Não tens') + '</div></div></div>';
  if (sinais.length) h += '<div class="rdd-sec"><h4>Sinais</h4>' + sinais.map(s => '<div class="rdc-sig ' + (RD_SINAL_TOM[s.tipo] || 'neu') + '" style="margin-bottom:6px;"><i></i><span>' + esc(s.texto) + '</span></div>').join('') + '</div>';
  if (e.tu) h += '<div class="rdd-sec"><h4>A tua posição</h4><div class="rd-txt">' + fmtEurVal(e.tu.valor_eur) + ' · ' + rdPc(e.tu.peso) + ' da carteira · ' + (e.tu.lucro_pct >= 0 ? '+' : '') + rdPc(e.tu.lucro_pct) + ' desde a compra</div></div>';
  if (e.observacao) h += '<div class="rdd-sec"><h4>Ficha de observação</h4><div class="rd-txt">' + esc(e.observacao.veredicto) + '</div>' +
    '<div style="margin-top:6px;"><span style="color:var(--accent-ink);cursor:pointer;font-size:12.5px;font-weight:600;" onclick="rdFechar();irParaFichas()">Abrir ficha completa</span></div></div>';
  h += plChecklist(e);
  const invs = d.investidores.filter(i => e.por_investidor[i.id]);
  h += '<div class="rdd-sec"><h4>O que dizem os investidores</h4>' + (invs.length ? invs.map(inv => {
    const v = e.por_investidor[inv.id];
    return '<div class="rdd-inv" style="margin-bottom:10px;"><div class="rdd-inv-h"><span class="rdc-av ' + rdTom(v.actual) + '">' + rdIniciais(inv.nome) + '</span>' + esc(inv.nome) + '</div>' +
      v.historico.slice().reverse().map(x => '<div class="rdd-ev"><div class="per">' + rdPer(x.periodo) + '<b class="rd-pill rd-' + {pos: 'pos', neu: 'neu', avi: 'avi', neg: 'neg', cin: 'cin'}[rdTom(x)] + '">' + rdRotulo(x) + '</b>' +
        (x.tipo === 'posicao' && x.peso != null ? '<b style="color:var(--text-2);font-variant-numeric:tabular-nums;">' + rdPc(x.peso) + '</b>' : '') + '</div><div>' + esc(x.nota || '') + '</div></div>').join('') + '</div>';
  }).join('') : '<div class="rdc-vazio">Nenhum investidor fala desta empresa.</div>') + '</div>';
  h += '</div>';
  const [painel, ov] = rdGarantirPainel();
  // fora de contentores com transform, senao o position:fixed fica preso a eles
  if (painel.parentElement !== document.body) { document.body.appendChild(ov); document.body.appendChild(painel); }
  painel.innerHTML = h;
  painel.classList.add('on');
  ov.classList.add('on');
}
function rdGarantirPainel() {
  let painel = document.getElementById('rdPainel'), ov = document.getElementById('rdOverlay');
  if (!painel) {
    ov = document.createElement('div'); ov.className = 'rdd-ov'; ov.id = 'rdOverlay'; ov.onclick = rdFechar;
    painel = document.createElement('aside'); painel.className = 'rdd'; painel.id = 'rdPainel'; painel.setAttribute('aria-label', 'Detalhe da empresa');
  }
  return [painel, ov];
}
// Fichas vivem na Pesquisa; noutras paginas o link leva para la.
function irParaFichas() {
  if (document.getElementById('tabFichas')) { pesqTab('fichas'); return; }
  location.href = '/pesquisa?tab=fichas';
}
function rdFechar() {
  const p = document.getElementById('rdPainel'), o = document.getElementById('rdOverlay');
  if (p) p.classList.remove('on');
  if (o) o.classList.remove('on');
}
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') rdFechar(); });

let radarInv = null, radarTemaFiltro = 'todos';
const RD_TOM_TEMA = {alerta: 'neg', oportunidade: 'pos', justifica_se: 'pos', contradicao: 'avi', ceptico_do_alarmismo: 'neu', caso_a_caso: 'neu', optimizar: 'neu', ignorar_o_incontrolavel: 'cin', comprar: 'neu', arrendar: 'neu', priorizar: 'avi', paciencia: 'pos'};
const RD_COR = {pos: 'var(--success)', neu: 'var(--accent-ink)', avi: 'var(--warning)', neg: 'var(--danger)', cin: 'var(--text-4)'};

function rdInvestidores(d) {
  if (!radarInv || !d.investidores.find(i => i.id === radarInv)) radarInv = d.investidores[0] && d.investidores[0].id;
  let h = '<div class="rdi-sel">' + d.investidores.map(inv => {
    const u = inv.cartas[inv.cartas.length - 1];
    const n = (u.posicoes || []).length;
    return '<button class="rdi-op' + (inv.id === radarInv ? ' on' : '') + '" onclick="rdInv(\'' + inv.id + '\')"><span class="rdi-av">' + rdIniciais(inv.nome) + '</span>' +
      '<span><div class="n">' + esc(inv.nome) + '</div><div class="m">' + inv.cartas.length + (inv.cartas.length === 1 ? ' carta' : ' cartas') + ' · ' + (n ? n + ' posições' : 'carteira por categorias') + ' · ' + rdPer(u.periodo) + '</div></span></button>';
  }).join('') + '</div>';
  const inv = d.investidores.find(i => i.id === radarInv);
  return inv ? h + rdInvestidor(inv) : h;
}

function rdInvestidor(inv) {
  const sel = radarDados._carta && radarDados._carta[inv.id];
  const c = inv.cartas.find(x => x.periodo === sel) || inv.cartas[inv.cartas.length - 1];
  let h = '<div class="rdi"><div class="rdi-hd"><div><div class="rdi-tt">' + esc(inv.nome) + '</div><div class="rdi-sub">' + esc(inv.fonte) + '</div></div>' +
    '<div class="rd-chips" style="margin:0;">' + inv.cartas.map(x => '<button class="rd-chip' + (x.periodo === c.periodo ? ' on' : '') + '" onclick="rdCarta(\'' + inv.id + '\',\'' + x.periodo + '\')">' + rdPer(x.periodo) + '</button>').join('') + '</div></div>' +
    '<div class="rdi-estilo">' + esc(inv.estilo) + '</div>' +
    '<div class="rdi-lead"><b>' + esc(c.titulo || rdPer(c.periodo)) + '</b><p>' + esc(c.resumo || '') + '</p></div>';

  const dp = c.desempenho;
  if (dp) {
    const k = (l, v, cor) => '<div><div class="l">' + l + '</div><div class="v"' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</div></div>';
    const tiles = [
      dp.valor_usd != null && k('Carteira', rdPreco(dp.valor_usd, 'USD')),
      dp.ganho_pct != null && k('Ganho total', '+' + rdPc(dp.ganho_pct), 'var(--success)'),
      dp.tir_pct != null && k('TIR', rdPc(dp.tir_pct)),
      dp.anualizado_pct != null && k('Anualizado', rdPc(dp.anualizado_pct), 'var(--success)'),
      dp.sp500_anualizado_pct != null && k('S&P 500 anualizado', rdPc(dp.sp500_anualizado_pct)),
      dp.carteira_pct != null && k('Carteira no ano', rdPc(dp.carteira_pct), dp.carteira_pct >= 0 ? 'var(--success)' : 'var(--danger)'),
      dp.sp500_pct != null && k('S&P 500 no ano', rdPc(dp.sp500_pct)),
    ].filter(Boolean);
    if (tiles.length) h += '<div class="rdd-kv" style="margin-top:16px;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));">' + tiles.join('') + '</div>';
    if (dp.nota) h += '<div style="font-size:11px;color:var(--text-4);margin-top:6px;">' + esc(dp.nota) + '</div>';
  }

  let esq = '', dir = '';
  if (c.posicoes && c.posicoes.length) {
    const max = Math.max(...c.posicoes.map(p => Math.max(p.peso || 0, p.peso_anterior || 0)), 1);
    const temPeso = c.posicoes.some(p => p.peso != null);
    esq += '<div class="rdi-blk"><div class="rdi-h">Carteira' + (c.posicoes.some(p => p.peso_anterior != null) ? ' <span>· traço = carta anterior</span>' : '') + (temPeso ? '' : ' <span>· pesos não divulgados</span>') + '</div>' +
      c.posicoes.map(p => {
        const tom = rdTom({tipo: 'posicao', postura: p.postura});
        return '<div class="rdi-pos" title="' + esc(rdRotulo({tipo: 'posicao', postura: p.postura}) + ': ' + (p.nota || '')) + '" onclick="rdAbrir(\'' + esc(p.ticker) + '\')">' +
          '<span class="tk"><i style="background:' + RD_COR[tom] + ';"></i>' + esc(p.ticker) + '</span>' +
          '<span class="t">' + (p.peso != null ? '<i style="width:' + (p.peso / max * 100).toFixed(1) + '%;"></i>' : '') + (p.peso_anterior != null ? '<b style="left:' + (p.peso_anterior / max * 100).toFixed(1) + '%;"></b>' : '') + '</span>' +
          '<span class="v">' + (p.peso != null ? rdPc(p.peso) : rdRotulo({tipo: 'posicao', postura: p.postura})) + '</span></div>';
      }).join('') + (c.liquidez_pct ? '<div style="font-size:11px;color:var(--text-4);margin-top:4px;">Liquidez ' + rdPc(c.liquidez_pct) + '</div>' : '') + '</div>';
  }
  if (c.categorias) {
    const max = Math.max(...c.categorias.map(x => Math.max(x.peso, x.alocado_trimestre)), 1);
    esq += '<div class="rdi-blk"><div class="rdi-h">Carteira por categoria <span>· a carta não identifica as empresas</span></div>' +
      c.categorias.map(x => '<div class="rdi-pos" style="grid-template-columns:170px 1fr 54px;cursor:default;"><span style="font-weight:600;">' + esc(x.categoria) + '<div style="font-size:10.5px;font-weight:400;color:var(--text-4);">' + x.empresas + (x.empresas === 1 ? ' empresa' : ' empresas') + ' · ' + x.alocado_trimestre + '% do capital novo</div></span>' +
        '<span class="t"><i style="width:' + (x.peso / max * 100).toFixed(1) + '%;"></i></span><span class="v">' + x.peso + '%</span></div>').join('') + '</div>';
  }
  const evs = [];
  (c.operacoes || []).forEach(o => evs.push('<div class="rdi-ev"><span class="ic ' + (o.tipo === 'compra' ? 'c">+' : 'v">−') + '</span><span><b>' + esc(o.ticker) + '</b> · ' + (o.tipo === 'compra' ? 'compra' : 'venda') + (o.quantidade ? ' de ' + o.quantidade + ' a ' + rdPreco(o.preco, o.moeda) : '') +
    '<div class="q">' + esc(o.data.split('-').reverse().join('/')) + (o.nota ? ' · ' + esc(o.nota) : '') + '</div></span></div>'));
  (c.saidas || []).forEach(s => evs.push('<div class="rdi-ev"><span class="ic v">×</span><span><b>' + esc(s.ticker) + '</b> · saiu da carteira<div class="q">' + esc(s.nota) + '</div></span></div>'));
  if (evs.length) dir += '<div class="rdi-blk"><div class="rdi-h">O que mudou</div>' + evs.join('') + '</div>';
  if (c.estudo && c.estudo.length) dir += '<div class="rdi-blk"><div class="rdi-h">Em estudo</div>' + c.estudo.map(s => '<div class="rdi-ev"><span class="ic e">?</span><span><b>' + esc(s.ticker) + '</b><div class="q">' + esc(s.nota) + '</div></span></div>').join('') + '</div>';
  if (c.planos && c.planos.length) dir += '<div class="rdi-blk"><div class="rdi-h">Próximos passos</div>' + c.planos.map(p => '<div class="rdi-ev"><span class="ic p">→</span><span>' + esc(p) + '</span></div>').join('') + '</div>';
  if (c.carteira_descrita && c.carteira_descrita.length) dir += '<div class="rdi-blk"><div class="rdi-h">Restante carteira <span>· descrita sem nomes</span></div>' + c.carteira_descrita.map(x => '<div class="rdi-ev"><span class="ic e">·</span><span>' + esc(x) + '</span></div>').join('') + '</div>';
  if (esq || dir) h += '<div class="rdi-cols"><div>' + (esq || dir) + '</div><div>' + (esq ? dir : '') + '</div></div>';

  if (c.mencoes && c.mencoes.length) h += '<div class="rdi-blk"><div class="rdi-h">Empresas mencionadas</div><div class="rdi-men">' + c.mencoes.map(m => {
    const tom = rdTom({tipo: 'mencao', tom: m.tom});
    return '<div onclick="rdAbrir(\'' + esc(m.ticker) + '\')"><b><i style="background:' + RD_COR[tom] + ';"></i>' + esc(m.ticker) + ' <span style="font-weight:500;color:var(--text-4);font-size:11px;">' + (RD_TOM[m.tom] || RD_TOM.neutro)[0] + '</span></b>' + esc(m.nota) + '</div>';
  }).join('') + '</div></div>';
  if (c.seccoes && c.seccoes.length) h += rdSeccoes(c);
  if (c.citacoes && c.citacoes.length) h += '<div class="rdi-blk"><div class="rdi-h">Citações</div><div class="rdi-cit">' + c.citacoes.map(q => '<div>' + esc(q) + '</div>').join('') + '</div></div>';
  h += '<div class="rdi-ft">' + esc(c.documento || '') + (c.compilado_em ? ' · compilado em ' + esc(c.compilado_em) : '') + '<br>' + esc(c.aviso || '') + '</div></div>';
  return h;
}
// Carta completa, capitulo a capitulo (campo seccoes da ficha).
function rdSeccoes(c) {
  const n = c.seccoes.reduce((t, s) => t + s.pontos.length, 0);
  return '<div class="rdi-blk"><div class="rdi-h" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">' +
    '<div>Carta completa <span>· ' + c.seccoes.length + ' capítulos · ' + n + ' pontos</span></div>' +
    '<button class="rd-chip" style="margin:0;" onclick="rdCaps(this)">Abrir todos</button></div>' +
    c.seccoes.map((s, i) => {
      const t = s.tabela;
      return '<details class="rdi-cap"><summary><span class="i">' + (i + 1) + '</span>' + esc(s.titulo) + '<span class="n">' + s.pontos.length + '</span></summary>' +
        '<ul>' + s.pontos.map(p => '<li>' + esc(p) + '</li>').join('') + '</ul>' +
        (t ? '<div class="rdi-tab">' + (t.titulo ? '<div class="tt">' + esc(t.titulo) + '</div>' : '') + '<table><thead><tr>' + t.colunas.map(x => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' +
          t.linhas.map(l => '<tr>' + l.map(x => '<td>' + esc(x) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>' : '') + '</details>';
    }).join('') + '</div>';
}
function rdCaps(b) {
  const caps = b.closest('.rdi-blk').querySelectorAll('details.rdi-cap'), abrir = [...caps].some(d => !d.open);
  caps.forEach(d => { d.open = abrir; });
  b.textContent = abrir ? 'Fechar todos' : 'Abrir todos';
}
function rdInv(id) { radarInv = id; renderRadar(); }
function rdCarta(inv, per) { radarDados._carta = Object.assign({}, radarDados._carta, {[inv]: per}); renderRadar(); }

function rdTemas(d) {
  const lab = {consenso: ['Consenso', 'pos'], divergencia: ['Divergência', 'avi'], uma_voz: ['Uma voz', 'cin']};
  const chips = [['todos', 'Todos'], ['divergencia', 'Divergência'], ['consenso', 'Consenso'], ['uma_voz', 'Uma voz']];
  const lista = d.temas.filter(t => radarTemaFiltro === 'todos' || t.leitura === radarTemaFiltro);
  let h = '<div class="rd-chips">' + chips.map(c => '<button class="rd-chip' + (radarTemaFiltro === c[0] ? ' on' : '') + '" onclick="rdTemaFiltro(\'' + c[0] + '\')">' + c[1] + ' <span style="opacity:.6;">' + (c[0] === 'todos' ? d.temas.length : d.temas.filter(t => t.leitura === c[0]).length) + '</span></button>').join('') + '</div>';
  h += '<div class="rdt-grid">' + lista.map(t => {
    const l = lab[t.leitura];
    return '<div class="rdt"><div class="rdt-h"><b>' + esc(t.titulo) + '</b><span class="rd-pill rd-' + l[1] + '">' + l[0] + '</span></div>' +
      t.vozes.map(v => {
        const tom = RD_TOM_TEMA[v.postura] || 'neu';
        return '<div class="rdt-voz"><span class="rdc-av ' + tom + '">' + rdIniciais(v.nome) + '</span><div><div class="q"><b>' + esc(v.nome.split(' ')[0]) + '</b> · <span style="color:' + RD_COR[tom] + ';font-weight:600;">' + esc(RD_POSTURA_TEMA[v.postura] || v.postura) + '</span> · ' + rdPer(v.periodo) + '</div>' + esc(v.resumo) + '</div></div>';
      }).join('') + '</div>';
  }).join('') + '</div>';
  return h;
}
function rdTemaFiltro(f) { radarTemaFiltro = f; renderRadar(); }

function renderRadar() {
  const d = radarDados;
  if (!d || !d.empresas) return;
  const vs = [['empresas', 'Empresas'], ['investidores', 'Investidores'], ['temas', 'Temas de mercado']];
  let h = '<div class="rdc-top"><div class="rd-seg">' + vs.map(v => '<button class="' + (radarVista === v[0] ? 'on' : '') + '" onclick="rdVista(\'' + v[0] + '\')">' + v[1] + '</button>').join('') + '</div>' +
    '<div class="rdc-resumo">' + d.investidores.length + ' investidores · ' + d.empresas.length + ' empresas · ' + d.sinais.length + ' sinais</div></div>';
  h += radarVista === 'empresas' ? rdEmpresas(d) : radarVista === 'investidores' ? rdInvestidores(d) : rdTemas(d);
  h += '<div style="font-size:11px;color:var(--text-4);margin:16px 2px 8px;line-height:1.6;"><b>Resumos de cartas públicas de terceiros. Não constituem aconselhamento financeiro.</b></div>';
  document.getElementById('rdConteudo').innerHTML = h;
}

// ── Análise por horizonte ──
let analiseCarregada = false;
// ── Plano de investimento ──
let anDados = null, anPedido = null, planoCarregado = false;
function obterAnalise() {
  if (anDados) return Promise.resolve(anDados);
  return anPedido ??= fetch('/api/investimentos/analise').then(r => r.json()).then(d => (anDados = d)).finally(() => { anPedido = null; });
}
function carregarPlano() {
  planoCarregado = true;
  obterAnalise().then(renderPlano).catch(e => { planoCarregado = false; errorState('plConteudo', e, carregarPlano, 'Não foi possível carregar o plano'); });
}
const PL_EST = {ok: ['Cumpre', 'rd-pos'], aviso: ['Perto do limite', 'rd-avi'], viola: ['Não cumpre', 'rd-neg']};
function plVerificacoes(v, so) {
  const l = so ? v.filter(x => x.estado !== 'ok') : v;
  return l.map(x => '<div class="pl-ver"><span class="rd-pill ' + PL_EST[x.estado][1] + '">' + PL_EST[x.estado][0] + '</span><span><b>' + esc(x.regra) + '</b>' +
    (x.nota ? '<div class="q">' + esc(x.nota) + '</div>' : '') + '</span><span class="vv"><b>' + esc(x.valor) + '</b><div class="q">' + esc(x.limite) + '</div></span></div>').join('');
}
function renderPlano(d) {
  const el = document.getElementById('plConteudo');
  const P = d.plano;
  if (!P) { el.innerHTML = '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">Ainda não há plano definido.</div>'; return; }
  const p = P.plano, pr = P.projeccao, o = p.objectivo, al = p.alocacao, e = v => fmtEurVal(v);
  const lista = arr => '<ul class="pl-list">' + arr.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>';
  let h = '<div class="pl-hero"><div><div class="pl-k">Objectivo</div><div class="pl-tt">' + esc(o.descricao) + '</div>' +
    '<div class="pl-sub">Versão ' + p.versao + ' · aprovado em ' + esc(p.aprovado_em.split('-').reverse().join('/')) + ' · próxima revisão ' + esc(p.proxima_revisao.split('-').reverse().join('/')) + '</div></div>' +
    '<div class="pl-princ">' + esc(p.principio) + '</div></div>';

  h += '<div class="card pl-card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;"><div><div class="card-title">Projecção do objectivo</div><div style="font-size:12px;color:var(--text-3);margin-top:4px;">Com as regras actuais cobres ' + e(pr.cenarios[0].cobre_mensal) + ' de ' + e(pr.alvo_mensal) + '/mês aos ' + o.idade_alvo + ' anos.</div></div><a href="/objetivos" class="btn btn-secondary btn-sm">Ver no Objectivo</a></div>';

  h += '<div class="card pl-card"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;"><div class="card-title">Cumprimento hoje</div>' +
    '<div style="font-size:12px;"><span style="color:var(--danger);font-weight:600;">' + P.resumo.viola + ' não cumpre</span> · <span style="color:var(--warning);font-weight:600;">' + P.resumo.aviso + ' perto do limite</span> · <span style="color:var(--success);font-weight:600;">' + P.resumo.ok + ' cumpre</span></div></div>' +
    '<div style="margin-top:10px;">' + plVerificacoes(P.verificacoes) + '</div>' +
    '<div style="font-size:11.5px;color:var(--text-3);margin-top:10px;">' + esc(al.transicao) + '</div></div>';

  h += '<div class="pl-grid">' +
    '<div class="card pl-card"><div class="card-title">Alocação e risco</div><div class="pl-tags">' +
      (al.nucleo_max_pct != null ? '<span>Núcleo ≤ ' + al.nucleo_max_pct + '%</span><span>Acções ~' + al.satelite_alvo_pct + '% · máx. ' + al.max_empresas + ' empresas</span>' : '<span>Núcleo ≥ ' + al.nucleo_min_pct + '%</span><span>Satélite ≤ ' + al.satelite_max_pct + '%</span>') + '<span>Empresa ≤ ' + al.max_por_empresa_pct + '%' + (al.empresa_por_transparencia ? ' por transparência' : '') + '</span><span>Tema ≤ ' + al.max_por_tema_pct + '%</span><span>Tecnologia ≤ ' + al.tecnologia_max_pct + '%</span><span>Queda tolerada ' + p.perfil.queda_maxima_tolerada_pct + '%</span></div>' +
      '<div class="pl-txt"><b>Núcleo.</b> ' + esc(al.nucleo) + '</div><div class="pl-txt"><b>Satélite.</b> ' + esc(al.satelite) + '</div><div class="pl-txt">' + esc(p.perfil.descricao) + '</div></div>' +
    '<div class="card pl-card"><div class="card-title">Aportes</div><div class="pl-tags"><span>' + e(p.aportes.mensal) + '/mês</span><span>mín. ' + e(p.aportes.anual_minimo) + '/ano</span></div>' +
      '<div class="pl-txt">' + esc(p.aportes.regra) + '</div><div class="pl-txt"><b>Destino.</b> ' + esc(p.aportes.destino) + '</div>' +
      '<div class="pl-txt"><b>Meses sem rendimento suficiente.</b> ' + (p.aportes.fonte_defice === 'a confirmar' ? '<span style="color:var(--warning);">Fonte a confirmar.</span>' : esc(p.aportes.fonte_defice)) + '</div></div>' +
    '<div class="card pl-card"><div class="card-title">Antes de comprar</div>' + lista(p.entrada) + '</div>' +
    '<div class="card pl-card"><div class="card-title">Quando vender</div>' + lista(p.saida) + '<div class="card-title" style="margin-top:14px;">Comportamento</div>' + lista(p.comportamento) + '</div>' +
    '<div class="card pl-card"><div class="card-title">Reserva para oportunidades</div><div class="pl-tags"><span>' + e(p.reserva.montante_inicial) + '</span><span>máx. ' + p.reserva.max_por_oportunidade_pct + '% por oportunidade = ' + e(p.reserva.montante_inicial * p.reserva.max_por_oportunidade_pct / 100) + '</span></div>' +
      '<div class="pl-txt">' + esc(p.reserva.descricao) + '</div><div class="pl-txt"><b>Bolsa.</b> ' + esc(p.reserva.bolsa) + '</div><div class="pl-txt"><b>Imobiliário.</b> ' + esc(p.reserva.imobiliario) + '</div><div class="pl-txt">' + esc(p.reserva.regra) + '</div></div>' +
    '<div class="card pl-card"><div class="card-title">Crédito e revisão</div><div class="pl-tags"><span>' + e(p.credito.total) + '</span><span>' + String(p.credito.taxa_pct).replace('.', ',') + '% fixa até ' + esc(p.credito.taxa_fixa_ate.split('-').reverse().join('/')) + '</span></div>' +
      '<div class="pl-txt">' + esc(p.revisao) + '</div></div>' +
  '</div>';
  h += '<div style="font-size:11px;color:var(--text-4);margin:8px 4px 10px;line-height:1.6;">Plano em docs/plano_investimento.json, carregado com scripts/plano.py. Projecções com retorno constante; os mercados não o são. Não constitui aconselhamento financeiro.</div>';
  el.innerHTML = h;
}
// Projeccao unica do objectivo (pagina Objectivo).
function plProjeccao(d) {
  const P = d.plano;
  if (!P) return '';
  const p = P.plano, pr = P.projeccao, o = p.objectivo, e = v => fmtEurVal(v);
  let h = '';
  const c14 = pr.cenarios[0], cm = pr.cenarios[1], pct = Math.min(100, c14.cobre_mensal / pr.alvo_mensal * 100);
  h += '<div class="card pl-card"><div class="card-title">Projecção do objectivo · onde levam as regras actuais</div>' +
    '<div style="font-size:11.5px;color:var(--text-4);margin:2px 0 14px;">Capital de hoje (' + e(pr.capital_hoje) + ') + ' + e(p.aportes.anual_minimo) + '/ano durante ' + pr.anos + ' anos. Valores mensais a preços de hoje; retirada de ' + (o.taxa_retirada * 100) + '%/ano.</div>' +
    '<div class="pl-meter"><div class="bar"><i style="width:' + pct.toFixed(1) + '%;"></i></div><div class="lb"><span>Cobre <b>' + e(c14.cobre_mensal) + '/mês</b> a ' + c14.retorno + '%</span><span>alvo ' + e(pr.alvo_mensal) + '/mês</span></div></div>' +
    '<div class="rdd-kv" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-top:14px;">' +
      '<div><div class="l">Capital alvo em ' + o.ano_alvo + '</div><div class="v">' + e(pr.alvo_capital_nominal) + '</div><div class="q">' + e(pr.alvo_capital_real) + ' a preços de hoje</div></div>' +
      '<div><div class="l">Capital a ' + c14.retorno + '%</div><div class="v">' + e(c14.capital) + '</div><div class="q">cobre ' + e(c14.cobre_mensal) + '/mês</div></div>' +
      '<div><div class="l">Capital a ' + cm.retorno + '% (carteira modelo)</div><div class="v">' + e(cm.capital) + '</div><div class="q">cobre ' + e(cm.cobre_mensal) + '/mês</div></div>' +
    '</div>' +
    '<div class="pl-gap"><b>Para fechar o défice</b> (uma das alavancas, ou uma combinação):<ul class="pl-list">' +
      '<li>Aportar <b>' + e(pr.aporte_mensal_necessario) + '/mês</b> em vez de ' + e(p.aportes.mensal) + ', mantendo ' + c14.retorno + '%.</li>' +
      '<li>Ou obter <b>' + String(pr.retorno_necessario).replace('.', ',') + '%/ano</b> com ' + e(p.aportes.mensal) + '/mês.</li>' +
      (pr.cobre_com_reserva ? '<li>Com a reserva de oportunidades investida já a ' + c14.retorno + '%, a cobertura sobe para ' + e(pr.cobre_com_reserva) + '/mês (capital emprestado a ' + String(p.credito.taxa_pct).replace('.', ',') + '%).</li>' : '') +
      '<li>Rendimento de outras fontes (imobiliário, Somnium) entra como aporte extra ou reduz a despesa a cobrir.</li>' +
    '</ul></div></div>';

  return h;
}
function plResumoAnalise(d) {
  const P = d.plano;
  if (!P) return '';
  const cor = P.resumo.viola ? 'var(--danger)' : P.resumo.aviso ? 'var(--warning)' : 'var(--success)';
  return '<div class="card" style="padding:16px 18px;margin-bottom:14px;border-left:3px solid ' + cor + ';"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;">' +
    '<div class="card-title">Cumprimento do plano de investimento</div><span style="font-size:12.5px;color:var(--accent-ink);font-weight:600;cursor:pointer;" onclick="invTab(\'plano\')">Ver plano</span></div>' +
    (P.resumo.viola + P.resumo.aviso ? '<div style="margin-top:8px;">' + plVerificacoes(P.verificacoes, true) + '</div>' : '<div style="font-size:12.5px;color:var(--success);margin-top:6px;">Todas as regras cumpridas.</div>') + '</div>';
}

// Lista de verificacao do plano para uma empresa do Radar (painel lateral).
function plChecklist(e) {
  const pl = radarDados && radarDados.plano;
  if (!pl) return '';
  const al = pl.alocacao, o = e.observacao, c = e.cotacao;
  const temas = Object.values(al.temas || {}).filter(t => (e.xtb || []).some(x => t.ativos.includes(x)));
  const item = (est, txt) => '<div class="pl-ck"><span class="ic ' + est + '">' + ({ok: '✓', viola: '✕', aviso: '!', manual: '○'}[est]) + '</span><span>' + txt + '</span></div>';
  let h = '';
  if (!o || !o.valor_justo) h += item('viola', 'Sem ficha de análise com valor justo: não se compra.');
  else {
    const desc = c ? (1 - c.preco / o.valor_justo) * 100 : null;
    h += item('ok', 'Tem ficha com valor justo (' + rdPreco(o.valor_justo, e.moeda) + ').');
    if (e.tu) h += item(desc != null && desc > 0 ? 'ok' : 'viola', 'Reforço: preço abaixo do valor justo' + (desc != null ? ' (' + (desc >= 0 ? desc.toFixed(0) + '% abaixo' : Math.abs(desc).toFixed(0) + '% acima') + ')' : '') + '.');
    else h += item(desc != null && desc >= 30 ? 'ok' : 'viola', 'Posição nova: zona de compra, pelo menos 30% abaixo do valor justo' + (desc != null ? ' (está ' + (desc >= 0 ? desc.toFixed(0) + '% abaixo' : Math.abs(desc).toFixed(0) + '% acima') + ')' : '') + '.');
  }
  if (e.tu) h += item(e.tu.peso >= al.max_por_empresa_pct ? 'viola' : e.tu.peso >= al.max_por_empresa_pct * 0.9 ? 'aviso' : 'ok', 'Peso actual ' + rdPc(e.tu.peso) + ' de máx. ' + al.max_por_empresa_pct + '% por empresa.');
  if (temas.length) h += item('aviso', 'Conta para o tema ' + temas.map(t => t.nome).join(', ') + ' (máx. ' + al.max_por_tema_pct + '%); ver o cumprimento no Plano.');
  h += item('manual', 'O Radar informa, não decide: a razão da compra tem de ser tua, escrita numa frase.');
  h += item('manual', 'Esperar 72 horas entre a decisão e a ordem.');
  return '<div class="rdd-sec"><h4>Antes de comprar (plano)</h4>' + h + '</div>';
}

function carregarAnalise() {
  analiseCarregada = true;
  obterAnalise().then(renderRealocacao)
    .catch(e => { analiseCarregada = false; errorState('anConteudo', e, carregarAnalise, 'Não foi possível carregar a análise'); });
}
// Realocacao da carteira dentro das regras do plano.
function anRealocacao(d) {
  const R = d.realocacao;
  if (!R) return '';
  const e = v => fmtEurVal(v), pc = v => String(v).replace('.', ',') + '%';
  const px = (v, m) => v.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (m === 'EUR' ? ' €' : ' $');
  const passo = (n, titulo, corpo) => '<div class="rl-passo"><div class="rl-n">' + n + '</div><div><div class="rl-t">' + titulo + '</div>' + corpo + '</div></div>';
  let h = '<div class="card" style="padding:18px 20px;margin-bottom:14px;"><div class="card-title" style="margin-bottom:4px;">Como realocar a carteira</div>' +
    '<div style="font-size:11.5px;color:var(--text-4);margin-bottom:14px;">Dentro das regras do plano: os limites corrigem-se com dinheiro novo no núcleo, sem vender; o satélite só recebe quando uma ficha cumpre as regras de entrada.</div>';

  h += '<div class="rl-estado">' + R.estado.map(x => {
    const ok = x.actual <= x.limite, w = Math.min(100, x.actual / Math.max(x.limite * 1.4, x.actual) * 100), lim = x.limite / Math.max(x.limite * 1.4, x.actual) * 100;
    return '<div class="rl-lim"><div class="rl-lim-h"><span>' + esc(x.nome) + '</span><b style="color:' + (ok ? 'var(--success)' : 'var(--danger)') + ';">' + pc(x.actual) + '</b></div>' +
      '<div class="rl-bar"><i style="width:' + w.toFixed(1) + '%;background:' + (ok ? 'var(--success)' : 'var(--danger)') + ';"></i><b style="left:' + lim.toFixed(1) + '%;"></b></div>' +
      '<div class="rl-lim-f">máx. ' + x.limite + '%' + (x.excesso_eur > 0 ? ' · ' + e(x.excesso_eur) + ' acima do limite' : '') + '</div></div>';
  }).join('') + '</div>';

  const P = R.proposta, F = R.fases;
  if (F) {
    const pa = R.proximo_aporte;
    h += passo(1, F.fase === 1 ? 'Fase 1: aportes 100% em acções individuais' : 'Fase 2: ' + F.divisao.nucleo + '% S&P 500 · ' + F.divisao.individuais + '% acções individuais',
      '<div class="rl-txt">' + (F.fase === 1 ? 'O núcleo está em <b>' + pc(F.nucleo_pct) + '</b> (máx. ' + F.nucleo_max + '%). Faltam <b>' + e(F.necessario_fase1) + '</b> em acções individuais para descer a ' + F.nucleo_max + '%: cerca de <b>' + F.meses_fase1 + (F.meses_fase1 === 1 ? ' mês' : ' meses') + '</b> de aportes de ' + e(F.aporte_mes) + '. ' : '') +
      (F.tech_acima ? 'Com a tecnologia acima do limite, só entram empresas fora da tecnologia. ' : '') + '</div>' +
      '<div class="rl-txt"><b>Próximo aporte (' + e(pa.valor) + '):</b> ' + (pa.liquidez ? esc(pa.nota) : 'elegíveis ' + pa.destino.map(esc).join(', ') + '.') + '</div>');
  } else if (P && P.necessario > 0) {
    h += passo(1, 'Próximos aportes: só núcleo, ' + P.composicao.map(c => c.pct + '% ' + esc(c.nome) + ' (' + esc(c.ticker.replace(/\.(DE|NL)$/, '')) + ')').join(' + '),
      '<div class="rl-txt">São precisos <b>' + e(P.necessario) + '</b> de dinheiro novo para cumprir os limites: <b>' + P.meses + (P.meses === 1 ? ' mês' : ' meses') + '</b> de aportes de ' + e(R.mensal) + '. ' +
      'Depois: tecnologia ' + pc(P.depois.tecnologia) + ', ' + P.depois.temas.map(t => esc(t.nome) + ' ' + pc(t.pct)).join(', ') + ', satélite ' + pc(P.depois.satelite) + '.</div>' +
      '<div class="rl-tab">' + R.destinos.map(x => '<div><span><b>' + esc(x.ticker.replace(/\.(DE|NL)$/, '')) + '</b> ' + esc(x.nome) + ' <span class="q">· ~' + x.tech_pct + '% tecnologia</span></span><span>' +
        (x.necessario == null ? 'não corrige' : e(x.necessario) + ' · ' + x.meses + (x.meses === 1 ? ' mês' : ' meses')) + '</span></div>').join('') + '</div>' +
      '<div class="rl-txt q">A proposta junta diversificação global (MSCI World) com menos peso de tecnologia americana (World ex USA). Só Europa corrige igual, mas concentra numa região; o S&P 500 é o mais lento, por ter mais tecnologia.</div>' +
      (R.caixa_xtb.usar > 0 ? '<div class="rdc-sig avi" style="margin-top:10px;"><i></i><span>Atalho: há ' + e(R.caixa_xtb.disponivel) + ' parados na XTB, reserva de oportunidade para bolsa. Investir já ' + e(R.caixa_xtb.usar) + ' no núcleo corrige os limites hoje, sem tocar no fundo de emergência.</span></div>' : ''));
  } else {
    h += passo(1, 'Aportes: núcleo, sem correcções pendentes', '<div class="rl-txt">Os limites estão cumpridos. Os ' + e(R.mensal) + '/mês vão para o núcleo, excepto quando uma ficha cumprir as regras de entrada.</div>');
  }

  const S = R.satelite || [];
  h += passo(2, 'Satélite: a que preço cada ficha pode entrar',
    '<div class="rl-tab">' + S.map(f => '<div' + (f.cumpre && !f.bloqueio ? ' class="ok"' : '') + ' onclick="rdAbrir(\'' + esc(f.ticker) + '\')" style="cursor:pointer;"><span><b>' + esc(f.ticker) + '</b> ' + esc(f.nome) + (f.tens ? ' <span class="rd-pill rd-neu">Tens</span>' : '') +
      '<div class="q">' + esc(f.regra) + ' ≤ ' + px(f.preco_entrada, f.moeda) + (f.bloqueio ? ' · <span style="color:var(--warning);">' + esc(f.bloqueio) + '</span>' : '') + '</div></span>' +
      '<span style="text-align:right;">' + px(f.preco, f.moeda) + '<div class="q">' + (f.cumpre ? (f.bloqueio ? 'preço cumpre, limite bloqueia' : '<b style="color:var(--success);">cumpre a regra de entrada</b>') : 'precisa de cair ' + pc(f.queda_pct)) + '</div></span></div>').join('') + '</div>' +
    ((R.sem_ficha || []).length ? '<div class="rl-txt q" style="margin-top:8px;">Sem ficha com valor justo (não podem receber dinheiro até haver uma): ' + R.sem_ficha.map(x => esc(x.ticker) + (x.tens ? ' (tens)' : ' (' + x.favor + ' investidores a favor)')).join(', ') + '.</div>' : ''));

  const rv = R.revisao;
  const itens = [];
  if (rv.perdas.length) itens.push('Realizar perdas para compensar mais-valias: ' + rv.perdas.map(p => esc(p.nome) + ' (' + e(p.perda_eur) + ')').join(', ') + '.');
  else itens.push('Sem posições em perda para optimização fiscal; ganhos latentes de ' + e(rv.ganhos_latentes) + ' ficam por realizar (mais-valias a 28%).');
  if (rv.acima12.length) itens.push('Aparar para 10%: ' + rv.acima12.map(p => esc(p.nome) + ' (' + pc(p.peso) + ')').join(', ') + '.');
  else itens.push('Nenhuma empresa acima de 12%: nada a aparar.');
  if (rv.residuais.length) itens.push('Posições residuais a decidir (manter com tese ou fechar): ' + rv.residuais.map(p => esc(p.nome) + ' (' + e(p.valor) + ')').join(', ') + '.');
  itens.push('Rever as teses com gatilhos fundamentais activos nas fichas e o estado dos limites depois dos aportes.');
  h += passo(3, 'Revisão anual (Novembro-Dezembro)', '<ul class="pl-list">' + itens.map(x => '<li>' + x + '</li>').join('') + '</ul>');

  h += passo(4, 'Reserva para oportunidades (' + e(R.reserva.tranche) + ' por oportunidade)',
    '<div class="rl-txt">' + (R.reserva.elegiveis.length ? 'Elegíveis agora: <b>' + R.reserva.elegiveis.join(', ') + '</b>.' :
      'Nenhuma ficha está hoje na zona de compra dentro dos limites: a reserva fica parada. A mais próxima é ' + (S.find(f => !f.tens) ? esc(S.find(f => !f.tens).nome) + ', que precisa de cair ' + pc(S.find(f => !f.tens).queda_pct) : '—') + '.') +
    ' Imobiliário: só com análise do negócio e retorno acima do custo do crédito.</div>');
  return h + '</div>';
}
// Posicoes, candidatas e temas cruzados com as fichas de observacao e o Radar de investidores.
function anContexto(d) {
  const e = v => fmtEurVal(v);
  const corTom = {pos: 'var(--success)', neu: 'var(--accent-ink)', avi: 'var(--warning)', neg: 'var(--danger)', cin: 'var(--text-4)'};
  const tomInv = i => i.tipo === 'mencao' ? ({positivo: 'pos', risco: 'neg'}[i.tom] || 'cin') : i.tipo === 'saida' ? 'neg' : i.tipo === 'estudo' ? 'cin' : ({reforcar: 'pos', nova: 'pos', cautela: 'avi', reduzir: 'avi'}[i.postura] || 'neu');
  const rotInv = i => i.tipo === 'mencao' ? ({positivo: 'Menção +', risco: 'Risco'}[i.tom] || 'Menção') : ({reforcar: 'Reforçar', nova: 'Nova', manter: 'Manter', cautela: 'Cautela', reduzir: 'Reduziu', vendida: 'Vendida', estudo: 'Estudo'}[i.postura] || 'Vendida');
  const fichaTxt = f => !f ? '' : f.estado === 'zona_compra' ? 'Zona de compra' : f.estado === 'abaixo_valor_justo' ? Math.abs(f.desconto_pct).toFixed(0) + '% abaixo do valor justo' : f.estado === 'acima_valor_justo' ? Math.abs(f.desconto_pct).toFixed(0) + '% acima do valor justo' : f.estado === 'sem_valor_justo' ? 'Sem valor justo' : 'Sem cotação';
  let h = '';
  const pc = d.posicoes_contexto || [];
  if (pc.length) {
    h += '<div class="card" style="padding:16px 18px;margin-bottom:14px;"><div class="card-title" style="margin-bottom:4px;">As tuas acções individuais à luz das análises</div>' +
      '<div style="font-size:11.5px;color:var(--text-4);margin-bottom:12px;">Cruzamento com as fichas de observação e as cartas dos investidores do Radar. Clica para ver o detalhe.</div><div class="rdc-grid">' +
      pc.map(p => '<div class="rdc"' + (p.radar ? ' onclick="rdAbrir(\'' + esc(p.radar) + '\')"' : ' style="cursor:default;"') + '>' +
        '<div class="rdc-h"><div><div class="rdc-tk">' + esc(p.radar || p.ticker) + '</div><div class="rdc-nm">' + esc(p.nome) + '</div></div>' +
        '<div class="rdc-px"><b>' + p.peso.toLocaleString('pt-PT') + '%</b><span style="color:var(--text-4);">' + e(p.valor) + '</span></div></div>' +
        '<div class="rdc-sig ' + p.tom + '"><i></i><span>' + esc(p.leitura) + '</span></div>' +
        (p.investidores.length ? '<div class="rdc-invs">' + p.investidores.map(i => '<div class="rdc-inv"><span class="rdc-av ' + tomInv(i) + '">' + esc(i.nome.slice(0, 2).toUpperCase()) + '</span><span><span class="n">' + esc(i.nome) + '</span> <span class="s">· ' + rotInv(i) + '</span></span><span class="p">' + (i.peso != null ? i.peso.toLocaleString('pt-PT') + '%' : '') + '</span></div>').join('') + '</div>' : '') +
        (p.ficha ? '<div class="rdc-f"><span>Ficha JF: <b style="color:' + (p.ficha.estado === 'acima_valor_justo' ? 'var(--danger)' : p.ficha.estado === 'zona_compra' ? 'var(--success)' : 'var(--warning)') + ';">' + fichaTxt(p.ficha) + '</b></span></div>' : '') +
        '</div>').join('') + '</div></div>';
  }
  const cd = d.candidatas || [];
  if (cd.length) {
    h += '<div class="card" style="padding:16px 18px;margin-bottom:14px;"><div class="card-title" style="margin-bottom:4px;">Empresas que os investidores favorecem e tu não tens</div>' +
      (d.condicao_candidatas.length ? '<div class="rdc-sig avi" style="margin:8px 0 12px;"><i></i><span>Só para acompanhar: ' + esc(d.condicao_candidatas.join('; ')) + '.</span></div>' : '<div style="height:8px;"></div>') +
      cd.map(c => '<div class="an-row" style="cursor:pointer;align-items:flex-start;" onclick="rdAbrir(\'' + esc(c.ticker) + '\')"><span><b>' + esc(c.ticker) + '</b> <span style="color:var(--text-4);">' + esc(c.nome) + '</span>' +
        '<div style="font-size:11.5px;color:var(--text-3);margin-top:2px;">' + (c.reforco.length ? esc(c.reforco.join(' e ')) + ' quer reforçar · ' : '') + 'a favor: ' + esc(c.favor.join(', ') || '—') + (c.contra.length ? ' · reservas: ' + esc(c.contra.join(', ')) : '') + '</div></span>' +
        '<span style="font-size:11.5px;white-space:nowrap;color:' + (!c.ficha ? 'var(--text-4)' : c.ficha.estado === 'acima_valor_justo' ? 'var(--danger)' : c.ficha.estado === 'zona_compra' ? 'var(--success)' : 'var(--warning)') + ';">' + (c.ficha ? fichaTxt(c.ficha) : 'sem ficha') + '</span></div>').join('') + '</div>';
  }
  const tm = d.temas_carteira || [];
  if (tm.length) {
    const lab = {consenso: ['Consenso', 'rd-pos'], divergencia: ['Divergência', 'rd-avi'], uma_voz: ['Uma voz', 'rd-cin']};
    const tomTema = {alerta: 'neg', oportunidade: 'pos', justifica_se: 'pos', contradicao: 'avi', ceptico_do_alarmismo: 'neu', caso_a_caso: 'neu', optimizar: 'neu', ignorar_o_incontrolavel: 'cin', comprar: 'neu', arrendar: 'neu', priorizar: 'avi', paciencia: 'pos'};
    h += '<div class="card" style="padding:16px 18px;margin-bottom:14px;"><div class="card-title" style="margin-bottom:4px;">Temas de mercado que tocam a tua carteira</div>' +
      '<div style="font-size:11.5px;color:var(--text-4);margin-bottom:10px;">Peso da carteira XTB exposto a cada tema e posição de cada investidor. O detalhe está no Radar, em Temas de mercado.</div>' +
      tm.map(t => '<div class="an-row" style="align-items:flex-start;"><span style="min-width:0;"><b>' + esc(t.titulo) + '</b> <span class="rd-pill ' + lab[t.leitura][1] + '">' + lab[t.leitura][0] + '</span>' +
        '<div style="font-size:11.5px;color:var(--text-3);margin-top:3px;">' + t.vozes.map(v => '<span style="color:' + corTom[tomTema[v.postura] || 'neu'] + ';font-weight:600;">' + esc(v.nome) + '</span>').join(' · ') +
        ' · ' + t.tocam.map(x => esc(x.ticker.replace(/\.(US|DE|NL|PT)$/, '')) + ' ' + x.peso.toLocaleString('pt-PT') + '%').join(', ') + '</div></span>' +
        '<b style="white-space:nowrap;">' + t.peso_total.toLocaleString('pt-PT') + '%</b></div>').join('') + '</div>';
  }
  return h;
}
// Investimentos > Realocacao: cumprimento do plano, alertas, como realocar, contexto das analises, diversificacao.
function renderRealocacao(d) {
  const e = v => fmtEurVal(v);
  const c = d.carteira;
  const kpi = (l, v, sub, cor) => '<div class="an-kpi"><div class="l">' + l + '</div><div class="v"' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</div>' + (sub ? '<div class="s">' + sub + '</div>' : '') + '</div>';
  let h = '';
  h += plResumoAnalise(d);

  if (d.alertas.length) h += '<div class="card" style="padding:16px 20px;margin-bottom:14px;border-left:3px solid var(--warning);"><div class="card-title" style="margin-bottom:8px;">Pontos de atenção</div><ul class="an-list">' +
    d.alertas.map(a => '<li>' + esc(a) + '</li>').join('') + '</ul></div>';

  h += anRealocacao(d);
  h += anContexto(d);

  if (c.disponivel && c.posicoes.length) {
    const lim = (d.plano && d.plano.plano.alocacao) || {nucleo_min_pct: 50, satelite_max_pct: 50, tecnologia_max_pct: 50};
    const sat = +(c.tematico_pct + c.individual_pct).toFixed(1);
    const corG = {nucleo: '#10b981', tematico: '#f59e0b', individual: '#f43f5e'};
    const nomeG = {nucleo: 'Núcleo diversificado', tematico: 'Temático tech/semis', individual: 'Acção individual'};
    h += '<div class="card" style="padding:16px 18px;margin-bottom:14px;"><div class="card-title" style="margin-bottom:10px;">Carteira XTB: diversificação</div><div class="an-kpis" style="margin-bottom:12px;">' +
      (lim.nucleo_max_pct != null
        ? kpi('Núcleo', c.nucleo_pct + '%', 'plano: máx. ' + lim.nucleo_max_pct + '%', c.nucleo_pct <= lim.nucleo_max_pct ? 'var(--success)' : 'var(--danger)') +
          kpi('Acções individuais', c.individual_pct + '%', 'alvo ~' + lim.satelite_alvo_pct + '% · temáticos ' + c.tematico_pct + '% (sem aportes)', c.individual_pct >= lim.satelite_alvo_pct * 0.95 ? 'var(--success)' : 'var(--warning)')
        : kpi('Núcleo', c.nucleo_pct + '%', 'plano: mín. ' + lim.nucleo_min_pct + '%', c.nucleo_pct >= lim.nucleo_min_pct ? 'var(--success)' : 'var(--danger)') +
          kpi('Satélite', sat + '%', 'temáticos ' + c.tematico_pct + '% · individuais ' + c.individual_pct + '% · máx. ' + lim.satelite_max_pct + '%', sat <= lim.satelite_max_pct ? 'var(--success)' : 'var(--danger)')) +
      kpi('Tecnologia (est.)', c.tech_estimado_pct + '%', 'plano: máx. ' + lim.tecnologia_max_pct + '% · MSCI World ~27%', c.tech_estimado_pct <= lim.tecnologia_max_pct ? 'var(--success)' : 'var(--danger)') +
      kpi('Posições efectivas', String(c.posicoes_efectivas), 'diversificação real da carteira') + '</div>' +
      c.posicoes.map(p => '<div class="an-row"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><span style="color:' + corG[p.grupo] + ';">■</span> ' + esc(p.nome) + ' <span style="color:var(--text-4);font-size:10.5px;">' + nomeG[p.grupo] + '</span></span><span style="white-space:nowrap;">' + e(p.valor) + ' <b style="display:inline-block;min-width:44px;text-align:right;">' + p.peso.toFixed(1) + '%</b></span></div>').join('') + '</div>';
  }

  h += '<div class="card" style="padding:16px 20px;margin-bottom:14px;border-left:3px solid var(--success);"><div class="card-title" style="margin-bottom:8px;">Sugestões</div><ul class="an-list">' +
    d.sugestoes.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>';
  h += '<div style="font-size:11px;color:var(--text-4);line-height:1.6;padding:0 4px 8px;"><b>' + esc(d.aviso) + '</b></div>';
  document.getElementById('anConteudo').innerHTML = h;
}

// Objectivo: situacao de partida e os tres baldes do plano (seguranca, oportunidades, crescimento).
function anSituacaoBaldes(d) {
  const e = v => fmtEurVal(v), pc = v => String(v).replace('.', ',') + '%';
  const s = d.situacao, B = d.baldes;
  const kpi = (l, v, sub, cor) => '<div class="an-kpi"><div class="l">' + l + '</div><div class="v"' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</div>' + (sub ? '<div class="s">' + sub + '</div>' : '') + '</div>';
  let h = '<div class="card" style="padding:18px 20px;margin-bottom:14px;border-left:3px solid var(--accent);">' +
    '<div class="card-title" style="margin-bottom:12px;">Situação de partida <span style="font-size:11px;color:var(--text-4);font-weight:500;">· média de ' + s.base_meses.length + ' meses completos</span></div><div class="an-kpis">' +
    kpi('Rendimento médio', e(s.media_entradas), 'por mês') +
    kpi('Despesa média', e(s.media_saidas), 'por mês') +
    kpi('Poupança média', e(s.poupanca_mensal), s.taxa_poupanca != null ? s.taxa_poupanca.toFixed(1) + '% do rendimento' : '', s.poupanca_mensal >= 0 ? 'var(--success)' : 'var(--danger)') +
    kpi('Liquidez própria', e(s.liquidez), (s.meses_cobertos != null ? s.meses_cobertos + ' meses de despesa' : '') + ' · chão no BPI + contas à ordem') +
    '</div></div>';
  if (!B) return h;
  const S = B.seguranca, O = B.oportunidades, C = B.crescimento;

  const partes = [['seg', 'Segurança', S.liquidez], ['opo', 'Oportunidades', O ? O.hoje : 0], ['cre', 'Crescimento', C.hoje]].filter(x => x[2] > 0);
  const tot = partes.reduce((t, x) => t + x[2], 0);
  h += '<div class="card bd-dist"><div class="bd-dist-h"><span class="card-title">Capital por balde do plano</span><b>' + e(tot) + '</b></div>' +
    '<div class="bd-bar">' + partes.map(x => '<span class="' + x[0] + '" style="width:' + (x[2] / tot * 100).toFixed(1) + '%;"></span>').join('') + '</div>' +
    '<div class="bd-leg">' + partes.map(x => '<span><i class="' + x[0] + '"></i>' + x[1] + ' <b>' + e(x[2]) + '</b> · ' + Math.round(x[2] / tot * 100) + '%</span>').join('') + '</div></div>';

  const card = (cls, n, titulo, sub, corpo) => '<div class="card bd-card ' + cls + '"><div class="bd-k">' + n + '</div><div class="bd-t">' + titulo + '</div><div class="bd-s">' + sub + '</div>' + corpo + '</div>';
  const row = (l, v, cor) => '<div class="an-row"><span>' + l + '</span><b' + (cor ? ' style="color:' + cor + ';"' : '') + '>' + v + '</b></div>';
  const passo = (tom, txt) => '<div class="bd-next ' + tom + '"><div class="bd-nl">Próximo passo</div>' + txt + '</div>';
  const regra = txt => '<div class="bd-regra"><b>Regra do plano.</b> ' + esc(txt) + '</div>';

  // 1. Seguranca
  let ps;
  if (S.falta > 0 && S.poupanca_mensal <= 0) ps = passo('avi', 'Faltam <b>' + e(S.falta) + '</b> e a poupança média é negativa (' + e(S.poupanca_mensal) + '/mês): o fundo não se repõe sozinho e os aportes saem daqui. ' +
    (S.meses_aportes != null ? 'Ao ritmo actual, a liquidez paga <b>' + S.meses_aportes + ' meses</b> de aportes. ' : '') + 'Prioridade: repor a poupança positiva.');
  else if (S.falta > 0) ps = passo('avi', 'Faltam <b>' + e(S.falta) + '</b>: cerca de <b>' + Math.ceil(S.falta / S.poupanca_mensal) + ' meses</b> de poupança ao ritmo actual.');
  else ps = passo('pos', 'Fundo completo. ' + (S.liquidez > S.alvo ? 'Os ' + e(S.liquidez - S.alvo) + ' acima do alvo podem reforçar o crescimento.' : ''));
  const b1 = card('seg', '1 · Segurança', 'Fundo de emergência', 'Chão de emergência no BPI + contas à ordem',
    '<div class="bd-v">' + e(S.hoje) + '<span> de ' + e(S.alvo) + '</span></div>' +
    '<div class="bd-meter"><i style="width:' + S.pct + '%;"></i></div><div class="bd-q">' + pc(S.pct) + ' · ' + esc(S.origem_alvo) + '</div>' +
    '<div style="margin-top:12px;">' + row('Falta', e(S.falta), S.falta > 0 ? 'var(--warning)' : 'var(--success)') +
      row('Poupança média', e(S.poupanca_mensal) + '/mês', S.poupanca_mensal >= 0 ? 'var(--success)' : 'var(--danger)') +
      (S.saida_mensal > 0 ? row('Sai para aportes', e(S.saida_mensal) + '/mês', 'var(--warning)') : '') +
      '</div>' +
    ps + '<div class="bd-onde"><b>Onde.</b> ' + esc(S.onde) + '</div>' + regra(S.regra));

  // 2. Oportunidades
  let b2 = '';
  if (O) {
    const po = O.elegiveis.length
      ? passo('pos', 'Elegíveis agora: <b>' + O.elegiveis.map(esc).join(', ') + '</b>. Até ' + e(O.tranche) + ' por oportunidade, com o destino escrito antes da ordem.')
      : passo('neu', 'Nenhuma oportunidade cumpre as regras: a reserva fica parada.' + (O.proxima ? ' A mais próxima é <b>' + esc(O.proxima.nome) + '</b>, que precisa de cair ' + pc(O.proxima.queda_pct) + (O.proxima.bloqueio ? ' (e o limite de tecnologia bloqueia hoje)' : '') + '.' : ''));
    b2 = card('opo', '2 · Oportunidades', 'Reserva do crédito', 'BPI sem o chão de emergência + liquidez na XTB · crédito a ' + pc(O.taxa_credito),
      '<div class="bd-v">' + e(O.hoje) + '</div>' +
      '<div class="bd-tranches">' + Array.from({length: Math.round(100 / O.max_pct)}, (_, i) => '<span' + ((i + 1) * O.tranche <= O.usado + 0.01 ? ' class="usada"' : '') + '>' + e(O.tranche) + '</span>').join('') + '</div>' +
      '<div class="bd-q">' + Math.round(100 / O.max_pct) + ' tranches de máx. ' + O.max_pct + '% · ' + (O.usado > 0 ? e(O.usado) + ' já usados' : 'nenhuma usada') + '</div>' +
      '<div style="margin-top:12px;">' + row('Juros do montante parado', '≈ ' + e(O.custo_mensal) + '/mês', 'var(--warning)') + '</div>' +
      po +
      '<div class="bd-onde"><b>Bolsa.</b> ' + esc(O.bolsa) + '</div><div class="bd-onde"><b>Imobiliário.</b> ' + esc(O.imobiliario) + '</div>' +
      '<div class="bd-regra"><b>Para a revisão anual (fora do plano actual).</b> Enquanto espera, guardar a reserva numa conta remunerada ou depósito com mobilização imediata reduz o custo do crédito sem perder disponibilidade.</div>');
  }

  // 3. Crescimento
  const L = (C.limites || []).filter(x => x.nome !== 'Satélite');
  const pcr = C.destino
    ? passo('neu', 'Os próximos <b>' + C.destino.meses + (C.destino.meses === 1 ? ' mês' : ' meses') + '</b> de aportes (' + e(C.destino.necessario) + ') vão só para o núcleo: ' + C.destino.composicao.map(c => c.pct + '% ' + esc(c.nome)).join(' + ') + ', até cumprir os limites sem vender.')
    : passo('pos', e(C.aporte_mensal) + '/mês no núcleo. O satélite só recebe quando uma ficha cumpre as regras de entrada.');
  const sc = c => '<div class="bd-sc"><div class="bd-sc-h"><span>' + esc(c.nome) + ' <span class="q">· ' + pc(c.retorno) + '/ano</span></span><b>' + e(c.p50) + '</b></div>' +
    '<div class="bd-sc-f"><span>cobre <b>' + e(c.mensal_p50) + '/mês</b> · intervalo ' + e(c.mensal_p10) + ' a ' + e(c.mensal_p90) + '/mês</span><span>prob. de atingir o alvo <b style="color:' + (c.prob_alvo >= 50 ? 'var(--success)' : c.prob_alvo >= 20 ? 'var(--warning)' : 'var(--danger)') + ';">' + pc(c.prob_alvo) + '</b></span></div></div>';
  const lim = (nome, v, limite, min) => {
    const ok = min ? v >= limite : v <= limite, esc_ = Math.max(limite * 1.4, v, 1);
    return '<div class="bd-lim"><span>' + nome + '</span><div class="rl-bar"><i style="width:' + Math.min(100, v / esc_ * 100).toFixed(1) + '%;background:' + (ok ? 'var(--success)' : 'var(--danger)') + ';"></i><b style="left:' + (limite / esc_ * 100).toFixed(1) + '%;"></b></div>' +
      '<b style="color:' + (ok ? 'var(--success)' : 'var(--danger)') + ';">' + pc(v) + '</b><span class="q">' + (min ? 'mín. ' : 'máx. ') + limite + '%</span></div>';
  };
  const b3 = card('cre', '3 · Crescimento', 'Carteira até ' + C.ano_alvo, 'XTB · ' + e(C.aporte_mensal) + '/mês (mín. ' + e(C.aporte_anual_minimo) + '/ano) durante ' + C.anos + ' anos',
    '<div class="bd-v">' + e(C.hoje) + '</div>' +
    '<div class="bd-lims">' + lim('Núcleo', C.nucleo_pct, C.nucleo_min, true) + lim('Satélite', C.satelite_pct, C.satelite_max) +
      L.map(x => lim(esc(x.nome.replace('Tema: ', '')), x.actual, x.limite)).join('') + '</div>' +
    pcr +
    '<div class="an-h">Em ' + C.ano_alvo + ' (mediana) · alvo ' + e(C.alvo_capital) + ' para ' + e(C.alvo_mensal) + '/mês</div>' + C.cenarios.map(sc).join('') +
    '<div class="bd-onde"><b>Onde.</b> ' + esc(C.onde) + '</div>' +
    regra('Queda tolerada de ' + C.queda_tolerada + '% sem vender. Com a composição actual, a volatilidade estimada é de ' + pc(C.vol) + '/ano.'));

  h += '<div class="bd-grid">' + b1 + b2 + b3 + '</div>';
  const P = d.pressupostos;
  h += '<div style="font-size:11px;color:var(--text-4);line-height:1.6;padding:0 4px 8px;">Crescimento: ' + P.simulacoes + ' simulações Monte Carlo com os aportes do plano até ' + C.ano_alvo + '. Volatilidade pela composição actual (núcleo ' + pc(Math.round(P.vol_nucleo * 100)) + ', satélite ' + pc(Math.round(P.vol_satelite * 100)) + '). Intervalo entre os percentis 10 e 90; "cobre" = retirada de 4%/ano a preços de hoje (inflação ' + pc(+(P.inflacao * 100).toFixed(1)) + '). ' +
    esc(P.nota) + '<br><b>' + esc(d.aviso) + '</b></div>';
  return h;
}
