#!/usr/bin/env bash
# Valida a leitura de TODOS os extractos reais em 3 metodos (A deterministico, B motor
# da app, C contas do extracto). Termina com erro se algum extracto nao bater.
# Uso: scripts/validar_extratos.sh   (corre em segundos; a 1.a vez demora a varrer os PDFs)
set -euo pipefail
cd "$(dirname "$0")/.."
PY="${PY:-.venv/bin/python}"
DENO="${DENO:-$HOME/.deno/bin/deno}"
CACHE="$HOME/.cache/familia-mendes"
mkdir -p "$CACHE"
LISTA="$CACHE/extractos.json"
SAIDA="$CACHE/validacao_app.json"
env_de() { grep "^$1=" .env | cut -d= -f2- | tr -d "\"'"; }

# Lista dos extractos relevantes (precisa da BD); sem BD reutiliza a ultima lista.
if ! $PY scripts/reconciliar_extratos.py lista "$LISTA" >/dev/null 2>&1; then
  [ -f "$LISTA" ] || { echo "Sem BD e sem lista em cache ($LISTA)."; exit 1; }
  echo "(sem BD: a usar a ultima lista de extractos)"
fi
ANTHROPIC_API_KEY="$(env_de ANTHROPIC_API_KEY)" PDF_PASSWORDS="$(env_de PDF_PASSWORDS)" SUPABASE_DB_URL="postgresql://x:x@127.0.0.1:1/x" \
  "$DENO" run -A scripts/validar_importacao.ts "$LISTA" "$SAIDA" 4 2>/dev/null | grep -vE "^ ?[0-9]+/[0-9]+ ok " || true
$PY scripts/reconciliar_extratos.py validar "$SAIDA" --sem-bd 2>/dev/null | grep -E "✗|^Resumo"
