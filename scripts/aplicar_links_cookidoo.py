"""Aplica links Cookidoo (pesquisados manualmente/via IA, confirmados por amostragem) às receitas
existentes, por correspondência exacta de nome. Idempotente — só actualiza se o link mudar.

Uso: AUTH_DISABLED=1 python scripts/aplicar_links_cookidoo.py
"""
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
load_dotenv(BASE_DIR / '.env')

from app import create_app
from app.models import db, Receita

LINKS = {
    'Esparguete à bolonhesa': 'https://cookidoo.pt/recipes/recipe/pt-PT/r342766',
    'Bacalhau à Gomes de Sá': 'https://cookidoo.pt/recipes/recipe/pt-PT/r650872',
    'Frango estufado com batata e cenoura': 'https://cookidoo.pt/recipes/recipe/pt-PT/r392616',
    'Feijoada de legumes': 'https://cookidoo.pt/recipes/recipe/pt-PT/r286682',
    'Bifanas com arroz': 'https://cookidoo.pt/created-recipes/public/recipes/pt-PT/01FMMXT1K5E29Y5GZ5R1Q4Y5S4',
    'Bacalhau com grão': 'https://cookidoo.pt/recipes/recipe/pt-PT/r253863',
    'Almôndegas com massa fusilli': 'https://cookidoo.pt/recipes/recipe/pt-PT/r625586',
    'Pescada cozida com grelos e batata': 'https://cookidoo.pt/recipes/recipe/pt-PT/r222628',
    'Moelas guisadas': 'https://cookidoo.pt/recipes/recipe/pt-PT/r492874',
    'Atum grelhado': 'https://cookidoo.pt/recipes/recipe/pt-PT/r83960',
    'Arroz de feijão preto': 'https://cookidoo.pt/recipes/recipe/pt-PT/r647581',
    'Frango com arroz basmati e pimentos': 'https://cookidoo.pt/recipes/recipe/pt-PT/r712765',
    'Omelete de legumes com espinafres': 'https://cookidoo.pt/recipes/recipe/pt-PT/r722703',
    'Fusilli com atum e tomate': 'https://cookidoo.pt/recipes/recipe/pt-PT/r55197',
    'Jardineira de porco': 'https://cookidoo.pt/recipes/recipe/pt-PT/r55830',
    'Salmão no forno': 'https://cookidoo.pt/recipes/recipe/pt-PT/r820671',
    'Coxas de frango no forno': 'https://cookidoo.pt/recipes/recipe/pt-PT/r509359',
    'Caril de grão-de-bico com espinafres': 'https://cookidoo.pt/recipes/recipe/pt-PT/r65881',
    'Empadão de carne': 'https://cookidoo.pt/recipes/recipe/pt-PT/r58148',
    'Pizza caseira': 'https://cookidoo.pt/recipes/recipe/pt-PT/r111207',
    'Costeletas grelhadas': 'https://cookidoo.pt/recipes/recipe/pt-PT/r800631',
    'Panados de frango': 'https://cookidoo.pt/recipes/recipe/pt-PT/r258891',
    'Risotto de cogumelos e espargos': 'https://cookidoo.pt/recipes/recipe/pt-PT/r658174',
    'Peixe com natas': 'https://cookidoo.pt/recipes/recipe/pt-PT/r35010',
    'Empanada': 'https://cookidoo.pt/recipes/recipe/pt-PT/r562335',
    'Sopa de legumes com feijão manteiga': 'https://cookidoo.pt/created-recipes/public/recipes/pt-PT/01J8TS7SEXDRN1SPAKDEAW16K3',
    'Caldo de grelos com batata': 'https://cookidoo.pt/recipes/recipe/pt-PT/r556857',
    'Creme de abóbora, cenoura e courgette': 'https://cookidoo.pt/recipes/recipe/pt/r499872',
    'Sopa de espinafres com batata e alho-francês': 'https://cookidoo.pt/recipes/recipe/pt-PT/r623446',
}


def run():
    app = create_app()
    with app.app_context():
        actualizadas, nao_encontradas = 0, []
        for nome, link in LINKS.items():
            receita = Receita.query.filter(db.func.lower(Receita.nome) == nome.lower()).first()
            if not receita:
                nao_encontradas.append(nome)
                continue
            if receita.link_cookidoo != link:
                receita.link_cookidoo = link
                actualizadas += 1
        db.session.commit()
        print(f"✓ {actualizadas} receitas actualizadas com link Cookidoo.")
        if nao_encontradas:
            print(f"· Não encontradas na BD (nome não corresponde): {nao_encontradas}")


if __name__ == '__main__':
    run()
