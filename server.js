require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3000;

// Number of reverse-proxy hops in front of the app (set in render.yaml). req.ip, and so
// the per-IP rate limit, comes from X-Forwarded-For only for that many hops.
// Unset or invalid = 0 = trust no proxy, so a direct client cannot spoof its IP.
function trustProxyHops(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!/^\d+$/.test(s)) return 0;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : 0;
}
app.set('trust proxy', trustProxyHops(process.env.TRUST_PROXY_HOPS));

// The owner's private routes (routes/personal.js) have no authentication, so they
// exist only when switched on locally, never on a deployment (Render sets RENDER).
function personalRoutesEnabled(env) {
  return env.PERSONAL_ROUTES === '1' && env.NODE_ENV !== 'production' && env.RENDER === undefined;
}
const personalRoutes = personalRoutesEnabled(process.env);
if (personalRoutes) {
  // Before cors() and the rate limiter: no CORS headers, no daily limit.
  app.use('/api/personal', require('./routes/personal').createPersonalRouter());
}

app.use(cors());
app.use(express.json());

// Before the rate limiter, so being turned away does not use up the daily budget.
app.use('/api/', require('./services/engine-queue').guardEngine);

// Rate limiting: 100 requests per user per day
const limiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/', limiter);

// Health check
// proxyHops counts the X-Forwarded-For entries (never their values). Requested
// without that header, it is the number of proxies in front of the app, which is
// what TRUST_PROXY_HOPS, echoed as trustedHops, should be.
app.get('/health', (req, res) => {
  const forwarded = req.get('X-Forwarded-For');
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    proxyHops: forwarded ? forwarded.split(',').length : 0,
    trustedHops: app.get('trust proxy'),
  });
});

// App Store support and privacy pages
app.get('/support', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'support.html'));
});

app.get('/privacy', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'privacy.html'));
});

// Routes
app.use('/api', require('./routes/index'));

// Malformed bodies end up here. The parser's message quotes the request, which
// can hold birth data, so log only the error type.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  console.error('Request error:', err.type || err.name, status);
  res.status(status).json({ error: status < 500 ? 'Invalid request body' : 'Internal server error' });
});

// With the personal routes mounted, listen on the loopback interface only.
function start(port, onListening) {
  return personalRoutes ? app.listen(port, '127.0.0.1', onListening) : app.listen(port, onListening);
}

if (require.main === module) {
  start(PORT, () => {
    console.log(`CosmicTransit API running on port ${PORT}`);
  });
}

module.exports = app;
module.exports.trustProxyHops = trustProxyHops;
module.exports.start = start;
