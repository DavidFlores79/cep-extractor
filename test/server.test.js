import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const HOST = '127.0.0.1';

async function freePort() {
  const probe = createServer().listen(0, HOST);
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

/** fetch() normalizes the path, so the malformed target has to go through a raw socket. */
async function rawGet(port, target) {
  const socket = connect(port, HOST);
  socket.write(`GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
  let response = '';
  for await (const chunk of socket) response += chunk;
  return response;
}

test('a malformed request path gets a 400 and the server keeps running', { timeout: 10_000 }, async (t) => {
  const port = await freePort();
  const server = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env: { ...process.env, HOST, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => server.kill());
  await once(server.stdout, 'data');

  assert.match(await rawGet(port, '//'), /^HTTP\/1\.1 400 /);
  assert.equal((await fetch(`http://${HOST}:${port}/health`)).status, 200);
});
