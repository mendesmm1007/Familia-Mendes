from flask import Blueprint, redirect, render_template

bp = Blueprint('portfolio', __name__)


@bp.route('/patrimonio')
def patrimonio():
    return render_template('patrimonio.html')


@bp.route('/portfolio')
def index():
    return redirect('/patrimonio', code=301)
