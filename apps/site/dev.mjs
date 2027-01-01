// Live preview of the marketing site: rebuilds on every save and refreshes the browser by itself.
//   node apps/site/dev.mjs            → http://localhost:3000  (site: /, /en/, /ar/, /privacy, …)
// /app is sent to the Expo dev server (npx expo start --web --port 19473), which has its own hot reload.
// Env: PORT (default 3000), APP_PORT (default 19473).
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = mkdtempSync(join(tmpdir(), 'cahio-site-'));
let PORT = Number(process.env.PORT || 3000);
const APP_PORT = Number(process.env.APP_PORT || 19473);
const LEGAL = join(HERE, '../mobile/src/lib/legal.ts');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
};
const RELOAD = `<script>new EventSource('/__reload').onmessage = () => location.reload();</script>`;
const clients = new Set();

let building = null;
let again = false;
function build() {
  if (building) {
    again = true; // a save during a build: build once more after it
    return building;
  }
  const t0 = Date.now();
  building = new Promise((resolve) => {
    const p = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', join(HERE, 'build.mjs'), OUT], {
      env: { ...process.env, SITE_URL: process.env.SITE_URL || `http://localhost:${PORT}` },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    p.on('exit', (code) => {
      console.log(code === 0 ? `✓ rebuilt in ${Date.now() - t0} ms` : `✗ build failed (see above)`);
      if (code === 0) for (const res of clients) res.write('data: reload\n\n');
      building = null;
      if (again) {
        again = false;
        build();
      }
      resolve();
    });
  });
  return building;
}

let timer = null;
const onChange = (_e, file) => {
  if (file && (file.startsWith('.') || file === 'dev.mjs')) return;
  clearTimeout(timer);
  timer = setTimeout(build, 120);
};
watch(HERE, { recursive: true }, onChange);
if (existsSync(LEGAL)) watch(LEGAL, onChange);

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__reload') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  // the app itself runs on the Expo dev server (hot reload there)
  if (url.pathname === '/app' || url.pathname.startsWith('/app/')) {
    res.writeHead(302, { Location: `http://localhost:${APP_PORT}${url.pathname}${url.search}` });
    return res.end();
  }
  let file = normalize(join(OUT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(OUT)) {
    res.writeHead(403);
    return res.end();
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  if (type.startsWith('text/html')) return res.end(readFileSync(file, 'utf8').replace('</body>', `${RELOAD}</body>`));
  createReadStream(file).pipe(res);
});

// Port taken (an older preview still running, another app): try the next ones instead of crashing.
let tries = 0;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && tries < 20) {
    console.log(`port ${PORT} is busy, trying ${PORT + 1}…`);
    tries += 1;
    PORT += 1;
    server.listen(PORT);
  } else {
    console.error(e.message);
    process.exit(1);
  }
});
let started = false;
server.on('listening', async () => {
  if (started) return;
  started = true;
  await build();
  console.log(`Site: http://localhost:${PORT}   (saves rebuild and refresh by themselves)`);
  console.log(`App:  /app goes to http://localhost:${APP_PORT}/app — start it with: npm run dev:app`);
});
server.listen(PORT);
