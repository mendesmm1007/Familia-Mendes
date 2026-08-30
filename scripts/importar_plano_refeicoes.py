"""Importa o plano de 30 jantares (levantamento de 30/08/2026) para o plano mensal do módulo Casa.

Dia 1 do plano = 30/08/2026. Só jantares — os almoços ficam por preencher (sobras/sopa/doses da
arca, por decisão do utilizador). As 4 sugestões de sopa entram como receitas soltas, sem data.

Idempotente: por (data, tipo) e por nome de receita — corre outra vez sem duplicar.
Uso: AUTH_DISABLED=1 python scripts/importar_plano_refeicoes.py
"""
import json
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import Optional

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
load_dotenv(BASE_DIR / '.env')

from app import create_app
from app.models import db, Receita, RefeicaoPlaneada

DATA_INICIO = date(2026, 8, 30)
PORCOES_BASE = 3  # 2 adultos + 1 criança de 2 anos


def _notas(refeicao: dict) -> Optional[str]:
    partes = []
    if refeicao.get('acompanhamento'):
        partes.append(f"Acompanhamento: {refeicao['acompanhamento']}")
    if refeicao.get('origem'):
        partes.append(f"Origem: {refeicao['origem']}")
    if refeicao.get('notas'):
        partes.append(refeicao['notas'])
    return '. '.join(partes) or None


def _obter_ou_criar_receita(nome: str, notas: Optional[str]) -> Receita:
    receita = Receita.query.filter(db.func.lower(Receita.nome) == nome.strip().lower()).first()
    if receita:
        return receita
    receita = Receita(nome=nome.strip(), porcoes_base=PORCOES_BASE, notas=notas)
    db.session.add(receita)
    db.session.flush()
    return receita


def run():
    app = create_app()
    with app.app_context():
        dados = json.loads((BASE_DIR / 'scripts' / 'seed_data' / 'plano_refeicoes_30dias.json').read_text(encoding='utf-8'))

        criados, ja_existiam = 0, 0
        for r in dados['refeicoes']:
            data_refeicao = DATA_INICIO + timedelta(days=r['dia'] - 1)
            if RefeicaoPlaneada.query.filter_by(data=data_refeicao, tipo='Jantar').first():
                ja_existiam += 1
                continue
            receita = _obter_ou_criar_receita(r['prato'], _notas(r))
            db.session.add(RefeicaoPlaneada(data=data_refeicao, tipo='Jantar', receita_id=receita.id, porcoes=PORCOES_BASE))
            criados += 1

        sopas_criadas = 0
        for sopa in dados.get('sopas', []):
            if not Receita.query.filter(db.func.lower(Receita.nome) == sopa.strip().lower()).first():
                db.session.add(Receita(nome=sopa.strip(), porcoes_base=PORCOES_BASE, notas='Sugestão de sopa para almoço (sem data fixa).'))
                sopas_criadas += 1

        db.session.commit()
        print(f"✓ {criados} jantares importados para o calendário ({DATA_INICIO.isoformat()} a {(DATA_INICIO + timedelta(days=29)).isoformat()}).")
        if ja_existiam:
            print(f"· {ja_existiam} dias já tinham jantar planeado — não foram tocados.")
        print(f"✓ {sopas_criadas} receitas de sopa novas adicionadas à biblioteca (sem dia atribuído).")


if __name__ == '__main__':
    run()
