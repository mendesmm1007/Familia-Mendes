"""Remove movimentos XTB duplicados em transacoes_investimento.

Duplicado = mesma chave (ativo_id, data, tipo, quantidade, preco_unitario).
Mantem o registo mais antigo (menor id) de cada grupo e apaga os restantes.

Uso:
  # dry-run (so mostra o que apagaria; nao altera nada)
  DATABASE_URL='postgresql://...' python scripts/dedup_xtb_investimentos.py

  # aplicar de facto
  DATABASE_URL='postgresql://...' python scripts/dedup_xtb_investimentos.py --apply
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import create_app
from app.models import db, TransacaoInvestimento, Ativo
from sqlalchemy import func

APLICAR = '--apply' in sys.argv

CHAVE = (
    TransacaoInvestimento.ativo_id,
    TransacaoInvestimento.data,
    TransacaoInvestimento.tipo,
    TransacaoInvestimento.quantidade,
    TransacaoInvestimento.preco_unitario,
)


def main():
    app = create_app()
    with app.app_context():
        motor = db.engine.url.get_backend_name()
        print(f"BD: {motor} · {db.engine.url.host or 'sqlite'}")

        grupos = (
            db.session.query(*CHAVE, func.count().label('n'), func.min(TransacaoInvestimento.id).label('manter'))
            .group_by(*CHAVE)
            .having(func.count() > 1)
            .all()
        )

        if not grupos:
            print("Sem duplicados XTB. Nada a fazer.")
            return

        tickers = {a.id: a.ticker for a in Ativo.query.all()}
        total_apagar = 0
        print(f"\n{len(grupos)} grupo(s) com duplicados:\n")
        ids_apagar = []
        for ativo_id, data, tipo, qtd, preco, n, manter in grupos:
            extras = (
                db.session.query(TransacaoInvestimento.id)
                .filter(
                    TransacaoInvestimento.ativo_id == ativo_id,
                    TransacaoInvestimento.data == data,
                    TransacaoInvestimento.tipo == tipo,
                    TransacaoInvestimento.quantidade == qtd,
                    TransacaoInvestimento.preco_unitario == preco,
                    TransacaoInvestimento.id != manter,
                )
                .all()
            )
            ids = [e.id for e in extras]
            ids_apagar.extend(ids)
            total_apagar += len(ids)
            tk = tickers.get(ativo_id, f'ativo {ativo_id}')
            print(f"  {tk:12} {data} {tipo:9} qtd={qtd:<10} preco={preco:<10} "
                  f"x{n}  manter id={manter}  apagar ids={ids}")

        print(f"\nTotal a apagar: {total_apagar} movimento(s) (fica 1 por grupo).")

        if not APLICAR:
            print("\nDRY-RUN. Corre outra vez com --apply para aplicar.")
            return

        db.session.query(TransacaoInvestimento).filter(
            TransacaoInvestimento.id.in_(ids_apagar)
        ).delete(synchronize_session=False)
        db.session.commit()
        print(f"\nOK. {total_apagar} duplicado(s) removido(s).")


if __name__ == '__main__':
    main()
