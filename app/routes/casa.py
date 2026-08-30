from flask import Blueprint, render_template

bp = Blueprint('casa', __name__)


@bp.route('/casa')
def index():
    return render_template('casa.html')
