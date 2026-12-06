const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { createStore } = require('./store.cjs');
const scrypt = promisify(crypto.scrypt);
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch (e) { if (e.code !== 'ENOENT') throw e; }

function createApp(options = {}) {
  const db = options.store || createStore();
  const username = options.username || process.env.ADMIN_USERNAME || 'renatorrv';
  const passwordHash = options.passwordHash || process.env.ADMIN_PASSWORD_HASH;
  const appOrigin = options.origin || process.env.APP_ORIGIN;
  const secure = options.secure ?? process.env.NODE_ENV === 'production';
  const hash = v => crypto.createHash('sha256').update(v).digest('hex');
  const token = () => crypto.randomBytes(32).toString('base64url');
  function json(res, status, body, headers = {}) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }); res.end(JSON.stringify(body)); }
  const limited = (key, max, duration) => db.limited(hash(key), max, duration);
  async function readBody(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) throw Object.assign(Error('Formato inválido.'), { status: 415 });
    if (req.body !== undefined) {
      if (Buffer.byteLength(JSON.stringify(req.body)) > 100000) throw Object.assign(Error('Conteúdo muito grande.'), { status: 413 });
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw Object.assign(Error('Dados inválidos.'), { status: 400 });
      return req.body;
    }
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 100000) throw Object.assign(Error('Conteúdo muito grande.'), { status: 413 }); chunks.push(chunk); }
    try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error(); return v; }
    catch { throw Object.assign(Error('Dados inválidos.'), { status: 400 }); }
  }
  async function session(req) {
    const v = /(?:^|;\s*)rr_session=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '')?.[1];
    return v && db.session(hash(v), Date.now());
  }
  async function messageData(row) {
    const { token_hash, ...message } = row;
    message.replies = await db.replies(row.id);
    return message;
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const requestUrl = new URL(req.url, 'http://localhost');
      const route = requestUrl.searchParams.get('__route') || requestUrl.pathname;
      const clientIp = process.env.VERCEL ? String(req.headers['x-vercel-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim() : req.socket.remoteAddress;
      if (route.startsWith('/api/')) {
        if (!db || !passwordHash || !/^[a-f0-9]{64}:[a-f0-9]{128}$/.test(passwordHash)) return json(res, 503, { error: 'O atendimento pelo site está indisponível no momento. Utilize o telefone ou WhatsApp.' });
        if (req.method === 'POST' && req.headers.origin !== (appOrigin || `${secure ? 'https' : 'http'}://${req.headers.host}`)) return json(res, 403, { error: 'Origem não permitida.' });
        if (route === '/api/status' && req.method === 'GET') { await db.health(); return json(res, 200, { available: true }); }
        if (route === '/api/login' && req.method === 'POST') {
          if (await limited('login:' + clientIp, 8, 15 * 60000)) return json(res, 429, { error: 'Muitas tentativas. Aguarde 15 minutos.' });
          const body = await readBody(req), [salt, expected] = passwordHash.split(':');
          const actual = await scrypt(typeof body.password === 'string' ? body.password.slice(0, 256) : '', salt, 64);
          if (body.username !== username || !crypto.timingSafeEqual(actual, Buffer.from(expected, 'hex'))) return json(res, 401, { error: 'Usuário ou senha inválidos.' });
          const value = token(), csrf = token();
          await db.pruneSessions(Date.now());
          await db.saveSession({ token_hash: hash(value), csrf, expires: Date.now() + 8 * 3600000 });
          return json(res, 200, { csrf }, { 'Set-Cookie': `rr_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure ? '; Secure' : ''}` });
        }
        if (route === '/api/messages' && req.method === 'POST') {
          const body = await readBody(req), fields = {};
          for (const key of ['name', 'email', 'phone', 'description']) fields[key] = typeof body[key] === 'string' ? body[key].trim() : '';
          if (fields.name.length < 2 || fields.name.length > 150 || fields.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email) || !/^[+\d\s().-]{8,30}$/.test(fields.phone) || fields.phone.replace(/\D/g, '').length < 8 || fields.description.length < 10 || fields.description.length > 10000 || body.consent !== true) return json(res, 400, { error: 'Confira nome, e-mail, telefone, descrição (10 a 10.000 caracteres) e autorização de contato.' });
          if (await limited('send:' + clientIp, 10, 3600000)) return json(res, 429, { error: 'Limite de envios atingido. Tente novamente mais tarde.' });
          const id = crypto.randomUUID(), access = token();
          await db.saveMessage({ id, token_hash: hash(access), ...fields, created_at: new Date().toISOString() });
          return json(res, 201, { id, access });
        }
        if (route === '/api/conversation' && req.method === 'POST') {
          if (await limited('lookup:' + clientIp, 120, 60000)) return json(res, 429, { error: 'Aguarde um momento.' });
          const body = await readBody(req);
          const row = typeof body.access === 'string' && body.access.length === 43 && (await db.byToken(hash(body.access)));
          if (!row) return json(res, 404, { error: 'Link de acompanhamento inválido.' });
          return json(res, 200, await messageData(row));
        }
        if (route.startsWith('/api/admin/') || route === '/api/session' || route === '/api/logout') {
          const auth = await session(req);
          if (!auth) return json(res, 401, { error: 'Faça login para continuar.' });
          if (req.method === 'POST' && req.headers['x-csrf-token'] !== auth.csrf) return json(res, 403, { error: 'Sessão inválida. Entre novamente.' });
          if (route === '/api/session' && req.method === 'GET') return json(res, 200, { csrf: auth.csrf });
          if (route === '/api/logout' && req.method === 'POST') {
            await db.deleteSession(auth.token_hash);
            return json(res, 200, { ok: true }, { 'Set-Cookie': `rr_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? '; Secure' : ''}` });
          }
          if (route === '/api/admin/messages' && req.method === 'GET') return json(res, 200, { messages: await Promise.all((await db.list()).map(messageData)) });
          const reply = /^\/api\/admin\/messages\/([a-f0-9-]{36})\/reply$/.exec(route);
          if (reply && req.method === 'POST') {
            const body = await readBody(req);
            if (typeof body.body !== 'string' || !body.body.trim() || body.body.trim().length > 10000) return json(res, 400, { error: 'Escreva uma resposta de até 10.000 caracteres.' });
            if (!(await db.byId(reply[1]))) return json(res, 404, { error: 'Mensagem não encontrada.' });
            await db.saveReply({ id: crypto.randomUUID(), message_id: reply[1], body: body.body.trim(), created_at: new Date().toISOString() });
            return json(res, 201, { ok: true });
          }
        }
        return json(res, 404, { error: 'Página não encontrada.' });
      }
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
      const pages = { '/': 'index.html', '/advogado': 'admin.html', '/acompanhar': 'acompanhar.html' };
      const relative = pages[route] || route.slice(1);
      if (!['index.html', 'admin.html', 'acompanhar.html', 'styles.css', 'portal.css', 'contact.js', 'admin.js', 'acompanhar.js', 'site.js'].includes(relative) && !/^assets\/[a-zA-Z0-9_.-]+$/.test(relative)) { res.writeHead(404).end('Not found'); return; }
      const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
      fs.readFile(path.join(__dirname, relative), (e, data) => { if (e) { res.writeHead(404).end('Not found'); return; } res.writeHead(200, { 'Content-Type': types[path.extname(relative)] || 'application/octet-stream' }); res.end(req.method === 'HEAD' ? undefined : data); });
    } catch (e) { if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Não foi possível concluir. Tente novamente.' }); else res.end(); }
  });
  return server;
}
if (require.main === module) {
  const args = process.argv.slice(2), flag = args.indexOf('--port');
  const port = Number(flag >= 0 ? args[flag + 1] : process.env.PORT || 5173);
  const server = createApp();
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `A porta ${port} está ocupada.` : e.message); process.exit(1); });
  server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Renato Ribeiro: http://localhost:${port}`));
}
module.exports = { createApp };
