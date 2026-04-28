"""Aplica a regra: salário só na Santander à ordem; tudo o resto que entra
noutras contas e tem par de saída numa conta própria é Transferência Interna.

Algoritmo de pairing:
  Para cada entrada (valor > 0) numa conta NÃO santander, EXCLUINDO Dividendos
  e Reembolsos, procura saída (valor < 0) noutra conta própria com:
    - mesmo módulo de valor
    - data ±3 dias
  Se houver match único → re-categoriza AMBOS como 'Transferências Internas'.
  Se múltiplos → escolhe o mais próximo em data.
  Se zero → ignora (provável transferência de terceiro real).

Aprende regras descritivo→TI para futuras importações.
"""
import os
import sys
from datetime import timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.models import db, Categoria, Transacao
from app.services.categorizador_ia import aprender_regra
from app.services.event_store import emit


CONTAS_PROPRIAS = {'santander', 'bankinter', 'trade_republic'}
EXCLUIR_CATEGORIAS = {'Dividendos', 'Reembolsos'}
TOLERANCIA_DIAS = 3


def main():
    app = create_app()
    with app.app_context():
        cat_ti = Categoria.query.filter_by(nome='Transferências Internas').first()
        if not cat_ti:
            print("ERRO: categoria 'Transferências Internas' não existe")
            return

        # IDs das categorias a excluir
        excluir_ids = {c.id for c in Categoria.query.filter(Categoria.nome.in_(EXCLUIR_CATEGORIAS)).all()}

        # Entradas candidatas: valor > 0 em conta NÃO santander
        entradas = Transacao.query.filter(
            Transacao.valor > 0,
            Transacao.conta != 'santander',
            Transacao.conta.in_(list(CONTAS_PROPRIAS)),
        ).all()
        entradas = [e for e in entradas if e.categoria_id not in excluir_ids and e.categoria_id != cat_ti.id]

        print(f"Candidatas a re-classificar: {len(entradas)} entrada(s)")

        pares_confirmados = []
        sem_par = []

        for entrada in entradas:
            modulo = entrada.valor
            data_min = entrada.data - timedelta(days=TOLERANCIA_DIAS)
            data_max = entrada.data + timedelta(days=TOLERANCIA_DIAS)

            # Procura saída noutra conta própria com mesmo valor absoluto
            candidatas_saida = Transacao.query.filter(
                Transacao.valor == -modulo,
                Transacao.conta != entrada.conta,
                Transacao.conta.in_(list(CONTAS_PROPRIAS)),
                Transacao.data >= data_min,
                Transacao.data <= data_max,
            ).all()

            if not candidatas_saida:
                sem_par.append(entrada)
                continue

            # Match: o mais próximo em data
            saida = min(candidatas_saida, key=lambda s: abs((s.data - entrada.data).days))
            pares_confirmados.append((entrada, saida))

        print(f"\nPares confirmados (entrada+saída): {len(pares_confirmados)}")
        for entrada, saida in pares_confirmados:
            cat_e = entrada.categoria.nome if entrada.categoria else None
            cat_s = saida.categoria.nome if saida.categoria else None
            print(f"  {entrada.data} {entrada.conta:12s} +€{entrada.valor/100:>7.2f} ({cat_e})")
            print(f"  {saida.data} {saida.conta:12s} -€{abs(saida.valor)/100:>7.2f} ({cat_s})")
            print(f"    → ambos para Transferências Internas")
            entrada.categoria_id = cat_ti.id
            saida.categoria_id = cat_ti.id
            aprender_regra(entrada.descricao, cat_ti.id, origem='manual', confianca=100)
            aprender_regra(saida.descricao, cat_ti.id, origem='manual', confianca=100)

        if sem_par:
            print(f"\nSem par (mantidas — provável transferência externa real):")
            for e in sem_par:
                cat = e.categoria.nome if e.categoria else None
                print(f"  {e.data} {e.conta:12s} +€{e.valor/100:>7.2f} '{e.descricao[:50]}' ({cat})")

        db.session.commit()

        if pares_confirmados:
            emit('recategorizacao_transferencias_internas', {
                'pares_re_categorizados': len(pares_confirmados),
                'sem_par': len(sem_par),
            }, source='sistema')

        print(f"\n✓ {len(pares_confirmados)} par(es) re-categorizado(s) como Transferências Internas")
        print(f"✓ Regras de descritivo aprendidas para auto-categorização futura")


if __name__ == '__main__':
    main()
