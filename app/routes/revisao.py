from flask import Blueprint, render_template

bp = Blueprint('revisao', __name__)


@bp.route('/revisao')
def index():
    return render_template('revisao.html')
