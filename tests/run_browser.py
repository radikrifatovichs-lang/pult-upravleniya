"""One temporary loopback HTTP server; never touches browser profiles or services."""
import functools
import http.server
import os
import runpy
import threading
from pathlib import Path

root=Path(os.environ.get('PULT_TEST_ROOT',Path(__file__).resolve().parents[1]))
handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root))
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
os.environ['PULT_TEST_URL']=f'http://127.0.0.1:{server.server_port}/'
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
    runpy.run_path(str(Path(__file__).with_name(os.environ.get('PULT_TEST_SCRIPT','browser_smoke.py'))),run_name='__main__')
finally:
    server.shutdown();server.server_close()
