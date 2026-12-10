// SQLite access (Node's built-in node:sqlite), numbered migrations, and removable demo content.
// To change the schema later, add migrations/002_something.sql. Never edit a shipped one.
// Existing databases upgrade in place, so real applicant data is kept.
import './quiet-warnings.js';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addClubProjects, removeDemoProjects } from './club-projects.js';
import { clubConfig } from './config.js';
import { daysFromToday, isoDate, makeRefCode, slugify } from './util.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

export const DEFAULT_SETTINGS = clubConfig.settings;          // from club.config.js (checked at start-up)
export const BOOL_SETTINGS = ['recruiting_open', 'auto_accept'];

export class Database {
  constructor(file) {
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.cache = new Map();
  }
  #stmt(sql) {
    let s = this.cache.get(sql);
    if (!s) { s = this.raw.prepare(sql); this.cache.set(sql, s); }
    return s;
  }
  #args(args) { return args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? Number(a) : a)); }
  all(sql, ...args) { return this.#stmt(sql).all(...this.#args(args)); }
  get(sql, ...args) { return this.#stmt(sql).get(...this.#args(args)); }
  run(sql, ...args) { const r = this.#stmt(sql).run(...this.#args(args)); return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }; }
  exec(sql) { this.raw.exec(sql); }
  /** Run fn inside one transaction. Everything in fn must be synchronous. */
  tx(fn) {
    this.raw.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.raw.exec('COMMIT'); return r; } catch (e) { this.raw.exec('ROLLBACK'); throw e; }
  }
  uniqueSlug(table, title) {
    const base = slugify(title);
    let slug = base, n = 2;
    while (this.get(`SELECT 1 FROM ${table} WHERE slug = ?`, slug)) slug = `${base}-${n++}`;
    return slug;
  }
  backupTo(file) { fs.rmSync(file, { force: true }); this.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`); }
  close() { this.raw.close(); }
}

export const isUniqueViolation = (err) => /UNIQUE constraint failed/.test(String(err?.message));

/** Open (and create or upgrade) the database. */
export function openDatabase(file, seedDemoContent = true) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  const version = db.get('PRAGMA user_version').user_version;
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  files.forEach((f, i) => {
    if (i + 1 > version) db.exec(`BEGIN; ${fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8')}\nPRAGMA user_version = ${i + 1}; COMMIT;`);
  });
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) db.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', k, v);
  if (version === 0 && seedDemoContent) seedDemo(db);
  return db;
}

export function loadSettings(db) {
  const site = { ...DEFAULT_SETTINGS };
  for (const r of db.all('SELECT key, value FROM settings')) site[r.key] = r.value;
  for (const k of BOOL_SETTINGS) site[k] = site[k] === '1';
  return site;
}

// ---- demo content (everything flagged is_demo = 1 so it can be removed) ----------------
const stampAt = (offset, time = '09:00:00') => `${isoDate(daysFromToday(offset))} ${time}`;

export function seedDemo(db) {
  if (db.get('SELECT COUNT(*) AS n FROM projects').n) return;
  db.tx(() => {
    addClubProjects(db);                                   // the club's own projects (real content, not sample)
    const pid = Object.fromEntries(db.all('SELECT id, title FROM projects').map((r) => [r.title, r.id]));
    const events = [
      ['Build Night', 'Open studio hours. Bring an idea or join a team that is already forming. No team needed to attend.', 4, '18:30', '21:00', '', 30],
      ['Pitch Practice', 'Run your pitch in front of the group and get feedback before Demo Day.', 11, '18:30', '20:30', '', 25],
      ['Founder Talk: From Prototype to First User', 'An alumni founder on getting your first ten users, and what they would do differently.', 25, '17:00', '18:30', '', 60],
      ['Demo Day', 'Teams show what they shipped this term to guests, faculty and alumni.', 45, '14:00', '17:00', '', 0],
      ['Kick-off Night', 'Meet the teams, see the project list and ask anything.', -20, '18:30', '20:30', '', 0],
      ['Workshop: Git and GitHub for teams', "Branches, pull requests and not breaking each other's work.", -8, '17:30', '19:00', '', 40],
    ];
    for (const [title, desc, offset, start, end, loc, cap] of events) {
      db.run('INSERT INTO events (slug, title, description, event_date, start_time, end_time, location, capacity, is_demo) VALUES (?,?,?,?,?,?,?,?,1)',
        slugify(title), title, desc, isoDate(daysFromToday(offset)), start, end, loc, cap);
    }
    const posts = [
      ['Welcome to the new term', 'Announcement', -3, 'Applications are open. Pick up to three projects you would like to join, tell us what you can do, and the officers will review your application.\n\nYou can check your status any time with your reference code on the Status page.'],
      ["Meet this term's projects", 'Project update', -10, 'This term we are building three projects: a 3D ray tracer written in C, a medicine helper robot for older people, and TireGuard, an AI banking agent.\n\nEach one has open slots. Pick the ones you like on the application form and tell us what you can do.'],
      ['How team matching works', 'Guide', -15, 'Officers review every application first. Accepted applicants are then matched to projects using the skills a project needs and the projects you chose.\n\nSkills count most. Choosing a project gives a small bonus. If two applicants fit equally well, the one who applied first gets the slot. Officers can always adjust a suggested match before it is confirmed.'],
    ];
    for (const [title, cat, offset, body] of posts) {
      db.run('INSERT INTO posts (slug, title, category, body, is_demo, created_at) VALUES (?,?,?,?,1,?)', slugify(title), title, cat, body, stampAt(offset));
    }
    [['Alex Rivera', 'President', 'Runs the club and picks the Demo Day schedule.'],
      ['Mina Sato', 'Vice president', 'Looks after teams and makes sure nobody is stuck.'],
      ['Jonas Weber', 'Tech lead', 'Helps teams choose tools and unblock technical problems.'],
      ['Fatima Khan', 'Events and outreach', 'Organises Build Nights, talks and guest speakers.'],
    ].forEach(([n, t, b], i) => db.run('INSERT INTO officers (name, title, bio, sort_order, is_demo) VALUES (?,?,?,?,1)', n, t, b, i));
    [['Do I need experience?', 'No. Choose Beginner on the form and pick the projects that interest you. Teams need designers, writers and organisers as well as developers.'],
      ['How much time does it take?', 'Plan on about four hours a week: one team meeting plus your own work. Build Nights are optional extra studio time.'],
      ['When will I hear back?', 'Officers review applications on a rolling basis. Use your reference code on the Status page to see where you are.'],
      ['Can I pitch my own project?', 'Yes. Come to a Build Night, tell people about it, and the officers will help you form a team.'],
      ['What happens at Demo Day?', 'Every team shows what it built to guests, faculty and alumni. It is not graded. It is about being seen.'],
      ['Does it cost anything?', 'No. The club is free for students.'],
    ].forEach(([qn, a], i) => db.run('INSERT INTO faqs (question, answer, sort_order, is_demo) VALUES (?,?,?,1)', qn, a, i));
    const applicants = [
      ['Mei Lin', '20260031', 'mei.lin@example.edu', 'Engineering', 'Some experience', 'Python, React, API Design', 'accepted', ['TireGuard']],
      ['Arjun Patel', '20260044', 'arjun.p@example.edu', 'Hardware', 'Experienced', 'Hardware, Electronics, Python', 'accepted', ['Medicine Helper Robot']],
      ['Sofia Reyes', '20260058', 'sofia.r@example.edu', 'Product / Design', 'Some experience', 'Figma / UX, Marketing', 'accepted', ['Medicine Helper Robot']],
      ['Wei Chen', '20260071', 'wei.chen@example.edu', 'Engineering', 'Experienced', 'Python, Data / AI', 'accepted', ['TireGuard']],
      ['Nadia Hassan', '20260083', 'nadia.h@example.edu', 'Business / Ops', 'Beginner', 'Marketing', 'accepted', ['TireGuard']],
      ['Tom\u00e1s Ruiz', '20260090', 'tomas.r@example.edu', 'Not sure yet', 'Beginner', '', 'new', ['RayTracer in C']],
      ['Priya Nair', '20260102', 'priya.n@example.edu', 'Engineering', 'Some experience', 'JavaScript, React', 'new', []],
    ];
    applicants.forEach(([name, sid, email, role, level, skills, status, choices], i) => {
      const id = db.run('INSERT INTO applicants (ref_code, name, student_id, email, role, level, skills, status, is_demo, submitted_at) VALUES (?,?,?,?,?,?,?,?,1,?)',
        makeRefCode(), name, sid, email, role, level, skills, status, stampAt(-6, `1${i}:00:00`)).id;
      choices.forEach((title, r) => db.run('INSERT INTO applicant_choices VALUES (?,?,?)', id, pid[title], r + 1));
    });
  });
}

/** Delete all sample rows (the club's own projects stay). Cascades remove their choices and RSVPs. */
export function removeDemo(db) {
  removeDemoProjects(db);                                 // anyone placed in a sample project returns to the pool
  for (const t of ['applicants', 'events', 'posts', 'officers', 'faqs']) db.run(`DELETE FROM ${t} WHERE is_demo = 1`);
}
