// Public pages.
import { LEVELS, ROLES, SKILL_OPTIONS, STATUS_LABEL, STATUS_TEXT } from './constants.js';
import { isUniqueViolation } from './db.js';
import * as mailer from './mailer.js';
import { abort, namedRouter, urlFor } from './router.js';
import { flash, rateLimited } from './security.js';
import { SID_RE, Form, clean, cleanSkills, isEmail, isUrl, makeRefCode, sendIcs, today } from './util.js';

export const pages = namedRouter('');
const { get, post } = pages;

const PROJECT_SQL = 'SELECT p.*, (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS team_size FROM projects p ';
const EVENT_SQL = 'SELECT e.*, (SELECT COUNT(*) FROM rsvps r WHERE r.event_id = e.id) AS going FROM events e ';
/** An event with no place of its own happens where the club usually meets: the room if you set one, otherwise the campus address. */
const clubPlace = (site, full) => (full ? [site.location, site.address].filter(Boolean).join(', ') : site.location || site.address || '');
// default_place marks a place we filled in, so lists can leave it out (it is the same everywhere) while the event page shows it.
const withPlace = (rows, site, full = false) => rows.map((e) => (e.location ? e : { ...e, location: clubPlace(site, full), default_place: true }));
const baseUrl = (req) => `${req.protocol}://${req.get('host')}/`;
/** Hidden 'website' field: humans never see it, simple bots fill it in. */
const isBot = (req) => Boolean(req.form.get('website'));
// Rate limits only count submissions that passed validation, so someone fixing typos is never locked out.

// ---- home / about ---------------------------------------------------------------
get('site.home', '/', (req, res) => {
  const { db } = req.app.locals, t = today();
  const n = (sql, ...a) => db.get(sql, ...a).n;
  res.render('home.html', {
    stats: {
      builders: n('SELECT COUNT(*) AS n FROM project_members'),
      active: n("SELECT COUNT(*) AS n FROM projects WHERE is_public = 1 AND stage != 'Launched'"),
      shipped: n("SELECT COUNT(*) AS n FROM projects WHERE is_public = 1 AND stage = 'Launched'"),
      slots: n('SELECT COALESCE(SUM(capacity), 0) AS n FROM projects WHERE is_public = 1'),
    },
    upcoming: withPlace(db.all(EVENT_SQL + 'WHERE e.is_public = 1 AND e.event_date >= ? ORDER BY e.event_date, e.start_time LIMIT 3', t), res.locals.site),
    featured: db.all(PROJECT_SQL + 'WHERE p.is_public = 1 ORDER BY p.featured DESC, p.id DESC LIMIT 3'),
    posts: db.all('SELECT * FROM posts WHERE published = 1 ORDER BY created_at DESC LIMIT 3'),
  });
});

get('site.about', '/about', (req, res) => {
  const { db } = req.app.locals;
  res.render('about.html', {
    officers: db.all('SELECT * FROM officers WHERE is_public = 1 ORDER BY sort_order, id'),
    faqs: db.all('SELECT * FROM faqs ORDER BY sort_order, id'),
  });
});

// ---- projects -------------------------------------------------------------------
get('site.projects', '/projects', (req, res) => {
  const { db } = req.app.locals;
  const term = clean(req.query.q, 60), tag = String(req.query.tag ?? ''), stage = String(req.query.stage ?? '');
  const open = req.query.open === '1';
  const where = ['p.is_public = 1'], args = [];
  if (term) { where.push('(p.title LIKE ? OR p.summary LIKE ? OR p.skills LIKE ?)'); args.push(`%${term}%`, `%${term}%`, `%${term}%`); }
  if (tag) { where.push('p.tag = ?'); args.push(tag); }
  if (stage) { where.push('p.stage = ?'); args.push(stage); }
  if (open) where.push('p.capacity > 0');
  res.render('projects.html', {
    projects: db.all(PROJECT_SQL + 'WHERE ' + where.join(' AND ') + ' ORDER BY p.featured DESC, p.id DESC', ...args),
    tags: db.all('SELECT DISTINCT tag FROM projects WHERE is_public = 1 ORDER BY tag').map((r) => r.tag),
    skill_options: SKILL_OPTIONS,
    filters: { q: term, tag, stage, open },
  });
});

get('site.project', '/projects/:slug', (req, res) => {
  const { db } = req.app.locals;
  const p = db.get(PROJECT_SQL + 'WHERE p.slug = ? AND p.is_public = 1', req.params.slug);
  if (!p) abort(404);
  const members = db.all('SELECT * FROM project_members WHERE project_id = ? ORDER BY id', p.id);
  const shown = members.filter((m) => m.show_public);
  res.render('project.html', { p, members: shown, hidden: members.length - shown.length });
});

// ---- events ---------------------------------------------------------------------
get('site.events', '/events', (req, res) => {
  const { db } = req.app.locals, t = today();
  res.render('events.html', {
    upcoming: withPlace(db.all(EVENT_SQL + 'WHERE e.is_public = 1 AND e.event_date >= ? ORDER BY e.event_date, e.start_time', t), res.locals.site),
    past: withPlace(db.all(EVENT_SQL + 'WHERE e.is_public = 1 AND e.event_date < ? ORDER BY e.event_date DESC LIMIT 12', t), res.locals.site),
  });
});

const eventOr404 = (db, slug) => db.get(EVENT_SQL + 'WHERE e.slug = ? AND e.is_public = 1', slug) ?? abort(404);

get('site.events_ics', '/events.ics', (req, res) => {
  const { db } = req.app.locals;
  sendIcs(res, withPlace(db.all('SELECT * FROM events WHERE is_public = 1 AND event_date >= ? ORDER BY event_date', today()), res.locals.site, true),
    res.locals.site.club_name, req.get('host'), baseUrl(req), 'events.ics');
});

get('site.event_ics', '/events/:slug.ics', (req, res) => {          // before /events/:slug
  const e = eventOr404(req.app.locals.db, req.params.slug);
  sendIcs(res, withPlace([e], res.locals.site, true), res.locals.site.club_name, req.get('host'), baseUrl(req), `${e.slug}.ics`);
});

get('site.event', '/events/:slug', (req, res) => {
  const e = withPlace([eventOr404(req.app.locals.db, req.params.slug)], res.locals.site)[0];
  res.render('event.html', { e, is_past: e.event_date < today(), full: Boolean(e.capacity) && e.going >= e.capacity });
});

post('site.rsvp', '/events/:slug/rsvp', (req, res) => {
  const { db } = req.app.locals;
  const e = eventOr404(db, req.params.slug);
  const back = () => res.redirect(urlFor('site.event', { slug: e.slug }) + '#rsvp');
  if (e.event_date < today()) { flash(req, 'This event has already happened.', 'error'); return back(); }
  if (isBot(req)) { flash(req, "You're on the list. See you there!", 'ok'); return back(); }
  const name = clean(req.form.get('name'), 80), email = req.form.get('email').trim().toLowerCase();
  if (name.length < 2 || !isEmail(email)) { flash(req, 'Enter your name and a valid email address.', 'error'); return back(); }
  if (rateLimited(db, req.ip, 'rsvp', 10, 3600)) { flash(req, 'Too many requests from this connection. Try again later.', 'error'); return back(); }
  try {
    // One atomic statement: only inserts while there is still room.
    const { changes } = db.run('INSERT INTO rsvps (event_id, name, email) SELECT ?, ?, ? WHERE ? = 0 OR (SELECT COUNT(*) FROM rsvps WHERE event_id = ?) < ?',
      e.id, name, email, e.capacity, e.id, e.capacity);
    if (changes === 0) flash(req, 'Sorry, this event is full.', 'error');
    else flash(req, "You're on the list. See you there!", 'ok');
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    flash(req, 'This email is already on the list for this event.', 'info');
  }
  back();
});

// ---- news -----------------------------------------------------------------------
get('site.news', '/news', (req, res) => {
  const { db } = req.app.locals;
  const category = String(req.query.category ?? '');
  res.render('news.html', {
    posts: category ? db.all('SELECT * FROM posts WHERE published = 1 AND category = ? ORDER BY created_at DESC', category)
      : db.all('SELECT * FROM posts WHERE published = 1 ORDER BY created_at DESC'),
    categories: db.all('SELECT DISTINCT category FROM posts WHERE published = 1 ORDER BY category').map((r) => r.category),
    category,
  });
});

get('site.post', '/news/:slug', (req, res) => {
  const { db } = req.app.locals;
  const p = db.get('SELECT * FROM posts WHERE slug = ? AND published = 1', req.params.slug);
  if (!p) abort(404);
  res.render('post.html', { p, more: db.all('SELECT * FROM posts WHERE published = 1 AND id != ? ORDER BY created_at DESC LIMIT 2', p.id) });
});

// ---- join / status --------------------------------------------------------------
const openProjects = (db) => db.all('SELECT id, title, skills FROM projects WHERE is_public = 1 AND capacity > 0 ORDER BY title');
const joinView = (db, form, errors, selected) => ({ form, errors, selected, projects: openProjects(db), skills: SKILL_OPTIONS, roles: ROLES, levels: LEVELS });

get('site.join', '/join', (req, res) => {
  const { db } = req.app.locals;
  // The skill picker on the projects page links here with ?skills=Python,React so the boxes are already ticked.
  const ticked = String(req.query.skills ?? '').split(',').map((s) => s.trim()).filter((s) => SKILL_OPTIONS.includes(s));
  res.render('join.html', joinView(db, new Form({ choice1: req.query.project ?? '' }), {}, ticked));
});

post('site.join', '/join', (req, res) => {
  const { db } = req.app.locals, site = res.locals.site, f = req.form;
  if (!site.recruiting_open) abort(403);
  if (isBot(req)) return res.redirect(urlFor('site.thanks'));

  const projectsOpen = openProjects(db), openIds = new Set(projectsOpen.map((p) => p.id));
  const name = clean(f.get('name'), 80), sid = f.get('student_id').trim(), email = f.get('email').trim().toLowerCase();
  const role = f.get('role'), level = f.get('level');
  const picked = f.getlist('skills').filter((s) => SKILL_OPTIONS.includes(s));
  const skills = cleanSkills([...picked, clean(f.get('other_skills'), 200)].join(', '));
  const choices = [];
  for (const key of ['choice1', 'choice2', 'choice3']) {
    const v = f.get(key);
    if (/^\d+$/.test(v) && openIds.has(Number(v)) && !choices.includes(Number(v))) choices.push(Number(v));
  }
  const portfolio = f.get('portfolio').trim(), message = f.get('message').trim().slice(0, 1000);

  const errors = {};
  if (name.length < 2) errors.name = 'Enter your full name.';
  if (!SID_RE.test(sid)) errors.student_id = 'Use 3 to 24 letters, numbers, dots or dashes.';
  if (!isEmail(email)) errors.email = 'Enter a valid email address.';
  if (!ROLES.includes(role)) errors.role = 'Choose what you want to help build.';
  if (!LEVELS.includes(level)) errors.level = 'Choose your experience level.';
  if (!skills && !choices.length) errors.skills = 'Pick at least one skill, or choose a project you want to learn on.';
  if (portfolio && !isUrl(portfolio)) errors.portfolio = 'Enter a full link starting with https://';
  if (!f.get('consent')) errors.consent = 'Please agree so we can store your application.';
  const duplicate = () => db.get('SELECT 1 AS x FROM applicants WHERE email = ? OR student_id = ? COLLATE NOCASE', email, sid);
  if (!Object.keys(errors).length) {
    if (rateLimited(db, req.ip, 'join', 5, 3600)) {          // also limits probing for existing emails / IDs
      flash(req, 'Too many applications from this connection. Please try again in an hour.', 'error');
      return res.redirect(urlFor('site.join'));
    }
    if (duplicate()) errors.email = 'An application with this email or student ID already exists. Use the Status page to check it.';
  }
  if (Object.keys(errors).length) return res.status(422).render('join.html', joinView(db, f, errors, f.getlist('skills')));

  const status = site.auto_accept ? 'accepted' : 'new';
  let id = null, ref = null;
  for (let i = 0; i < 5 && id === null; i++) {
    ref = makeRefCode();
    try {
      id = db.run('INSERT INTO applicants (ref_code, name, student_id, email, role, level, skills, portfolio, message, public_name, status) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        ref, name, sid, email, role, level, skills, portfolio, message, f.get('public_name') ? 1 : 0, status).id;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      if (duplicate()) { flash(req, 'An application with this email or student ID already exists.', 'error'); return res.redirect(urlFor('site.status')); }
    }
  }
  if (id === null) abort(500);
  choices.forEach((pid, i) => db.run('INSERT INTO applicant_choices VALUES (?, ?, ?)', id, pid, i + 1));

  const statusUrl = baseUrl(req).slice(0, -1) + urlFor('site.status');
  mailer.send(email, `${site.club_name}: we received your application (${ref})`,
    `Hi ${name},\n\nThanks for applying. Your reference code is ${ref}.\nCheck your status any time at ${statusUrl} using this email and code.\n\n${site.club_name}`);
  mailer.send(site.email, `New application: ${name}`, `${name} (${level}) applied. Skills: ${skills || 'none listed'}.`);
  req.session.last_ref = ref;
  res.redirect(urlFor('site.thanks'));
});

get('site.thanks', '/join/thanks', (req, res) => {
  const ref = req.session.last_ref;
  if (!ref) return res.redirect(urlFor('site.join'));
  delete req.session.last_ref;                                // the code is shown once only
  res.render('thanks.html', { ref });
});

const lookupStatus = (req, res) => {
  const { db } = req.app.locals;
  let result = null;
  if (req.method === 'POST') {
    if (rateLimited(db, req.ip, 'status', 10, 600)) flash(req, 'Too many lookups. Try again in a few minutes.', 'error');
    else {
      const email = req.form.get('email').trim().toLowerCase(), ref = req.form.get('ref').trim().toUpperCase();
      const row = db.get('SELECT a.*, p.title AS project_title, p.slug AS project_slug FROM applicants a LEFT JOIN projects p ON p.id = a.project_id WHERE a.ref_code = ? AND a.email = ?', ref, email);
      if (row) result = { row, label: STATUS_LABEL[row.status], text: STATUS_TEXT[row.status] };
      else flash(req, 'No application matches that email and reference code. Check both and try again.', 'error');
    }
  }
  res.render('status.html', { result });
};
get('site.status', '/status', lookupStatus);
post('site.status', '/status', lookupStatus);

// ---- contact --------------------------------------------------------------------
const contactForm = (req, res) => {
  const { db } = req.app.locals, f = req.form;
  if (req.method === 'POST') {
    if (isBot(req)) { flash(req, 'Thanks, your message was sent.', 'ok'); return res.redirect(urlFor('site.contact')); }
    const name = clean(f.get('name'), 80), subject = clean(f.get('subject'), 120);
    const email = f.get('email').trim(), body = f.get('body').trim().slice(0, 3000);
    if (name.length < 2 || !isEmail(email) || subject.length < 2 || body.length < 5) {
      flash(req, 'Fill in every field with a valid email address.', 'error');
      return res.status(422).render('contact.html', { form: f });
    }
    if (rateLimited(db, req.ip, 'contact', 5, 3600)) {
      flash(req, 'Too many messages from this connection. Please try again later.', 'error');
      return res.status(429).render('contact.html', { form: f });
    }
    db.run('INSERT INTO messages (name, email, subject, body) VALUES (?, ?, ?, ?)', name, email, subject, body);
    mailer.send(res.locals.site.email, `Website message: ${subject}`, `From ${name} <${email}>\n\n${body}`);
    flash(req, 'Thanks, your message was sent. We will reply by email.', 'ok');
    return res.redirect(urlFor('site.contact'));
  }
  res.render('contact.html', { form: f });
};
get('site.contact', '/contact', contactForm);
post('site.contact', '/contact', contactForm);

// ---- machine-readable -----------------------------------------------------------
get('site.sitemap', '/sitemap.xml', (req, res) => {
  const { db } = req.app.locals, root = baseUrl(req);
  const urls = ['', 'about', 'projects', 'events', 'news', 'join', 'contact'].map((p) => root + p);
  urls.push(...db.all('SELECT slug FROM projects WHERE is_public = 1').map((r) => `${root}projects/${r.slug}`));
  urls.push(...db.all('SELECT slug FROM events WHERE is_public = 1').map((r) => `${root}events/${r.slug}`));
  urls.push(...db.all('SELECT slug FROM posts WHERE published = 1').map((r) => `${root}news/${r.slug}`));
  res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    + urls.map((u) => `<url><loc>${u}</loc></url>`).join('') + '</urlset>');
});

get('site.robots', '/robots.txt', (req, res) =>
  res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /status\nSitemap: ${baseUrl(req)}sitemap.xml\n`));

get('site.healthz', '/healthz', (req, res) => res.type('text/plain').send('ok'));
