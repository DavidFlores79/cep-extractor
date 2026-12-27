import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { CepError, fetchCepFromLink } from './cep.js';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '127.0.0.1';
const MAX_BODY_BYTES = 8 * 1024;

const indexHtml = await readFile(new URL('../public/index.html', import.meta.url));

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new CepError('Solicitud demasiado grande', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new CepError('JSON inválido', 400);
  }
}

const server = createServer(async (req, res) => {
  try {
    if (!URL.canParse(req.url, 'http://localhost')) throw new CepError('URL inválida', 400);
    const { pathname } = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(indexHtml);
    }
    if (req.method === 'GET' && pathname === '/health') return sendJson(res, 200, { ok: true });
    if (req.method === 'POST' && pathname === '/api/cep') {
      const body = await readJson(req);
      if (typeof body?.url !== 'string') throw new CepError('Falta el campo "url"', 400);
      return sendJson(res, 200, await fetchCepFromLink(body.url));
    }
    sendJson(res, 404, { error: 'No encontrado' });
  } catch (error) {
    if (error instanceof CepError) return sendJson(res, error.status, { error: error.message });
    console.error(error);
    sendJson(res, 500, { error: 'Error inesperado' });
  }
});

server.listen(PORT, HOST, () => console.log(`CEP extractor listening on http://${HOST}:${PORT}`));
