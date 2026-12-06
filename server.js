import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import authHandler from './api/auth.js';
import recipesHandler from './api/recipes.js';
import plansHandler from './api/plans.js';

function loadLocalEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadLocalEnvFile(path.join(process.cwd(), '.env'));
loadLocalEnvFile(path.join(process.cwd(), '.env.local'));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

const PUBLIC_DIR = path.join(process.cwd(), 'public');
const PORT = Number(process.env.PORT || 8080);

function serveStatic(req, res, pathname) {
  let target = pathname === '/' ? '/index.html' : pathname;
  target = path.normalize(target).replace(/^(\.\.[\/\\])+/, '');
  const fullPath = path.join(PUBLIC_DIR, target);

  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(fullPath);
  const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;

  res.setHeader('Content-Type', mime);
  res.setHeader('ETag', etag);
  res.setHeader(
    'Cache-Control',
    pathname === '/starters.json' ? 'public, max-age=86400' : 'public, max-age=300'
  );

  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    res.end();
    return;
  }

  const raw = fs.readFileSync(fullPath);
  const acceptsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
  if (acceptsGzip && raw.length >= 1024) {
    res.setHeader('Content-Encoding', 'gzip');
    res.end(zlib.gzipSync(raw));
  } else {
    res.end(raw);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) {
    return authHandler(req, res);
  }
  if (pathname === '/api/recipes' || pathname.startsWith('/api/recipes/')) {
    return recipesHandler(req, res);
  }
  if (pathname === '/api/plans' || pathname.startsWith('/api/plans/')) {
    return plansHandler(req, res);
  }

  return serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`Smart Recipe Planner (Vercel Node server) listening on http://localhost:${PORT}`);
});

export default server;
