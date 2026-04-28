from flask import Blueprint, render_template

bp = Blueprint('categorias', __name__)


@bp.route('/categorias')
def index():
    return render_template('categorias.html')
