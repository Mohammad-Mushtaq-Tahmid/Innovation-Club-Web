// Command line tools:   node manage.js <command>
//   create-admin [username]   add an admin (asks for a password)
//   list-admins               show who can sign in
//   delete-admin username     remove an admin
//   reset-password username   set a new password
//   apply-config              write club.config.js (club details, projects) into the database
//   replace-sample-projects   swap the sample projects for the club's own (src/club-projects.js)
//   seed-demo                 load sample content into an empty database
//   remove-demo               delete all sample content
//   backup                    copy the database to instance/backups/
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`This project needs Node.js 22.13 or newer (you have ${process.versions.node}).\nInstall the current LTS from https://nodejs.org and try again.`);
  process.exit(1);
}
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

let openDatabase, removeDemo, seedDemo, isUniqueViolation, hashPassword, replaceSampleProjects, applyClubConfig, MIN_PASSWORD;
try {
  ({ openDatabase, removeDemo, seedDemo, isUniqueViolation } = await import('./src/db.js'));
  ({ hashPassword } = await import('./src/security.js'));
  ({ replaceSampleProjects, applyClubConfig } = await import('./src/club-projects.js'));
  ({ MIN_PASSWORD } = await import('./src/admin.js'));
} catch (err) {
  if (err?.name !== 'ConfigError') throw err;
  console.error(`\n${err.message}`);                                  // a mistake in club.config.js: say exactly what to fix
  process.exit(1);
}

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const dbFile = path.join(process.env.IC_INSTANCE ?? path.join(ROOT, 'instance'), 'club.db');
const MAX_PASSWORD_TRIES = 5;
const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;
const USERNAME_HELP = 'Usernames use letters, numbers, dots, dashes or underscores (3 to 32 characters, no spaces).';

class InputEnded extends Error {}

// Reads answers from the keyboard (hiding passwords) or from piped input.
let muted = false, pendingReject = null;
const out = new Writable({ write(chunk, enc, cb) { if (!muted) process.stdout.write(chunk, enc); cb(); } });
const rl = readline.createInterface({ input: process.stdin, output: out, terminal: Boolean(process.stdin.isTTY) });
rl.on('close', () => pendingReject?.(new InputEnded()));               // Ctrl+D while waiting for an answer
const piped = process.stdin.isTTY ? null : rl[Symbol.asyncIterator]();

async function ask(question, { hidden = false } = {}) {
  process.stdout.write(question);
  if (piped) {
    const next = await piped.next();
    if (next.done) throw new InputEnded();                               // never loop on a closed input
    return next.value.trim();
  }
  muted = hidden;
  try {
    return (await new Promise((resolve, reject) => { pendingReject = reject; rl.question('', resolve); })).trim();
  } finally { muted = false; pendingReject = null; if (hidden) process.stdout.write('\n'); }
}

async function askPassword() {
  for (let attempt = 1; attempt <= MAX_PASSWORD_TRIES; attempt++) {
    const pw = await ask(`Password (min ${MIN_PASSWORD} characters): `, { hidden: true });
    if (pw.length < MIN_PASSWORD) { console.log(`Too short. Use at least ${MIN_PASSWORD} characters.`); continue; }
    if (pw !== await ask('Repeat password: ', { hidden: true })) { console.log('The passwords did not match. Try again.'); continue; }
    return pw;
  }
  throw new Error(`Too many attempts. Nothing was saved.`);
}

/** The username from the command line, or asked for (3 tries). Returns null if nothing valid was given. */
/** 'Mohammad Mushtaq Tahmid' -> 'Mohammad_Mushtaq_Tahmid'. Returns '' when nothing sensible can be made of it. */
const suggestUsername = (name) => {
  const s = name.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9._-]/g, '');
  return s !== name && USERNAME_RE.test(s) ? s : '';
};

async function chooseUsername(arg) {
  if (arg !== undefined) {
    if (USERNAME_RE.test(arg)) return arg;
    console.log(USERNAME_HELP);
    const s = suggestUsername(arg);
    if (s) console.log(`Try:  node manage.js create-admin ${s}`);
    return null;
  }
  console.log('Choose the username you will sign in with. No spaces. For example: mohammad or Mohammad_Tahmid');
  for (let tries = 0; tries < 4;) {
    const name = await ask('Username: ');
    if (!name) { console.log('Type a username and press Enter.'); continue; }      // a stray Enter is not a failed attempt
    tries++;
    if (USERNAME_RE.test(name)) return name;
    console.log(USERNAME_HELP);
    const s = suggestUsername(name);
    if (s && ['y', 'yes'].includes((await ask(`Use "${s}" instead? (y/n): `)).toLowerCase())) return s;
  }
  return null;
}

async function run(command, arg, db) {
  if (command === 'create-admin') {
    if (process.stdin.isTTY) console.log('Create an admin account. Type each answer and press Enter. Your password stays hidden as you type.');
    const name = await chooseUsername(arg);
    if (!name) { console.log('Nothing was saved. Run the command again on its own (do not paste other commands after it).'); return 1; }
    const hash = await hashPassword(await askPassword());
    try { db.run('INSERT INTO admins (username, password_hash) VALUES (?, ?)', name, hash); }
    catch (err) {
      if (!isUniqueViolation(err)) throw err;
      console.log(`'${name}' already exists. Use reset-password instead.`); return 1;
    }
    console.log(`Admin '${name}' created. Start the site with: npm start, then sign in at http://127.0.0.1:3000/admin`);
  } else if (command === 'list-admins') {
    const rows = db.all('SELECT username, created_at FROM admins ORDER BY id');
    if (!rows.length) console.log('No admins yet. Run: npm run create-admin');
    for (const r of rows) console.log(`${r.username}   (created ${r.created_at.slice(0, 10)})`);
  } else if (command === 'delete-admin') {
    if (!arg) { console.log('Usage: node manage.js delete-admin USERNAME'); return 1; }
    if (db.run('DELETE FROM admins WHERE username = ? COLLATE NOCASE', arg).changes === 0) { console.log(`No admin named '${arg}'.`); return 1; }
    console.log(`Admin '${arg}' deleted.`);
  } else if (command === 'reset-password') {
    if (!arg) { console.log('Usage: node manage.js reset-password USERNAME'); return 1; }
    if (!db.get('SELECT 1 AS x FROM admins WHERE username = ?', arg)) { console.log(`No admin named '${arg}'.`); return 1; }
    db.run('UPDATE admins SET password_hash = ? WHERE username = ?', await hashPassword(await askPassword()), arg);
    console.log('Password updated.');
  } else if (command === 'apply-config') {
    const { changes, added } = applyClubConfig(db);
    const show = (v) => (v === '' ? '(empty)' : v.length > 60 ? `${v.slice(0, 57).replace(/\s+/g, ' ')}...` : v.replace(/\s+/g, ' '));
    if (!changes.length && !added) console.log('club.config.js is already applied. Nothing to change.');
    else {
      if (changes.length) console.log(`Updated ${changes.length} setting${changes.length === 1 ? '' : 's'} from club.config.js:`);
      for (const c of changes) console.log(`  ${c.key}: ${show(c.from)}  ->  ${show(c.to)}`);
      if (added) console.log(`Added ${added} project${added === 1 ? '' : 's'} that ${added === 1 ? 'was' : 'were'} missing.`);
      console.log('Refresh the website to see the changes.');
    }
    console.log('(Existing projects are never changed by this command. Edit them in Admin > Projects.)');
  } else if (command === 'replace-sample-projects') {
    const { removed, added, posts } = replaceSampleProjects(db);
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    console.log(`Removed ${plural(removed, 'sample project')}${posts ? ` and ${plural(posts, 'sample news post')} that mentioned them` : ''}, added ${added} of the club's own project${added === 1 ? '' : 's'}.`);
  } else if (command === 'seed-demo') { seedDemo(db); console.log('Sample content loaded (if the database had no projects).'); }
  else if (command === 'remove-demo') { removeDemo(db); console.log('Sample content removed.'); }
  else if (command === 'backup') {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const target = path.join(path.dirname(dbFile), 'backups', `club-${stamp}.db`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    db.backupTo(target);
    console.log(`Backup saved to ${target}`);
  } else { console.log('Commands: create-admin, list-admins, delete-admin, reset-password, apply-config, replace-sample-projects, seed-demo, remove-demo, backup'); return 1; }
  return 0;
}

const [, , command, arg] = process.argv;
const db = openDatabase(dbFile);
let code;
try { code = await run(command, arg, db); }
catch (err) {
  console.log(err instanceof InputEnded ? '\nInput ended before finishing. Nothing was saved.' : `\n${err.message}`);
  code = 1;
}
rl.close(); db.close();
process.exit(code);
