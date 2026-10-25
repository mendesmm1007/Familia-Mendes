from flask import Blueprint, render_template

bp = Blueprint('extractos', __name__)


@bp.route('/extractos')
def index():
    return render_template('extractos.html')
