from flask import Blueprint, render_template

bp = Blueprint('noticias', __name__)


@bp.route('/noticias')
def index():
    return render_template('noticias.html')
