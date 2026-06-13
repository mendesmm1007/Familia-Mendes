"""FIRE, Net Worth e Objetivos — lógica de produto.

Não toca em nenhuma tabela existente — usa NetworthSnapshot e Objetivo (novas, Secção 2).
"""
import math
import random
import json
from datetime import date
from ..models import db, NetworthSnapshot, Objetivo
from .money import centimos_to_eur


# ── Net Worth ────────────────────────────────────────

def networth_snapshot_upsert(mes: str, grupo: str, rubrica: str, valor_centimos: int):
    """Upsert de uma rubrica num mês."""
    snap = NetworthSnapshot.query.filter_by(mes=mes, rubrica=rubrica).first()
    if snap:
        snap.valor_centimos = valor_centimos
        snap.grupo = grupo
    else:
        snap = NetworthSnapshot(mes=mes, grupo=grupo, rubrica=rubrica,
                                valor_centimos=valor_centimos)
        db.session.add(snap)
    db.session.commit()
    return snap.to_dict()


def networth_actual():
    """Net Worth do último mês com dados."""
    snaps = NetworthSnapshot.query.all()
    if not snaps:
        return {'ativos': 0.0, 'passivos': 0.0, 'total': 0.0, 'mes': None}
    ult = max(s.mes for s in snaps)
    rows = [s for s in snaps if s.mes == ult]
    ativos = sum(s.valor_centimos for s in rows if s.grupo == 'ativo')
    passivos = sum(s.valor_centimos for s in rows if s.grupo == 'passivo')
    return {
        'ativos': centimos_to_eur(ativos),
        'passivos': centimos_to_eur(passivos),
        'total': centimos_to_eur(ativos - passivos),
        'mes': ult,
    }


def networth_serie():
    """Série temporal de net worth por mês — para gráfico de evolução."""
    snaps = NetworthSnapshot.query.all()
    if not snaps:
        return []
    meses = sorted(set(s.mes for s in snaps))
    serie = []
    for m in meses:
        rows = [s for s in snaps if s.mes == m]
        ativos = sum(s.valor_centimos for s in rows if s.grupo == 'ativo')
        passivos = sum(s.valor_centimos for s in rows if s.grupo == 'passivo')
        serie.append({
            'mes': m,
            'ativos': centimos_to_eur(ativos),
            'passivos': centimos_to_eur(passivos),
            'total': centimos_to_eur(ativos - passivos),
        })
    return serie


def networth_mes(mes: str):
    """Rubricas de um mês específico, agrupadas."""
    snaps = NetworthSnapshot.query.filter_by(mes=mes).all()
    por_grupo = {'ativo': [], 'passivo': []}
    for s in snaps:
        por_grupo[s.grupo].append({
            'rubrica': s.rubrica,
            'valor': centimos_to_eur(s.valor_centimos),
            'valor_centimos': s.valor_centimos,
        })
    ativos = sum(s.valor_centimos for s in snaps if s.grupo == 'ativo')
    passivos = sum(s.valor_centimos for s in snaps if s.grupo == 'passivo')
    return {
        'mes': mes,
        'ativos_lista': sorted(por_grupo['ativo'], key=lambda x: -x['valor_centimos']),
        'passivos_lista': sorted(por_grupo['passivo'], key=lambda x: -x['valor_centimos']),
        'ativos': centimos_to_eur(ativos),
        'passivos': centimos_to_eur(passivos),
        'total': centimos_to_eur(ativos - passivos),
    }


# ── Objetivos ────────────────────────────────────────

OBJETIVOS_PADRAO = {
    'fundo_emergencia': {
        'meses': 6,
        'despesa_mensal': 2000,
        'poupado': 0,
    },
    'fire': {
        'ano_actual': date.today().year,
        'idade': 30,
        'saldo_actual': 0,
        'contribuicao_anual': 12000,
        'aumento_anual': 0.02,
        'gastos_anuais': 24000,
        'swr': 0.04,
        'retorno': 0.07,
        'inflacao': 0.025,
    },
    'net_worth_objetivo': 500000,
}


def objetivo_get(chave: str):
    """Devolve o payload de um objetivo. Cria com defaults se não existir."""
    obj = Objetivo.query.filter_by(chave=chave).first()
    if obj:
        return json.loads(obj.payload_json)
    default = OBJETIVOS_PADRAO.get(chave, {})
    obj = Objetivo(chave=chave, payload_json=json.dumps(default))
    db.session.add(obj)
    db.session.commit()
    return default


def objetivo_set(chave: str, payload: dict):
    """Upsert de um objetivo."""
    obj = Objetivo.query.filter_by(chave=chave).first()
    if obj:
        obj.payload_json = json.dumps(payload)
    else:
        obj = Objetivo(chave=chave, payload_json=json.dumps(payload))
        db.session.add(obj)
    db.session.commit()
    return payload


def objetivos_todos():
    """Devolve todos os objetivos como dict {chave: payload}."""
    for chave in OBJETIVOS_PADRAO:
        objetivo_get(chave)
    objs = Objetivo.query.all()
    return {o.chave: json.loads(o.payload_json) for o in objs}


# ── Fundo de Emergência ──────────────────────────────

def calcular_fundo_emergencia():
    fe = objetivo_get('fundo_emergencia')
    meses = float(fe.get('meses') or 6)
    despesa = float(fe.get('despesa_mensal') or 0)
    poupado = float(fe.get('poupado') or 0)
    objetivo = meses * despesa
    progresso = (poupado / objetivo) if objetivo > 0 else 0
    falta = max(0.0, objetivo - poupado)
    return {
        'meses_cobertura': meses,
        'despesa_mensal': despesa,
        'poupado': poupado,
        'objetivo': objetivo,
        'falta': round(falta, 2),
        'progresso_pct': round(min(progresso * 100, 100), 1),
    }


# ── Projeção FIRE ────────────────────────────────────

def projecao_fire(params: dict = None):
    """Projeção FIRE determinística para 40 anos."""
    if params is None:
        params = objetivo_get('fire')
    swr = float(params.get('swr') or 0.04)
    gastos = float(params.get('gastos_anuais') or 0)
    fire_number = gastos / swr if swr > 0 else 0
    saldo = float(params.get('saldo_actual') or 0)
    contrib = float(params.get('contribuicao_anual') or 0)
    retorno = float(params.get('retorno') or 0.07)
    aumento = float(params.get('aumento_anual') or 0.02)
    ano_actual = int(params.get('ano_actual') or date.today().year)
    idade = int(params.get('idade') or 30)
    rows = []
    anos_para_fi = None
    for i in range(40):
        inicio = saldo
        crescimento = inicio * retorno
        fim = inicio + contrib + crescimento
        fi_ratio = fim / fire_number if fire_number > 0 else 0
        rows.append({
            'ano': ano_actual + i,
            'idade': idade + i,
            'inicio': round(inicio, 2),
            'contrib': round(contrib, 2),
            'crescimento': round(crescimento, 2),
            'fim': round(fim, 2),
            'fi_ratio': round(fi_ratio, 4),
        })
        if anos_para_fi is None and fire_number > 0 and fim >= fire_number:
            anos_para_fi = i
        saldo = fim
        contrib = contrib * (1 + aumento)
    return {
        'fire_number': round(fire_number, 2),
        'anos_para_fi': anos_para_fi,
        'idade_fi': (idade + anos_para_fi) if anos_para_fi is not None else None,
        'rows': rows,
    }


def monte_carlo_fire(params: dict = None, n: int = 1000, sigma: float = 0.16, horizonte: int = 40):
    """Monte Carlo FIRE — P10/P50/P90 do saldo final (Box-Muller, sem dependências)."""
    if params is None:
        params = objetivo_get('fire')
    base = float(params.get('saldo_actual') or 0)
    contrib0 = float(params.get('contribuicao_anual') or 0)
    retorno = float(params.get('retorno') or 0.07)
    aumento = float(params.get('aumento_anual') or 0.02)
    finais = []
    for _ in range(n):
        saldo = base
        contrib = contrib0
        for _ano in range(horizonte):
            u1 = random.random() or 1e-10
            u2 = random.random()
            z = math.sqrt(-2 * math.log(u1)) * math.cos(2 * math.pi * u2)
            r = max(-0.95, retorno + sigma * z)
            saldo = saldo * (1 + r) + contrib
            contrib *= (1 + aumento)
        finais.append(saldo)
    finais.sort()
    return {
        'p10': round(finais[int(n * 0.10)], 2),
        'p50': round(finais[int(n * 0.50)], 2),
        'p90': round(finais[int(n * 0.90)], 2),
        'simulacoes': n,
        'sigma': sigma,
        'horizonte': horizonte,
    }
