"""Contexto semanal da Pesquisa (docs/contexto/ROTINA.md).

  enviar  copia para a app o procedimento, o universo de empresas e a lista de gestores
          (a rotina do Claude Code na nuvem le-os em /_rotina/contexto)
  baixar  grava a ultima leitura em app/static/contexto/*.json (reserva para o Flask local)

Uso: .venv/bin/python scripts/contexto.py enviar|baixar
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconciliar_extratos as rx

D = lambda *p: os.path.join(rx.RAIZ, *p)
cmd = sys.argv[1] if len(sys.argv) > 1 else ''
if cmd not in ('enviar', 'baixar'):
    sys.exit(__doc__)
con, cur = rx.ligar(readonly=(cmd == 'baixar'))
cur.execute("""CREATE TABLE IF NOT EXISTS contexto_dados (chave text PRIMARY KEY, dados jsonb NOT NULL,
               actualizado_em timestamptz NOT NULL DEFAULT now())""") if cmd == 'enviar' else None
if cmd == 'enviar':
    emp = json.load(open(D('docs', 'investidores', 'empresas.json'), encoding='utf-8'))['empresas']
    dados = {
        'rotina': {'markdown': open(D('docs', 'contexto', 'ROTINA.md'), encoding='utf-8').read()},
        'universo': {'empresas': [{k: e.get(k) for k in ('ticker', 'nome', 'sector', 'moeda')} for e in emp]},
    }
    cur.execute("SELECT 1 FROM contexto_dados WHERE chave = 'fontes'")
    if not cur.fetchone() or '--fontes' in sys.argv:
        dados['fontes'] = json.load(open(D('docs', 'contexto', 'gestores_fontes.json'), encoding='utf-8'))
    for k, v in dados.items():
        cur.execute("""INSERT INTO contexto_dados (chave, dados) VALUES (%s, %s::jsonb)
                       ON CONFLICT (chave) DO UPDATE SET dados = EXCLUDED.dados, actualizado_em = now()""", (k, json.dumps(v, ensure_ascii=False)))
    con.commit()
    print('ENVIADO:', ', '.join(dados), '| %d empresas' % len(dados['universo']['empresas']))
else:
    cur.execute("SELECT chave, dados FROM contexto_dados WHERE chave IN ('empresas', 'gestores', 'fontes')")
    for r in cur.fetchall():
        k, v = r["chave"], r["dados"]
        alvo = D('docs', 'contexto', 'gestores_fontes.json') if k == 'fontes' else D('app', 'static', 'contexto', k + '.json')
        json.dump(v, open(alvo, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
        print('GRAVADO', os.path.relpath(alvo, rx.RAIZ))
