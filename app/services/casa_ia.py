"""Gera sugestões de plano de refeições (Bimby TM6) com Claude, a partir do inventário actual.

Só preenche vagas (dia+tipo) ainda vazias, a partir de hoje, no mês pedido.
"""
import calendar
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

from ..config import Config
from ..models import db, ItemInventario, Receita, ReceitaIngrediente, RefeicaoPlaneada

MODEL_PLANO = 'claude-haiku-4-5-20251001'
PRECO_HAIKU_INPUT_PER_MTOK = 1.0
PRECO_HAIKU_OUTPUT_PER_MTOK = 5.0

# Um mês completo (ex: mês seguinte, ainda todo por preencher) chega às 60+ vagas — pedir tudo
# numa única chamada ao Claude excede o tempo razoável e o JSON sai truncado/inválido. Divide-se
# em lotes de 1 semana e pede-se em paralelo, para que cada chamada seja rápida e caiba no max_tokens.
LOTE_SLOTS = 14

SYSTEM = """És um assistente de planeamento de refeições para uma família de 2 adultos em Portugal, que cozinha
com Bimby TM6 (Thermomix). Sugere refeições realistas e confeccionáveis na Bimby TM6 (varoma, cesto de vapor,
guisados, sopas, risotos, massas, arroz de forno, etc.).

REGRAS:
- Prioriza receitas que aproveitem o que já existe no inventário fornecido, sobretudo em maior quantidade e o
  que já está pronto a comer (categoria "Refeições cozinhadas"). Artigos com estado "Repor" ou "Em falta" estão
  a acabar — evita depender deles.
- Varia proteínas e tipos de prato ao longo da semana (não repetir o mesmo prato mais que 1x em 7 dias).
- Porções base = 2 (agregado familiar).
- Ingredientes com nomes simples e quantidades realistas; usa as mesmas unidades do inventário quando o
  ingrediente lá existir (ex: "kg", "g", "lata", "un.").
- SEM emojis, sem texto fora do JSON pedido."""


def _slots_vazios(ano: int, mes: int):
    primeiro_dia = date(ano, mes, 1)
    ultimo_dia = date(ano, mes, calendar.monthrange(ano, mes)[1])
    inicio = max(primeiro_dia, date.today())
    if inicio > ultimo_dia:
        return []
    ocupados = {
        (r.data, r.tipo)
        for r in RefeicaoPlaneada.query.filter(RefeicaoPlaneada.data >= inicio, RefeicaoPlaneada.data <= ultimo_dia).all()
    }
    slots = []
    d = inicio
    while d <= ultimo_dia:
        for tipo in ('Almoço', 'Jantar'):
            if (d, tipo) not in ocupados:
                slots.append({'data': d.isoformat(), 'tipo': tipo})
        d += timedelta(days=1)
    return slots


def _pedir_lote_claude(client, lote_slots, inventario_resumo, ano, mm):
    user = f"""Vagas do plano de refeições a preencher (mês {ano}-{mm:02d}):
```json
{json.dumps(lote_slots, ensure_ascii=False)}
```

Inventário actual em casa:
```json
{json.dumps(inventario_resumo, ensure_ascii=False)}
```

Para CADA vaga da lista, devolve uma sugestão de refeição. Devolve EXCLUSIVAMENTE este JSON, sem texto adicional:
{{
  "refeicoes": [
    {{
      "data": "YYYY-MM-DD", "tipo": "Almoço"|"Jantar",
      "receita_nome": "<nome do prato>", "acompanhamento": "<acompanhamento, ex: Arroz branco e salada>", "porcoes_base": 2,
      "ingredientes": [{{"nome": "<ingrediente>", "quantidade": <numero>, "unidade": "<un.>"}}],
      "notas": "<passo-chave na Bimby TM6, 1 frase>"
    }}
  ]
}}"""

    try:
        response = client.messages.create(
            model=MODEL_PLANO,
            max_tokens=6000,
            system=[{'type': 'text', 'text': SYSTEM, 'cache_control': {'type': 'ephemeral'}}],
            messages=[{'role': 'user', 'content': user}],
        )
    except Exception as e:
        return {'erro': f'Erro Claude: {str(e)}'}

    raw = response.content[0].text.strip()
    if raw.startswith('```'):
        raw = re.sub(r'^```(?:json)?\s*', '', raw)
        raw = re.sub(r'\s*```$', '', raw)

    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {'erro': f'IA devolveu JSON inválido: {raw[:300]}'}

    sugestoes = parsed.get('refeicoes', []) if isinstance(parsed, dict) else []
    return {'sugestoes': sugestoes, 'usage': response.usage}


def gerar_plano_ia(mes: str = None):
    hoje = date.today()
    if mes:
        ano, mm = (int(x) for x in mes.split('-'))
    else:
        ano, mm = hoje.year, hoje.month

    slots = _slots_vazios(ano, mm)
    if not slots:
        return {'preenchidos': 0, 'mensagem': 'Não há vagas por preencher neste mês.'}

    api_key = Config.ANTHROPIC_API_KEY
    if not api_key:
        return {'erro': 'ANTHROPIC_API_KEY não configurada'}

    inventario_resumo = [
        {'artigo': i.artigo, 'categoria': i.categoria, 'quantidade': i.quantidade, 'unidade': i.unidade,
         'local': i.local, 'estado': i.estado}
        for i in ItemInventario.query.all()
    ]

    import anthropic
    client = anthropic.Anthropic(api_key=api_key)

    lotes = [slots[i:i + LOTE_SLOTS] for i in range(0, len(slots), LOTE_SLOTS)]
    with ThreadPoolExecutor(max_workers=min(len(lotes), 6)) as executor:
        resultados = list(executor.map(
            lambda lote: _pedir_lote_claude(client, lote, inventario_resumo, ano, mm), lotes,
        ))

    custo = 0.0
    erros_lotes = []
    receitas_cache = {}
    criados = 0

    for r in resultados:
        if 'erro' in r:
            erros_lotes.append(r['erro'])
            continue
        usage = r['usage']
        custo += (usage.input_tokens / 1_000_000) * PRECO_HAIKU_INPUT_PER_MTOK + \
                 (usage.output_tokens / 1_000_000) * PRECO_HAIKU_OUTPUT_PER_MTOK

        for s in r['sugestoes']:
            try:
                data_obj = date.fromisoformat(s['data'])
                tipo = s['tipo']
                nome = (s.get('receita_nome') or '').strip()
                if tipo not in ('Almoço', 'Jantar') or not nome:
                    continue
            except (KeyError, ValueError, TypeError):
                continue

            if RefeicaoPlaneada.query.filter_by(data=data_obj, tipo=tipo).first():
                continue

            chave = nome.lower()
            receita = receitas_cache.get(chave) or Receita.query.filter(db.func.lower(Receita.nome) == chave).first()
            if not receita:
                receita = Receita(
                    nome=nome, acompanhamento=(s.get('acompanhamento') or None),
                    porcoes_base=int(s.get('porcoes_base') or 2),
                    notas=(s.get('notas') or None),
                )
                for ing in (s.get('ingredientes') or []):
                    if not ing.get('nome'):
                        continue
                    receita.ingredientes.append(ReceitaIngrediente(
                        nome=ing['nome'], quantidade=float(ing.get('quantidade', 0)), unidade=ing.get('unidade', 'un.'),
                    ))
                db.session.add(receita)
                db.session.flush()
            receitas_cache[chave] = receita

            db.session.add(RefeicaoPlaneada(data=data_obj, tipo=tipo, receita_id=receita.id, porcoes=receita.porcoes_base))
            criados += 1

    db.session.commit()

    if criados == 0 and erros_lotes:
        return {'erro': f'Erro ao gerar plano: {erros_lotes[0]}'}

    resultado = {'preenchidos': criados, 'custo_usd': round(custo, 6), 'modelo': MODEL_PLANO}
    if erros_lotes:
        resultado['avisos'] = f'{len(erros_lotes)} lote(s) falharam: {erros_lotes[0]}'
    return resultado
