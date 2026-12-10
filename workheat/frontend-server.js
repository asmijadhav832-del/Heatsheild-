/**
 * Lightweight static HTTP server for HeatShield frontend (port 5500).
 * Note: Express on http://127.0.0.1:3000 also serves the frontend + APIs on a single unified link.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '127.0.0.1';
const PORT = Number(process.env.FRONTEND_PORT || 5500);
const ROOT = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];
  const cleanRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const normalized = path.normalize(cleanRel);

  // Security guard: block directory traversal, backend secrets, logs, git, and PID files
  if (
    normalized.startsWith('..') ||
    normalized.startsWith('backend') ||
    normalized.startsWith('.git') ||
    normalized.startsWith('logs') ||
    path.basename(normalized).startsWith('.')
  ) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('403 Forbidden');
  }

  const filePath = path.join(ROOT, normalized);
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    return res.end(content);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`HeatShield frontend server running at http://${HOST}:${PORT}`);
});
