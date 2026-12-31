const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadOwnerProfile, dateInTimezone } = require('../services/owner-profile');

const ROOT = path.join(__dirname, '..');
const VALID = {
  name: 'Fictional Person', birthDate: '1987-03-14', birthTime: '04:37',
  latitude: 48.8566, longitude: 2.3522, timezone: 'Europe/Paris', homeTimezone: 'Asia/Ho_Chi_Minh',
};

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-profile-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function load(content) {
  const file = path.join(dir, 'profile.json');
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return loadOwnerProfile(file);
}
function errorFrom(fn) {
  try { fn(); } catch (e) { return e; }
  throw new Error('expected an error');
}

test('returns a valid profile', () => {
  expect(load(VALID)).toEqual(VALID);
});

test('the committed example is valid', () => {
  expect(loadOwnerProfile(path.join(ROOT, 'db', 'owner-profile.example.json')).name).toBe('Example Person');
});

test('a missing file is an OWNER_PROFILE error', () => {
  const e = errorFrom(() => loadOwnerProfile(path.join(dir, 'absent.json')));
  expect(e.code).toBe('OWNER_PROFILE');
  expect(e.message).toMatch(/not found/);
  expect(e.message).not.toContain(dir);
});

test.each([
  ['name', ''], ['name', 7],
  ['birthDate', '1987-02-30'], ['birthDate', '14/03/1987'],
  ['birthTime', '24:00'], ['birthTime', '4:37'], ['birthTime', '04:37:00'],
  ['latitude', 90.5], ['latitude', '48.8566'],
  ['longitude', -181], ['longitude', null],
  ['timezone', 7], ['timezone', '+07:00'], ['timezone', 'Mars/Olympus'],
  ['homeTimezone', 'Nowhere/Town'], ['homeTimezone', undefined],
])('rejects %s = %p, naming the field but not the value', (field, value) => {
  const e = errorFrom(() => load({ ...VALID, [field]: value }));
  expect(e.code).toBe('OWNER_PROFILE');
  expect(e.message).toContain(`fields: ${field}.`);
  if (value) expect(e.message).not.toContain(String(value));
});

test.each(['null', '[]', '"text"', '{"name": "Fictional Person", oops'])('rejects the file content %s', content => {
  const e = errorFrom(() => load(content));
  expect(e.code).toBe('OWNER_PROFILE');
  expect(e.message).not.toMatch(/Fictional|oops/);
});

test('dateInTimezone puts the day boundary at home midnight', () => {
  const instant = new Date('2026-12-31T17:30:00Z');
  expect(dateInTimezone(instant, 'Asia/Ho_Chi_Minh')).toBe('2027-01-01');
  expect(dateInTimezone(instant, 'UTC')).toBe('2026-12-31');
  expect(dateInTimezone(new Date('2026-07-01T03:59:00Z'), 'America/New_York')).toBe('2026-06-30');
});

test('git and docker ignore the profile and the journal database', () => {
  const files = ['db/owner-profile.json', 'db/journal.db', 'db/journal.db-journal', 'db/journal.db-wal', 'db/journal.db-shm', 'db/journal.db.bak', 'db/owner-profile.json.bak'];
  const ignored = execFileSync('git', ['check-ignore', '--no-index', ...files], { cwd: ROOT, encoding: 'utf8' });
  expect(ignored.trim().split('\n')).toEqual(files);
  const patterns = fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8').split('\n')
    .filter(line => line.startsWith('db/'))
    .map(line => new RegExp(`^${line.replace(/\./g, '\\.').replace(/\*/g, '[^/]*')}$`));
  expect(files.filter(f => !patterns.some(re => re.test(f)))).toEqual([]);
});
