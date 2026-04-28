"""Backfill: categoriza todas as transações pendentes (sem categoria ou em "Outros")
usando regras locais → keyword → Claude Haiku 4.5.

Imprime relatório com custo total. Idempotente: corre quantas vezes quiseres.
"""
import os
import sys
import json
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import create_app
from app.services.categorizador_ia import categorizar_transacoes_pendentes


def main():
    app = create_app()
    with app.app_context():
        print(f"== Backfill de categorização — {datetime.now().isoformat()[:19]} ==\n")
        rel = categorizar_transacoes_pendentes(limite=10000)
        print("--- Relatório ---")
        print(f"Total pendentes ao iniciar:  {rel['total_pendentes']}")
        print(f"Categorizadas via cache:     {rel['por_regra_local']}")
        print(f"Categorizadas via keyword:   {rel['por_keyword']}")
        print(f"Categorizadas via Claude:    {rel['por_claude']}")
        print(f"Sem classificação:           {rel['sem_classificacao']}")
        print(f"Descritivos únicos enviados: {rel['descritivos_unicos']}")
        print(f"Batches Claude:              {rel['batches_claude']}")
        print(f"Custo total:                 ${rel['custo_usd_total']:.4f}  (~€{rel.get('custo_eur_estimado', 0):.4f})")
        print()
        if rel.get('custos_detalhe'):
            for i, d in enumerate(rel['custos_detalhe'], 1):
                if 'erro' in d:
                    print(f"  Batch {i}: ERRO — {d['erro']}")
                else:
                    print(f"  Batch {i}: {d['descritivos_processados']} descritivos, "
                          f"in={d['tokens_input']} out={d['tokens_output']} cached={d['tokens_cached']} "
                          f"-> ${d['custo_usd']:.5f}")
        print("\n== Backfill concluído ==")


if __name__ == '__main__':
    main()
