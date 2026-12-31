const http = require('http');
// Keep a developer's own .env (which may set PERSONAL_ROUTES) out of these tests.
jest.mock('dotenv', () => ({ config: () => ({}) }));

const router = require('../routes/reading');

function registeredPaths(method) {
  return router.stack
    .filter((layer) => layer.route && layer.route.methods[method])
    .map((layer) => layer.route.path)
    .sort();
}

const KEEP_POST = [
  '/advice',
  '/career',
  '/caution-dates',
  '/dasha',
  '/dasha-range',
  '/essence-cycle',
  '/favourites',
  '/food',
  '/investment-monthly',
  '/investment-weekly',
  '/market-signal',
  '/market-signal-weekly',
  '/mind-energy-monthly',
  '/monthly-prediction',
  '/panda/career',
  '/panda/relationship',
  '/relationship',
  '/wealth-analysis',
  '/yearly-summary',
].sort();

const KEEP_GET = ['/favourites'];
const KEEP_DELETE = ['/favourites/:id'];

const REMOVE_POST = [
  '/reading',
  '/debug',
  '/investment',
  '/network',
  '/engineering',
  '/gain',
  '/loss',
  '/panda/investment',
  '/panda/advice',
  '/panda/food',
  '/panda/gain',
  '/panda/loss',
  '/events-calendar',
  '/investment-loss-days',
  '/investment-gain-days',
];

describe('API route surface', () => {
  test('registers exactly the live POST routes', () => {
    expect(registeredPaths('post')).toEqual(KEEP_POST);
  });

  test('registers live GET favourites', () => {
    expect(registeredPaths('get')).toEqual(KEEP_GET);
  });

  test('registers live DELETE favourites/:id', () => {
    expect(registeredPaths('delete')).toEqual(KEEP_DELETE);
  });

  test('does not register removed POST routes', () => {
    const posts = new Set(registeredPaths('post'));
    for (const path of REMOVE_POST) {
      expect(posts.has(path)).toBe(false);
    }
  });
});

// ── Personal routes: local only (docs/adr/0001-personal-routes-are-local-only.md) ──

const PERSONAL = [
  'GET /daily-brief',
  'GET /journal',
  'GET /self-backtest',
  'POST /journal',
];

const PUBLIC = [
  ...KEEP_POST.map(p => `POST ${p}`),
  ...KEEP_GET.map(p => `GET ${p}`),
  ...KEEP_DELETE.map(p => `DELETE ${p}`),
  'GET /health',
  'GET /privacy',
  'GET /support',
].sort();

const ENV_KEYS = ['PERSONAL_ROUTES', 'NODE_ENV', 'RENDER', 'JOURNAL_DB_PATH', 'OWNER_PROFILE_PATH'];

// Load server.js with exactly these values for ENV_KEYS (missing = unset).
function loadServer(env) {
  const saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  const apply = values => {
    for (const k of ENV_KEYS) {
      if (values[k] === undefined) delete process.env[k];
      else process.env[k] = values[k];
    }
  };
  let app;
  apply({ JOURNAL_DB_PATH: ':memory:', OWNER_PROFILE_PATH: '/nonexistent/profile.json', ...env });
  try {
    jest.isolateModules(() => { app = require('../server'); });
  } finally {
    apply(saved);
  }
  return app;
}

// Every "METHOD /path" in the app, including those inside mounted routers.
function surface(stack) {
  return stack.flatMap(layer => {
    if (layer.route) return Object.keys(layer.route.methods).map(m => `${m.toUpperCase()} ${layer.route.path}`);
    return layer.handle && layer.handle.stack ? surface(layer.handle.stack) : [];
  }).sort();
}

// Start the server as `node server.js` does, run `fn(port, address)`, stop it.
async function withServer(app, fn) {
  const server = await new Promise(resolve => { const s = app.start(0, () => resolve(s)); });
  try {
    return await fn(server.address().port, server.address().address);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function send(port, method, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path, agent: false }, res => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

const sendAll = (port, routes) => Promise.all(routes.map(r => {
  const [method, path] = r.split(' ');
  return send(port, method, `/api/personal${path}`);
}));

describe('personal routes are absent unless switched on locally', () => {
  test.each([
    ['by default', {}],
    ['with PERSONAL_ROUTES=0', { PERSONAL_ROUTES: '0' }],
    ['in production', { NODE_ENV: 'production' }],
    ['in production, even if switched on', { PERSONAL_ROUTES: '1', NODE_ENV: 'production' }],
    ['on Render, even if switched on', { PERSONAL_ROUTES: '1', RENDER: 'true' }],
    ['whenever RENDER is set at all', { PERSONAL_ROUTES: '1', RENDER: '' }],
  ])('%s', async (_label, env) => {
    const app = loadServer(env);
    expect(surface(app.router.stack)).toEqual(PUBLIC);
    await withServer(app, async (port, address) => {
      expect(address).not.toBe('127.0.0.1'); // a deployment must accept outside connections
      for (const { status } of await sendAll(port, PERSONAL)) expect(status).toBe(404);
    });
  });
});

describe('personal routes switched on locally', () => {
  const app = loadServer({ PERSONAL_ROUTES: '1' });

  test('add exactly the personal routes to the public surface', () => {
    expect(surface(app.router.stack)).toEqual([...PUBLIC, ...PERSONAL].sort());
  });

  test('answer on the loopback interface only, without CORS headers or a rate limit', async () => {
    await withServer(app, async (port, address) => {
      expect(address).toBe('127.0.0.1');
      const preflights = ['OPTIONS /journal', 'OPTIONS /unknown'];
      const responses = await sendAll(port, [...PERSONAL, ...preflights]);
      for (const { headers } of responses) {
        expect(Object.keys(headers).filter(h => /^(access-control|ratelimit)/.test(h))).toEqual([]);
      }
      for (const { status } of responses.slice(0, PERSONAL.length)) expect(status).not.toBe(404);

      // Control: the public API on the same server has both.
      const { headers } = await send(port, 'GET', '/api/favourites');
      expect(headers['access-control-allow-origin']).toBe('*');
      expect(headers['ratelimit-limit']).toBe('100');
    });
  });
});
