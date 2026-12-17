'use strict';
/**
 * OneRule Venture — website + authentication server.
 * Zero external dependencies: uses Node's built-in http, crypto and sqlite modules.
 * Requires Node.js 22.13+ (node:sqlite).
 *
 *   npm start            -> http://localhost:3000
 *
 * Environment variables (all optional):
 *   PORT=3000            port to listen on
 *   DATA_DIR=./data      where the SQLite database file is stored
 *   NODE_ENV=production  marks cookies as Secure (HTTPS only) — set this when live
 *   TRUST_PROXY=1        read client IP from X-Forwarded-For (when behind a proxy / host)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const SECURE_COOKIE = process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === '1';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const COOKIE_NAME = 'or_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_BODY_BYTES = 10 * 1024;

/* ------------------------------------------------------------------ */
/* Database                                                            */
/* ------------------------------------------------------------------ */
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'onerule.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    email         TEXT    NOT NULL UNIQUE,
    password_hash TEXT    NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT    PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`);

const q = {
  userByEmail: db.prepare('SELECT id, name, email, password_hash, created_at FROM users WHERE email = ?'),
  insertUser: db.prepare('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)'),
  insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'),
  sessionUser: db.prepare(`
    SELECT u.id, u.name, u.email, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  deleteExpired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
};
const enquiries = require('./enquiries');
const enquiryQueries = enquiries.init(db);
const admin = require('./admin');
const adminQueries = admin.init(db);

q.deleteExpired.run(Date.now());
setInterval(() => q.deleteExpired.run(Date.now()), 60 * 60 * 1000).unref();

/* ------------------------------------------------------------------ */
/* Passwords (scrypt, per-user random salt)                            */
/* ------------------------------------------------------------------ */
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function scrypt(password, salt, opts) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, opts.keylen, { N: opts.N, r: opts.r, p: opts.p, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)));
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const [alg, N, r, p, saltB64, keyB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), { N: +N, r: +r, p: +p, keylen: expected.length });
  return crypto.timingSafeEqual(actual, expected);
}

// Used when the email does not exist, so response time does not reveal which emails are registered.
let DUMMY_HASH = null;
hashPassword(crypto.randomBytes(16).toString('hex')).then((h) => (DUMMY_HASH = h));

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  q.insertSession.run(sha256(token), userId, now, now + SESSION_TTL_MS);
  return token;
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionCookie(token, maxAgeSeconds) {
  return [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
    SECURE_COOKIE ? 'Secure' : null,
  ].filter(Boolean).join('; ');
}

function currentUser(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return null;
  return q.sessionUser.get(sha256(token), Date.now()) || null;
}

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.created_at });

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validateRegistration({ name, email, password, confirmPassword }) {
  const errors = {};
  name = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  email = typeof email === 'string' ? email.trim().toLowerCase() : '';
  password = typeof password === 'string' ? password : '';
  confirmPassword = typeof confirmPassword === 'string' ? confirmPassword : '';

  if (name.length < 2) errors.name = 'Please enter your full name (at least 2 characters).';
  else if (name.length > 80) errors.name = 'Name must be 80 characters or fewer.';

  if (!email) errors.email = 'Please enter your email address.';
  else if (email.length > 254 || !EMAIL_RE.test(email)) errors.email = 'Please enter a valid email address.';

  if (!password) errors.password = 'Please create a password.';
  else if (password.length < 8) errors.password = 'Password must be at least 8 characters.';
  else if (password.length > 128) errors.password = 'Password must be 128 characters or fewer.';
  else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) errors.password = 'Password must include at least one letter and one number.';

  if (!confirmPassword) errors.confirmPassword = 'Please confirm your password.';
  else if (password !== confirmPassword) errors.confirmPassword = 'Passwords do not match.';

  return { errors, data: { name, email, password } };
}

/* ------------------------------------------------------------------ */
/* Simple in-memory rate limiting                                      */
/* ------------------------------------------------------------------ */
const buckets = new Map();
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= now) { b = { count: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.count += 1;
  return b.count > limit;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k); }, 10 * 60 * 1000).unref();

function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */
const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...BASE_HEADERS, ...headers });
  res.end(body);
}
function json(res, status, obj, headers = {}) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
}
function redirect(res, location) {
  send(res, 302, '', { Location: location, 'Cache-Control': 'no-store' });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return reject(Object.assign(new Error('Expected JSON'), { status: 415 }));
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) { reject(Object.assign(new Error('Too large'), { status: 413 })); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('Bad JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// CSRF defence for state-changing requests: the browser's Origin must match this site.
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients; cookie is SameSite=Lax and JSON is required anyway
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

function safeNext(next) {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/dashboard.html';
}

/* ------------------------------------------------------------------ */
/* Static pages                                                        */
/* ------------------------------------------------------------------ */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.png': 'image/png' };

// Only these files are ever served (server.js, data/ etc. are never exposed).
const PAGES = {
  '/': { file: 'index.html' },
  '/index.html': { file: 'index.html' },
  '/login': { file: 'login.html', guestOnly: true },
  '/login.html': { file: 'login.html', guestOnly: true },
  '/register': { file: 'register.html', guestOnly: true },
  '/register.html': { file: 'register.html', guestOnly: true },
  '/dashboard': { file: 'dashboard.html', protected: true },
  '/dashboard.html': { file: 'dashboard.html', protected: true },
  '/account': { file: 'account.html', protected: true },
  '/account.html': { file: 'account.html', protected: true },
  '/assets/auth.css': { file: 'assets/auth.css' },
  '/assets/auth.js': { file: 'assets/auth.js' },
  '/assets/auth-forms.js': { file: 'assets/auth-forms.js' },
  '/discover': { file: 'discover.html', protected: true, discovery: true },
  '/discover.html': { file: 'discover.html', protected: true, discovery: true },
  '/enquiry': { file: 'enquiry.html', protected: true },
  '/enquiry.html': { file: 'enquiry.html', protected: true },
  '/assets/enquiry.css': { file: 'assets/enquiry.css' },
  '/assets/discover.js': { file: 'assets/discover.js' },
  '/assets/enquiry.js': { file: 'assets/enquiry.js' },
  '/assets/dashboard.js': { file: 'assets/dashboard.js' },
  '/admin': { file: 'admin.html', protected: true, admin: true },
  '/admin.html': { file: 'admin.html', protected: true, admin: true },
  '/assets/admin.js': { file: 'assets/admin.js' },
  '/robots.txt': { file: 'robots.txt' },
  '/sitemap.xml': { file: 'sitemap.xml' },
  '/favicon.png': { file: 'favicon.png' },
  '/favicon.ico': { file: 'favicon.png' },
};

function serveFile(res, rel, extraHeaders = {}) {
  fs.readFile(path.join(ROOT, rel), (err, buf) => {
    if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
    send(res, 200, buf, { 'Content-Type': MIME[path.extname(rel)] || 'application/octet-stream', ...extraHeaders });
  });
}

/* ------------------------------------------------------------------ */
/* API handlers                                                        */
/* ------------------------------------------------------------------ */
async function handleRegister(req, res) {
  if (rateLimited(`reg:${clientIp(req)}`, 20, 60 * 60 * 1000)) return json(res, 429, { error: 'Too many attempts. Please try again later.' });
  const body = await readJson(req);
  const { errors, data } = validateRegistration(body);
  if (Object.keys(errors).length) return json(res, 400, { error: 'Please fix the highlighted fields.', fields: errors });

  if (q.userByEmail.get(data.email)) {
    return json(res, 409, { error: 'An account with this email already exists.', fields: { email: 'An account with this email already exists. Try logging in instead.' } });
  }
  const passwordHash = await hashPassword(data.password);
  let userId;
  try {
    userId = Number(q.insertUser.run(data.name, data.email, passwordHash, Date.now()).lastInsertRowid);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return json(res, 409, { error: 'An account with this email already exists.', fields: { email: 'An account with this email already exists. Try logging in instead.' } });
    throw e;
  }
  const token = createSession(userId);
  const user = q.userByEmail.get(data.email);
  json(res, 201, { user: publicUser(user), next: safeNext(body.next) }, { 'Set-Cookie': sessionCookie(token, SESSION_TTL_MS / 1000) });
}

async function handleLogin(req, res) {
  const body = await readJson(req);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  const fields = {};
  if (!email) fields.email = 'Please enter your email address.';
  else if (!EMAIL_RE.test(email)) fields.email = 'Please enter a valid email address.';
  if (!password) fields.password = 'Please enter your password.';
  if (Object.keys(fields).length) return json(res, 400, { error: 'Please fix the highlighted fields.', fields });

  if (rateLimited(`login:${clientIp(req)}:${email}`, 8, 15 * 60 * 1000)) {
    return json(res, 429, { error: 'Too many login attempts. Please wait 15 minutes and try again.' });
  }

  const user = password.length <= 128 ? q.userByEmail.get(email) : null;
  const ok = user ? await verifyPassword(password, user.password_hash) : (await verifyPassword(password.slice(0, 128), DUMMY_HASH || 'x'), false);
  if (!ok) return json(res, 401, { error: 'Incorrect email or password.' });

  const token = createSession(user.id);
  json(res, 200, { user: publicUser(user), next: safeNext(body.next) }, { 'Set-Cookie': sessionCookie(token, SESSION_TTL_MS / 1000) });
}

function handleLogout(req, res) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) q.deleteSession.run(sha256(token));
  json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
}

function handleMe(req, res) {
  const user = currentUser(req);
  if (!user) return json(res, 200, { user: null });
  json(res, 200, { user: publicUser(user) });
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */
const enquiryHandlers = enquiries.createHandlers(enquiryQueries, { json, readJson, rateLimited });
const adminHandlers = admin.createHandlers(adminQueries, { json, readJson, enquiries });

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    // One address for search engines: send www.oneruleventure.com to oneruleventure.com.
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
    if (host === 'www.oneruleventure.com') {
      res.writeHead(301, { Location: 'https://oneruleventure.com' + req.url });
      return res.end();
    }

    if (p.startsWith('/api/')) {
      if (req.method === 'GET' && p === '/api/me') return handleMe(req, res);

      // Admin — only the site owner's account; everyone else gets the same 404 as an unknown address.
      if (p === '/api/admin' || p.startsWith('/api/admin/')) {
        const user = currentUser(req);
        if (!admin.isAdmin(user)) return json(res, 404, { error: 'Not found.' });
        if (req.method === 'GET' && p === '/api/admin/overview') return adminHandlers.overview(res);
        const m = /^\/api\/admin\/enquiries\/([^/]+)(\/status)?$/.exec(p);
        if (m && req.method === 'GET' && !m[2]) return adminHandlers.enquiry(decodeURIComponent(m[1]), res);
        if (m && req.method === 'POST' && m[2]) {
          if (!sameOrigin(req)) return json(res, 403, { error: 'Request blocked.' });
          return await adminHandlers.updateStatus(decodeURIComponent(m[1]), req, res);
        }
        return json(res, 404, { error: 'Not found.' });
      }

      // Business Discovery enquiries — authenticated users only, always scoped to their own records.
      if (p === '/api/enquiries' || p.startsWith('/api/enquiries/')) {
        const user = currentUser(req);
        if (!user) return json(res, 401, { error: 'Please log in to continue.' });
        if (req.method === 'GET' && p === '/api/enquiries') return enquiryHandlers.list(user, res);
        if (req.method === 'GET') return enquiryHandlers.get(user, decodeURIComponent(p.slice('/api/enquiries/'.length)), res);
        if (req.method === 'POST' && p === '/api/enquiries') {
          if (!sameOrigin(req)) return json(res, 403, { error: 'Request blocked.' });
          return await enquiryHandlers.create(user, req, res);
        }
        return json(res, 405, { error: 'Method not allowed.' });
      }

      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
      if (!sameOrigin(req)) return json(res, 403, { error: 'Request blocked.' });
      if (p === '/api/register') return await handleRegister(req, res);
      if (p === '/api/login') return await handleLogin(req, res);
      if (p === '/api/logout') return handleLogout(req, res);
      return json(res, 404, { error: 'Not found.' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    const page = PAGES[p];
    if (!page) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });

    if (page.protected) {
      const user = currentUser(req);
      if (!user) return redirect(res, `/login.html?next=${encodeURIComponent(p + url.search)}`);
      if (page.admin && !admin.isAdmin(user)) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
      // Already submitted? Show the existing enquiry instead of a blank form (prevents accidental duplicates).
      if (page.discovery && !enquiries.ALLOW_MULTIPLE) {
        const existing = enquiryQueries.latestRef.get(user.id);
        if (existing) return redirect(res, `/enquiry.html?ref=${encodeURIComponent(existing.reference_id)}`);
      }
      return serveFile(res, page.file, { 'Cache-Control': 'no-store' });
    }
    if (page.guestOnly && currentUser(req)) return redirect(res, safeNext(url.searchParams.get('next')));
    serveFile(res, page.file, { 'Cache-Control': page.guestOnly ? 'no-store' : 'no-cache' });
  } catch (err) {
    if (err.status) return json(res, err.status, { error: 'Invalid request.' });
    console.error(err);
    json(res, 500, { error: 'Something went wrong. Please try again.' });
  }
});

server.listen(PORT, () => {
  console.log(`OneRule Venture running at http://localhost:${PORT}`);
  console.log(`Database folder: ${DATA_DIR} | secure cookies: ${SECURE_COOKIE} | trust proxy: ${TRUST_PROXY}`);
});
