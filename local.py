"""Local Dojo launcher. Only the app's public assets are served, on loopback."""
import mimetypes
import os
import sys
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
PORT = 48572
URL = f'http://127.0.0.1:{PORT}/'
PUBLIC = {p.name for p in ROOT.glob('*.js')} | {'index.html', 'app.css', 'manifest.webmanifest'}
PUBLIC.update('icons/' + p.name for p in (ROOT / 'icons').glob('*.png'))
MIME = {'.js': 'text/javascript', '.webmanifest': 'application/manifest+json'}


class AppHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path[1:] or 'index.html'
        if self.headers.get('Host') != f'127.0.0.1:{PORT}' or path not in PUBLIC:
            return self.send_error(404)
        file = ROOT / path
        content = file.read_bytes()
        self.server.last_request = time.monotonic()
        self.send_response(200)
        self.send_header('Content-Type', MIME.get(file.suffix) or mimetypes.guess_type(path)[0])
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('X-Dojo-Local', '1')
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, fmt, *args):
        pass


def open_app():
    if '--serve' in sys.argv:
        return
    for folder in ('ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'):
        if folder in os.environ:
            chrome = Path(os.environ[folder]) / 'Google/Chrome/Application/chrome.exe'
            if chrome.is_file() and webbrowser.BackgroundBrowser(str(chrome)).open(URL):
                return
    webbrowser.open(URL)


def main():
    ThreadingHTTPServer.allow_reuse_address = False
    try:
        server = ThreadingHTTPServer(('127.0.0.1', PORT), AppHandler)
    except OSError:
        with urlopen(URL, timeout=3) as reply:
            if reply.headers.get('X-Dojo-Local') != '1':
                raise RuntimeError('Local Dojo port unavailable')
        open_app()
        return
    with server:
        server.timeout = 5
        server.last_request = time.monotonic()
        if sys.stdout:
            print(URL, flush=True)
        open_app()
        try:
            while time.monotonic() - server.last_request < 1800:
                server.handle_request()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
