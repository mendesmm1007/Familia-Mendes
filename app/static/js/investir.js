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
      '<div class="ob-head" onclick="document.getElementById(\'ob-' + a.ticker + '\').classList.toggle(\'aberto\')">' +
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
    if (a.veredicto) h += '<div style="margin:0 18px 14px;font-size:12.5px;font-weight:600;color:var(--text-2);">' + esc(a.veredicto) + ' <span style="color:var(--accent);font-weight:500;cursor:pointer;" onclick="document.getElementById(\'ob-' + a.ticker + '\').classList.toggle(\'aberto\')">Ver ficha</span></div>';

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
  const alvo = location.hash.startsWith('#ob-') && document.getElementById(location.hash.slice(1));
  if (alvo) { alvo.classList.add('aberto'); setTimeout(() => alvo.scrollIntoView({block: 'start'}), 50); }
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
    .catch(e => { radarDados = null; errorState(document.getElementById('rdInvConteudo') ? 'rdInvConteudo' : 'rdConteudo', e, carregarRadar, 'Não foi possível carregar o radar'); });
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
    '<div style="margin-top:6px;"><span style="color:var(--accent-ink);cursor:pointer;font-size:12.5px;font-weight:600;" onclick="rdFechar();irParaFichas(\'' + esc(e.ticker) + '\')">Abrir ficha completa</span></div></div>';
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
function irParaFichas(t) {
  if (!document.getElementById('tabEmpresas')) { location.href = '/pesquisa' + (t ? '#ob-' + t : ''); return; }
  pesqTab('empresas');
  const c = t && document.getElementById('ob-' + t);
  if (c) { c.classList.add('aberto'); c.scrollIntoView({behavior: 'smooth', block: 'start'}); }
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
  const aviso = '<div style="font-size:11px;color:var(--text-4);margin:16px 2px 8px;line-height:1.6;"><b>Resumos de cartas públicas de terceiros. Não constituem aconselhamento financeiro.</b></div>';
  // Pesquisa: investidores e temas sao sub-abas proprias.
  const inv = document.getElementById('rdInvConteudo'), tem = document.getElementById('rdTemConteudo');
  if (inv || tem) {
    if (inv) inv.innerHTML = rdInvestidores(d) + aviso;
    if (tem) tem.innerHTML = rdTemas(d) + aviso;
    return;
  }
  h += radarVista === 'empresas' ? rdEmpresas(d) : radarVista === 'investidores' ? rdInvestidores(d) : rdTemas(d);
  document.getElementById('rdConteudo').innerHTML = h + aviso;
}

// Pesquisa > Empresas: o que o plano precisa, fichas mais perto de entrar, fila de estudo e todas as fichas.
const PQ_FAVOR = ['reforcar', 'nova'], PQ_CONTRA = ['cautela', 'reduzir', 'vendida'];
function pqLinhas(rd, an) {
  const sat = {};
  ((an && an.realocacao && an.realocacao.satelite) || []).forEach(f => { sat[f.ticker] = f; });
  const nomes = {}; rd.investidores.forEach(i => { nomes[i.id] = i.nome.split(' ')[0]; });
  return rd.empresas.map(c => {
    const o = c.observacao, s = sat[c.ticker], preco = c.cotacao ? c.cotacao.preco : null;
    let fav = 0, con = 0, man = 0; const quem = [];
    Object.entries(c.por_investidor || {}).forEach(([id, x]) => {
      const a = x.actual || {};
      if (PQ_FAVOR.includes(a.postura) || (a.postura === 'mencao' && a.tom === 'positivo')) fav++;
      else if (PQ_CONTRA.includes(a.postura) || a.tom === 'risco') con++;
      else if (a.postura === 'manter') man++;
      quem.push(nomes[id] || id);
    });
    let entra = null, dist = null, est;
    if (o && o.valor_justo) {
      entra = c.tu ? o.valor_justo : (o.preco_compra != null ? o.preco_compra : o.valor_justo * 0.7);
      dist = s ? (s.cumpre ? 0 : s.queda_pct) : preco ? Math.max(0, +((1 - entra / preco) * 100).toFixed(1)) : null;
      if (s && s.cumpre && !s.bloqueio) est = ['Elegível', 'rd-pos', 0];
      else if (s && s.bloqueio) est = [/transpar/.test(s.bloqueio) ? 'Bloqueada · empresa' : /tecnologia/.test(s.bloqueio) ? 'Bloqueada · tecnologia' : 'Bloqueada', 'rd-avi', 2, s.bloqueio];
      else est = ['À espera do preço', 'rd-neu', 1];
    } else est = ['Sem ficha', 'rd-cin', 3];
    return {t: c.ticker, nome: c.nome, sector: c.sector || '', moeda: c.moeda || 'USD', preco, tech: !!c.tech, vj: o && o.valor_justo, entra, dist, est,
      fav, con, man, quem, tens: c.tu ? c.tu.peso : null, ficha: o && o.compilado_em, veredicto: o && o.veredicto,
      jf: c.vi && c.vi.jf ? c.vi.jf.valor : null, wk: c.vi && c.vi.workolic ? c.vi.workolic.valor : null,
      descJf: c.vi && c.vi.jf && preco ? (1 - preco / c.vi.jf.valor) * 100 : null};
  });
}
function pqInv(x) {
  const p = [];
  if (x.fav) p.push('<span style="color:var(--success);font-weight:600;">' + x.fav + ' a favor</span>');
  if (x.con) p.push('<span style="color:var(--danger);font-weight:600;">' + x.con + ' com reservas</span>');
  if (x.man) p.push('<span style="color:var(--text-2);">' + x.man + (x.man === 1 ? ' mantém' : ' mantêm') + '</span>');
  return p.join(' · ') || '<span class="q">' + (x.quem.length ? 'só menções' : 'fora das cartas do Radar') + '</span>';
}
function pqDist(x) {
  if (x.dist == null) return '<span class="q">—</span>';
  return '<div class="p2-dist"><i style="width:' + Math.max(3, 100 - Math.min(100, x.dist * 2)) + '%;background:' + (x.dist === 0 ? 'var(--success)' : 'var(--accent)') + ';"></i></div><div class="q">' + (x.dist === 0 ? 'preço na zona' : 'precisa de cair ' + p2pc(x.dist)) + '</div>';
}
// Desconto face ao valor intrinseco de terceiros: indicacao para priorizar analises, nao regra de compra.
function pqExt(x) {
  if (x.jf == null && x.wk == null) return '<span class="q">sem valor de terceiros</span>';
  const d = x.descJf;
  return (x.jf != null ? '<b>' + pqPx(x.jf, x.moeda) + '</b> <span style="color:' + (d >= 30 ? 'var(--success)' : d >= 0 ? 'var(--warning)' : 'var(--danger)') + ';font-weight:600;">' + (d >= 0 ? p2pc(d) + ' abaixo' : p2pc(-d) + ' acima') + '</span>' : '<span class="q">JF —</span>') +
    '<div class="q">' + (x.wk != null ? 'Workolic ' + pqPx(x.wk, x.moeda) : 'sem valor Workolic') + '</div>';
}
const pqPill = x => '<span class="rd-pill ' + x.est[1] + '"' + (x.est[3] ? ' title="' + esc(x.est[3]) + '"' : '') + '>' + esc(x.est[0]) + '</span>';
const pqPx = (v, m) => v == null ? '—' : v.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (m === 'EUR' ? ' €' : ' $');
const pqTens = x => x.tens != null ? '<span class="cx-chip">tens ' + p2pc(x.tens) + '</span>' : '';

function carregarEmpresas() {
  Promise.all([radarDados && radarDados.empresas ? Promise.resolve(radarDados) : fetch('/api/investimentos/radar').then(r => r.json()), obterAnalise()])
    .then(([rd, an]) => { radarDados = rd; renderEmpresas(rd, an); renderRadar(); })
    .catch(e => { pesqCarregado.empresas = false; errorState('pqConteudo', e, carregarEmpresas, 'Não foi possível carregar as empresas'); });
  carregarObservacao();
}
function renderEmpresas(rd, an) {
  const L = pqLinhas(rd, an), e = v => fmtEurVal(v);
  const al = (an.plano && an.plano.plano.alocacao) || rd.plano.alocacao, F = an.realocacao && an.realocacao.fases;
  const nEmp = (an.carteira.posicoes || []).filter(p => p.grupo === 'individual').length, livres = Math.max(0, (al.max_empresas || 8) - nEmp);
  const com = L.filter(x => x.vj), sem = L.filter(x => !x.vj);
  const pqDesc = x => x.descJf == null ? -999 : x.descJf;
  const ntCom = com.filter(x => !x.tech), ntSem = sem.filter(x => !x.tech).sort((a, b) => pqDesc(b) - pqDesc(a) || (b.fav - b.con) - (a.fav - a.con));
  const ordem = L.slice().sort((a, b) => (a.est[2] === 2 ? 1.5 : a.est[2]) - (b.est[2] === 2 ? 1.5 : b.est[2]) || a.tech - b.tech || (a.dist == null ? 999 : a.dist) - (b.dist == null ? 999 : b.dist));
  const abrir = x => ' style="cursor:pointer;" onclick="rdAbrir(\'' + esc(x.t) + '\')"';
  let h = '';

  const precisa = F && F.fase === 1 ? F.necessario_fase1 : null;
  h += '<div class="card p2-hero"><div><div class="cx-lbl">O que o plano precisa da Pesquisa</div>' +
    (precisa ? '<div class="p2-big" style="font-size:22px;">' + e(precisa) + ' <span>em empresas de qualidade' + (F.tech_acima ? ' fora da tecnologia' : '') + '</span></div>' : '<div class="p2-big" style="font-size:22px;">' + al.satelite_alvo_pct + '% <span>em acções individuais quality growth</span></div>') +
    '<div class="pl-txt">' + (F && F.tech_acima ? 'Com a tecnologia acima de ' + al.tecnologia_max_pct + '%, só entram empresas fora da tecnologia. ' : '') +
      (ntCom.length ? 'Há ' + ntCom.length + (ntCom.length === 1 ? ' ficha' : ' fichas') + ' fora da tecnologia (' + ntCom.map(x => esc(x.nome) + (x.dist != null ? ' a ' + p2pc(x.dist) + ' da zona' : '')).join(', ') + '). ' : 'Ainda não há fichas fora da tecnologia. ') +
      'Há ' + livres + ' lugares livres em ' + al.max_empresas + ' empresas.</div>' +
    '<div class="cx-sub" style="margin-top:10px;">Para uma ficha nova, envia a análise (PDF, texto ou vídeo) e a ficha é montada a partir desse conteúdo.</div></div>' +
    '<div class="p2-fase"><div class="h"><span><b>Próximas a estudar</b> · fora da tecnologia, sem ficha, mais baratas face à JF</span></div>' +
    (ntSem.length ? ntSem.slice(0, 6).map(x => '<div class="cx-row"' + abrir(x) + '><span><b>' + esc(x.t) + '</b> ' + esc(x.nome) + '<div class="q">' + esc(x.sector) + '</div></span><span style="text-align:right;font-size:12px;">' + pqExt(x) + '</span></div>').join('') : '<div class="q">Todas as ideias fora da tecnologia já têm ficha.</div>') + '</div></div>';

  const prox = com.filter(x => x.est[2] <= 2).sort((a, b) => a.est[2] - b.est[2] || a.tech - b.tech || a.dist - b.dist).slice(0, 3);
  if (prox.length) h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Mais perto de poder receber</div><span>fichas com valor justo · elegíveis e fora da tecnologia primeiro</span></div><div class="pq-top">' +
    prox.map(x => '<div class="pq-t"' + abrir(x) + '><div class="h"><div><b>' + esc(x.t) + '</b> <span class="q">' + esc(x.nome) + '</span>' + pqTens(x) + '</div>' + pqPill(x) + '</div>' +
      '<div class="pq-n"><div><div class="cx-lbl">Preço</div><b>' + pqPx(x.preco, x.moeda) + '</b></div><div><div class="cx-lbl">Entra a</div><b>' + pqPx(x.entra, x.moeda) + '</b></div><div><div class="cx-lbl">Valor justo</div><b>' + pqPx(x.vj, x.moeda) + '</b></div></div>' +
      pqDist(x) + (x.veredicto ? '<div class="q" style="margin-top:8px;">' + esc(x.veredicto) + '</div>' : '') + '</div>').join('') + '</div></div>';

  const fila = sem.slice().sort((a, b) => (a.tech && a.tens == null) - (b.tech && b.tens == null) || a.tech - b.tech || pqDesc(b) - pqDesc(a) || (b.fav - b.con) - (a.fav - a.con));
  const passo = x => !x.tech ? '<span class="rd-pill rd-pos">Enviar análise</span>' : x.tens != null ? '<span class="rd-pill rd-avi">Ficha da posição</span>' : '<span class="rd-pill rd-cin">Depois</span>';
  if (fila.length) h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Fila de estudo · ideias sem ficha</div><span>fora da tecnologia primeiro · depois as posições que tens · clica para ver as cartas</span></div>' +
    '<div class="cx-wrap"><table class="cx-table" style="min-width:820px;"><thead><tr><th>Empresa</th><th>Sector</th><th>Investidores</th><th class="r">Preço</th><th class="r">Valor intrínseco JF</th><th class="r">Próximo passo</th></tr></thead><tbody>' +
    fila.map(x => '<tr' + abrir(x) + '><td><b>' + esc(x.t) + '</b> ' + esc(x.nome) + pqTens(x) + '</td><td>' + esc(x.sector) + '<div class="q">' + (x.tech ? 'tecnologia' + (F && F.tech_acima ? ': bloqueada enquanto > ' + al.tecnologia_max_pct + '%' : '') : 'fora da tecnologia') + '</div></td>' +
      '<td>' + pqInv(x) + '<div class="q">' + esc(x.quem.join(', ')) + '</div></td><td class="r">' + pqPx(x.preco, x.moeda) + '</td><td class="r">' + pqExt(x) + '</td><td class="r">' + passo(x) + '</td></tr>').join('') + '</tbody></table></div>' +
    '<div class="q" style="margin-top:8px;">Valores intrínsecos das tabelas da Jornada Financeira e do Workolic: servem para escolher que análise pedir primeiro. Pelo plano, só se compra com ficha feita a partir de uma análise.</div>' +
    (fila.some(x => x.tens != null) ? '<div class="cx-alert gold"><b>Posições sem ficha.</b> ' + fila.filter(x => x.tens != null).map(x => esc(x.nome) + ' (' + p2pc(x.tens) + ' da carteira)').join(', ') + ': sem valor justo não há regra para reforçar nem para aparar.</div>' : '') + '</div>';

  const todas = ordem.filter(x => x.vj);
  h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Todas as fichas · ' + todas.length + '</div><span>ordenadas pelo que está mais perto de poder receber · clica para ver as cartas e a lista do plano</span></div>' +
    '<div class="cx-wrap"><table class="cx-table" style="min-width:900px;"><thead><tr><th>Empresa</th><th class="r">Preço</th><th class="r">Valor justo</th><th class="r">Entra a</th><th>Distância</th><th>Investidores</th><th class="r">Ficha</th><th class="r">Plano</th></tr></thead><tbody>' +
    todas.map(x => '<tr' + abrir(x) + '><td><b>' + esc(x.t) + '</b> ' + esc(x.nome) + pqTens(x) + '<div class="q">' + esc(x.sector) + ' · ' + (x.tech ? 'tecnologia' : 'fora da tecnologia') + '</div></td>' +
      '<td class="r">' + pqPx(x.preco, x.moeda) + '</td><td class="r">' + pqPx(x.vj, x.moeda) + '<div class="q">' + (x.wk != null ? 'Workolic ' + pqPx(x.wk, x.moeda) : 'JF') + '</div></td><td class="r">' + pqPx(x.entra, x.moeda) + '<div class="q">' + (x.tens != null ? 'reforço: abaixo do valor justo' : 'posição nova: 30% abaixo') + '</div></td>' +
      '<td style="min-width:140px;">' + pqDist(x) + '</td><td>' + pqInv(x) + '</td><td class="r">' + (x.ficha ? p2data(x.ficha).slice(0, 5) + '<div class="q">' + x.ficha.slice(0, 4) + '</div>' : '—') + '</td><td class="r">' + pqPill(x) + '</td></tr>').join('') +
    '</tbody></table></div></div>';
  h += '<div class="cx-head" style="margin:22px 2px 10px;"><div class="card-title">Fichas completas</div><span>números, pilares, checklist, tese, leitura crítica e gatilhos</span></div>';
  document.getElementById('pqConteudo').innerHTML = h;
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
// Plano v2: alocacao, limites, aportes, regras e diario de decisoes. Pesos em % das posicoes XTB.
const p2pc = v => (Math.round(v * 10) / 10).toLocaleString('pt-PT') + '%';
const p2data = s => s.split('-').reverse().join('/');
const p2num = s => parseFloat(String(s).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
const P2_EST = {ok: ['Cumpre', 'rd-pos'], aviso: ['Perto', 'rd-avi'], viola: ['Não cumpre', 'rd-neg']};
// Dinheiro novo fora da tecnologia e do nucleo baixa cada peso na proporcao do total (precos constantes).
function p2Diluir(d) {
  const T = d.carteira.posicoes.reduce((s, x) => s + x.valor, 0);
  const N = d.realocacao && d.realocacao.fases ? d.realocacao.fases.necessario_fase1 : 0;
  return {T, N, depois: v => v * T / (T + N), precisa: (v, lim) => v <= lim ? 0 : T * (v / lim - 1)};
}
// Meses de aportes para juntar um montante, com o valor temporario ate a data do plano.
function p2MesesPara(valor, ap) {
  let m = 0, s = 0; const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1);
  const lim = ap.temporario ? +ap.temporario.ate.replace('-', '') : 0;
  while (s < valor && m < 120) {
    s += d.getFullYear() * 100 + d.getMonth() + 1 <= lim ? ap.temporario.mensal : ap.mensal; m++;
    if (s < valor) d.setMonth(d.getMonth() + 1);
  }
  return {meses: m, ate: d.toLocaleDateString('pt-PT', {month: '2-digit', year: 'numeric'})};
}
function p2Barra(v, lim) {
  const esc_ = Math.max(lim * 1.6, v, 1), ok = v <= lim;
  return '<div class="rl-bar"><i style="width:' + Math.min(100, v / esc_ * 100).toFixed(1) + '%;background:' + (ok ? 'var(--success)' : 'var(--danger)') + ';"></i><b style="left:' + (lim / esc_ * 100).toFixed(1) + '%;"></b></div>';
}
function p2Ck(est, t, s) {
  return '<div class="p2-rv"><span class="pl-ck"><span class="ic ' + est + '">' + ({ok: '✓', viola: '✕', aviso: '!', manual: '○'}[est]) + '</span></span><div><b>' + t + '</b><div class="q">' + s + '</div></div></div>';
}

function renderPlano(d) {
  const el = document.getElementById('plConteudo');
  const P = d.plano;
  if (!P) { el.innerHTML = '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">Ainda não há plano definido.</div>'; return; }
  const p = P.plano, al = p.alocacao, c = d.carteira, D = p2Diluir(d), R = P.resumo, e = v => fmtEurVal(v);
  let h = '<div class="pl-hero"><div><div class="pl-k">Plano de investimento · versão ' + p.versao + '</div><div class="pl-tt">' + esc(p.objectivo.descricao) + '</div>' +
    '<div class="pl-sub">Aprovado em ' + p2data(p.aprovado_em) + ' · próxima revisão ' + p2data(p.proxima_revisao) + (al.estilo ? ' · estilo ' + esc(al.estilo) : '') + (p.benchmarks ? ' · benchmarks MSCI World e S&amp;P 500' : '') + '</div>' +
    '<div class="p2-score"><span class="n neg">' + R.viola + '</span> não cumprem <span class="n avi">' + R.aviso + '</span> perto <span class="n pos">' + R.ok + '</span> cumprem</div></div>' +
    '<div class="pl-princ">' + esc(p.principio) + '<div style="margin-top:8px;color:var(--text-3);font-size:11.5px;">' + esc(al.transicao) + '</div></div></div>';

  if (c.disponivel && al.nucleo_max_pct != null) {
    const seg = (cls, v, t) => v > 0.05 ? '<i class="' + cls + '" style="width:' + v + '%;" title="' + t + ' ' + p2pc(v) + '">' + (v >= 7 ? p2pc(v) : '') + '</i>' : '';
    const nuD = D.depois(c.nucleo_pct), teD = D.depois(c.tematico_pct);
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Alocação · hoje vs plano</div><span>' + e(D.T) + ' em posições · a liquidez XTB fica fora</span></div>' +
      '<div class="p2-al"><span class="l">Hoje</span><div class="p2-stk">' + seg('nu', c.nucleo_pct, 'Núcleo') + seg('te', c.tematico_pct, 'Temáticos') + seg('in', c.individual_pct, 'Acções individuais') + '</div>' +
      (D.N > 0 ? '<span class="l">Depois da fase 1</span><div class="p2-stk">' + seg('nu', nuD, 'Núcleo') + seg('te', teD, 'Temáticos') + seg('in', 100 - nuD - teD, 'Acções individuais') + '</div>' : '') +
      '<span class="l">Plano</span><div class="p2-stk">' + seg('nu', al.nucleo_max_pct, 'Núcleo') + seg('in', al.satelite_alvo_pct, 'Acções individuais') + '</div></div>' +
      '<div class="cx-leg" style="margin-top:10px;"><span><b style="background:#10b981"></b>Núcleo S&amp;P 500 e ETF globais · máx. ' + al.nucleo_max_pct + '%</span><span><b style="background:#f59e0b"></b>Temáticos · sem aportes, diluem-se</span><span><b style="background:#6366f1"></b>Acções individuais · alvo ' + al.satelite_alvo_pct + '%, máx. ' + al.max_empresas + ' empresas</span></div>' +
      (D.N > 0 ? '<div class="cx-alert dash">Fase 1: <b>' + e(D.N) + '</b> em acções individuais fora da tecnologia levam o núcleo a ' + al.nucleo_max_pct + '%. Os temáticos ficam em ' + p2pc(teD) + ': só chegam ao alvo com a fase 2 e o tempo.</div>' : '') + '</div>';
  }

  const lims = P.verificacoes.filter(v => /^Empresa|^Tema|^Tecnologia|^Número/.test(v.regra));
  h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Limites de risco</div><span>empresas contadas por transparência (o que vem dentro dos ETF)</span></div><div class="p2-lims">' +
    lims.map(v => {
      const n = p2num(v.valor), lim = p2num(v.limite), emp = /^Número/.test(v.regra), dp = D.depois(n);
      return '<div class="p2-lim"><div class="h"><span>' + esc(v.regra.replace('Empresa: ', '').replace(' (estimada)', '').replace('Tema: ', 'Tema ')) + '</span><span class="rd-pill ' + P2_EST[v.estado][1] + '">' + P2_EST[v.estado][0] + '</span></div>' +
        '<div class="v"><b style="color:' + (v.estado === 'viola' ? 'var(--danger)' : 'var(--text-1)') + ';">' + esc(v.valor) + '</b><span>' + esc(v.limite.replace(' por transparência', '')) + '</span></div>' +
        (emp ? '<div class="p2-slots">' + Array.from({length: lim}, (_, i) => '<i' + (i < n ? ' class="on"' : '') + '></i>').join('') + '</div>' : p2Barra(n, lim)) +
        '<div class="q">' + (emp ? Math.max(0, lim - n) + ' lugares livres para fichas novas' : (v.nota ? esc(v.nota) + (D.N > 0 ? ' · ' : '') : '') + (D.N > 0 ? 'depois da fase 1: <b style="color:' + (dp <= lim ? 'var(--success)' : 'var(--danger)') + ';">' + p2pc(dp) + '</b>' : '')) + '</div></div>';
    }).join('') + '</div></div>';

  const ap = p.aportes, A = P.aportes;
  if (A) {
    const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const porMes = {}; A.meses.forEach(x => { porMes[x.mes] = x.valor; });
    const mensal = ap.temporario && A.ano * 100 + A.mes <= +ap.temporario.ate.replace('-', '') ? ap.temporario.mensal : ap.mensal;
    const falta = Math.max(0, ap.anual_minimo - A.depositado), resto = 13 - A.mes, comRitmo = A.depositado + resto * mensal;
    const maxV = Math.max(mensal, ...A.meses.map(x => x.valor));
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Aportes de ' + A.ano + '</div><span>depósitos na XTB · mínimo ' + e(ap.anual_minimo) + '/ano' + (ap.temporario ? ' · ' + e(ap.temporario.mensal) + '/mês até ' + p2data(ap.temporario.ate) + ' (' + esc(ap.temporario.fonte) + ')' : '') + '</span></div>' +
      '<div class="p2-apk"><div><div class="cx-lbl">Depositado</div><div class="cx-v">' + e(A.depositado) + '</div><div class="cx-sub">' + p2pc(A.depositado / ap.anual_minimo * 100) + ' do mínimo anual</div></div>' +
      '<div><div class="cx-lbl">Falta até 31/12</div><div class="cx-v" style="color:' + (falta > 0 ? 'var(--danger)' : 'var(--success)') + ';">' + e(falta) + '</div><div class="cx-sub">' + (falta > 0 ? e(falta / resto) + '/mês ' + (resto === 1 ? 'no mês que resta' : 'nos ' + resto + ' meses que restam') : 'mínimo do ano cumprido') + '</div></div>' +
      '<div><div class="cx-lbl">Ao ritmo do plano</div><div class="cx-v" style="color:' + (comRitmo >= ap.anual_minimo ? 'var(--success)' : 'var(--warning)') + ';">' + e(comRitmo) + '</div><div class="cx-sub">' + resto + ' × ' + e(mensal) + (comRitmo < ap.anual_minimo ? ' · ficam ' + e(ap.anual_minimo - comRitmo) + ' por cumprir' : '') + '</div></div></div>' +
      '<div class="p2-mes">' + meses.map((n, i) => {
        const v = porMes[i + 1] || 0, fut = i + 1 >= A.mes;
        return '<div class="' + (fut ? 'fut' : v ? '' : 'zero') + '"><div class="col"><i style="height:' + (v / maxV * 100).toFixed(1) + '%;"></i>' + (fut && !v ? '<s style="height:' + (mensal / maxV * 100).toFixed(1) + '%;"></s>' : '') + '</div><div class="v">' + (v ? Math.round(v).toLocaleString('pt-PT') : fut ? '' : '0') + '</div><div class="m">' + n + '</div></div>';
      }).join('') + '</div>' +
      '<div class="cx-leg" style="margin-top:8px;"><span><b style="background:var(--accent)"></b>Depositado</span><span><b style="border:1px dashed var(--text-3);background:none"></b>Previsto pelo plano</span>' + (A.extracto_ate ? '<span>extracto XTB importado até ' + p2data(A.extracto_ate) + '</span>' : '') + '</div>' +
      '<div class="cx-alert gold"><b>Meses sem rendimento suficiente.</b> ' + esc(ap.fonte_defice) + '</div></div>';
  }

  const lst = (t, arr) => '<div class="card pl-card"><div class="card-title">' + t + '</div><ol class="p2-ol">' + arr.map(x => '<li>' + esc(x) + '</li>').join('') + '</ol></div>';
  h += '<div class="pl-grid" style="grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));">' + lst('Antes de comprar', p.entrada) + lst('Quando vender', p.saida) + lst('Comportamento', p.comportamento) + '</div>';

  h += '<div class="card pl-card" id="p2Diario"><div class="cx-head"><div class="card-title">Diário de decisões</div><span>cada compra, venda ou excepção fica escrita, com a razão numa frase</span></div>' +
    '<form class="p2-form" onsubmit="p2Registar(event)"><select id="dTipo"><option value="compra">Compra</option><option value="venda">Venda</option><option value="excepcao">Excepção</option></select>' +
    '<input id="dTicker" placeholder="Empresa ou ETF (ex.: V)" maxlength="20" required><input id="dValor" type="number" min="0" step="0.01" placeholder="Valor (€)">' +
    '<input id="dRazao" class="w" placeholder="Razão da decisão, numa frase" minlength="10" maxlength="400" required><button class="btn btn-primary btn-sm" type="submit">Registar</button></form>' +
    '<div class="cx-sub" id="dMsg" style="margin:6px 0 12px;">Ao registar, a app verifica a ficha e os limites e marca a ordem para daqui a 72 horas. Quando a compra ou venda aparecer no extracto XTB importado, a decisão passa a executada.</div>' +
    '<div id="dLista"><div class="cx-sub">A carregar…</div></div></div>';

  const O = d.baldes && d.baldes.oportunidades;
  h += '<div class="pl-grid" style="grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));">' +
    (O ? '<div class="card pl-card"><div class="card-title">Reserva para oportunidades</div><div class="pl-tags"><span>' + e(O.hoje) + ' hoje</span><span>' + Math.round(100 / O.max_pct) + ' tranches de ' + e(O.tranche) + '</span><span>parada custa ≈ ' + e(O.custo_mensal) + '/mês</span></div>' +
      '<div class="pl-txt"><b>Bolsa.</b> ' + esc(O.bolsa) + '</div><div class="pl-txt"><b>Imobiliário.</b> ' + esc(O.imobiliario) + '</div><div class="pl-txt">' + esc(O.regra) + '</div></div>' : '') +
    '<div class="card pl-card"><div class="card-title">Crédito e revisão</div><div class="pl-tags"><span>' + e(p.credito.total) + '</span><span>' + String(p.credito.taxa_pct).replace('.', ',') + '% fixa até ' + p2data(p.credito.taxa_fixa_ate) + '</span><span>revisão Nov-Dez</span></div>' +
      '<div class="pl-txt">' + esc(p.revisao) + '</div><div class="pl-txt"><a href="/objetivos" style="color:var(--accent-ink);font-weight:600;">Projecção do objectivo no Objectivo</a></div></div></div>';
  h += '<div style="font-size:11px;color:var(--text-4);margin:8px 4px 10px;line-height:1.6;">Plano em docs/plano_investimento.json, carregado com scripts/plano.py. "Depois da fase 1" assume preços constantes. Não constitui aconselhamento financeiro.</div>';
  el.innerHTML = h;
  p2CarregarDiario(p);
}

const P2_TIPO = {compra: 'Compra', venda: 'Venda', excepcao: 'Excepção'};
const P2_ESTD = {pendente: ['Pendente', 'rd-avi'], executada: ['Executada', 'rd-pos'], cancelada: ['Cancelada', 'rd-cin']};
let p2Plano = null;
function p2CarregarDiario(p) {
  if (p) p2Plano = p;
  fetch('/api/investimentos/decisoes').then(r => r.json()).then(r => p2Diario(r.decisoes || []))
    .catch(e => errorState('dLista', e, () => p2CarregarDiario(), 'Não foi possível carregar o diário'));
}
function p2Diario(lista) {
  const e = v => fmtEurVal(v), agora = new Date();
  const hist = ((p2Plano && p2Plano.historico) || []).slice().reverse();
  const dt = s => p2data(s.slice(0, 10)) + (s.length > 10 ? ' ' + s.slice(11, 16) : '');
  const linhas = lista.map(x => {
    const v = x.verificacao || {}, falta = x.estado === 'pendente' ? new Date(x.ordem_apos) - agora : 0;
    return '<tr><td>' + dt(x.criada_em) + '</td><td><b>' + P2_TIPO[x.tipo] + ' ' + esc(x.ticker) + '</b>' + (x.valor ? '<div class="q">' + e(x.valor) + '</div>' : '') + '</td>' +
      '<td>' + esc(x.razao) + (x.nota ? '<div class="q">' + esc(x.nota) + '</div>' : '') + '</td>' +
      '<td class="r">' + (v.estado ? '<span class="rd-pill ' + P2_EST[v.estado][1] + '" title="' + esc((v.itens || []).join(' ')) + '">' + (v.estado === 'ok' ? 'Cumpre' : v.estado === 'aviso' ? 'Atenção' : 'Fora do plano') + '</span><div class="q" style="max-width:240px;margin-left:auto;">' + esc((v.itens || []).join(' ')) + '</div>' : '—') + '</td>' +
      '<td class="r"><span class="rd-pill ' + P2_ESTD[x.estado][1] + '">' + P2_ESTD[x.estado][0] + '</span>' +
        (x.estado === 'pendente' ? '<div class="q">' + (falta > 0 ? 'ordem a partir de ' + dt(x.ordem_apos) : 'pode dar a ordem') + '</div><div style="margin-top:4px;white-space:nowrap;"><button class="btn btn-ghost btn-sm" onclick="p2Estado(' + x.id + ',\'executada\')">Executada</button><button class="btn btn-ghost btn-sm" onclick="p2Estado(' + x.id + ',\'cancelada\')">Cancelar</button></div>' :
          x.executada_em ? '<div class="q">' + p2data(x.executada_em) + '</div>' : '') + '</td></tr>';
  });
  const planos = hist.map((x, i) => '<tr><td>' + p2data(x.aprovado_em) + '</td><td><b>Plano v' + x.versao + '</b></td><td>' + esc(x.motivo || 'Primeira versão do plano.') + '</td><td class="r">—</td><td class="r"><span class="rd-pill ' + (i === 0 ? 'rd-pos">Em vigor' : 'rd-cin">Substituído') + '</span></td></tr>');
  document.getElementById('dLista').innerHTML = '<div class="cx-wrap"><table class="cx-table" style="min-width:720px;"><thead><tr><th>Data</th><th>Decisão</th><th>Razão</th><th class="r">Plano</th><th class="r">Estado</th></tr></thead><tbody>' +
    linhas.join('') + planos.join('') + '</tbody></table></div>' +
    (lista.length ? '' : '<div class="cx-alert dash">Ainda não há compras ou vendas registadas.</div>');
}
function p2Registar(ev) {
  ev.preventDefault();
  const msg = document.getElementById('dMsg'), btn = ev.target.querySelector('button');
  const b = {tipo: document.getElementById('dTipo').value, ticker: document.getElementById('dTicker').value, valor: document.getElementById('dValor').value || null, razao: document.getElementById('dRazao').value};
  btn.disabled = true;
  fetch('/api/investimentos/decisoes', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)})
    .then(r => r.json().then(j => ({ok: r.ok, j})))
    .then(({ok, j}) => {
      if (!ok) { msg.innerHTML = '<span style="color:var(--danger);">' + esc(j.erro || 'Erro ao registar') + '</span>'; return; }
      const v = j.verificacao;
      msg.innerHTML = '<span style="color:' + (v.estado === 'ok' ? 'var(--success)' : v.estado === 'aviso' ? 'var(--warning)' : 'var(--danger)') + ';font-weight:600;">Registada. ' + esc(v.itens.join(' ')) + '</span> A ordem fica para daqui a 72 horas.';
      ev.target.reset(); p2CarregarDiario();
    })
    .catch(() => { msg.innerHTML = '<span style="color:var(--danger);">Erro de ligação.</span>'; })
    .finally(() => { btn.disabled = false; });
}
function p2Estado(id, estado) {
  if (estado === 'cancelada' && !confirm('Cancelar esta decisão?')) return;
  fetch('/api/investimentos/decisoes/' + id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({estado})})
    .then(r => { if (!r.ok) throw new Error(); p2CarregarDiario(); })
    .catch(() => alert('Não foi possível actualizar a decisão.'));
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
// Investimentos > Realocacao: proximo aporte, fichas por via, o que os aportes corrigem, revisao anual e reserva.
function renderRealocacao(d) {
  const el = document.getElementById('anConteudo');
  const R = d.realocacao, P = d.plano;
  if (!R || !P) { el.innerHTML = '<div class="card" style="padding:18px 20px;color:var(--text-4);font-size:12.5px;">Sem plano ou carteira para realocar.</div>'; return; }
  const e = v => fmtEurVal(v), F = R.fases, pa = R.proximo_aporte, al = P.plano.alocacao, ap = P.plano.aportes, D = p2Diluir(d), V = P.verificacoes, S = R.satelite || [];
  const px = (v, m) => v.toLocaleString('pt-PT', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (m === 'EUR' ? ' €' : ' $');
  let h = '';

  if (pa) {
    h += '<div class="p2-hero card"><div><div class="cx-lbl">Próximo aporte</div><div class="p2-big">' + e(pa.valor) + ' <span>→ ' + (pa.liquidez ? 'fica em liquidez na XTB' : esc(pa.destino.join(', '))) + '</span></div>' +
      '<div class="pl-txt">' + (pa.liquidez ? 'Nenhuma ficha cumpre hoje as regras de entrada. A liquidez na XTB passa a <b>' + e(R.caixa_xtb.disponivel + pa.valor) + '</b>, pronta para a primeira ficha que entrar na zona de compra.' : 'Cumprem as regras de entrada: <b>' + esc(pa.destino.join(', ')) + '</b>. A ordem segue o diário de decisões: razão numa frase e 72 horas de espera.') + '</div></div>' +
      (F ? '<div class="p2-fase">' + (F.fase === 1
        ? '<div class="h"><span><b>Fase 1</b> · 100% acções individuais' + (F.tech_acima ? ', só fora da tecnologia' : '') + '</span><span>faltam ' + e(F.necessario_fase1) + '</span></div>' +
          '<div class="q">~' + F.meses_fase1 + (F.meses_fase1 === 1 ? ' mês' : ' meses') + ' de ' + e(F.aporte_mes) + ' · núcleo de ' + p2pc(F.nucleo_pct) + ' para ' + F.nucleo_max + '%</div>' +
          '<div class="q" style="margin-top:6px;">Depois: fase 2, ' + F.divisao.nucleo + '% S&amp;P 500 (SXR8) e ' + F.divisao.individuais + '% acções individuais.</div>'
        : '<div class="h"><span><b>Fase 2</b> · ' + F.divisao.nucleo + '% S&amp;P 500 e ' + F.divisao.individuais + '% acções individuais</span></div><div class="q">Núcleo em ' + p2pc(F.nucleo_pct) + ' (máx. ' + F.nucleo_max + '%).' + (F.tech_acima ? ' Com a tecnologia acima do limite, só empresas fora da tecnologia.' : '') + '</div>') + '</div>' : '') + '</div>';
  }

  const grupos = [
    ['Podem receber · fora da tecnologia', S.filter(f => !f.bloqueio)],
    ['Bloqueadas pelo limite por empresa', S.filter(f => f.bloqueio && /transpar/.test(f.bloqueio))],
    ['Bloqueadas enquanto a tecnologia estiver acima de ' + al.tecnologia_max_pct + '%', S.filter(f => f.bloqueio && /tecnologia/.test(f.bloqueio))],
    ['Outros bloqueios', S.filter(f => f.bloqueio && !/transpar|tecnologia/.test(f.bloqueio))],
  ];
  const linha = f => {
    const dist = f.cumpre ? 0 : f.queda_pct, w = Math.max(3, 100 - Math.min(100, dist * 2));
    return '<tr style="cursor:pointer;" onclick="rdAbrir(\'' + esc(f.ticker) + '\')"><td><b>' + esc(f.ticker) + '</b> ' + esc(f.nome) + (f.tens ? '<span class="cx-chip">tens</span>' : '') + '<div class="q">' + esc(f.regra) + (f.bloqueio ? ' · ' + esc(f.bloqueio) : '') + '</div></td>' +
      '<td class="r">' + px(f.preco, f.moeda) + '</td><td class="r">' + px(f.preco_entrada, f.moeda) + '<div class="q">valor justo ' + px(f.valor_justo, f.moeda) + '</div></td>' +
      '<td style="min-width:150px;"><div class="p2-dist"><i style="width:' + w + '%;background:' + (f.cumpre ? 'var(--success)' : 'var(--accent)') + ';"></i></div><div class="q">' + (f.cumpre ? 'preço na zona' : 'precisa de cair ' + p2pc(dist)) + '</div></td>' +
      '<td class="r">' + (f.cumpre && !f.bloqueio ? '<span class="rd-pill rd-pos">Elegível</span>' : f.bloqueio ? '<span class="rd-pill rd-avi">Bloqueada</span>' : '<span class="rd-pill rd-neu">À espera</span>') + '</td></tr>';
  };
  const livres = grupos[0][1], nEmp = p2num((V.find(v => /^Número/.test(v.regra)) || {valor: '0'}).valor);
  h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Fichas · quem pode receber o próximo aporte</div><span>ordenadas pela distância à zona de compra · clica para ver a ficha</span></div>' +
    '<div class="cx-wrap"><table class="cx-table" style="min-width:720px;"><thead><tr><th>Empresa</th><th class="r">Preço</th><th class="r">Entra a</th><th>Distância</th><th class="r">Estado</th></tr></thead><tbody>' +
    grupos.filter(g => g[1].length).map(g => '<tr class="grp"><td colspan="5">' + g[0] + ' <span class="q" style="font-weight:500;">· ' + g[1].length + '</span></td></tr>' + g[1].slice().sort((a, b) => (a.cumpre ? 0 : a.queda_pct) - (b.cumpre ? 0 : b.queda_pct)).map(linha).join('')).join('') +
    ((R.sem_ficha || []).length ? '<tr class="grp"><td colspan="5">Sem ficha com valor justo · não podem receber</td></tr>' + R.sem_ficha.map(x => '<tr><td><b>' + esc(x.ticker) + '</b> ' + esc(x.nome) + (x.tens ? '<span class="cx-chip">tens</span>' : '') + '</td><td colspan="3" class="q">' + (x.tens ? 'posição actual sem valor justo' : x.favor + ' investidores do Radar a favor') + '</td><td class="r"><span class="rd-pill rd-cin">Sem ficha</span></td></tr>').join('') : '') +
    '</tbody></table></div>' +
    (pa && pa.liquidez ? '<div class="cx-alert gold"><b>O que trava os aportes.</b> ' + (livres.length ? 'Só há ' + livres.length + (livres.length === 1 ? ' ficha' : ' fichas') + ' sem bloqueio (' + livres.map(f => esc(f.nome) + ' a ' + p2pc(f.queda_pct)).join(', ') + ' da zona de compra).' : 'Nenhuma ficha está livre de bloqueios.') +
      ' Faltam fichas de negócios estáveis de qualidade, fora da tecnologia: é o trabalho da aba Pesquisa. Há ' + Math.max(0, al.max_empresas - nEmp) + ' lugares livres em ' + al.max_empresas + ' empresas.</div>' : '') + '</div>';

  const viola = V.filter(v => /^Empresa/.test(v.regra) && v.estado === 'viola').map(v => ({nome: v.regra.replace('Empresa: ', ''), actual: p2num(v.valor), limite: p2num(v.limite), nota: v.nota}));
  const est = R.estado.concat(viola);
  if (est.length) {
    const lento = viola.filter(x => D.depois(x.actual) > x.limite)[0];
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">O que os aportes corrigem, sem vender</div><span>dinheiro novo fora da tecnologia e do núcleo · preços constantes</span></div>' +
      '<div class="cx-wrap"><table class="cx-table" style="min-width:640px;"><thead><tr><th>Limite</th><th class="r">Hoje</th><th class="r">Máx.</th>' + (D.N > 0 ? '<th class="r">Depois da fase 1</th>' : '') + '<th class="r">Dinheiro novo para cumprir</th><th class="r">Quando</th></tr></thead><tbody>' +
      est.map(x => {
        const dp = D.depois(x.actual), nec = D.precisa(x.actual, x.limite), q = p2MesesPara(nec, ap);
        return '<tr><td>' + esc(x.nome.replace('Tema: ', 'Tema ')) + '</td><td class="r cx-neg">' + p2pc(x.actual) + '</td><td class="r">' + x.limite + '%</td>' + (D.N > 0 ? '<td class="r ' + (dp <= x.limite ? 'cx-pos' : 'cx-neg') + '">' + p2pc(dp) + '</td>' : '') +
          '<td class="r">' + e(nec) + '</td><td class="r">' + q.meses + (q.meses === 1 ? ' mês' : ' meses') + ' · ' + q.ate + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (lento ? '<div class="cx-alert dash">' + esc(lento.nome) + ' é o limite mais lento: mesmo depois da fase 1 fica acima de ' + lento.limite + '%' + (lento.nota ? ' (' + esc(lento.nota) + ')' : '') + '. Não recebe mais dinheiro até lá.</div>' : '') + '</div>';
  }

  const rv = R.revisao, va = V.find(v => /^Aportes/.test(v.regra)), mes = new Date().getMonth() + 1, emCurso = mes >= 11;
  const depositado = va ? p2num(va.valor) : 0, falta = Math.max(0, ap.anual_minimo - depositado);
  const ind = d.carteira.posicoes.filter(x => x.grupo === 'individual').sort((a, b) => b.peso - a.peso)[0];
  h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Revisão anual · Novembro-Dezembro' + (emCurso ? ' <span class="cx-chip ap">em curso</span>' : '') + '</div><span>o único momento do ano para vender ou mudar regras</span></div><div class="p2-rvg">' +
    p2Ck(falta > 0 ? 'viola' : 'ok', 'Aportes de ' + new Date().getFullYear(), falta > 0 ? 'Faltam ' + e(falta) + ' para o mínimo de ' + e(ap.anual_minimo) + '. Conta o que está importado da XTB; novos depósitos entram com a próxima importação.' : 'Mínimo do ano cumprido.') +
    p2Ck(rv.acima12.length ? 'viola' : 'ok', 'Aparar acima de 12% (posição directa)', rv.acima12.length ? 'Aparar para 10%: ' + rv.acima12.map(p => esc(p.nome) + ' ' + p2pc(p.peso)).join(', ') + '.' : 'Nenhuma posição directa acima de 12%' + (ind ? ' (a maior é ' + esc(ind.nome) + ', ' + p2pc(ind.peso) + ')' : '') + '. A exposição por transparência corrige-se com aportes.') +
    p2Ck(rv.perdas.length ? 'manual' : 'ok', 'Perdas para compensar mais-valias', rv.perdas.length ? rv.perdas.map(p => esc(p.nome) + ' ' + e(p.perda_eur)).join(', ') + '. Ganhos latentes de ' + e(rv.ganhos_latentes) + ' ficam por realizar (mais-valias a 28%).' : 'Sem posições em perda. Ganhos latentes de ' + e(rv.ganhos_latentes) + ' ficam por realizar.') +
    (rv.residuais.length ? p2Ck('manual', 'Posições residuais', rv.residuais.map(p => esc(p.nome) + ' (' + e(p.valor) + ')').join(', ') + ': manter ou fechar.') : '') +
    p2Ck('manual', 'Teses e valores justos', 'Confirmar as fichas com mais de 12 meses e os gatilhos de venda activos.') +
    p2Ck('ok', 'Regras do plano', 'Plano v' + P.plano.versao + ' aprovado em ' + p2data(P.plano.aprovado_em) + '. Próxima revisão em ' + p2data(P.plano.proxima_revisao) + '.') +
    '</div></div>';

  const O = d.baldes && d.baldes.oportunidades;
  if (O) {
    const prox = livres.slice().sort((a, b) => a.queda_pct - b.queda_pct)[0];
    h += '<div class="card pl-card"><div class="cx-head"><div class="card-title">Reserva para oportunidades</div><span>' + e(O.hoje) + ' · BPI sem o chão + liquidez XTB · crédito a ' + String(O.taxa_credito).replace('.', ',') + '%</span></div>' +
      '<div class="bd-tranches">' + Array.from({length: Math.round(100 / O.max_pct)}, (_, i) => '<span' + ((i + 1) * O.tranche <= O.usado + 0.01 ? ' class="usada"' : '') + '>' + e(O.tranche) + '</span>').join('') + '</div>' +
      '<div class="pl-txt">' + (R.reserva.elegiveis.length ? 'Elegíveis agora: <b>' + R.reserva.elegiveis.map(esc).join(', ') + '</b>. Até ' + e(O.tranche) + ' por oportunidade, registada no diário de decisões.' :
        'Nenhuma oportunidade cumpre as regras: a reserva fica parada (≈ ' + e(O.custo_mensal) + '/mês de juros).' + (prox ? ' A mais próxima sem bloqueio é <b>' + esc(prox.nome) + '</b>, a ' + p2pc(prox.queda_pct) + ' da zona de compra.' : '')) + '</div></div>';
  }

  const nCtx = (d.posicoes_contexto || []).length + (d.candidatas || []).length + (d.temas_carteira || []).length;
  if (nCtx) h += '<div class="card" style="padding:14px 18px;margin-bottom:14px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;"><div><div class="card-title">Contexto das análises</div><div class="cx-sub">As tuas acções à luz das cartas (' + (d.posicoes_contexto || []).length + '), empresas que os investidores favorecem (' + (d.candidatas || []).length + ') e temas de mercado (' + (d.temas_carteira || []).length + ')</div></div>' +
    '<button class="btn btn-secondary btn-sm" onclick="p2Contexto(this)">Mostrar</button></div><div id="p2Ctx" style="display:none;margin-top:14px;"></div></div>';
  h += '<div style="font-size:11px;color:var(--text-4);line-height:1.6;padding:0 4px 8px;"><b>' + esc(d.aviso) + '</b></div>';
  el.innerHTML = h;
}
function p2Contexto(btn) {
  const c = document.getElementById('p2Ctx'), abrir = c.style.display === 'none';
  if (abrir && !c.innerHTML) c.innerHTML = anContexto(anDados);
  c.style.display = abrir ? '' : 'none';
  btn.textContent = abrir ? 'Esconder' : 'Mostrar';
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
