"""Re-aprende regras de categorização a partir das correcções manuais já feitas
em transacções de Maio, Junho e Julho de 2026.

O ecrã de importação (leitura de extractos/foto) permite escolher a categoria
certa por linha antes de confirmar, mas essa escolha nunca ensinava uma
RegraCategoria — só a edição inline em /financas o fazia. Este script corrige
isso retroactivamente: agrupa as transacções do período por descritivo
normalizado e ensina/corrige a regra com a categoria final (já corrigida)
de cada grupo.

Por omissão corre em modo consulta (não escreve nada). Usa --aplicar para
gravar as alterações.
"""
import os
import sys
import argparse
from collections import defaultdict
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.models import db, Transacao, Categoria, RegraCategoria
from app.services.categorizador_ia import aprender_regra, normalizar_descritivo

DATA_INICIO = date(2026, 5, 1)
DATA_FIM = date(2026, 7, 31)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--aplicar', action='store_true', help='Grava as alterações (por omissão só mostra o relatório)')
    args = parser.parse_args()

    app = create_app()
    with app.app_context():
        outros_ids = {c.id for c in Categoria.query.filter_by(nome='Outros').all()}

        transacoes = Transacao.query.filter(
            Transacao.data >= DATA_INICIO,
            Transacao.data <= DATA_FIM,
            Transacao.categoria_id.isnot(None),
        ).all()

        grupos = defaultdict(lambda: {'categorias': defaultdict(int), 'descricao_original': None})
        ignoradas_outros = 0
        for t in transacoes:
            if t.categoria_id in outros_ids:
                ignoradas_outros += 1
                continue
            norm = normalizar_descritivo(t.descricao)
            if not norm:
                continue
            g = grupos[norm]
            g['categorias'][t.categoria_id] += 1
            if not g['descricao_original']:
                g['descricao_original'] = t.descricao

        criadas = []
        corrigidas = []
        sem_alteracao = 0
        conflitos = []

        for norm, info in sorted(grupos.items()):
            cats = info['categorias']
            if len(cats) > 1:
                ordenadas = sorted(cats.items(), key=lambda kv: kv[1], reverse=True)
                if ordenadas[0][1] == ordenadas[1][1]:
                    # empate — não decide sozinho
                    conflitos.append((info['descricao_original'], norm, dict(cats)))
                    continue
                cat_id = ordenadas[0][0]
            else:
                (cat_id,) = cats.keys()
            regra_existente = RegraCategoria.query.filter_by(padrao_norm=norm).first()
            if regra_existente is None:
                criadas.append((info['descricao_original'], cat_id))
            elif regra_existente.categoria_id != cat_id:
                corrigidas.append((info['descricao_original'], regra_existente.categoria_id, cat_id))
            else:
                sem_alteracao += 1
                continue

            if args.aplicar:
                aprender_regra(info['descricao_original'], cat_id, origem='manual', confianca=100)

        cats_por_id = {c.id: c.nome for c in Categoria.query.all()}

        print(f"== Re-aprendizagem de regras — {DATA_INICIO.isoformat()} a {DATA_FIM.isoformat()} ==\n")
        print(f"Transacções analisadas:      {len(transacoes)}")
        print(f"Ignoradas ('Outros'):        {ignoradas_outros}")
        print(f"Descritivos únicos:          {len(grupos)}")
        print(f"Regras novas:                {len(criadas)}")
        print(f"Regras corrigidas:           {len(corrigidas)}")
        print(f"Sem alteração (já correctas):{sem_alteracao}")
        print(f"Conflitos (não decididos):   {len(conflitos)}")
        print()

        if criadas:
            print("--- Regras novas ---")
            for desc, cat_id in criadas:
                print(f"  \"{desc}\" -> {cats_por_id.get(cat_id, cat_id)}")
            print()

        if corrigidas:
            print("--- Regras corrigidas (categoria antiga -> nova) ---")
            for desc, antiga, nova in corrigidas:
                print(f"  \"{desc}\" -> {cats_por_id.get(antiga, antiga)}  ==>  {cats_por_id.get(nova, nova)}")
            print()

        if conflitos:
            print("--- CONFLITOS: mesma descrição normalizada, categorias diferentes (resolver manualmente) ---")
            for desc, norm, opcoes in conflitos:
                opcoes_str = ', '.join(f"{cats_por_id.get(cid, cid)} ({n}x)" for cid, n in opcoes.items())
                print(f"  \"{desc}\" [{norm}] -> {opcoes_str}")
            print()

        if not args.aplicar:
            print("(modo consulta — nada foi gravado; corre com --aplicar para gravar)")
        else:
            print("Alterações gravadas.")


if __name__ == '__main__':
    main()
