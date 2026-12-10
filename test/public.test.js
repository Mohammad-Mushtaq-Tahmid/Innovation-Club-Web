import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { outbox } from '../src/mailer.js';
import { startApp } from './helpers.js';

const isoOffset = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let t;
const count = (table) => t.db.get(`SELECT COUNT(*) AS n FROM ${table}`).n;

describe('public site (with sample content)', () => {
  beforeEach(async () => { t = await startApp({ seed: true }); });
  afterEach(() => t.close());

  it('renders every public page', async () => {
    for (const url of ['/', '/about', '/projects', '/projects/tireguard', '/events', '/events/build-night', '/news', '/news/welcome-to-the-new-term',
      '/join', '/status', '/contact', '/events.ics', '/sitemap.xml', '/robots.txt', '/healthz']) {
      assert.equal((await t.client.get(url)).status, 200, url);
    }
  });
  it('gives a helpful 404', async () => {
    const r = await t.client.get('/nope');
    assert.equal(r.status, 404);
    assert.match(r.text, /Page not found/);
  });
  it('states real project and slot numbers in plain text, and never "0 people are building"', async () => {
    const html = (await t.client.get('/')).text;
    assert.match(html, /3 projects in progress, 7 open slots\./);         // 2 + 3 + 2 open slots
    assert.doesNotMatch(html, /0 people are building/);
  });
  it('lists the club\'s three projects, in order, and none of the old sample projects', async () => {
    const html = (await t.client.get('/projects')).text;
    const at = (name) => html.indexOf(name);
    assert.ok(at('RayTracer in C') > -1 && at('RayTracer in C') < at('Medicine Helper Robot') && at('Medicine Helper Robot') < at('TireGuard'));
    for (const old of ['CampusRoute', 'StudyPair', 'GreenBin', 'LectureNotes', 'MarketDay']) {
      for (const url of ['/', '/projects', '/news', '/about']) assert.doesNotMatch((await t.client.get(url)).text, new RegExp(old), `${old} on ${url}`);
    }
    assert.match((await t.client.get('/projects/medicine-helper-robot')).text, /older people/);
  });
  it('the application form can tick the skills these projects need', async () => {
    const { CLUB_PROJECTS } = await import('../src/club-projects.js');
    const { SKILL_OPTIONS, STAGES, TAGS } = await import('../src/constants.js');
    const form = (await t.client.get('/join')).text;
    for (const p of CLUB_PROJECTS) {
      assert.ok(STAGES.includes(p.stage) && TAGS.includes(p.tag), p.title);
      for (const skill of p.skills.split(', ')) {
        assert.ok(SKILL_OPTIONS.includes(skill), `${p.title} needs "${skill}", which has no tick box`);
        assert.ok(form.includes(`value="${skill}"`), skill);
      }
    }
  });
  it('sample events are relative to today, so never stale', async () => {
    assert.ok(t.db.get('SELECT COUNT(*) AS n FROM events WHERE event_date >= ?', isoOffset(0)).n >= 3);
    assert.match((await t.client.get('/events')).text, /Build Night/);
  });
  it('events show their time', async () => assert.match((await t.client.get('/events/build-night')).text, /18:30/));
  it('filters projects', async () => {
    const hardware = (await t.client.get('/projects?tag=Hardware')).text;
    assert.match(hardware, /Medicine Helper Robot/);
    assert.doesNotMatch(hardware, /RayTracer/);
    assert.match((await t.client.get('/projects?q=finance')).text, /TireGuard/);
    assert.match((await t.client.get('/projects?q=c%20%2F%20c%2B%2B')).text, /RayTracer in C/);
  });
  it('shows the empty state when nothing matches', async () => {
    const html = (await t.client.get('/projects?q=zzzzzz')).text;
    assert.match(html, /No projects match those filters/);
    assert.doesNotMatch(html, /data-empty hidden/);
  });
  it('private projects are not public', async () => {
    t.project('Secret', 'Python', 1, 0);
    assert.equal((await t.client.get('/projects/secret')).status, 404);
    assert.doesNotMatch((await t.client.get('/projects')).text, /Secret/);
  });
  it('sends security headers and loads no external resources', async () => {
    const r = await t.client.get('/');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(r.headers.get('x-powered-by'), null);
    assert.doesNotMatch(r.text, /fonts\.googleapis\.com/);
  });
  it('uses no inline scripts or styles (required by the CSP)', async () => {
    for (const url of ['/', '/projects', '/join', '/events/build-night', '/about']) {
      const html = (await t.client.get(url)).text;
      assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
      assert.doesNotMatch(html, /\sstyle="/);
    }
  });
  it('serves the bundled font and stylesheet locally', async () => {
    const font = await t.client.get('/static/fonts/bricolage-grotesque-latin-opsz-normal.woff2');
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal((await t.client.get('/static/css/style.css')).status, 200);
  });
  it('calendar files carry the start time', async () => {
    const ics = (await t.client.get('/events/build-night.ics')).text;
    assert.match(ics, /DTSTART:\d{8}T183000/);
    assert.match(ics, /BEGIN:VEVENT/);
    assert.match((await t.client.get('/events.ics')).text, /X-WR-CALNAME:Innovation Club/);
  });
  it('has a sitemap and a robots file that hides the admin', async () => {
    assert.match((await t.client.get('/sitemap.xml')).text, /\/projects\/raytracer-in-c/);
    assert.match((await t.client.get('/robots.txt')).text, /Disallow: \/admin/);
  });
});

describe('forms', () => {
  beforeEach(async () => { t = await startApp(); });
  afterEach(() => t.close());

  it('rejects a POST without a CSRF token', async () => assert.equal((await t.client.post('/contact', { name: 'x' }, { csrf: false })).status, 400));
  it('rejects a POST with the wrong CSRF token', async () => {
    const r = await t.client.request('POST', '/contact', 'name=x&csrf_token=wrong');
    assert.equal(r.status, 400);
  });
  it('stores contact messages', async () => {
    const r = await t.client.post('/contact', { name: 'Lee', email: 'lee@example.edu', subject: 'Hi', body: 'Can I visit?' });
    assert.equal(r.status, 302);
    assert.equal(count('messages'), 1);
  });
  it('validates contact messages', async () => {
    const r = await t.client.post('/contact', { name: 'Lee', email: 'nope', subject: 'Hi', body: 'Can I visit?' });
    assert.equal(r.status, 422);
    assert.equal(count('messages'), 0);
  });
  it('silently ignores the spam trap field', async () => {
    await t.client.post('/contact', { name: 'Bot', email: 'b@example.edu', subject: 'Buy', body: 'spam spam', website: 'http://x' });
    assert.equal(count('messages'), 0);
  });
  it('RSVP: duplicates are ignored (case-insensitive) and capacity is enforced', async () => {
    t.db.run("INSERT INTO events (slug, title, event_date, capacity) VALUES ('talk', 'Talk', ?, 2)", isoOffset(3));
    await t.client.post('/events/talk/rsvp', { name: 'A One', email: 'a@example.edu' });
    await t.client.post('/events/talk/rsvp', { name: 'A One', email: 'A@example.edu' });
    await t.client.post('/events/talk/rsvp', { name: 'B Two', email: 'b@example.edu' });
    const r = await t.client.post('/events/talk/rsvp', { name: 'C Three', email: 'c@example.edu' }, { follow: true });
    assert.equal(count('rsvps'), 2);
    assert.match(r.text, /full/i);
  });
  it('RSVP to a past event is refused', async () => {
    t.db.run("INSERT INTO events (slug, title, event_date) VALUES ('old', 'Old', ?)", isoOffset(-2));
    await t.client.post('/events/old/rsvp', { name: 'A One', email: 'a@example.edu' });
    assert.equal(count('rsvps'), 0);
  });
});

describe('applying', () => {
  beforeEach(async () => { t = await startApp(); outbox.length = 0; });
  afterEach(() => t.close());
  const apply = (n = 1, over = {}) => t.client.post('/join', t.joinData(n, over));

  it('gives a one-time reference code that works with the email on the status page', async () => {
    assert.equal((await apply()).status, 302);
    const thanks = await t.client.get('/join/thanks');
    const ref = /IC-[A-Z0-9]{6}/.exec(thanks.text)[0];
    assert.equal((await t.client.get('/join/thanks')).status, 302);                    // shown once only
    assert.match((await t.client.post('/status', { email: 's1@example.edu', ref: ref.toLowerCase() })).text, /Under review/);
  });
  it('sends a confirmation email when email is configured', async () => {
    await apply();
    assert.ok(outbox.some((m) => m.to === 's1@example.edu' && /IC-[A-Z0-9]{6}/.test(m.text)));
  });
  it('does not reveal whether an email exists', async () => {
    await apply();
    assert.match((await t.client.post('/status', { email: 's1@example.edu', ref: 'IC-WRONG1' })).text, /No application matches/);
    assert.match((await t.client.post('/status', { email: 'nobody@example.edu', ref: 'IC-WRONG1' })).text, /No application matches/);
  });
  it('lets a beginner apply with only a project choice', async () => {
    const pid = t.project();
    assert.equal((await apply(1, { skills: [], choice1: pid })).status, 302);
    assert.equal(count('applicant_choices'), 1);
  });
  it('needs skills or a project choice', async () => {
    const r = await apply(1, { skills: [] });
    assert.equal(r.status, 422);
    assert.match(r.text, /at least one skill/);
  });
  it('validates on the server', async () => {
    for (const bad of [{ email: 'a@b' }, { student_id: 'x' }, { consent: '' }, { name: '' }, { level: 'Wizard' }, { portfolio: 'javascript:alert(1)' }]) {
      assert.equal((await apply(1, bad)).status, 422, JSON.stringify(bad));
    }
    assert.equal(count('applicants'), 0);
  });
  it('blocks duplicates by email or student ID', async () => {
    assert.equal((await apply(1)).status, 302);
    assert.equal((await apply(2, { email: 'S1@example.edu' })).status, 422);
    assert.equal((await apply(3, { student_id: '20260001' })).status, 422);
    assert.equal(count('applicants'), 1);
  });
  it('ignores unknown skills and fake project choices', async () => {
    await apply(1, { skills: ['Python', '<script>'], choice1: '9999' });
    assert.equal(t.db.get('SELECT skills FROM applicants').skills, 'Python');
    assert.equal(count('applicant_choices'), 0);
  });
  it('rate-limits applications from one connection', async () => {
    for (let n = 1; n <= 7; n++) await apply(n);
    assert.equal(count('applicants'), 5);
  });
  it('does not count typos against the rate limit', async () => {
    for (let i = 0; i < 8; i++) assert.equal((await apply(1, { email: 'bad' })).status, 422);
    assert.equal((await apply(1)).status, 302);
    assert.equal(count('applicants'), 1);
  });
  it('respects the "applications closed" setting', async () => {
    t.db.run("UPDATE settings SET value = '0' WHERE key = 'recruiting_open'");
    assert.match((await t.client.get('/join')).text, /closed/i);
    assert.equal((await apply()).status, 403);
  });
  it('can accept applications automatically', async () => {
    t.db.run("UPDATE settings SET value = '1' WHERE key = 'auto_accept'");
    await apply();
    assert.equal(t.db.get('SELECT status FROM applicants').status, 'accepted');
  });
  it('new applications start under review', async () => {
    await apply();
    assert.equal(t.db.get('SELECT status FROM applicants').status, 'new');
  });
  it('keeps what the student typed when there is an error', async () => {
    const html = (await apply(1, { email: 'bad', message: 'Hello there' })).text;
    assert.match(html, /value="Student 1"/);
    assert.match(html, /Hello there/);
    assert.match(html, /Enter a valid email address/);
  });
});
