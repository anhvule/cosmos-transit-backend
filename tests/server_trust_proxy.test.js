const http = require('http');

// Load server.js with TRUST_PROXY_HOPS set to `hops` (undefined = unset).
function loadApp(hops) {
  const saved = process.env.TRUST_PROXY_HOPS;
  if (hops === undefined) delete process.env.TRUST_PROXY_HOPS;
  else process.env.TRUST_PROXY_HOPS = hops;
  let app;
  try {
    jest.isolateModules(() => { app = require('../server'); });
  } finally {
    if (saved === undefined) delete process.env.TRUST_PROXY_HOPS;
    else process.env.TRUST_PROXY_HOPS = saved;
  }
  return app;
}

// GET `path` with an X-Forwarded-For header from 127.0.0.1; returns parsed JSON.
function getWithForwardedFor(app, path, xff) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const req = http.get(
        { hostname: '127.0.0.1', port: server.address().port, path, headers: { 'X-Forwarded-For': xff } },
        res => {
          let buf = '';
          res.on('data', c => { buf += c; });
          res.on('end', () => { server.close(); resolve(JSON.parse(buf)); });
        },
      );
      req.on('error', err => { server.close(); reject(err); });
    });
  });
}

function clientIp(app, xff) {
  app.get('/__test/ip', (req, res) => res.json({ ip: req.ip }));
  return getWithForwardedFor(app, '/__test/ip', xff).then(b => b.ip);
}

describe('trustProxyHops', () => {
  const { trustProxyHops } = loadApp();

  test.each([['0', 0], ['1', 1], ['2', 2], [' 1 ', 1]])('%p -> %p', (raw, n) => {
    expect(trustProxyHops(raw)).toBe(n);
  });

  test.each([undefined, null, '', '-1', '1.5', 'abc', 'true', '1e3', '99999999999999999999'])(
    'invalid %p -> 0 (trust no proxy)', raw => expect(trustProxyHops(raw)).toBe(0),
  );
});

describe('trust proxy setting', () => {
  test('unset: X-Forwarded-For is ignored', async () => {
    const app = loadApp(undefined);
    expect(app.get('trust proxy')).toBe(0);
    expect(await clientIp(app, '203.0.113.7')).toMatch(/127\.0\.0\.1$/);
  });

  test('0: X-Forwarded-For is ignored', async () => {
    const app = loadApp('0');
    expect(await clientIp(app, '203.0.113.7')).toMatch(/127\.0\.0\.1$/);
  });

  test('invalid value: X-Forwarded-For is ignored', async () => {
    const app = loadApp('yes');
    expect(app.get('trust proxy')).toBe(0);
    expect(await clientIp(app, '203.0.113.7')).toMatch(/127\.0\.0\.1$/);
  });

  test('1: the client IP is taken from the last proxy hop', async () => {
    const app = loadApp('1');
    expect(app.get('trust proxy')).toBe(1);
    // A client-supplied spoofed entry precedes the one the proxy appended.
    expect(await clientIp(app, '198.51.100.9, 203.0.113.7')).toBe('203.0.113.7');
  });

  test('server.js does not listen when required', () => {
    const app = loadApp(undefined);
    expect(typeof app).toBe('function');
    expect(typeof app.listen).toBe('function');
  });
});

test('/health reports hop counts but no addresses', async () => {
  const http = require('http');
  const app = require('../server');
  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/health`;
  try {
    const direct = await (await fetch(url)).json();
    expect(direct).toMatchObject({ status: 'ok', proxyHops: 0, trustedHops: 0 });
    const text = await (await fetch(url, { headers: { 'X-Forwarded-For': '203.0.113.7, 198.51.100.2' } })).text();
    expect(JSON.parse(text).proxyHops).toBe(2);
    expect(text).not.toMatch(/203\.0|198\.51/);
  } finally {
    await new Promise(r => server.close(r));
  }
});

test('render.yaml hop count finds the client behind three proxies, even with a spoofed address', async () => {
  const yaml = require('fs').readFileSync(require('path').join(__dirname, '..', 'render.yaml'), 'utf8');
  const app = loadApp(/TRUST_PROXY_HOPS\s+value: "(\d+)"/.exec(yaml)[1]);
  // The third proxy is the socket peer. Each proxy appends the address it saw.
  // As measured live, the app receives three entries: client, then two proxies.
  expect(await clientIp(app, '198.51.100.2, 10.0.0.1, 10.0.0.2')).toBe('198.51.100.2');
  expect(await clientIp(app, '203.0.113.7, 198.51.100.2, 10.0.0.1, 10.0.0.2')).toBe('198.51.100.2');
});
