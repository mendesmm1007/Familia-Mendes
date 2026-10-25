from flask import Blueprint, redirect

bp = Blueprint('financas', __name__)


@bp.route('/financas')
def index():
    return redirect('/?tab=movimentos', code=301)
