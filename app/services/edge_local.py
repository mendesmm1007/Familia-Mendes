"""Ponte do Flask local para o código da Edge Function (Deno).

O relatório mensal só existe em TypeScript (supabase/functions/api/routes/relatorio.ts).
Em vez de o duplicar em Python, o Flask corre scripts/edge_local.ts com o Deno e devolve o
JSON. Precisa do Deno instalado e do Postgres (DATABASE_URL); com DEV_DB_READ_ONLY=1 a
narrativa só é lida da cache (sem chave da Anthropic não há escrita na BD).
"""
import json
import os
import shutil
import subprocess
from pathlib import Path

from flask import current_app

from ..dev_safety import dev_db_read_only

RAIZ = Path(__file__).resolve().parents[2]
SCRIPT = RAIZ / 'scripts' / 'edge_local.ts'
TIMEOUT_S = 90


def _deno():
    caminho = shutil.which('deno')
    if caminho:
        return caminho
    local = Path.home() / '.deno' / 'bin' / 'deno'
    return str(local) if local.exists() else None


def chamar(rota):
    """Corre a rota no código da Edge Function. Devolve (payload, status HTTP)."""
    url = current_app.config['SQLALCHEMY_DATABASE_URI']
    if not url.startswith('postgresql'):
        return {'erro': 'O relatório precisa do Postgres: define DATABASE_URL.'}, 503
    deno = _deno()
    if not deno:
        return {'erro': 'Deno não encontrado. Instala com: curl -fsSL https://deno.land/install.sh | sh'}, 503
    env = {**os.environ, 'DATABASE_URL': url}
    if dev_db_read_only:
        env.pop('ANTHROPIC_API_KEY', None)
    try:
        r = subprocess.run([deno, 'run', '-A', '--quiet', str(SCRIPT), rota], cwd=RAIZ, env=env,
                           capture_output=True, text=True, timeout=TIMEOUT_S)
    except subprocess.TimeoutExpired:
        return {'erro': f'O relatório demorou mais de {TIMEOUT_S} s.'}, 504
    try:
        return json.loads(r.stdout), (200 if r.returncode == 0 else 500)
    except json.JSONDecodeError:
        return {'erro': 'Falha ao correr o código da Edge Function.', 'detalhe': (r.stderr or r.stdout)[-2000:]}, 500
