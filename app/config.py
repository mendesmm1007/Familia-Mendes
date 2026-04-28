import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / '.env')
DATA_DIR = BASE_DIR / 'data'
UPLOAD_DIR = DATA_DIR / 'uploads'

DATA_DIR.mkdir(exist_ok=True)
UPLOAD_DIR.mkdir(exist_ok=True)


def _build_database_uri():
    """Postgres em produção (DATABASE_URL definida), SQLite em dev local."""
    url = os.environ.get('DATABASE_URL', '').strip()
    if url:
        # SQLAlchemy 2.x exige 'postgresql://' (Render/Heroku ainda usam 'postgres://')
        if url.startswith('postgres://'):
            url = url.replace('postgres://', 'postgresql://', 1)
        return url
    return f"sqlite:///{DATA_DIR / 'financas.db'}"


class Config:
    SECRET_KEY = os.environ.get('SECRET_KEY', 'dev-secret-key-familia-mendes')
    SQLALCHEMY_DATABASE_URI = _build_database_uri()
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    SQLALCHEMY_ENGINE_OPTIONS = {
        'pool_pre_ping': True,   # detecta conexões caídas (importante em cloud)
        'pool_recycle': 280,     # reciclar conexões antes de timeouts típicos
    }
    MAX_CONTENT_LENGTH = 16 * 1024 * 1024  # 16MB max upload

    ANTHROPIC_API_KEY = os.environ.get('ANTHROPIC_API_KEY', '')
    ANTHROPIC_MODEL = os.environ.get('ANTHROPIC_MODEL', 'claude-sonnet-4-20250514')
    PDF_PASSWORDS = [p.strip() for p in os.environ.get('PDF_PASSWORDS', '').split(',') if p.strip()]

    # Autenticação HTTP Basic — obrigatória em produção
    AUTH_USER = os.environ.get('AUTH_USER', '')
    AUTH_PASSWORD = os.environ.get('AUTH_PASSWORD', '')
    AUTH_DISABLED = os.environ.get('AUTH_DISABLED', '').lower() in ('1', 'true', 'yes')

    @classmethod
    def is_postgres(cls):
        return cls.SQLALCHEMY_DATABASE_URI.startswith('postgresql')
