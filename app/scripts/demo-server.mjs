// GOB demo mode server (marketing only, never part of a release).
// Serves the REAL renderer (index.html, app.js, styles.css, fonts) and adds the
// fake bridge + scenes from app/demo/. Nothing under renderer/ changes.
//
//   npm run demo            then open http://127.0.0.1:4321/?demo=paste
//   ?demo=<scene>&autoplay=1&speed=64&cursor=0&help=1   (see demo/scenes.js)
// Capture at a 1920x1080 viewport, device scale 1.
import http from 'node:http';
import * as fs from 'node:fs/promises';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const dirs = {'/demo/': path.join(root, 'demo'), '/': path.join(root, 'renderer')};
const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.png': 'image/png', '.svg': 'image/svg+xml'};
const port = Number(process.env.PORT) || 4321;

http.createServer(async (req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (pathname === '/') pathname = '/index.html';
    const prefix = pathname.startsWith('/demo/') ? '/demo/' : '/';
    const file = path.resolve(dirs[prefix], '.' + pathname.slice(prefix.length - 1));
    if (!file.startsWith(dirs[prefix])) throw new Error('outside');
    let body = await fs.readFile(file);
    if (pathname === '/index.html') {
      body = body.toString('utf8')
        .replace('</head>', '<link rel="stylesheet" href="/demo/demo.css">\n</head>')
        .replace('<script src="app.js"></script>', '<script src="/demo/fake-api.js"></script>\n<script src="app.js"></script>\n<script src="/demo/scenes.js"></script>');
    }
    res.writeHead(200, {'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store'});
    res.end(body);
  } catch {
    res.writeHead(404); res.end();
  }
}).listen(port, '127.0.0.1', () => console.log(`GOB demo: http://127.0.0.1:${port}/?demo=empty`));
