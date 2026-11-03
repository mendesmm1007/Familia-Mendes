"""Grupos de categorias (Nov/2026): coluna categorias.grupo, categorias novas e grupo de cada uma.

Idempotente. Postgres (DATABASE_URL) ou SQLite local (data/financas.db).
O grupo serve a apresentacao (relatorio, pagina de categorias); os rácios continuam a usar camada_maslow.
"""
import os
import sqlite3
import sys

GRUPOS = {
    'Habitação': ['Crédito Casa', 'Condomínio', 'Seguro Vida + Multiriscos', 'Luz', 'Água', 'Internet e tele', 'Empregada'],
    'Alimentação': ['Alimentação'],
    'Transporte': ['Gasóleo', 'Portagens', 'Estacionamento', 'Estacionamento Hospital', 'Seguro Carro', 'IUC/Oficina', 'Multas'],
    'Filhos': ['Educação', 'Maternidade Descomplicada', 'Roupa e brinquedos (filhos)'],
    'Pessoal': ['Saúde/Farmácia', 'Cabeleireiro/Produtos Beleza', 'Lojas Roupa', 'Exercício'],
    'Estilo de vida': ['Restaurantes/Cafés', 'Café no trabalho', 'Take-away', 'Lazer', 'Viagens', 'Festas',
                       'Prendas Oferecidas', 'Decoração'],
    'Subscrições': ['Subscrições', 'Seguro iPhone'],
    'Somnium': ['Somnium Properties', 'Reembolso Somnium Properties'],
    'Financeiro': ['Comissões Bancárias', 'Imposto Selo Cartão', 'Impostos', 'Ajuste de Reconciliação'],
    'Outros': ['Outros', 'Levantamentos', 'Transferências para Terceiros'],
    'Movimentos internos': ['Transferências Internas', 'Créditos', 'Empréstimos', 'Operações de Capital'],
    'Rendimentos': ['Salário Hospital', 'Consultas Ana', 'Consulta Amamentação', 'Dividendos', 'Rendas', 'Prendas',
                    'Transferências', 'Reembolsos'],
}
# 'Outros' existe como saida e como entrada: a de entrada fica em Rendimentos.
GRUPO_ENTRADA_OUTROS = 'Rendimentos'

NOVAS = [
    # nome, cor, icone, camada_maslow, peso_hedonico
    ('Café no trabalho', '#f59e0b', '☕', 3, 0.7),
    ('Take-away', '#f43f5e', '🥡', 3, 0.9),
    ('Roupa e brinquedos (filhos)', '#ec4899', '🧸', 2, 0.4),
]
# Seguro de equipamento nao e essencial: passa ao bloco Estilo de vida.
CAMADAS = {'Seguro iPhone': (3, 0.6)}


def ligar():
    url = os.environ.get('DATABASE_URL', '')
    if url.startswith('postgres'):
        import psycopg2
        return psycopg2.connect(url), '%s', True
    return sqlite3.connect(os.path.join(os.path.dirname(__file__), '..', 'data', 'financas.db')), '?', False


def main():
    con, p, pg = ligar()
    cur = con.cursor()
    if pg:
        cur.execute("ALTER TABLE categorias ADD COLUMN IF NOT EXISTS grupo VARCHAR(40)")
    else:
        cur.execute("PRAGMA table_info(categorias)")
        if 'grupo' not in [r[1] for r in cur.fetchall()]:
            cur.execute("ALTER TABLE categorias ADD COLUMN grupo VARCHAR(40)")

    for nome, cor, icone, camada, peso in NOVAS:
        cur.execute(f"SELECT id FROM categorias WHERE nome = {p} AND tipo = 'saida'", (nome,))
        if not cur.fetchone():
            cur.execute(
                f"INSERT INTO categorias (nome, tipo, cor, icone, sistema, fixa, camada_maslow, peso_hedonico, criada_em) "
                f"VALUES ({p}, 'saida', {p}, {p}, {'false' if pg else 0}, {'false' if pg else 0}, {p}, {p}, CURRENT_TIMESTAMP)",
                (nome, cor, icone, camada, peso))
            print('  + categoria', nome)

    for nome, (camada, peso) in CAMADAS.items():
        cur.execute(f"UPDATE categorias SET camada_maslow = {p}, peso_hedonico = {p} WHERE nome = {p}", (camada, peso, nome))

    for grupo, nomes in GRUPOS.items():
        for nome in nomes:
            # TRIM: ha nomes gravados com espaco final (ex.: 'Maternidade Descomplicada ').
            cur.execute(f"UPDATE categorias SET grupo = {p} WHERE TRIM(nome) = {p} AND NOT (nome = 'Outros' AND tipo = 'entrada')",
                        (grupo, nome))
    cur.execute(f"UPDATE categorias SET grupo = {p} WHERE nome = 'Outros' AND tipo = 'entrada'", (GRUPO_ENTRADA_OUTROS,))

    cur.execute("SELECT nome, tipo FROM categorias WHERE grupo IS NULL")
    sem = cur.fetchall()
    con.commit()
    print('Categorias sem grupo:', sem or 'nenhuma')
    return 1 if sem else 0


if __name__ == '__main__':
    sys.exit(main())
