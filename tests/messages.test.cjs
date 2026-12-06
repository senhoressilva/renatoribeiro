const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { createApp } = require('../server.cjs');
const { createStore } = require('../store.cjs');

function memoryStore() {
  const messages = [], replies = [], sessions = [], limits = new Map();
  return {
    health: async () => [],
    limited: async (key, max) => { const n = (limits.get(key) || 0) + 1; limits.set(key, n); return n > max; },
    session: async (hash, now) => sessions.find(s => s.token_hash === hash && s.expires > now),
    pruneSessions: async () => {}, saveSession: async row => sessions.push(row),
    deleteSession: async hash => { const i = sessions.findIndex(s => s.token_hash === hash); if (i >= 0) sessions.splice(i, 1); },
    saveMessage: async row => messages.push(row), byToken: async hash => messages.find(m => m.token_hash === hash), byId: async id => messages.find(m => m.id === id),
    list: async () => [...messages].reverse(), replies: async id => replies.filter(r => r.message_id === id).map(({ id, body, created_at }) => ({ id, body, created_at })), saveReply: async row => replies.push(row)
  };
}
async function launch(store) {
  const salt = crypto.randomBytes(32).toString('hex');
  const passwordHash = salt + ':' + crypto.scryptSync('test-password', salt, 64).toString('hex');
  const server = createApp({ store, username: 'test-admin', passwordHash, secure: false });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, headers = {}) => {
    const res = await fetch(origin + url, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    return { res, data };
  };
  return { server, call };
}
test('public submission, protected inbox, reply, private tracking and logout', async t => {
  const store = memoryStore(); let { server, call } = await launch(store);
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal((await call('/api/status')).res.status, 200);
  assert.equal((await call('/api/admin/messages')).res.status, 401);
  const payload = { name: 'Cliente de teste', email: 'cliente@example.com', phone: '(11) 99999-9999', description: 'Questão trabalhista. '.repeat(300), consent: true };
  assert.ok(payload.description.length > 5000);
  assert.equal((await call('/api/messages', { ...payload, consent: false })).res.status, 400);
  assert.equal((await call('/api/messages', { ...payload, description: 'x'.repeat(10001) })).res.status, 400);
  assert.equal((await call('/api/messages', payload, { Origin: 'https://evil.example' })).res.status, 403);
  const sent = await call('/api/messages', payload); assert.equal(sent.res.status, 201);
  assert.equal((await call('/api/conversation', { access: sent.data.id })).res.status, 404);
  assert.equal((await call('/api/conversation', { access: 'x'.repeat(43) })).res.status, 404);
  let thread = await call('/api/conversation', { access: sent.data.access });
  assert.equal(thread.data.description, payload.description.trim()); assert.equal(thread.data.replies.length, 0); assert.equal(thread.data.token_hash, undefined);
  assert.equal((await call('/api/login', { username: 'test-admin', password: 'wrong' })).res.status, 401);
  const login = await call('/api/login', { username: 'test-admin', password: 'test-password' }); assert.equal(login.res.status, 200);
  const cookie = login.res.headers.get('set-cookie'); assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
  const headers = { Cookie: cookie.split(';')[0], 'X-CSRF-Token': login.data.csrf };
  const inbox = await call('/api/admin/messages', undefined, headers); assert.equal(inbox.data.messages.length, 1);
  const url = '/api/admin/messages/' + sent.data.id + '/reply';
  assert.equal((await call(url, { body: 'Resposta' }, { Cookie: headers.Cookie })).res.status, 403);
  assert.equal((await call(url, { body: 'Resposta' })).res.status, 401);
  const reply = 'Resposta com acentuação e <script>texto sem execução</script>';
  assert.equal((await call(url, { body: reply }, headers)).res.status, 201);
  thread = await call('/api/conversation', { access: sent.data.access }); assert.equal(thread.data.replies[0].body, reply);
  assert.equal((await call('/api/admin/messages', undefined, headers)).data.messages[0].replies.length, 1);
  for (const resource of ['/.env', '/store.cjs', '/server.cjs', '/supabase/schema.sql', '/.git/config']) assert.equal((await call(resource)).res.status, 404);
  for (const page of ['/advogado', '/acompanhar', '/', '/contact.js', '/portal.css']) assert.equal((await call(page)).res.status, 200);
  assert.equal((await call('/api/logout', {}, headers)).res.status, 200);
  assert.equal((await call('/api/admin/messages', undefined, headers)).res.status, 401);
  await new Promise(resolve => server.close(resolve));
  ({ server, call } = await launch(store));
  assert.equal((await call('/api/conversation', { access: sent.data.access })).data.replies[0].body, reply);
});

test('login rate limiting and administrator credentials absent from public files', async t => {
  const { server, call } = await launch(memoryStore()); t.after(() => new Promise(resolve => server.close(resolve)));
  for (let i = 0; i < 8; i++) assert.equal((await call('/api/login', { username: 'bad', password: 'bad' })).res.status, 401);
  assert.equal((await call('/api/login', { username: 'bad', password: 'bad' })).res.status, 429);
  for (const file of ['index.html', 'admin.html', 'acompanhar.html', 'contact.js', 'admin.js', 'acompanhar.js']) {
    const text = fs.readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
    assert.ok(!text.includes('ADMIN_PASSWORD_HASH')); assert.ok(!text.includes('SUPABASE_SECRET_KEY'));
  }
});

test('Supabase adapter keeps key in backend headers and uses atomic rate limit RPC', async () => {
  const requests = [];
  const store = createStore({ SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test' }, async (url, options) => {
    requests.push({ url, options });
    return new Response(url.includes('rpc/') ? 'false' : '[]', { status: 200 });
  });
  await store.health(); assert.equal(await store.limited('hashed-ip', 8, 1000), false);
  assert.equal(requests[0].options.headers.apikey, 'sb_secret_test');
  assert.equal(requests[0].options.headers.Authorization, undefined);
  assert.match(requests[1].url, /rpc\/rr_rate_limit$/);
  assert.equal(JSON.parse(requests[1].options.body).p_key, 'hashed-ip');
  assert.equal(createStore({}), null);
});

test('Vercel handler accepts rewritten routes and pre-parsed JSON body', async () => {
  const salt = crypto.randomBytes(32).toString('hex');
  const passwordHash = salt + ':' + crypto.scryptSync('test-password', salt, 64).toString('hex');
  const server = createApp({ store: memoryStore(), passwordHash, origin: 'https://example.com', secure: true });
  const headers = {};
  const response = await new Promise(resolve => {
    const res = { setHeader: (key, value) => { headers[key] = value; }, writeHead: (status, values) => { res.status = status; Object.assign(headers, values); }, end: text => resolve({ status: res.status, data: JSON.parse(text) }) };
    server.listeners('request')[0]({ url: '/api/handler?__route=/api/messages', method: 'POST', headers: { origin: 'https://example.com', host: 'example.com', 'content-type': 'application/json' }, socket: { remoteAddress: '127.0.0.1' }, body: { name: 'Cliente', email: 'cliente@example.com', phone: '11999999999', description: 'Descricao de um problema trabalhista.', consent: true } }, res);
  });
  assert.equal(response.status, 201); assert.ok(response.data.access); assert.equal(headers['Cache-Control'], 'no-store');
});
