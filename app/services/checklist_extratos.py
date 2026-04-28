"""Detector de extractos em falta.

Para cada conta conhecida, calcula a cobertura mensal de transacções importadas
e identifica meses em falta:
  - 'importado'         → mês com transacções importadas
  - 'gap_no_meio'       → mês entre primeiro e último coberto sem transacções (crítico)
  - 'em_falta_urgente'  → mês passado completo após ultimo_mes_coberto (atrasado)
  - 'em_curso'          → mês actual (extracto pode estar a chegar)
  - 'antes_inicio'      → anterior ao primeiro mês coberto (irrelevante)
"""
from datetime import date
from collections import defaultdict
from sqlalchemy import extract, func
from ..models import db, Transacao, Importacao
from .seed import CONTAS_CONHECIDAS


def _ano_mes_expr(coluna):
    """Devolve expressão SQL portátil para formatar data em 'YYYY-MM'."""
    from ..config import Config
    if Config.is_postgres():
        return func.to_char(coluna, 'YYYY-MM')
    return func.strftime('%Y-%m', coluna)


def _ym(d):
    return f'{d.year}-{d.month:02d}'


def _mes_anterior(ym):
    a, m = map(int, ym.split('-'))
    if m == 1:
        return f'{a - 1}-12'
    return f'{a}-{m-1:02d}'


def _proximo_mes(ym):
    a, m = map(int, ym.split('-'))
    if m == 12:
        return f'{a + 1}-01'
    return f'{a}-{m + 1:02d}'


def _gerar_meses(inicio, fim):
    """Sequência de meses YYYY-MM entre inicio e fim (inclusive)."""
    meses = []
    actual = inicio
    while actual <= fim:
        meses.append(actual)
        actual = _proximo_mes(actual)
    return meses


def _label_mes_pt(ym):
    nomes = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
             'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
    a, m = ym.split('-')
    return f'{nomes[int(m) - 1]} {a}'


def _bloco_continuo_mais_recente(meses_cobertos):
    """Devolve o sub-conjunto de meses_cobertos que forma o bloco contínuo
    mais recente (ignora 'ilhas' antigas separadas por gaps > 2 meses)."""
    if not meses_cobertos:
        return []
    ordenados = sorted(meses_cobertos)
    blocos = [[ordenados[0]]]
    for ym in ordenados[1:]:
        anterior = blocos[-1][-1]
        # Calcular distância em meses
        a1, m1 = map(int, anterior.split('-'))
        a2, m2 = map(int, ym.split('-'))
        dist = (a2 - a1) * 12 + (m2 - m1)
        if dist <= 2:  # tolera 1 mês de gap (pode ser legítimo)
            blocos[-1].append(ym)
        else:
            blocos.append([ym])
    return blocos[-1]


def analisar_cobertura_extratos():
    hoje = date.today()
    ym_hoje = _ym(hoje)

    # Cobertura por conta: ym → contagem
    cobertura = defaultdict(lambda: defaultdict(int))
    for conta, mes, n in db.session.query(
        Transacao.conta,
        _ano_mes_expr(Transacao.data),
        func.count(Transacao.id),
    ).filter(Transacao.importada == True).group_by(Transacao.conta, _ano_mes_expr(Transacao.data)).all():
        cobertura[conta][mes] = n

    resultado = {}
    for conta, (descritivo, tipo) in CONTAS_CONHECIDAS.items():
        meses_cobertos_todos = sorted(cobertura.get(conta, {}).keys())
        # Restringir ao bloco contínuo mais recente — ignora ilhas antigas
        meses_cobertos = _bloco_continuo_mais_recente(meses_cobertos_todos)
        if not meses_cobertos:
            resultado[conta] = {
                'descritivo': descritivo,
                'tipo': tipo,
                'primeiro_mes': None, 'ultimo_mes': None,
                'estados_por_mes': {},
                'em_falta_lista': [],
                'sem_dados': True,
                'periodicidade_dia_tipico': None,
            }
            continue

        primeiro = meses_cobertos[0]
        ultimo = meses_cobertos[-1]

        # Esperados: do primeiro até ao mês actual
        esperados = _gerar_meses(primeiro, ym_hoje)
        cobertos_set = set(meses_cobertos)

        estados = {}
        em_falta_lista = []
        for ym in esperados:
            n_trans = cobertura.get(conta, {}).get(ym, 0)
            if n_trans > 0:
                estados[ym] = 'importado'
            elif ym <= ultimo:
                estados[ym] = 'gap_no_meio'
                em_falta_lista.append({
                    'mes': ym, 'estado': 'gap_no_meio',
                    'label': _label_mes_pt(ym),
                    'prioridade': 'critica',
                })
            elif ym == ym_hoje:
                estados[ym] = 'em_curso'
                em_falta_lista.append({
                    'mes': ym, 'estado': 'em_curso',
                    'label': _label_mes_pt(ym),
                    'prioridade': 'em_curso',
                })
            else:
                estados[ym] = 'em_falta_urgente'
                em_falta_lista.append({
                    'mes': ym, 'estado': 'em_falta_urgente',
                    'label': _label_mes_pt(ym),
                    'prioridade': 'urgente',
                })

        resultado[conta] = {
            'descritivo': descritivo,
            'tipo': tipo,
            'primeiro_mes': primeiro,
            'primeiro_mes_label': _label_mes_pt(primeiro),
            'ultimo_mes': ultimo,
            'ultimo_mes_label': _label_mes_pt(ultimo),
            'meses_cobertos': len(meses_cobertos),
            'estados_por_mes': estados,
            'em_falta_lista': em_falta_lista,
            'sem_dados': False,
            'periodicidade_dia_tipico': _periodicidade_dia_tipico(conta),
        }

    return resultado


def _periodicidade_dia_tipico(conta):
    """Detecta o dia médio do mês em que o utilizador costuma importar
    extractos desta conta (p/ widget 'próximo extracto esperado em X dias').
    """
    importacoes = Importacao.query.filter_by(banco=conta, tipo='extrato').all()
    dias = [i.importada_em.day for i in importacoes if i.importada_em]
    if not dias:
        return None
    return round(sum(dias) / len(dias))


def lista_accionavel():
    """Lista plana ordenada por prioridade. Cada item é accionável (botão Importar)."""
    cobertura = analisar_cobertura_extratos()
    lista = []
    for conta, det in cobertura.items():
        if det['sem_dados']:
            continue
        for item in det['em_falta_lista']:
            lista.append({
                'conta': conta,
                'descritivo_conta': det['descritivo'],
                'tipo_conta': det['tipo'],
                'mes': item['mes'],
                'label_mes': item['label'],
                'estado': item['estado'],
                'prioridade': item['prioridade'],
                'titulo': f"{det['descritivo']} · {item['label']}",
                'url_importar': f"/importar?banco={conta}",
            })
    # Ordenar: critica > urgente > em_curso. Dentro de cada, mais antigo primeiro.
    ordem = {'critica': 0, 'urgente': 1, 'em_curso': 2}
    lista.sort(key=lambda x: (ordem.get(x['prioridade'], 9), x['mes']))
    return lista


def resumo_global():
    cobertura = analisar_cobertura_extratos()
    contas_com_dados = [c for c in cobertura.values() if not c['sem_dados']]
    contas_sem_dados = [(k, v) for k, v in cobertura.items() if v['sem_dados']]

    total_urgente = 0
    total_em_curso = 0
    total_gaps = 0
    for c in contas_com_dados:
        for item in c['em_falta_lista']:
            if item['prioridade'] == 'urgente':
                total_urgente += 1
            elif item['prioridade'] == 'em_curso':
                total_em_curso += 1
            elif item['prioridade'] == 'critica':
                total_gaps += 1

    return {
        'total_em_falta_urgente': total_urgente,
        'total_em_curso': total_em_curso,
        'total_gaps_no_meio': total_gaps,
        'contas_com_dados': len(contas_com_dados),
        'contas_sem_dados': [k for k, _ in contas_sem_dados],
        'por_conta': cobertura,
        'lista_accionavel': lista_accionavel(),
    }
