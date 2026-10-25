from flask import Blueprint, redirect

bp = Blueprint('orcamentos', __name__)


@bp.route('/orcamentos')
def index():
    return redirect('/?tab=orcamento', code=301)
