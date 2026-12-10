// Admin area: sign-in, applications, team matching, and content management.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { POST_CATEGORIES, STATUSES } from './constants.js';
import { BOOL_SETTINGS, loadSettings, removeDemo } from './db.js';
import { match } from './matching.js';
import * as mailer from './mailer.js';
import { abort, namedRouter, urlFor } from './router.js';
import { checkLogin, clearSession, flash, hashPassword, rateLimited, verifyPassword } from './security.js';
import { PROJECT_FIELDS, SETTINGS_FIELDS, F, parseForm } from './specs.js';
import { safeNext, sendCsv, today } from './util.js';

export const admin = namedRouter('/admin');
const { get, post, router } = admin;
export const MIN_PASSWORD = 10;
const SESSION_HOURS = 12;

// ---- gate: everything below needs a signed-in officer ------------------------------
router.use((req, res, next) => {
  if (req.path === '/login') return next();
  const { db } = req.app.locals;
  const row = req.session.admin_id ? db.get('SELECT * FROM admins WHERE id = ?', req.session.admin_id) : null;
  if (!row) {
    delete req.session.admin_id;
    return res.redirect(urlFor('admin.login', { next: req.method === 'GET' ? req.originalUrl : null }));
  }
  res.locals.g = { admin: row };
  res.locals.nav_new = db.get("SELECT COUNT(*) AS n FROM applicants WHERE status = 'new'").n;
  res.locals.nav_unread = db.get('SELECT COUNT(*) AS n FROM messages WHERE is_read = 0').n;
  req.admin = row;
  next();
});

const intParam = (req, name) => (/^\d+$/.test(req.params[name]) ? Number(req.params[name]) : abort(404));

get('admin.login', '/login', (req, res) => res.render('admin/login.html'));
post('admin.login', '/login', async (req, res) => {
  const { db } = req.app.locals;
  if (rateLimited(db, req.ip, 'login', 8, 900)) {
    flash(req, 'Too many sign-in attempts. Wait 15 minutes and try again.', 'error');
    return res.status(429).render('admin/login.html');
  }
  const user = db.get('SELECT * FROM admins WHERE username = ? COLLATE NOCASE', req.form.get('username').trim());
  if (await checkLogin(user, req.form.get('password'))) {
    const target = safeNext(req.query.next, urlFor('admin.dashboard'));
    clearSession(req);                                       // new session after sign-in
    req.session.admin_id = user.id;
    req.session._exp = Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600;
    return res.redirect(target);
  }
  flash(req, 'Wrong username or password.', 'error');
  res.render('admin/login.html');
});

post('admin.logout', '/logout', (req, res) => {
  clearSession(req);
  flash(req, 'Signed out.', 'ok');
  res.redirect(urlFor('admin.login'));
});

get('admin.account', '/account', (req, res) => res.render('admin/account.html'));
post('admin.account', '/account', async (req, res) => {
  const { db } = req.app.locals, f = req.form;
  const [current, next, again] = ['current', 'new', 'again'].map((k) => f.get(k));
  if (!(await verifyPassword(req.admin.password_hash, current))) flash(req, 'Your current password is wrong.', 'error');
  else if (next.length < MIN_PASSWORD) flash(req, `Use at least ${MIN_PASSWORD} characters for the new password.`, 'error');
  else if (next !== again) flash(req, 'The new passwords do not match.', 'error');
  else {
    db.run('UPDATE admins SET password_hash = ? WHERE id = ?', await hashPassword(next), req.admin.id);
    flash(req, 'Password changed.', 'ok');
    return res.redirect(urlFor('admin.account'));
  }
  res.render('admin/account.html');
});

// ---- dashboard ---------------------------------------------------------------------
get('admin.dashboard', '/', (req, res) => {
  const { db } = req.app.locals, site = res.locals.site;
  const n = (sql, ...a) => db.get(sql, ...a).n;
  const todo = [];
  if (!site.email) todo.push('Add a contact email so you are notified of applications and messages.');
  if (!(site.instagram_url || site.wechat_id || site.github_url)) todo.push('Add your social links so they appear in the footer.');
  if (!mailer.configured()) todo.push('Email sending is off. Applicants will not get confirmation emails until you set IC_SMTP_HOST (see README).');
  const demo = ['projects', 'events', 'applicants', 'posts', 'officers', 'faqs'].reduce((sum, t) => sum + n(`SELECT COUNT(*) AS n FROM ${t} WHERE is_demo = 1`), 0);
  res.render('admin/dashboard.html', {
    stats: {
      new: n("SELECT COUNT(*) AS n FROM applicants WHERE status = 'new'"),
      ready: n("SELECT COUNT(*) AS n FROM applicants WHERE status = 'accepted' AND project_id IS NULL"),
      placed: n("SELECT COUNT(*) AS n FROM applicants WHERE status = 'placed'"),
      unread: n('SELECT COUNT(*) AS n FROM messages WHERE is_read = 0'),
      slots: n('SELECT COALESCE(SUM(capacity), 0) AS n FROM projects'),
    },
    todo, demo,
    recent: db.all('SELECT * FROM applicants ORDER BY id DESC LIMIT 6'),
    events: db.all('SELECT e.*, (SELECT COUNT(*) FROM rsvps r WHERE r.event_id = e.id) AS going FROM events e WHERE e.event_date >= ? ORDER BY e.event_date LIMIT 4', today()),
  });
});

// ---- applications ------------------------------------------------------------------
/** Take an applicant out of their team and free the slot. Call inside a transaction. */
export function unassign(db, applicantId) {
  const a = db.get('SELECT project_id FROM applicants WHERE id = ?', applicantId);
  if (!a?.project_id) return false;
  db.run('UPDATE projects SET capacity = capacity + 1 WHERE id = ?', a.project_id);
  db.run('DELETE FROM project_members WHERE applicant_id = ?', applicantId);
  db.run("UPDATE applicants SET project_id = NULL, status = 'accepted' WHERE id = ?", applicantId);
  return true;
}

function appFilter(req) {
  const status = String(req.query.status ?? ''), term = String(req.query.q ?? '').split(/\s+/).filter(Boolean).join(' ').slice(0, 60);
  const where = ['1 = 1'], args = [];
  if (STATUSES.includes(status)) { where.push('a.status = ?'); args.push(status); }
  if (term) {
    where.push('(a.name LIKE ? OR a.email LIKE ? OR a.student_id LIKE ? OR a.ref_code LIKE ? OR a.skills LIKE ?)');
    args.push(...Array(5).fill(`%${term}%`));
  }
  return { status, term, where: where.join(' AND '), args };
}
const APP_SQL = 'SELECT a.*, p.title AS project_title FROM applicants a LEFT JOIN projects p ON p.id = a.project_id WHERE ';

get('admin.applications', '/applications', (req, res) => {
  const { db } = req.app.locals, { status, term, where, args } = appFilter(req);
  const counts = {};
  for (const r of db.all('SELECT status, COUNT(*) AS n FROM applicants GROUP BY status')) counts[r.status] = r.n;
  res.render('admin/applications.html', {
    rows: db.all(`${APP_SQL}${where} ORDER BY a.id DESC LIMIT 500`, ...args), status, term, counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0), statuses: STATUSES,
  });
});

get('admin.applications_csv', '/applications.csv', (req, res) => {
  const { db } = req.app.locals, { where, args } = appFilter(req);
  const rows = db.all(`${APP_SQL}${where} ORDER BY a.id`, ...args);
  const choices = {};
  for (const c of db.all('SELECT c.applicant_id, p.title FROM applicant_choices c JOIN projects p ON p.id = c.project_id ORDER BY c.rank')) (choices[c.applicant_id] ??= []).push(c.title);
  sendCsv(res, `applications-${today()}.csv`,
    ['Reference', 'Name', 'Student ID', 'Email', 'Role', 'Level', 'Skills', 'Project choices', 'Portfolio', 'Message', 'Status', 'Placed in', 'Note', 'Applied'],
    rows.map((r) => [r.ref_code, r.name, r.student_id, r.email, r.role, r.level, r.skills, (choices[r.id] ?? []).join(' > '),
      r.portfolio, r.message, r.status, r.project_title ?? '', r.admin_note, r.submitted_at]));
});

post('admin.applications_bulk', '/applications/bulk', (req, res) => {
  const { db } = req.app.locals;
  const ids = req.form.getlist('ids').filter((i) => /^\d+$/.test(i)).map(Number), status = req.form.get('status');
  if (!ids.length || !STATUSES.includes(status) || status === 'placed') {
    flash(req, 'Select at least one application and a status.', 'error');
    return res.redirect(req.get('referer') ?? urlFor('admin.applications'));
  }
  db.tx(() => ids.forEach((id) => { unassign(db, id); db.run('UPDATE applicants SET status = ? WHERE id = ?', status, id); }));
  flash(req, `Updated ${ids.length} application${ids.length !== 1 ? 's' : ''}.`, 'ok');
  res.redirect(urlFor('admin.applications', { status: req.form.get('filter') || null }));
});

const appDetail = (db, aid) => db.get('SELECT a.*, p.title AS project_title, p.slug AS project_slug FROM applicants a LEFT JOIN projects p ON p.id = a.project_id WHERE a.id = ?', aid) ?? abort(404);

get('admin.application', '/applications/:aid', (req, res) => {
  const { db } = req.app.locals, aid = intParam(req, 'aid');
  res.render('admin/application.html', {
    a: appDetail(db, aid),
    choices: db.all('SELECT c.rank, p.title, p.slug FROM applicant_choices c JOIN projects p ON p.id = c.project_id WHERE c.applicant_id = ? ORDER BY c.rank', aid),
    statuses: STATUSES.filter((s) => s !== 'placed'),
  });
});

post('admin.application', '/applications/:aid', (req, res) => {
  const { db } = req.app.locals, aid = intParam(req, 'aid'), f = req.form;
  appDetail(db, aid);
  const action = f.get('action'), status = f.get('status');
  if (action === 'status' && STATUSES.includes(status) && status !== 'placed') {
    db.tx(() => { unassign(db, aid); db.run('UPDATE applicants SET status = ? WHERE id = ?', status, aid); });
    flash(req, 'Status updated.', 'ok');
  } else if (action === 'note') {
    db.run('UPDATE applicants SET admin_note = ? WHERE id = ?', f.get('note').trim().slice(0, 1000), aid);
    flash(req, 'Note saved.', 'ok');
  } else if (action === 'delete') {
    db.tx(() => { unassign(db, aid); db.run('DELETE FROM applicants WHERE id = ?', aid); });
    flash(req, 'Application deleted.', 'ok');
    return res.redirect(urlFor('admin.applications'));
  }
  res.redirect(urlFor('admin.application', { aid }));
});

post('admin.application_unassign', '/applications/:aid/unassign', (req, res) => {
  const { db } = req.app.locals, aid = intParam(req, 'aid');
  const done = db.tx(() => unassign(db, aid));
  flash(req, done ? 'Removed from the team. The slot is open again.' : 'That person is not on a team.', done ? 'ok' : 'info');
  res.redirect(safeNext(req.form.get('next'), urlFor('admin.application', { aid })));
});

// ---- team matcher ------------------------------------------------------------------
get('admin.matcher', '/matcher', (req, res) => {
  const { db } = req.app.locals;
  const apps = db.all("SELECT * FROM applicants WHERE status = 'accepted' AND project_id IS NULL ORDER BY submitted_at, id");
  const projects = db.all('SELECT * FROM projects WHERE capacity > 0 ORDER BY title');
  const picks = {};
  for (const c of db.all('SELECT applicant_id, project_id FROM applicant_choices ORDER BY applicant_id, rank')) (picks[c.applicant_id] ??= []).push(c.project_id);
  const result = match(
    apps.map((a) => ({ id: a.id, skills: a.skills, choices: picks[a.id] ?? [], submitted_at: a.submitted_at })),
    projects.map((p) => ({ id: p.id, skills: p.skills, capacity: p.capacity })));
  const byApp = new Map(apps.map((a) => [a.id, a])), byProject = new Map(projects.map((p) => [p.id, p]));
  const rows = Object.entries(result.matches).map(([a, p]) => ({ app: byApp.get(+a), project: byProject.get(p), detail: result.detail[`${a}:${p}`] }))
    .sort((x, y) => x.project.title.localeCompare(y.project.title) || x.app.submitted_at.localeCompare(y.app.submitted_at));
  const teams = {};
  for (const m of db.all('SELECT id, name, project_id, role FROM applicants WHERE project_id IS NOT NULL ORDER BY name')) (teams[m.project_id] ??= []).push(m);
  res.render('admin/matcher.html', {
    rows, projects, teams,
    unmatched: Object.entries(result.unmatched).map(([a, why]) => [byApp.get(+a), why]),
    all_projects: db.all('SELECT p.*, (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS team_size FROM projects p ORDER BY p.title'),
    new_count: db.get("SELECT COUNT(*) AS n FROM applicants WHERE status = 'new'").n,
  });
});

/** Applies EXACTLY the assignments shown on the page (including edits), never a fresh run. */
post('admin.matcher_confirm', '/matcher/confirm', (req, res) => {
  const { db } = req.app.locals;
  let placed = 0, skipped = 0;
  const notify = [];
  db.tx(() => {
    for (const [key, value] of req.form.entries()) {
      const m = /^assign-(\d+)$/.exec(key);
      if (!m || !/^\d+$/.test(String(value))) continue;
      const aid = Number(m[1]), pid = Number(value);
      const a = db.get("SELECT * FROM applicants WHERE id = ? AND status = 'accepted' AND project_id IS NULL", aid);
      const p = db.get('SELECT * FROM projects WHERE id = ?', pid);
      if (!a || !p || db.run('UPDATE projects SET capacity = capacity - 1 WHERE id = ? AND capacity > 0', pid).changes === 0) { skipped++; continue; }
      db.run("UPDATE applicants SET project_id = ?, status = 'placed' WHERE id = ?", pid, aid);
      db.run('INSERT INTO project_members (project_id, name, role, show_public, applicant_id) VALUES (?,?,?,?,?)',
        pid, a.name, a.role !== 'Not sure yet' ? a.role : '', a.public_name, aid);
      placed++; notify.push([a, p]);
    }
  });
  const club = res.locals.site.club_name;
  for (const [a, p] of notify) {
    mailer.send(a.email, `${club}: you are in ${p.title}`,
      `Hi ${a.name},\n\nYou have been placed in the project "${p.title}". An officer will share the first meeting time soon.\n\n${club}`);
  }
  let msg = `Placed ${placed} applicant${placed !== 1 ? 's' : ''}.`;
  if (skipped) msg += ` Skipped ${skipped} (project already full or applicant already placed).`;
  flash(req, msg, placed ? 'ok' : 'info');
  res.redirect(urlFor('admin.matcher'));
});

// ---- generic content management (one engine for five content types) -------------------
export const RES = {
  projects: {
    table: 'projects', singular: 'project', plural: 'Projects', order: 'featured DESC, id DESC', slug_from: 'title', public: 'site.project',
    cols: [['title', 'Title'], ['stage', 'Stage'], ['tag', 'Category'], ['capacity', 'Open slots'], ['featured', 'Featured'], ['is_public', 'Visible']],
    fields: [
      ...PROJECT_FIELDS,
    ] },
  events: {
    table: 'events', singular: 'event', plural: 'Events', order: 'event_date DESC, start_time', slug_from: 'title', public: 'site.event',
    cols: [['title', 'Title'], ['event_date', 'Date'], ['start_time', 'Starts'], ['location', 'Where'], ['capacity', 'Capacity'], ['is_public', 'Visible']],
    fields: [
      F('title', 'Title', 'text', { required: true, maxlen: 100 }),
      F('event_date', 'Date', 'date', { required: true }),
      F('start_time', 'Start time', 'time', { help: '24-hour, e.g. 18:30. Leave empty for an all-day event.' }),
      F('end_time', 'End time', 'time'),
      F('location', 'Location', 'text', { maxlen: 120, help: "Leave empty to use the club's usual meeting place (Settings)." }),
      F('capacity', 'RSVP limit', 'number', { help: '0 means no limit.' }),
      F('description', 'Description', 'textarea', { maxlen: 3000 }),
      F('is_public', 'Visible on the website', 'checkbox', { default: 1 }),
    ] },
  posts: {
    table: 'posts', singular: 'post', plural: 'News', order: 'created_at DESC', slug_from: 'title', public: 'site.post',
    cols: [['title', 'Title'], ['category', 'Category'], ['published', 'Published'], ['created_at', 'Created']],
    fields: [
      F('title', 'Title', 'text', { required: true, maxlen: 120 }),
      F('category', 'Category', 'select', { choices: POST_CATEGORIES, default: 'News' }),
      F('body', 'Text', 'textarea', { required: true, maxlen: 10000, help: 'Blank line starts a new paragraph.' }),
      F('published', 'Published', 'checkbox', { default: 1 }),
    ] },
  officers: {
    table: 'officers', singular: 'team member', plural: 'Team', order: 'sort_order, id',
    cols: [['name', 'Name'], ['title', 'Role'], ['sort_order', 'Order'], ['is_public', 'Visible']],
    fields: [
      F('name', 'Name', 'text', { required: true, maxlen: 80 }),
      F('title', 'Role', 'text', { required: true, maxlen: 80 }),
      F('bio', 'Short bio', 'textarea', { maxlen: 400 }),
      F('sort_order', 'Order on the page', 'number', { help: 'Lower numbers come first.' }),
      F('is_public', 'Visible on the About page', 'checkbox', { default: 1 }),
    ] },
  faqs: {
    table: 'faqs', singular: 'question', plural: 'FAQ', order: 'sort_order, id',
    cols: [['question', 'Question'], ['sort_order', 'Order']],
    fields: [
      F('question', 'Question', 'text', { required: true, maxlen: 160 }),
      F('answer', 'Answer', 'textarea', { required: true, maxlen: 2000 }),
      F('sort_order', 'Order', 'number', { help: 'Lower numbers come first.' }),
    ] },
};

const shown = (fields, form) => Object.fromEntries(fields.map((f) => [f.name, f.type === 'checkbox' ? (form.get(f.name) ? 1 : 0) : form.get(f.name)]));
const resSpec = (req) => RES[req.params.res];                 // undefined for unknown names -> falls through to 404

get('admin.res_list', '/:res', (req, res, next) => {
  const spec = resSpec(req);
  if (!spec) return next('route');
  res.render('admin/list.html', { res: req.params.res, spec, rows: req.app.locals.db.all(`SELECT * FROM ${spec.table} ORDER BY ${spec.order}`),
    types: Object.fromEntries(spec.fields.map((f) => [f.name, f.type])) });
});

function editor(req, res, next) {
  const spec = resSpec(req);
  if (!spec) return next('route');
  const { db } = req.app.locals, rid = req.params.rid === undefined ? null : intParam(req, 'rid');
  const row = rid === null ? null : db.get(`SELECT * FROM ${spec.table} WHERE id = ?`, rid) ?? abort(404);
  const view = (values, errors) => ({ res: req.params.res, spec, row, values, errors });
  if (req.method === 'POST') {
    const [values, errors] = parseForm(spec.fields, req.form);
    if (Object.keys(errors).length) return res.status(422).render('admin/form.html', view(shown(spec.fields, req.form), errors));
    if (rid !== null) db.run(`UPDATE ${spec.table} SET ${Object.keys(values).map((k) => k + ' = ?').join(', ')} WHERE id = ?`, ...Object.values(values), rid);
    else {
      if (spec.slug_from) values.slug = db.uniqueSlug(spec.table, values[spec.slug_from]);
      db.run(`INSERT INTO ${spec.table} (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map(() => '?').join(', ')})`, ...Object.values(values));
    }
    flash(req, `Saved ${spec.singular}.`, 'ok');
    return res.redirect(urlFor('admin.res_list', { res: req.params.res }));
  }
  res.render('admin/form.html', view(row ? { ...row } : Object.fromEntries(spec.fields.map((f) => [f.name, f.default])), {}));
}
get('admin.res_new', '/:res/new', editor);
post('admin.res_new', '/:res/new', editor);
get('admin.res_edit', '/:res/:rid/edit', editor);
post('admin.res_edit', '/:res/:rid/edit', editor);

post('admin.res_delete', '/:res/:rid/delete', (req, res, next) => {
  const spec = resSpec(req);
  if (!spec) return next('route');
  const { db } = req.app.locals, rid = intParam(req, 'rid');
  db.tx(() => {
    if (req.params.res === 'projects') db.run("UPDATE applicants SET status = 'accepted', project_id = NULL WHERE project_id = ?", rid);   // members go back to the pool
    db.run(`DELETE FROM ${spec.table} WHERE id = ?`, rid);
  });
  flash(req, `Deleted ${spec.singular}.`, 'ok');
  res.redirect(urlFor('admin.res_list', { res: req.params.res }));
});

// ---- RSVPs ---------------------------------------------------------------------------
const eventOr404 = (db, rid) => db.get('SELECT * FROM events WHERE id = ?', rid) ?? abort(404);

get('admin.rsvps', '/events/:rid/rsvps', (req, res) => {
  const { db } = req.app.locals, rid = intParam(req, 'rid');
  res.render('admin/rsvps.html', { e: eventOr404(db, rid), rows: db.all('SELECT * FROM rsvps WHERE event_id = ? ORDER BY id', rid) });
});

get('admin.rsvps_csv', '/events/:rid/rsvps.csv', (req, res) => {
  const { db } = req.app.locals, rid = intParam(req, 'rid'), e = eventOr404(db, rid);
  sendCsv(res, `rsvps-${e.slug}.csv`, ['Name', 'Email', 'Signed up'],
    db.all('SELECT name, email, created_at FROM rsvps WHERE event_id = ? ORDER BY id', rid).map((r) => [r.name, r.email, r.created_at]));
});

post('admin.rsvp_delete', '/rsvps/:id/delete', (req, res) => {
  const { db } = req.app.locals, id = intParam(req, 'id');
  const r = db.get('SELECT event_id FROM rsvps WHERE id = ?', id) ?? abort(404);
  db.run('DELETE FROM rsvps WHERE id = ?', id);
  flash(req, 'RSVP removed.', 'ok');
  res.redirect(urlFor('admin.rsvps', { rid: r.event_id }));
});

// ---- messages ------------------------------------------------------------------------
get('admin.messages', '/messages', (req, res) =>
  res.render('admin/messages.html', { rows: req.app.locals.db.all('SELECT * FROM messages ORDER BY is_read, id DESC LIMIT 300') }));

get('admin.message', '/messages/:mid', (req, res) => {
  const { db } = req.app.locals, mid = intParam(req, 'mid');
  const m = db.get('SELECT * FROM messages WHERE id = ?', mid) ?? abort(404);
  db.run('UPDATE messages SET is_read = 1 WHERE id = ?', mid);
  res.render('admin/message.html', { m });
});

post('admin.message_delete', '/messages/:mid/delete', (req, res) => {
  req.app.locals.db.run('DELETE FROM messages WHERE id = ?', intParam(req, 'mid'));
  flash(req, 'Message deleted.', 'ok');
  res.redirect(urlFor('admin.messages'));
});

// ---- settings, backup, demo content ---------------------------------------------------
get('admin.settings', '/settings', (req, res) => {
  const cur = loadSettings(req.app.locals.db);
  res.render('admin/settings.html', { fields: SETTINGS_FIELDS, errors: {},
    values: Object.fromEntries(SETTINGS_FIELDS.map((f) => [f.name, typeof cur[f.name] === 'boolean' ? Number(cur[f.name]) : cur[f.name]])) });
});

post('admin.settings', '/settings', (req, res) => {
  const { db } = req.app.locals;
  const [values, errors] = parseForm(SETTINGS_FIELDS, req.form);
  if (Object.keys(errors).length) return res.status(422).render('admin/settings.html', { fields: SETTINGS_FIELDS, errors, values: shown(SETTINGS_FIELDS, req.form) });
  db.tx(() => {
    for (const [key, v] of Object.entries(values)) {
      db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, BOOL_SETTINGS.includes(key) ? (v ? '1' : '0') : String(v));
    }
  });
  flash(req, 'Settings saved.', 'ok');
  res.redirect(urlFor('admin.settings'));
});

post('admin.demo_remove', '/demo/remove', (req, res) => {
  if (req.form.get('confirm') !== 'yes') abort(400, 'Confirmation missing.');
  removeDemo(req.app.locals.db);
  flash(req, 'Sample content removed.', 'ok');
  res.redirect(urlFor('admin.dashboard'));
});

/** Download a consistent copy of the whole database. */
get('admin.backup', '/backup', (req, res, next) => {
  const file = path.join(os.tmpdir(), `club-backup-${process.pid}-${Date.now()}.db`);
  req.app.locals.db.backupTo(file);
  res.download(file, `club-backup-${today()}.db`, (err) => { fs.rmSync(file, { force: true }); if (err && !res.headersSent) next(err); });
});
