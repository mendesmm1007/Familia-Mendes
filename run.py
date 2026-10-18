from dotenv import load_dotenv
load_dotenv()

import os

from app import create_app

app = create_app()

if __name__ == '__main__':
    app.run(host=os.environ.get('HOST', '0.0.0.0'), port=5050, debug=True)
