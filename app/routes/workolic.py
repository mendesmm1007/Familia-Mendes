from flask import Blueprint, render_template

bp = Blueprint('workolic', __name__)


@bp.route('/workolic')
def index():
    return render_template('workolic.html')
