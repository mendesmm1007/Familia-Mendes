from flask import Blueprint, render_template

bp = Blueprint('financas', __name__)


@bp.route('/financas')
def index():
    return render_template('financas.html')
