// Cartao "IRS do ano" (aba Plano de Investimentos): /api/investimentos/irs?ano=
(function () {
  const eur = (v) => v == null ? '—' : (Number(v)).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 });
  const e = (s) => (typeof esc === 'function' ? esc(String(s ?? '')) : String(s ?? ''));
  const th = (t, r) => '<th style="text-align:' + (r ? 'right' : 'left') + ';padding:6px 8px;font-size:11px;color:var(--text-3);font-weight:600;border-bottom:1px solid var(--border);">' + t + '</th>';
  const td = (t, r, x) => '<td style="text-align:' + (r ? 'right' : 'left') + ';padding:6px 8px;font-size:12px;border-bottom:1px solid var(--border);' + (x || '') + '">' + t + '</td>';
  const tabela = (cab, linhas) => '<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;"><thead><tr>' + cab.join('') + '</tr></thead><tbody>' + linhas.join('') + '</tbody></table></div>';
  const titulo = (t, sub) => '<div style="margin:16px 0 6px;font-size:12.5px;font-weight:700;">' + t + (sub ? ' <span style="font-weight:500;color:var(--text-3);">' + sub + '</span>' : '') + '</div>';

  let anoActual = new Date().getFullYear();
  function render(d) {
    const el = document.getElementById('irsCard');
    const anos = []; for (let a = new Date().getFullYear(); a >= 2024; a--) anos.push(a);
    let h = '<div class="card" style="padding:18px 20px;margin-top:14px;">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">'
      + '<div><div style="font-size:14px;font-weight:700;">IRS do ano</div><div style="font-size:11.5px;color:var(--text-3);">O que os investimentos e as contas remuneradas pedem na declaração. Valores em euros ao câmbio do BCE de cada data.</div></div>'
      + '<select class="form-control" style="width:auto;font-size:12px;" onchange="irsCarregar(this.value)">' + anos.map((a) => '<option' + (a === d.ano ? ' selected' : '') + '>' + a + '</option>').join('') + '</select></div>';
    h += '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:12px;">'
      + '<div><div style="font-size:11px;color:var(--text-3);">Imposto estimado a pagar (taxa de 28%)</div><div style="font-size:20px;font-weight:700;">' + eur(d.imposto_estimado_a_pagar) + '</div></div>'
      + '<div><div style="font-size:11px;color:var(--text-3);">Saldo de mais-valias</div><div style="font-size:20px;font-weight:700;">' + eur(d.mais_valias.saldo) + '</div></div></div>';
    if (d.avisos.length) h += '<div style="margin-top:12px;padding:8px 12px;border-left:3px solid var(--warning,#d9a441);background:rgba(217,164,65,.08);font-size:12px;">' + d.avisos.map(e).join('<br>') + '</div>';

    h += titulo('Mais-valias', '(vendas, compras mais antigas primeiro)');
    h += d.mais_valias.vendas.length
      ? tabela([th('Título'), th('País'), th('Aquisição'), th('Venda'), th('Qtd.', 1), th('Realização', 1), th('Aquisição', 1), th('Despesas', 1), th('Resultado', 1)],
          d.mais_valias.vendas.map((v) => '<tr>' + td(e(v.ticker)) + td(e(v.pais)) + td(v.data_compra ? fmtData(v.data_compra) : '<span style="color:var(--danger)">sem compra</span>') + td(fmtData(v.data_venda)) + td(v.quantidade, 1) + td(eur(v.valor_realizacao), 1) + td(eur(v.valor_aquisicao), 1) + td(eur(v.despesas), 1) + td(eur(v.resultado), 1, 'font-weight:600;color:' + (v.resultado >= 0 ? 'var(--success)' : 'var(--danger)')) + '</tr>'))
      : '';
    h += '<div style="font-size:11.5px;color:var(--text-3);">' + e(d.mais_valias.nota) + '</div>';

    h += titulo('Dividendos', '(por país de origem)');
    h += d.dividendos.length ? tabela([th('País'), th('Empresas'), th('Bruto', 1), th('Retido lá fora', 1), th('Retido em PT', 1), th('Imposto PT estimado', 1), th('Declarar')],
      d.dividendos.map((x) => '<tr>' + td(e(x.pais) + ' <span style="color:var(--text-4)">(' + e(x.codigo_pais) + ')</span>') + td(e(x.empresas.join(', '))) + td(eur(x.bruto), 1) + td(eur(x.retido_estrangeiro), 1) + td(eur(x.retido_portugal), 1) + td(eur(x.imposto_pt_estimado), 1) + td(x.declarar ? '<b>Sim</b>' : 'Não') + '</tr>'
        + '<tr><td colspan="7" style="padding:0 8px 8px;font-size:11px;color:var(--text-3);border-bottom:1px solid var(--border);">' + e(x.nota) + '</td></tr>')) : '<div style="font-size:11.5px;color:var(--text-3);">Sem dividendos no ano.</div>';

    h += titulo('Juros');
    h += d.juros.length ? tabela([th('Origem'), th('Bruto', 1), th('Retido', 1), th('Imposto PT estimado', 1), th('Declarar')],
      d.juros.map((j) => '<tr>' + td(e(j.origem)) + td(j.bruto != null ? eur(j.bruto) : eur(j.liquido) + ' <span style="color:var(--text-4)">líq.</span>', 1) + td(eur(j.retido), 1) + td(eur(j.imposto_pt_estimado), 1) + td(j.declarar ? '<b>Sim</b>' : 'Não') + '</tr>'
        + '<tr><td colspan="5" style="padding:0 8px 8px;font-size:11px;color:var(--text-3);border-bottom:1px solid var(--border);">' + e(j.nota) + '</td></tr>')) : '<div style="font-size:11.5px;color:var(--text-3);">Sem juros no ano.</div>';

    const g = d.englobamento;
    h += titulo('Englobar ou não', '(taxa marginal ' + Math.round(g.taxa_marginal * 100) + '%, editável em Pressupostos)');
    h += '<div style="font-size:12px;">Rendimento a declarar: <b>' + eur(g.rendimento) + '</b> · Taxa de 28%: <b>' + eur(g.imposto_taxa_28) + '</b> · Englobando: <b>' + eur(g.imposto_englobando) + '</b> → compensa <b>' + e(g.recomendacao) + '</b></div>'
      + '<div style="font-size:11px;color:var(--text-3);margin-top:4px;">' + e(g.nota) + '</div>';
    h += '<div style="font-size:11px;color:var(--text-4);margin-top:14px;">Os códigos do anexo são indicativos: as fontes divergem (E10/E11; XTB no Anexo G ou J). Confirmar no relatório fiscal anual da XTB e na tabela oficial antes de submeter.</div></div>';
    el.innerHTML = h;
  }
  window.irsCarregar = function (ano) {
    anoActual = Number(ano) || anoActual;
    const el = document.getElementById('irsCard');
    if (!el) return;
    fetch('/api/investimentos/irs?ano=' + anoActual).then((r) => r.json()).then((d) => {
      if (d.erro) { el.innerHTML = '<div class="card" style="padding:14px 18px;margin-top:14px;font-size:12px;color:var(--danger);">IRS do ano: ' + e(d.erro) + '</div>'; return; }
      render(d);
    }).catch(() => { el.innerHTML = ''; });
  };
})();
