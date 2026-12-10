// Test harness: starts the real app on a random port with a throwaway database, and provides a tiny
// browser-like client (cookies, CSRF token, redirects) that can also forge signed session cookies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { hashPassword, readSession, signSession } from '../src/security.js';

export const PASSWORD = 'correct-horse-battery';
export const SECRET = 'test-secret';
process.env.IC_MAIL_OUTBOX = '1';                    // capture emails instead of sending them
let cachedHash;
export const passwordHash = async () => (cachedHash ??= await hashPassword(PASSWORD));    // hashing is slow on purpose: do it once

export class Client {
  constructor(base) { this.base = base; this.cookie = null; this.session({ _csrf: 'tok' }); }

  /** Replace the session with a forged, correctly signed one (like a browser that already has a cookie). */
  session(data) { this.cookie = signSession({ _exp: Math.floor(Date.now() / 1000) + 86400, ...data }, SECRET); }
  data() { return readSession(this.cookie, SECRET) ?? {}; }
  patch(extra) { this.session({ ...this.data(), ...extra }); }

  async request(method, url, body) {
    const res = await fetch(this.base + url, {
      method, redirect: 'manual', body,
      headers: { cookie: `ic_session=${encodeURIComponent(this.cookie)}`, ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) { const m = /ic_session=([^;]*)/.exec(setCookie); if (m) this.cookie = decodeURIComponent(m[1]); }
    const raw = Buffer.from(await res.arrayBuffer());               // Buffer keeps a leading BOM; res.text() would drop it
    return { status: res.status, headers: res.headers, raw, text: raw.toString('utf8'), location: res.headers.get('location'), ok: res.ok };
  }

  async get(url, { follow = false } = {}) {
    const r = await this.request('GET', url);
    return follow && r.location ? this.get(r.location, { follow }) : r;
  }

  /** data values may be arrays (repeated keys). csrf:false sends no token. */
  async post(url, data = {}, { csrf = true, follow = false } = {}) {
    if (csrf && !this.data()._csrf) this.patch({ _csrf: 'tok' });
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...data, ...(csrf ? { csrf_token: this.data()._csrf } : {}) })) {
      for (const item of Array.isArray(v) ? v : [v]) if (item !== undefined && item !== null) params.append(k, String(item));
    }
    const r = await this.request('POST', url, params.toString());
    return follow && r.location ? this.get(r.location, { follow }) : r;
  }
}

export async function startApp({ seed = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-test-'));
  const app = createApp({ database: path.join(dir, 't.db'), secret: SECRET, seedDemo: seed });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const db = app.locals.db, base = `http://127.0.0.1:${server.address().port}`;
  const client = new Client(base);
  return {
    app, db, base, client, dir,
    newClient: () => new Client(base),
    project(title = 'StudyPair', skills = 'Python, React', cap = 2, isPublic = 1) {
      return db.run('INSERT INTO projects (slug, title, summary, skills, capacity, is_public) VALUES (?,?,?,?,?,?)',
        title.toLowerCase().replaceAll(' ', '-'), title, 'Summary', skills, cap, isPublic).id;
    },
    applicant(n, { status = 'accepted', skills = 'Python', choices = [], pub = 0 } = {}) {
      const id = db.run("INSERT INTO applicants (ref_code, name, student_id, email, role, level, skills, status, public_name) VALUES (?,?,?,?,'Engineering','Beginner',?,?,?)",
        `IC-TEST${String(n).padStart(2, '0')}`, `Person ${n}`, `S${String(n).padStart(5, '0')}`, `p${n}@example.edu`, skills, status, pub).id;
      choices.forEach((pid, i) => db.run('INSERT INTO applicant_choices VALUES (?,?,?)', id, pid, i + 1));
      return id;
    },
    joinData: (n = 1, over = {}) => ({ name: `Student ${n}`, student_id: `2026${String(n).padStart(4, '0')}`, email: `s${n}@example.edu`,
      role: 'Engineering', level: 'Beginner', skills: ['Python'], consent: '1', ...over }),
    /** Make sure admin #1 exists and sign the client in (by forging the session). */
    async login(c = client) {
      if (!db.get('SELECT 1 AS x FROM admins WHERE id = 1')) db.run("INSERT INTO admins (id, username, password_hash) VALUES (1, 'boss', ?)", await passwordHash());
      c.patch({ admin_id: 1 });
    },
    async close() { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); db.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
