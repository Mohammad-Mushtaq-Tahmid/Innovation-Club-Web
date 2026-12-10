// Signed-cookie sessions, CSRF protection, rate limiting and password hashing. Built-in modules only.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import nunjucks from 'nunjucks';

const pbkdf2 = promisify(crypto.pbkdf2);
const COOKIE = 'ic_session';
const DEFAULT_LIFETIME = 7 * 24 * 3600;            // seconds; admin sessions are shortened to 12h at sign-in

// ---- sessions -------------------------------------------------------------------
export function signSession(data, secret) {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}

export function readSession(value, secret) {
  if (!value || !value.includes('.')) return null;
  const [body, mac] = value.split('.');
  const want = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    return data && data._exp > Date.now() / 1000 ? data : null;
  } catch { return null; }
}

export function sessionMiddleware({ secret, secure }) {
  return (req, res, next) => {
    const raw = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
    const existing = readSession(raw ? decodeURIComponent(raw.slice(COOKIE.length + 1)) : null, secret);
    const session = existing ?? { _exp: Math.floor(Date.now() / 1000) + DEFAULT_LIFETIME };
    const before = existing ? JSON.stringify(existing) : null;
    req.session = session;
    const writeHead = res.writeHead;
    res.writeHead = function (...args) {                      // write the cookie just before headers go out
      const after = JSON.stringify(session);
      const hasData = Object.keys(session).some((k) => k !== '_exp');
      if (after !== before && (hasData || existing)) {
        const age = Math.max(0, session._exp - Math.floor(Date.now() / 1000));
        res.appendHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(signSession(session, secret))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`);
      }
      return writeHead.apply(this, args);
    };
    next();
  };
}

export function clearSession(req) {
  for (const k of Object.keys(req.session)) delete req.session[k];
  req.session._exp = Math.floor(Date.now() / 1000) + DEFAULT_LIFETIME;
}

export function flash(req, message, category = 'info') {
  (req.session._flashes ??= []).push([category, message]);
}

// ---- CSRF -----------------------------------------------------------------------
export function csrfToken(req) {
  return (req.session._csrf ??= crypto.randomBytes(24).toString('base64url'));
}

export function csrfField(req) {
  return nunjucks.runtime.markSafe(`<input type="hidden" name="csrf_token" value="${csrfToken(req)}">`);
}

export function csrfValid(req) {
  const sent = Buffer.from(String(req.body?.csrf_token ?? req.get('x-csrf-token') ?? ''));
  const have = Buffer.from(String(req.session._csrf ?? ''));
  return sent.length > 0 && sent.length === have.length && crypto.timingSafeEqual(sent, have);
}

// ---- rate limiting (counts only the calls you make it for) -------------------------
export function rateLimited(db, ip, bucket, limit, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const used = db.get('SELECT COUNT(*) AS n FROM hits WHERE bucket = ? AND key = ? AND ts > ?', bucket, ip, now - windowSeconds).n;
  if (used >= limit) return true;
  db.run('INSERT INTO hits (bucket, key, ts) VALUES (?, ?, ?)', bucket, ip, now);
  if (Math.random() < 0.02) db.run('DELETE FROM hits WHERE ts < ?', now - 86400);
  return false;
}

// ---- passwords: PBKDF2-SHA256 in the standard Werkzeug/Flask format: pbkdf2:sha256:<rounds>$<salt>$<hash> ----
const ITERATIONS = 600000;
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export async function hashPassword(password, iterations = ITERATIONS) {
  const salt = Array.from({ length: 16 }, () => ALNUM[crypto.randomInt(ALNUM.length)]).join('');
  const hash = (await pbkdf2(password, salt, iterations, 32, 'sha256')).toString('hex');
  return `pbkdf2:sha256:${iterations}$${salt}$${hash}`;
}

export async function verifyPassword(stored, password) {
  const [method, salt, hash] = String(stored).split('$');
  const [kind, digest, iterations] = (method ?? '').split(':');
  if (kind !== 'pbkdf2' || digest !== 'sha256' || !salt || !hash) return false;
  const got = Buffer.from((await pbkdf2(password, salt, Number(iterations), 32, 'sha256')).toString('hex'));
  const want = Buffer.from(hash);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

let dummy;
/** Verify against a real hash even for unknown users, so response time does not reveal usernames. */
export async function checkLogin(user, password) {
  dummy ??= await hashPassword('not-a-real-password');
  const ok = await verifyPassword(user ? user.password_hash : dummy, password);
  return Boolean(user) && ok;
}
