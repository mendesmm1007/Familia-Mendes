#!/usr/bin/env python3
"""Script de instalação automática do FinançasCasa."""
import os
import sys
import subprocess
from pathlib import Path


def main():
    base_dir = Path(__file__).resolve().parent
    venv_dir = base_dir / '.venv'

    print('╔══════════════════════════════════════╗')
    print('║     FinançasCasa — Instalação        ║')
    print('╚══════════════════════════════════════╝')
    print()

    # 1. Criar ambiente virtual
    if not venv_dir.exists():
        print('→ A criar ambiente virtual (.venv)...')
        subprocess.check_call([sys.executable, '-m', 'venv', str(venv_dir)])
        print('  ✓ Ambiente virtual criado.')
    else:
        print('  ✓ Ambiente virtual já existe.')

    # Determinar executável pip
    if os.name == 'nt':
        pip = str(venv_dir / 'Scripts' / 'pip')
        python = str(venv_dir / 'Scripts' / 'python')
    else:
        pip = str(venv_dir / 'bin' / 'pip')
        python = str(venv_dir / 'bin' / 'python')

    # 2. Instalar dependências
    print('→ A instalar dependências...')
    subprocess.check_call([pip, 'install', '-r', str(base_dir / 'requirements.txt'), '-q'])
    print('  ✓ Dependências instaladas.')

    # 3. Criar ficheiro .env
    env_file = base_dir / '.env'
    if not env_file.exists():
        print()
        api_key = input('→ Introduz a tua Anthropic API Key (ou Enter para saltar): ').strip()
        with open(env_file, 'w') as f:
            f.write(f'ANTHROPIC_API_KEY={api_key}\n')
            f.write('SECRET_KEY=financas-casa-secret-key\n')
        print('  ✓ Ficheiro .env criado.')
    else:
        print('  ✓ Ficheiro .env já existe.')

    # 4. Inicializar base de dados
    print('→ A inicializar base de dados...')
    subprocess.check_call([python, '-c', 'from app import create_app; create_app()'],
                          cwd=str(base_dir))
    print('  ✓ Base de dados inicializada com categorias padrão.')

    print()
    print('═══════════════════════════════════════')
    print('  App pronta! Para iniciar:')
    print()
    if os.name == 'nt':
        print('  .venv\\Scripts\\python run.py')
    else:
        print('  .venv/bin/python run.py')
    print()
    print('  Depois abre: http://localhost:5050')
    print('═══════════════════════════════════════')


if __name__ == '__main__':
    main()
