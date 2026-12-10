import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { hashPassword, readSession, signSession, verifyPassword } from '../src/security.js';
import { PASSWORD, SECRET, passwordHash, startApp } from './helpers.js';

let t;
const count = (table) => t.db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;
const row = (sql, ...a) => t.db.get(sql, ...a);

describe('admin security', () => {
  beforeEach(async () => { t = await startApp({ seed: true }); });
  afterEach(() => t.close());

  it('every admin page requires sign-in', async () => {
    for (const url of ['/admin/', '/admin/applications', '/admin/applications/1', '/admin/matcher', '/admin/projects', '/admin/events/1/rsvps',
      '/admin/messages', '/admin/settings', '/admin/backup', '/admin/applications.csv']) {
      const r = await t.client.get(url);
      assert.equal(r.status, 302, url);
      assert.match(r.location, /^\/admin\/login/);
    }
  });
  it('admin POSTs require sign-in even with a valid CSRF token', async () => {
    for (const url of ['/admin/matcher/confirm', '/admin/applications/bulk', '/admin/applications/1', '/admin/projects/1/delete', '/admin/demo/remove', '/admin/settings']) {
      const r = await t.client.post(url, { confirm: 'yes' });
      assert.equal(r.status, 302, url);
      assert.match(r.location, /^\/admin\/login/);
    }
    assert.equal(count('projects'), 3);
  });
  it('the confirm endpoint rejects a signed-in POST without a CSRF token', async () => {
    await t.login();
    assert.equal((await t.client.post('/admin/matcher/confirm', { 'assign-1': '1' }, { csrf: false })).status, 400);
  });
  it('signs in with the real session cookie, and a wrong password does not', async () => {
    t.db.run("INSERT INTO admins (id, username, password_hash) VALUES (1, 'boss', ?)", await passwordHash());
    const c = t.newClient();
    assert.match((await c.post('/admin/login', { username: 'boss', password: 'nope' })).text, /Wrong username/);
    assert.equal((await c.get('/admin/')).status, 302);
    assert.equal((await c.post('/admin/login', { username: 'BOSS', password: PASSWORD })).status, 302);     // username is not case-sensitive
    assert.equal((await c.get('/admin/')).status, 200);
  });
  it('rate-limits sign-in attempts', async () => {
    t.db.run("INSERT INTO admins (id, username, password_hash) VALUES (1, 'boss', ?)", await passwordHash());
    const codes = [];
    for (let i = 0; i < 10; i++) codes.push((await t.client.post('/admin/login', { username: 'boss', password: 'bad' })).status);
    assert.deepEqual(codes.slice(0, 8), Array(8).fill(200));
    assert.equal(codes[8], 429);
    assert.equal((await t.client.post('/admin/login', { username: 'boss', password: PASSWORD })).status, 429);
  });
  it('sign-in cannot redirect off the site', async () => {
    t.db.run("INSERT INTO admins (id, username, password_hash) VALUES (1, 'boss', ?)", await passwordHash());
    const r = await t.client.post('/admin/login?next=//evil.example', { username: 'boss', password: PASSWORD });
    assert.equal(r.location, '/admin/');
  });
  it('remembers where you were going', async () => {
    const r = await t.client.get('/admin/applications?status=new');
    assert.equal(r.location, '/admin/login?next=%2Fadmin%2Fapplications%3Fstatus%3Dnew');
  });
  it('sign-out ends the session', async () => {
    await t.login();
    await t.client.post('/admin/logout');
    assert.equal((await t.client.get('/admin/')).status, 302);
  });
  it('the session of a deleted admin stops working', async () => {
    await t.login();
    t.db.run('DELETE FROM admins');
    assert.equal((await t.client.get('/admin/')).status, 302);
  });
  it('changes the password', async () => {
    await t.login();
    assert.match((await t.client.post('/admin/account', { current: 'bad', new: 'x'.repeat(12), again: 'x'.repeat(12) })).text, /wrong/);
    assert.match((await t.client.post('/admin/account', { current: PASSWORD, new: 'short', again: 'short' })).text, /at least 10/);
    assert.match((await t.client.post('/admin/account', { current: PASSWORD, new: 'a-brand-new-pass', again: 'different-pass-1' })).text, /do not match/);
    await t.client.post('/admin/account', { current: PASSWORD, new: 'a-brand-new-pass', again: 'a-brand-new-pass' });
    const c = t.newClient();
    assert.equal((await c.post('/admin/login', { username: 'boss', password: PASSWORD })).status, 200);       // old password no longer works
    assert.equal((await c.post('/admin/login', { username: 'boss', password: 'a-brand-new-pass' })).status, 302);
  });
  it('never shows applicant data on public pages, and has no public matcher', async () => {
    let pages = '';
    for (const u of ['/', '/projects', '/events', '/news', '/about', '/projects/tireguard']) pages += (await t.client.get(u)).text;
    assert.doesNotMatch(pages, /example\.edu/);
    assert.doesNotMatch(pages, /Mei Lin/);
    assert.equal((await t.client.get('/match')).status, 404);
  });
});

describe('sessions and passwords (Node specifics)', () => {
  it('rejects a tampered session cookie', async () => {
    t = await startApp();
    await t.login();
    const [body, mac] = t.client.cookie.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), admin_id: 999 })).toString('base64url');
    t.client.cookie = `${forged}.${mac}`;
    assert.equal(readSession(t.client.cookie, SECRET), null);
    assert.equal((await t.client.get('/admin/')).status, 302);
    await t.close();
  });
  it('rejects a cookie signed with a different secret', () => {
    assert.equal(readSession(signSession({ admin_id: 1, _exp: 9999999999 }, 'other-secret'), SECRET), null);
  });
  it('rejects an expired session', () => {
    assert.equal(readSession(signSession({ admin_id: 1, _exp: 1 }, SECRET), SECRET), null);
    assert.deepEqual(readSession(signSession({ a: 1, _exp: 9999999999 }, SECRET), SECRET), { a: 1, _exp: 9999999999 });
  });
  it('the session cookie is HttpOnly, SameSite=Lax and lasts 12 hours after sign-in', async () => {
    t = await startApp();
    t.db.run("INSERT INTO admins (id, username, password_hash) VALUES (1, 'boss', ?)", await passwordHash());
    const res = await fetch(`${t.base}/admin/login`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `ic_session=${encodeURIComponent(t.client.cookie)}` },
      body: new URLSearchParams({ username: 'boss', password: PASSWORD, csrf_token: 'tok' }) });
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Max-Age=4[0-3]\d{3}/);                       // about 12 hours
    await t.close();
  });
  it('reads standard Werkzeug/Flask PBKDF2 hashes, so an existing Flask admin table can be reused', async () => {
    const fromPython = 'pbkdf2:sha256:1000000$Vscp7KkVIWN0jRZr$f434fff4b7702026969bca45451145ee784d72dd0e43b4f8a09c7d0fe8d3b01c';
    assert.equal(await verifyPassword(fromPython, PASSWORD), true);
    assert.equal(await verifyPassword(fromPython, 'wrong-password'), false);
  });
  it('writes hashes in the same format', async () => {
    const h = await hashPassword('some-password-123', 1000);
    assert.match(h, /^pbkdf2:sha256:1000\$[A-Za-z0-9]{16}\$[0-9a-f]{64}$/);
    assert.equal(await verifyPassword(h, 'some-password-123'), true);
    assert.equal(await verifyPassword('not-a-hash', 'x'), false);
  });
});

describe('applications and the matcher', () => {
  let p1, p2;
  beforeEach(async () => { t = await startApp(); await t.login(); p1 = t.project('StudyPair', 'Python, React', 1); p2 = t.project('GreenBin', 'Hardware, Python', 2); });
  afterEach(() => t.close());
  const confirm = (data, opts) => t.client.post('/admin/matcher/confirm', data, opts);

  it('only accepted applicants are matched', async () => {
    t.applicant(1, { status: 'new', choices: [p1] });
    t.applicant(2, { status: 'accepted', choices: [p1] });
    const html = (await t.client.get('/admin/matcher')).text;
    const suggested = html.split('Suggested placements')[1].split('Current teams')[0];
    assert.match(suggested, /Person 2/);
    assert.doesNotMatch(suggested, /Person 1</);
    assert.match(html, /still under review/);
  });
  it('changes status, applies bulk actions, saves notes and deletes', async () => {
    const a = t.applicant(1, { status: 'new' });
    await t.client.post(`/admin/applications/${a}`, { action: 'status', status: 'accepted' });
    assert.equal(row('SELECT status FROM applicants WHERE id = ?', a).status, 'accepted');
    await t.client.post(`/admin/applications/${a}`, { action: 'note', note: 'Strong portfolio' });
    assert.equal(row('SELECT admin_note FROM applicants WHERE id = ?', a).admin_note, 'Strong portfolio');
    await t.client.post('/admin/applications/bulk', { ids: [a], status: 'waitlisted' });
    assert.equal(row('SELECT status FROM applicants WHERE id = ?', a).status, 'waitlisted');
    await t.client.post('/admin/applications/bulk', { ids: [a], status: 'placed' });                    // not allowed
    assert.equal(row('SELECT status FROM applicants WHERE id = ?', a).status, 'waitlisted');
    await t.client.post(`/admin/applications/${a}`, { action: 'delete' });
    assert.equal(count('applicants'), 0);
  });
  it('confirm applies exactly what was shown, not a fresh run', async () => {
    const a = t.applicant(1, { skills: 'Python, React', choices: [p1] });          // the algorithm would suggest StudyPair
    await confirm({ [`assign-${a}`]: p2 });                                         // the officer overrides to GreenBin
    const r = row('SELECT project_id, status FROM applicants WHERE id = ?', a);
    assert.deepEqual([r.project_id, r.status], [p2, 'placed']);
    assert.equal(row('SELECT capacity FROM projects WHERE id = ?', p2).capacity, 1);
    assert.equal(row('SELECT capacity FROM projects WHERE id = ?', p1).capacity, 1);
  });
  it('a blank assignment means do not place', async () => {
    const a = t.applicant(1);
    await confirm({ [`assign-${a}`]: '' });
    assert.equal(row('SELECT status FROM applicants WHERE id = ?', a).status, 'accepted');
  });
  it('enforces capacity at confirm time', async () => {
    const a = t.applicant(1, { choices: [p1] }), b = t.applicant(2, { choices: [p1] });
    const r = await confirm({ [`assign-${a}`]: p1, [`assign-${b}`]: p1 }, { follow: true });
    assert.equal(count("applicants WHERE status = 'placed'"), 1);
    assert.equal(row('SELECT capacity FROM projects WHERE id = ?', p1).capacity, 0);
    assert.match(r.text, /Skipped 1/);
  });
  it('nobody can be placed twice', async () => {
    const a = t.applicant(1);
    await confirm({ [`assign-${a}`]: p2 });
    await confirm({ [`assign-${a}`]: p1 });
    assert.equal(row('SELECT project_id FROM applicants WHERE id = ?', a).project_id, p2);
    assert.equal(count(`project_members WHERE applicant_id = ${a}`), 1);
  });
  it('a failed placement rolls back completely', async () => {
    const a = t.applicant(1);
    await confirm({ [`assign-${a}`]: p2, 'assign-9999': p1 });                      // 9999 does not exist: skipped, the rest still applies
    assert.equal(row('SELECT status FROM applicants WHERE id = ?', a).status, 'placed');
    assert.equal(row('SELECT capacity FROM projects WHERE id = ?', p1).capacity, 1);
  });
  it('placement is visible to the applicant and respects privacy', async () => {
    const a = t.applicant(1, { pub: 0 }), b = t.applicant(2, { pub: 1 });
    await confirm({ [`assign-${a}`]: p2, [`assign-${b}`]: p2 });
    const out = (await t.client.post('/status', { email: 'p1@example.edu', ref: 'IC-TEST01' })).text;
    assert.match(out, /Placed in a team/);
    assert.match(out, /GreenBin/);
    const team = (await t.client.get('/projects/greenbin')).text;
    assert.match(team, /Person 2/);
    assert.doesNotMatch(team, /Person 1/);
    assert.match(team, /and 1 more/);
  });
  it('unassigning frees the slot and returns the person to the pool', async () => {
    const a = t.applicant(1);
    await confirm({ [`assign-${a}`]: p1 });
    await t.client.post(`/admin/applications/${a}/unassign`, { next: '/admin/matcher' });
    const r = row('SELECT status, project_id FROM applicants WHERE id = ?', a);
    assert.deepEqual([r.status, r.project_id], ['accepted', null]);
    assert.equal(row('SELECT capacity FROM projects WHERE id = ?', p1).capacity, 1);
    assert.equal(count('project_members'), 0);
  });
  it('rejecting a placed applicant frees their slot', async () => {
    const a = t.applicant(1);
    await confirm({ [`assign-${a}`]: p1 });
    await t.client.post(`/admin/applications/${a}`, { action: 'status', status: 'rejected' });
    assert.equal(row('SELECT capacity FROM projects WHERE id = ?', p1).capacity, 1);
  });
  it('deleting a project returns its members to the pool', async () => {
    const a = t.applicant(1);
    await confirm({ [`assign-${a}`]: p1 });
    await t.client.post(`/admin/projects/${p1}/delete`);
    const r = row('SELECT status, project_id FROM applicants WHERE id = ?', a);
    assert.deepEqual([r.status, r.project_id], ['accepted', null]);
  });
  it('sends a placement email when email is configured', async () => {
    const { outbox } = await import('../src/mailer.js');
    outbox.length = 0;
    const a = t.applicant(1);
    await confirm({ [`assign-${a}`]: p1 });
    assert.ok(outbox.some((m) => m.to === 'p1@example.edu' && /StudyPair/.test(m.subject)));
  });
  it('the CSV export blocks spreadsheet formula injection and works in Excel', async () => {
    const a = t.applicant(1);
    t.db.run('UPDATE applicants SET name = ?, message = ? WHERE id = ?', '=HYPERLINK("http://evil")', '+cmd', a);
    const r = await t.client.get('/admin/applications.csv');
    assert.match(r.text, /'=HYPERLINK/);
    assert.match(r.text, /'\+cmd/);
    assert.deepEqual([...r.raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);                // UTF-8 BOM
    assert.match(r.headers.get('content-disposition'), /attachment; filename="applications-/);
  });
  it('searches applications', async () => {
    t.applicant(1); t.applicant(2, { skills: 'Hardware' });
    const html = (await t.client.get('/admin/applications?q=hardware')).text;
    assert.match(html, /Person 2/);
    assert.doesNotMatch(html, /Person 1</);
  });
  it('escapes applicant text in the admin pages', async () => {
    const a = t.applicant(1);
    t.db.run("UPDATE applicants SET message = '<script>alert(1)</script>' WHERE id = ?", a);
    assert.doesNotMatch((await t.client.get(`/admin/applications/${a}`)).text, /<script>alert\(1\)/);
  });
  it('returns 404 for unknown records and malformed ids', async () => {
    assert.equal((await t.client.get('/admin/applications/9999')).status, 404);
    assert.equal((await t.client.get('/admin/applications/abc')).status, 404);
    assert.equal((await t.client.get('/admin/projects/9999/edit')).status, 404);
    assert.equal((await t.client.get('/admin/bogus')).status, 404);
  });
});

describe('content management', () => {
  beforeEach(async () => { t = await startApp(); await t.login(); });
  afterEach(() => t.close());

  it('creates and edits projects with unique, stable slugs and cleaned skills', async () => {
    const data = { title: 'Robo Arm', summary: 'An arm', stage: 'Idea', tag: 'Hardware', skills: 'Hardware, hardware, Python', capacity: '2', is_public: '1' };
    assert.equal((await t.client.post('/admin/projects/new', data)).status, 302);
    await t.client.post('/admin/projects/new', data);
    assert.deepEqual(t.db.all('SELECT slug FROM projects ORDER BY id').map((r) => r.slug), ['robo-arm', 'robo-arm-2']);
    assert.equal(row('SELECT skills FROM projects WHERE id = 1').skills, 'Hardware, Python');
    await t.client.post('/admin/projects/1/edit', { ...data, title: 'Robo Arm v2' });
    const r = row('SELECT title, slug FROM projects WHERE id = 1');
    assert.deepEqual([r.title, r.slug], ['Robo Arm v2', 'robo-arm']);                // the public URL stays stable
    const bad = await t.client.post('/admin/projects/new', { ...data, title: '', capacity: '-3', stage: 'Bogus', repo_url: 'ftp://x' });
    assert.equal(bad.status, 422);
    assert.equal(count('projects'), 2);
  });
  it('validates events and manages RSVPs', async () => {
    const ok = { title: 'Build Night', event_date: '2026-12-01', start_time: '18:30', end_time: '21:00', capacity: '0', is_public: '1' };
    assert.equal((await t.client.post('/admin/events/new', ok)).status, 302);
    for (const bad of [{ event_date: '2026-13-45' }, { start_time: '6pm' }, { title: '' }]) {
      assert.equal((await t.client.post('/admin/events/new', { ...ok, ...bad })).status, 422, JSON.stringify(bad));
    }
    t.db.run("INSERT INTO rsvps (event_id, name, email) VALUES (1, 'A', 'a@example.edu')");
    assert.match((await t.client.get('/admin/events/1/rsvps')).text, /a@example\.edu/);
    assert.match((await t.client.get('/admin/events/1/rsvps.csv')).text, /a@example\.edu/);
    await t.client.post('/admin/rsvps/1/delete');
    assert.equal(count('rsvps'), 0);
  });
  it('news, team and FAQ entries appear on the public site (drafts do not)', async () => {
    await t.client.post('/admin/posts/new', { title: 'Hello world', category: 'News', body: 'First line.\n\nSecond paragraph.', published: '1' });
    await t.client.post('/admin/posts/new', { title: 'Draft', category: 'News', body: 'Hidden' });
    await t.client.post('/admin/officers/new', { name: 'Ada Lovelace', title: 'President', sort_order: '0', is_public: '1' });
    await t.client.post('/admin/faqs/new', { question: 'Is it free?', answer: 'Yes.', sort_order: '0' });
    const news = (await t.client.get('/news')).text;
    assert.match(news, /Hello world/);
    assert.doesNotMatch(news, /Draft/);
    assert.equal((await t.client.get('/news/draft')).status, 404);
    const about = (await t.client.get('/about')).text;
    assert.match(about, /Ada Lovelace/);
    assert.match(about, /Is it free\?/);
    assert.match((await t.client.get('/news/hello-world')).text, /<p>Second paragraph\.<\/p>/);
  });
  it('post text cannot inject HTML', async () => {
    await t.client.post('/admin/posts/new', { title: 'XSS', category: 'News', body: '<img src=x onerror=alert(1)>', published: '1' });
    assert.doesNotMatch((await t.client.get('/news/xss')).text, /<img src=x/);
  });
  it('settings change the whole site, and empty links are not shown', async () => {
    assert.doesNotMatch((await t.client.get('/')).text, /Instagram/);
    const data = { club_name: 'Maker Society', tagline: 'Make it.', university: 'Test U', email: 'hi@test.edu', instagram_url: 'https://instagram.com/maker', recruiting_open: '1' };
    assert.equal((await t.client.post('/admin/settings', data)).status, 302);
    const home = (await t.client.get('/')).text;
    for (const needle of ['Maker Society', 'Make it.', 'hi@test.edu', 'https://instagram.com/maker']) assert.ok(home.includes(needle), needle);
    assert.equal((await t.client.post('/admin/settings', { ...data, email: 'bad' })).status, 422);
    const { recruiting_open, ...closed } = data;
    await t.client.post('/admin/settings', closed);
    assert.match((await t.client.get('/join')).text, /closed/i);
  });
  it('shows contact messages in an inbox', async () => {
    await t.client.post('/contact', { name: 'Lee', email: 'lee@example.edu', subject: 'Hello there', body: 'A question.' });
    assert.match((await t.client.get('/admin/messages')).text, /Hello there/);
    await t.client.get('/admin/messages/1');
    assert.equal(row('SELECT is_read FROM messages').is_read, 1);
    await t.client.post('/admin/messages/1/delete');
    assert.equal(count('messages'), 0);
  });
  it('the dashboard warns about missing setup', async () => assert.match((await t.client.get('/admin/')).text, /contact email/));
  it('the backup is a valid SQLite file', async () => {
    const r = await t.client.get('/admin/backup');
    assert.equal(r.raw.subarray(0, 15).toString(), 'SQLite format 3');
  });
});

describe('sample content, migrations and secrets', () => {
  beforeEach(async () => { t = await startApp({ seed: true }); await t.login(); });
  afterEach(() => t.close());

  it('removing sample content keeps the club\'s own projects and anything you added', async () => {
    t.project('Real Project');
    assert.equal((await t.client.post('/admin/demo/remove')).status, 400);          // needs explicit confirmation
    await t.client.post('/admin/demo/remove', { confirm: 'yes' });
    assert.deepEqual(t.db.all('SELECT title FROM projects ORDER BY title').map((r) => r.title), ['Medicine Helper Robot', 'RayTracer in C', 'Real Project', 'TireGuard']);
    for (const table of ['events', 'posts', 'officers', 'faqs', 'applicants', 'project_members']) assert.equal(count(table), 0, table);
    assert.doesNotMatch((await t.client.get('/admin/')).text, /Remove sample content/);
  });
  it('removing a sample project returns a real applicant placed in it to the pool', async () => {
    const sample = t.db.run("INSERT INTO projects (slug, title, summary, capacity, is_demo) VALUES ('sample-x', 'Sample X', 's', 1, 1)").id;
    const a = t.applicant(50);
    await t.client.post('/admin/matcher/confirm', { [`assign-${a}`]: sample });
    assert.equal(row('SELECT status FROM applicants WHERE id = ?', a).status, 'placed');
    await t.client.post('/admin/demo/remove', { confirm: 'yes' });
    const r = row('SELECT status, project_id FROM applicants WHERE id = ?', a);
    assert.deepEqual([r.status, r.project_id], ['accepted', null]);
  });
  it('the sample applicants get sensible suggestions from the new projects', async () => {
    const html = (await t.client.get('/admin/matcher')).text;
    assert.match(html, /Arjun Patel[\s\S]*?selected>Medicine Helper Robot/);
    assert.match(html, /Mei Lin[\s\S]*?selected>TireGuard/);
  });
  it('reopening an existing database keeps its data and does not reseed', () => {
    const file = path.join(t.dir, 't.db');
    t.db.run("INSERT INTO messages (name, email, subject, body) VALUES ('a', 'a@b.co', 'keep me', 'x')");
    const again = openDatabase(file);
    assert.equal(again.get('SELECT subject FROM messages').subject, 'keep me');
    assert.equal(again.get('SELECT COUNT(*) AS n FROM projects').n, 3);
    assert.equal(again.get('PRAGMA user_version').user_version, fs.readdirSync(path.join(import.meta.dirname, '..', 'migrations')).length);
    again.close();
  });
  it('the secret key is generated, not hardcoded, and kept private', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-key-'));
    delete process.env.IC_SECRET_KEY;
    const app = createApp({ database: path.join(dir, 'x.db'), seedDemo: false });
    const key = fs.readFileSync(path.join(dir, 'secret_key'), 'utf8');
    assert.equal(key.length, 64);
    assert.equal(fs.statSync(path.join(dir, 'secret_key')).mode & 0o077, 0);       // not readable by others
    app.locals.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
