"""Lógica do módulo Casa: cruza refeições planeadas + inventário para gerar a lista de compras."""
from datetime import datetime, date
from typing import Optional
import calendar

from ..models import db, RefeicaoPlaneada, ItemInventario, ItemListaCompras


def _chave(nome, unidade):
    return (nome.strip().lower(), (unidade or '').strip().lower())


def recalcular_lista_compras(mes: Optional[str] = None):
    """Regenera os itens de origem='auto' da lista de compras.

    Soma os ingredientes das refeições planeadas do mês (escalados pelas
    porções de cada refeição face às porções-base da receita), subtrai o
    que já existe no inventário (match por nome+unidade, case-insensitive)
    e substitui os itens automáticos ainda não comprados. Itens manuais e
    itens já comprados nunca são tocados.
    """
    if mes:
        ano, mm = (int(x) for x in mes.split('-'))
    else:
        hoje = date.today()
        ano, mm = hoje.year, hoje.month
    primeiro_dia = date(ano, mm, 1)
    ultimo_dia = date(ano, mm, calendar.monthrange(ano, mm)[1])

    refeicoes = (
        RefeicaoPlaneada.query
        .filter(RefeicaoPlaneada.data >= primeiro_dia, RefeicaoPlaneada.data <= ultimo_dia)
        .filter(RefeicaoPlaneada.receita_id.isnot(None))
        .all()
    )

    necessario = {}  # (nome, unidade) -> {'nome':, 'unidade':, 'quantidade': float}
    for refeicao in refeicoes:
        receita = refeicao.receita
        if not receita or not receita.porcoes_base:
            continue
        fator = (refeicao.porcoes or receita.porcoes_base) / receita.porcoes_base
        for ing in receita.ingredientes:
            chave = _chave(ing.nome, ing.unidade)
            entrada = necessario.setdefault(chave, {'nome': ing.nome, 'unidade': ing.unidade, 'quantidade': 0.0})
            entrada['quantidade'] += ing.quantidade * fator

    inventario_por_chave = {}
    for item in ItemInventario.query.all():
        chave = _chave(item.artigo, item.unidade)
        inventario_por_chave[chave] = inventario_por_chave.get(chave, 0.0) + item.quantidade

    a_comprar = {}
    for chave, dados in necessario.items():
        em_stock = inventario_por_chave.get(chave, 0.0)
        falta = dados['quantidade'] - em_stock
        if falta > 0.001:
            a_comprar[chave] = {'nome': dados['nome'], 'unidade': dados['unidade'], 'quantidade': round(falta, 3)}

    itens_auto_existentes = ItemListaCompras.query.filter_by(origem='auto', comprado=False).all()
    por_chave_existente = {_chave(i.nome, i.unidade): i for i in itens_auto_existentes}

    for chave, item_existente in por_chave_existente.items():
        if chave not in a_comprar:
            db.session.delete(item_existente)

    for chave, dados in a_comprar.items():
        item_existente = por_chave_existente.get(chave)
        if item_existente:
            item_existente.quantidade = dados['quantidade']
        else:
            db.session.add(ItemListaCompras(
                nome=dados['nome'], unidade=dados['unidade'], quantidade=dados['quantidade'],
                origem='auto', comprado=False,
            ))

    db.session.commit()
    return ItemListaCompras.query.order_by(ItemListaCompras.comprado.asc(), ItemListaCompras.categoria.asc()).all()


def marcar_comprado(item: ItemListaCompras, comprado: bool):
    """Ao marcar/desmarcar um item como comprado, ajusta o inventário na mesma proporção."""
    if comprado and not item.comprado:
        sinal = 1
    elif not comprado and item.comprado:
        sinal = -1
    else:
        item.comprado = comprado
        item.comprado_em = datetime.utcnow() if comprado else None
        db.session.commit()
        return item

    inv = ItemInventario.query.filter(
        db.func.lower(ItemInventario.artigo) == item.nome.strip().lower(),
        db.func.lower(ItemInventario.unidade) == (item.unidade or '').strip().lower(),
    ).first()
    if inv:
        inv.quantidade = max(0.0, inv.quantidade + sinal * item.quantidade)
    elif sinal > 0:
        db.session.add(ItemInventario(
            local='Despensa', categoria=item.categoria or 'Outros', artigo=item.nome,
            quantidade=item.quantidade, unidade=item.unidade or 'un.', estado='OK',
        ))

    item.comprado = comprado
    item.comprado_em = datetime.utcnow() if comprado else None
    db.session.commit()
    return item
