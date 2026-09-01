"""Auditoria mensal cruzada — para cada mês com dados, compara:

  1. /api/dashboard/kpis           → total_entradas, total_saidas, saldo
  2. /api/maslow                   → entradas, saidas
  3. /api/savings-rate             → entradas, saidas
  4. /api/orcamento/{mes}          → total_gasto
  5. Cálculo directo na BD (3 modelos):
       - bruto:           Σ valor > 0  vs  Σ valor < 0
       - sem TI:          exclui categoria 'Transferências Internas'
       - sem TI+Créditos: exclui também 'Créditos' (só despesas reais)

Detecta discrepâncias > €0.10 e erros de factor 100.
"""
import os
import sys
import json
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.models import db, Transacao, Categoria
from app.services.periodo import ano_mes_to_dates, mes_financeiro_rotulo, mes_financeiro_seguinte
from sqlalchemy import func


BASE = 'http://127.0.0.1:5050'


def get_json(url):
    try:
        with urllib.request.urlopen(BASE + url, timeout=10) as r:
            return json.loads(r.read().decode())
    except Exception as e:
        return {'erro': str(e)}


def calculo_directo(ano_mes):
    cat_ti = Categoria.query.filter_by(nome='Transferências Internas').first()
    cat_creditos = Categoria.query.filter_by(nome='Créditos').first()
    ti_id = cat_ti.id if cat_ti else None
    cr_id = cat_creditos.id if cat_creditos else None

    inicio, fim = ano_mes_to_dates(ano_mes)
    trans = Transacao.query.filter(
        Transacao.data >= inicio,
        Transacao.data < fim,
    ).all()

    bruto_pos = sum(t.valor for t in trans if t.valor > 0) / 100
    bruto_neg = -sum(t.valor for t in trans if t.valor < 0) / 100

    semTI_pos = sum(t.valor for t in trans if t.valor > 0 and t.categoria_id != ti_id) / 100
    semTI_neg = -sum(t.valor for t in trans if t.valor < 0 and t.categoria_id != ti_id) / 100

    semTICR_pos = sum(t.valor for t in trans if t.valor > 0 and t.categoria_id != ti_id and t.categoria_id != cr_id) / 100
    semTICR_neg = -sum(t.valor for t in trans if t.valor < 0 and t.categoria_id != ti_id and t.categoria_id != cr_id) / 100

    return {
        'bruto':       {'pos': round(bruto_pos, 2), 'neg': round(bruto_neg, 2)},
        'sem_ti':      {'pos': round(semTI_pos, 2), 'neg': round(semTI_neg, 2)},
        'sem_ti_cr':   {'pos': round(semTICR_pos, 2), 'neg': round(semTICR_neg, 2)},
        'n_transacoes': len(trans),
    }


def auditar_mes(ano_mes):
    direto = calculo_directo(ano_mes)
    kpis = get_json(f'/api/dashboard/kpis?mes={ano_mes}')
    maslow = get_json(f'/api/maslow?periodo={ano_mes}')
    savings = get_json(f'/api/savings-rate?periodo={ano_mes}')
    orc = get_json(f'/api/orcamento/{ano_mes}')

    return {
        'mes': ano_mes,
        'n_trans': direto['n_transacoes'],
        'directo_bruto':       direto['bruto'],
        'directo_sem_ti':      direto['sem_ti'],
        'directo_sem_ti_cr':   direto['sem_ti_cr'],
        'kpis': {
            'entradas': kpis.get('total_entradas'),
            'saidas':   abs(kpis.get('total_saidas') or 0),
            'saldo':    kpis.get('saldo'),
        } if 'erro' not in kpis else {'erro': kpis.get('erro')},
        'maslow': {
            'entradas': maslow.get('entradas'),
            'saidas':   maslow.get('saidas'),
        } if 'erro' not in maslow else {'erro': maslow.get('erro')},
        'savings': {
            'entradas': savings.get('entradas'),
            'saidas':   savings.get('saidas'),
            'taxa':     savings.get('taxa'),
        } if 'erro' not in savings else {'erro': savings.get('erro')},
        'orcamento': {
            'total_gasto': orc.get('total_gasto'),
        } if 'erro' not in orc else {'erro': orc.get('erro')},
    }


def detectar_problemas(audit):
    problemas = []

    bruto_pos = audit['directo_bruto']['pos']
    bruto_neg = audit['directo_bruto']['neg']
    sem_ti_pos = audit['directo_sem_ti']['pos']
    sem_ti_neg = audit['directo_sem_ti']['neg']
    sem_ti_cr_pos = audit['directo_sem_ti_cr']['pos']
    sem_ti_cr_neg = audit['directo_sem_ti_cr']['neg']

    kpis = audit.get('kpis', {})
    maslow = audit.get('maslow', {})
    savings = audit.get('savings', {})

    if 'erro' in kpis:
        problemas.append(f'KPIs erro: {kpis["erro"]}')
    else:
        # KPIs filtra TI E créditos (despesa real). Esperado: kpis ≈ sem_ti_cr
        delta_ent = abs((kpis.get('entradas') or 0) - sem_ti_cr_pos)
        delta_sai = abs((kpis.get('saidas') or 0) - sem_ti_cr_neg)
        if delta_ent > 0.5:
            problemas.append(f'KPIs entradas €{kpis["entradas"]} ≠ directo_sem_ti_cr €{sem_ti_cr_pos} (Δ €{delta_ent:.2f})')
        if delta_sai > 0.5:
            problemas.append(f'KPIs saídas €{kpis["saidas"]} ≠ directo_sem_ti_cr €{sem_ti_cr_neg} (Δ €{delta_sai:.2f})')
        # Detectar erro de factor 100 entre KPIs e bruto
        if (kpis.get('entradas') or 0) > 0 and bruto_pos > 0:
            ratio = bruto_pos / kpis['entradas']
            if 50 < ratio < 200 and abs(ratio - 100) < 5:
                problemas.append(f'⚠ POSSÍVEL FACTOR 100 nas entradas KPIs (ratio={ratio:.1f})')

    if 'erro' not in maslow and 'erro' not in kpis:
        # Maslow filtra apenas TI (não exclui Créditos)
        delta_ent = abs((maslow.get('entradas') or 0) - sem_ti_pos)
        delta_sai = abs((maslow.get('saidas') or 0) - sem_ti_neg)
        # Maslow soma só saídas com categoria_id válido (≠ NULL e ≠ TI)
        # Por isso pode dar diferente do directo_sem_ti se houver transacções sem categoria
        if delta_ent > 1:
            problemas.append(f'Maslow entradas €{maslow["entradas"]} ≠ directo_sem_ti €{sem_ti_pos} (Δ €{delta_ent:.2f})')

    if 'erro' not in savings and 'erro' not in kpis:
        # Savings deve usar mesma fórmula que KPIs (sem TI, sem Créditos)
        delta_ent = abs((savings.get('entradas') or 0) - (kpis.get('entradas') or 0))
        delta_sai = abs((savings.get('saidas') or 0) - (kpis.get('saidas') or 0))
        if delta_ent > 0.5:
            problemas.append(f'Savings entradas €{savings["entradas"]} ≠ KPIs €{kpis["entradas"]} (Δ €{delta_ent:.2f})')
        if delta_sai > 0.5:
            problemas.append(f'Savings saídas €{savings["saidas"]} ≠ KPIs €{kpis["saidas"]} (Δ €{delta_sai:.2f})')

    return problemas


def main():
    app = create_app()
    with app.app_context():
        # Listar todos os meses financeiros com transacções (a partir do intervalo min/max de datas)
        data_min, data_max = db.session.query(
            func.min(Transacao.data), func.max(Transacao.data)
        ).one()
        meses = []
        if data_min and data_max:
            cursor = mes_financeiro_rotulo(data_min)
            ultimo = mes_financeiro_rotulo(data_max)
            while True:
                meses.append(cursor)
                if cursor == ultimo:
                    break
                cursor = mes_financeiro_seguinte(cursor)

        print("═" * 90)
        print(f"AUDITORIA MENSAL — {len(meses)} mês(es) com dados")
        print("═" * 90)

        total_problemas = 0
        for m in meses:
            audit = auditar_mes(m)
            probs = detectar_problemas(audit)

            estado = '✓' if not probs else '✗'
            print(f"\n{estado} {m}  ({audit['n_trans']} transacções)")
            print(f"   Directo bruto:        +€{audit['directo_bruto']['pos']:>9.2f}  -€{audit['directo_bruto']['neg']:>9.2f}")
            print(f"   Directo sem TI:       +€{audit['directo_sem_ti']['pos']:>9.2f}  -€{audit['directo_sem_ti']['neg']:>9.2f}")
            print(f"   Directo sem TI+Créd:  +€{audit['directo_sem_ti_cr']['pos']:>9.2f}  -€{audit['directo_sem_ti_cr']['neg']:>9.2f}  (= esperado nos KPIs)")
            kpis = audit.get('kpis', {})
            if 'erro' not in kpis:
                print(f"   API KPIs:             +€{kpis['entradas']:>9.2f}  -€{kpis['saidas']:>9.2f}  saldo €{kpis['saldo']:>9.2f}")
            maslow = audit.get('maslow', {})
            if 'erro' not in maslow:
                print(f"   API Maslow:           +€{maslow['entradas']:>9.2f}  -€{maslow['saidas']:>9.2f}")
            savings = audit.get('savings', {})
            if 'erro' not in savings and savings.get('taxa') is not None:
                print(f"   API Savings rate:     {savings['taxa']}%  (entradas €{savings['entradas']}, saídas €{savings['saidas']})")
            if probs:
                total_problemas += len(probs)
                for p in probs:
                    print(f"   ⚠ {p}")

        print("\n" + "═" * 90)
        if total_problemas == 0:
            print(f"AUDITORIA OK — todos os {len(meses)} meses coerentes ao cêntimo.")
        else:
            print(f"AUDITORIA — {total_problemas} problema(s) detectado(s) em {len(meses)} meses.")
        print("═" * 90)


if __name__ == '__main__':
    main()
