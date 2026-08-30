"""Migração: módulo Casa (inventário, receitas, refeições, lista de compras).

Idempotente — cria as tabelas em falta e semeia o inventário a partir do
levantamento de 30/08/2026 (só insere artigos que ainda não existem, por
local+artigo).
Uso: AUTH_DISABLED=1 python scripts/migrate_fase10_casa.py
"""
import json
import os
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
load_dotenv(BASE_DIR / '.env')

from app import create_app
from app.models import db, ItemInventario

TABELAS_POSTGRES = {
    'itens_inventario': """
        CREATE TABLE itens_inventario (
            id SERIAL PRIMARY KEY,
            local VARCHAR(60) NOT NULL,
            categoria VARCHAR(60) NOT NULL,
            artigo VARCHAR(150) NOT NULL,
            quantidade FLOAT NOT NULL DEFAULT 0,
            unidade VARCHAR(40) NOT NULL,
            estado VARCHAR(10) NOT NULL DEFAULT 'OK',
            notas TEXT,
            atualizado_em TIMESTAMP DEFAULT NOW()
        )
    """,
    'receitas': """
        CREATE TABLE receitas (
            id SERIAL PRIMARY KEY,
            nome VARCHAR(150) NOT NULL,
            porcoes_base INTEGER NOT NULL DEFAULT 2,
            notas TEXT,
            criado_em TIMESTAMP DEFAULT NOW()
        )
    """,
    'receita_ingredientes': """
        CREATE TABLE receita_ingredientes (
            id SERIAL PRIMARY KEY,
            receita_id INTEGER NOT NULL REFERENCES receitas(id),
            nome VARCHAR(150) NOT NULL,
            quantidade FLOAT NOT NULL DEFAULT 0,
            unidade VARCHAR(40) NOT NULL
        )
    """,
    'refeicoes_planeadas': """
        CREATE TABLE refeicoes_planeadas (
            id SERIAL PRIMARY KEY,
            data DATE NOT NULL,
            tipo VARCHAR(20) NOT NULL,
            receita_id INTEGER REFERENCES receitas(id),
            nome_livre VARCHAR(150),
            porcoes INTEGER NOT NULL DEFAULT 2
        )
    """,
    'itens_lista_compras': """
        CREATE TABLE itens_lista_compras (
            id SERIAL PRIMARY KEY,
            nome VARCHAR(150) NOT NULL,
            categoria VARCHAR(60),
            quantidade FLOAT NOT NULL DEFAULT 0,
            unidade VARCHAR(40),
            origem VARCHAR(10) NOT NULL DEFAULT 'manual',
            comprado BOOLEAN NOT NULL DEFAULT FALSE,
            criado_em TIMESTAMP DEFAULT NOW(),
            comprado_em TIMESTAMP
        )
    """,
}

TABELAS_SQLITE = {
    'itens_inventario': """
        CREATE TABLE itens_inventario (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            local VARCHAR(60) NOT NULL,
            categoria VARCHAR(60) NOT NULL,
            artigo VARCHAR(150) NOT NULL,
            quantidade FLOAT NOT NULL DEFAULT 0,
            unidade VARCHAR(40) NOT NULL,
            estado VARCHAR(10) NOT NULL DEFAULT 'OK',
            notas TEXT,
            atualizado_em DATETIME
        )
    """,
    'receitas': """
        CREATE TABLE receitas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome VARCHAR(150) NOT NULL,
            porcoes_base INTEGER NOT NULL DEFAULT 2,
            notas TEXT,
            criado_em DATETIME
        )
    """,
    'receita_ingredientes': """
        CREATE TABLE receita_ingredientes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            receita_id INTEGER NOT NULL REFERENCES receitas(id),
            nome VARCHAR(150) NOT NULL,
            quantidade FLOAT NOT NULL DEFAULT 0,
            unidade VARCHAR(40) NOT NULL
        )
    """,
    'refeicoes_planeadas': """
        CREATE TABLE refeicoes_planeadas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            data DATE NOT NULL,
            tipo VARCHAR(20) NOT NULL,
            receita_id INTEGER REFERENCES receitas(id),
            nome_livre VARCHAR(150),
            porcoes INTEGER NOT NULL DEFAULT 2
        )
    """,
    'itens_lista_compras': """
        CREATE TABLE itens_lista_compras (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome VARCHAR(150) NOT NULL,
            categoria VARCHAR(60),
            quantidade FLOAT NOT NULL DEFAULT 0,
            unidade VARCHAR(40),
            origem VARCHAR(10) NOT NULL DEFAULT 'manual',
            comprado BOOLEAN NOT NULL DEFAULT 0,
            criado_em DATETIME,
            comprado_em DATETIME
        )
    """,
}


def seed_inventario():
    caminho = BASE_DIR / 'scripts' / 'seed_data' / 'inventario_casa.json'
    itens = json.loads(caminho.read_text(encoding='utf-8'))
    inseridos = 0
    for dados in itens:
        existente = ItemInventario.query.filter_by(local=dados['local'], artigo=dados['artigo']).first()
        if existente:
            continue
        db.session.add(ItemInventario(
            local=dados['local'], categoria=dados['categoria'], artigo=dados['artigo'],
            quantidade=dados['quantidade'], unidade=dados['unidade'],
            estado=dados.get('estado', 'OK'), notas=dados.get('notas'),
        ))
        inseridos += 1
    db.session.commit()
    return inseridos


def run():
    app = create_app()
    with app.app_context():
        engine = db.engine
        is_pg = str(engine.url).startswith('postgresql')
        tabelas = TABELAS_POSTGRES if is_pg else TABELAS_SQLITE
        with engine.connect() as conn:
            if is_pg:
                existentes = {r[0] for r in conn.execute(db.text("SELECT tablename FROM pg_tables WHERE schemaname='public'"))}
            else:
                existentes = {r[0] for r in conn.execute(db.text("SELECT name FROM sqlite_master WHERE type='table'"))}

            for nome_tabela, ddl in tabelas.items():
                if nome_tabela in existentes:
                    print(f"· {nome_tabela} já existe.")
                    continue
                conn.execute(db.text(ddl))
                conn.commit()
                print(f"✓ Tabela {nome_tabela} criada.")

        inseridos = seed_inventario()
        print(f"✓ Inventário semeado: {inseridos} artigos novos inseridos.")


if __name__ == '__main__':
    run()
