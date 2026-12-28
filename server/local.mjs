// Start a private, same-origin copy of the reader and its analysis API with Node 22+.
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './worker.mjs';

const host = '127.0.0.1';
const port = 8787;
const origin = `http://${host}:${port}`;
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const publicTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.geojson': 'application/geo+json',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.png': 'image/png', '.gz': 'application/gzip', '.txt': 'text/plain; charset=utf-8'
};
const maxRequestBytes = 1024 * 1024;
let projectWindowStarted = 0;
let projectRequests = 0;
const workerEnv = {
  ALLOWED_ORIGINS: origin,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  OPENAI_MODEL: process.env.OPENAI_MODEL,
  PROJECT_ACCESS_TOKEN: process.env.PROJECT_ACCESS_TOKEN,
  PROJECT_RATE_LIMITER: {
    async limit() {
      const now = Date.now();
      if (now - projectWindowStarted >= 60000) {
        projectWindowStarted = now;
        projectRequests = 0;
      }
      projectRequests += 1;
      return { success: projectRequests <= 60 };
    }
  }
};

function reply(response, status, message) {
  response.writeHead(status, {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'});
  response.end(message);
}

const server = createServer(async (incoming, outgoing) => {
  outgoing.setHeader('X-Content-Type-Options', 'nosniff');
  outgoing.setHeader('Referrer-Policy', 'no-referrer');
  if (incoming.headers.host !== `${host}:${port}` ||
      (incoming.headers.origin && incoming.headers.origin !== origin)) {
    return reply(outgoing, 403, 'Open this reader using its local address.');
  }
  try {
    const url = new URL(incoming.url, origin);
    const route = decodeURIComponent(url.pathname);
    if (url.origin !== origin || route.includes('\\') || route.includes('\0') ||
        route.split('/').some(part => part.startsWith('.') || part.includes(':'))) {
      return reply(outgoing, 400, 'Invalid path.');
    }
    const publicFile = route === '/' || route === '/index.html' ||
      route === '/missing-ed/' || route === '/missing-ed/index.html' ||
      route.startsWith('/investigate/') || /^\/data\/1950\/[a-z]{2}\.json$/.test(route);
    if (publicFile) {
      if (!['GET', 'HEAD'].includes(incoming.method)) return reply(outgoing, 405, 'Use GET or HEAD.');
      const file = await realpath(resolve(root, '.' + route + (route.endsWith('/') ? 'index.html' : '')));
      const type = publicTypes[extname(file).toLowerCase()];
      if (!file.startsWith(root + sep) || !type) return reply(outgoing, 404, 'File not found.');
      const info = await stat(file);
      if (!info.isFile()) return reply(outgoing, 404, 'File not found.');
      outgoing.writeHead(200, {'Content-Type': type, 'Content-Length': info.size});
      if (incoming.method === 'HEAD') return outgoing.end();
      createReadStream(file).on('error', () => outgoing.destroy()).pipe(outgoing);
      return;
    }
    const chunks = [];
    let byteLength = 0;
    for await (const chunk of incoming) {
      byteLength += chunk.length;
      if (byteLength > maxRequestBytes) return reply(outgoing, 413, 'Request too large.');
      chunks.push(chunk);
    }
    const headers = new Headers();
    for (const name of ['origin', 'authorization', 'x-analysis-mode', 'content-type', 'access-control-request-headers', 'access-control-request-method']) {
      if (incoming.headers[name]) headers.set(name, incoming.headers[name]);
    }
    const request = new Request(url, {
      method: incoming.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined
    });
    const result = await worker.fetch(request, workerEnv);
    outgoing.writeHead(result.status, Object.fromEntries(result.headers));
    outgoing.end(Buffer.from(await result.arrayBuffer()));
  } catch (err) {
    if (!outgoing.headersSent) {
      const status = err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 404 : err instanceof URIError ? 400 : 500;
      reply(outgoing, status, status === 404 ? 'File not found.' : 'Request could not be completed.');
    } else outgoing.destroy();
  }
});
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use.` : 'The local reader could not start.');
  process.exitCode = 1;
});
server.listen(port, host, () => console.log(`Open ${origin}/ in your browser. Press Ctrl+C to stop.`));
