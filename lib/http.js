export function sendJson(res, status, data, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(data === undefined ? '' : JSON.stringify(data));
}

export function getParsedUrl(req) {
  const host = req.headers?.host || 'localhost';
  return new URL(req.url || '/', `http://${host}`);
}

export function getSubRoute(req, baseSegment) {
  const url = getParsedUrl(req);
  const queryRoute = url.searchParams.get('route') ?? req.query?.route;
  if (typeof queryRoute === 'string') {
    return queryRoute.replace(/^\/+|\/+$/g, '');
  }
  if (Array.isArray(queryRoute)) {
    return queryRoute.join('/').replace(/^\/+|\/+$/g, '');
  }
  const prefix = `/api/${baseSegment}`;
  let pathname = url.pathname || '';
  if (pathname.startsWith(prefix)) {
    pathname = pathname.slice(prefix.length);
  }
  return pathname.replace(/^\/+|\/+$/g, '');
}

export async function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      return req.body;
    }
    if (typeof req.body === 'string') {
      return req.body.trim() ? JSON.parse(req.body) : {};
    }
    if (Buffer.isBuffer(req.body)) {
      const str = req.body.toString('utf8').trim();
      return str ? JSON.parse(str) : {};
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    const MAX_BYTES = 1024 * 1024;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}
