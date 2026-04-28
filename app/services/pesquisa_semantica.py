"""Pesquisa semântica: linguagem natural → filtros estruturados via Claude.

Exemplos:
  "alimentação fora de casa em Abril > €30"
  "subscrições do último trimestre"
  "tudo o que paguei no Continente este ano"

Output: dict com filtros aplicáveis ao endpoint /api/transacoes.
"""
import json
import re
from datetime import date
from ..models import Categoria
from ..config import Config

MODEL_PESQUISA = 'claude-haiku-4-5-20251001'


def _categorias_simples():
    return [{'id': c.id, 'nome': c.nome, 'tipo': c.tipo} for c in Categoria.query.all()]


def interpretar_query(query: str):
    """Devolve dict com filtros estruturados ou erro."""
    if not query or len(query.strip()) < 3:
        return {'erro': 'Query demasiado curta', 'filtros': {}}
    api_key = Config.ANTHROPIC_API_KEY
    if not api_key:
        return {'erro': 'ANTHROPIC_API_KEY não configurada', 'filtros': {}}

    import anthropic
    client = anthropic.Anthropic(api_key=api_key)
    cats = _categorias_simples()
    hoje = date.today()

    system = f"""És um interpretador de pesquisas em PT-PT sobre transacções bancárias.
Recebes uma query em linguagem natural e devolves JSON estrito com filtros.

Categorias disponíveis (id, nome, tipo):
{json.dumps(cats, ensure_ascii=False)}

Hoje: {hoje.isoformat()}.

Devolves SEMPRE este JSON, sem texto adicional:
{{
  "categoria_ids": [<int>],          // se a query refere categoria(s)
  "tipo": "entrada"|"saida"|null,
  "data_inicio": "YYYY-MM-DD"|null,
  "data_fim": "YYYY-MM-DD"|null,
  "valor_min": <float em euros>|null,
  "valor_max": <float em euros>|null,
  "descricao_contains": "<texto>"|null,  // substring específica
  "conta": "<conta>"|null,                // santander, bankinter, etc
  "explicacao": "<frase curta a explicar como interpretaste>"
}}

Regras:
- "alimentação" inclui Supermercado E Restaurantes
- "fora de casa" reforça Restaurantes (excluir Supermercado)
- "este mês"/"mês actual" → mês corrente
- "último trimestre" → 3 meses anteriores
- "este ano" → ano corrente
- valores em euros, não cêntimos
"""

    try:
        resp = client.messages.create(
            model=MODEL_PESQUISA,
            max_tokens=500,
            system=[{'type': 'text', 'text': system, 'cache_control': {'type': 'ephemeral'}}],
            messages=[{'role': 'user', 'content': f"Query: {query}"}],
        )
        raw = resp.content[0].text.strip()
        if raw.startswith('```'):
            raw = re.sub(r'^```(?:json)?\s*', '', raw)
            raw = re.sub(r'\s*```$', '', raw)
        filtros = json.loads(raw)
        usage = resp.usage
        custo = (usage.input_tokens / 1_000_000) * 1.0 + (usage.output_tokens / 1_000_000) * 5.0
        return {'filtros': filtros, 'custo_usd': round(custo, 6)}
    except Exception as e:
        return {'erro': str(e), 'filtros': {}}
