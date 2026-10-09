'use strict';
const http = require('node:http');
const port = Number(process.env.CAPABILITY_FIXTURE_PORT || 18765);
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'agent-auto-test' }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: false, error: 'not-found' }));
});
server.listen(port, '127.0.0.1', () => console.log('fixture-server-ready:' + port));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
