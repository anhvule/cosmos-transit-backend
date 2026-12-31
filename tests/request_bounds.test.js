// Out-of-range years and malformed JSON, sent to the real server app.
const http = require('http');
const app = require('../server');
const { isValidDate, isValidMonth } = require('../services/dates');

function post(path, raw) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app).listen(0, '127.0.0.1', () => {
      const req = http.request({
        port: server.address().port, host: '127.0.0.1', path, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(raw) },
      }, res => {
        let body = '';
        res.on('data', c => { body += c; });
        res.on('end', () => { server.close(); resolve({ status: res.statusCode, body }); });
      });
      req.on('error', reject);
      req.end(raw);
    });
  });
}

const BIRTH = { name: 'T', birthDate: '1987-03-14', birthTime: '04:37', latitude: 48.8566, longitude: 2.3522 };

test('years outside 1500-2200 are invalid', () => {
  for (const d of ['9999-12-31', '2201-01-01', '1499-12-31', '0000-05-01']) expect(isValidDate(d)).toBe(false);
  for (const m of ['9999-12', '9999-11', '2201-01', '0000-05']) expect(isValidMonth(m)).toBe(false);
  for (const d of ['1500-01-01', '2200-12-31']) expect(isValidDate(d)).toBe(true);
});

test('month 9999-12 is a 400, not an endless loop', async () => {
  const { status } = await post('/api/investment-monthly', JSON.stringify({ ...BIRTH, month: '9999-12' }));
  expect(status).toBe(400);
});

test('malformed JSON is a 400 and logs nothing from the body', async () => {
  const logged = [];
  const spies = ['log', 'error', 'warn'].map(l => jest.spyOn(console, l).mockImplementation((...a) => logged.push(a.map(String).join(' '))));
  const { status, body } = await post('/api/career', '{"birthDate":\'1987-03-14\',"latitude":+48.8566}');
  spies.forEach(s => s.mockRestore());
  expect(status).toBe(400);
  expect(logged.join('\n')).toContain('entity.parse.failed');
  for (const s of ['1987', '48.8', 'birthD', 'irthD']) expect(logged.join('\n') + body).not.toContain(s);
});
