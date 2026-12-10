import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { openDatabase } from '../src/db.js';
import { verifyPassword } from '../src/security.js';

const MANAGE = path.join(import.meta.dirname, '..', 'manage.js');
let dir;
before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-cli-')); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Run manage.js with piped answers. The timeout proves it never hangs or loops. */
const run = (args, input = '') => {
  const r = spawnSync(process.execPath, [MANAGE, ...args], { input, env: { ...process.env, IC_INSTANCE: dir, IC_SEED_DEMO: '0' }, encoding: 'utf8', timeout: 15000 });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? ''), timedOut: r.error?.code === 'ETIMEDOUT' };
};
const admins = () => { const db = openDatabase(path.join(dir, 'club.db'), false); const rows = db.all('SELECT * FROM admins'); db.close(); return rows; };

describe('command line tool', () => {
  it('creates an admin with a password that works for sign-in', async () => {
    const r = run(['create-admin', 'boss'], 'longpassword123\nlongpassword123\n');
    assert.equal(r.code, 0);
    assert.match(r.out, /Admin 'boss' created/);
    assert.equal(await verifyPassword(admins()[0].password_hash, 'longpassword123'), true);
  });
  it('asks for the username when none is given', () => {
    const r = run(['create-admin'], 'second\nanotherpass456\nanotherpass456\n');
    assert.equal(r.code, 0);
    assert.deepEqual(admins().map((a) => a.username), ['boss', 'second']);
  });
  it('refuses a short password and a mismatch, then accepts a good one', () => {
    const r = run(['create-admin', 'third'], 'short\nlongenough123\ndifferent-123456\nfinalpass12345\nfinalpass12345\n');
    assert.equal(r.code, 0);
    assert.match(r.out, /Too short/);
    assert.match(r.out, /did not match/);
    assert.ok(admins().some((a) => a.username === 'third'));
  });
  it('stops cleanly when input ends instead of looping forever', () => {
    const before = admins().length;
    const r = run(['create-admin', 'ghost'], 'onlyone\n');
    assert.equal(r.timedOut, false);
    assert.equal(r.code, 1);
    assert.match(r.out, /Input ended/);
    assert.ok(r.out.length < 2000, 'output stays short');
    assert.equal(admins().length, before);
  });
  it('gives up after too many bad passwords', () => {
    const r = run(['create-admin', 'nope'], 'a\nb\nc\nd\ne\nf\ng\n');
    assert.equal(r.timedOut, false);
    assert.equal(r.code, 1);
    assert.match(r.out, /Too many attempts/);
  });
  it('rejects usernames with spaces or odd characters (for example a pasted command)', () => {
    const before = admins().length;
    const arg = run(['create-admin', 'npm start'], 'longpassword123\nlongpassword123\n');
    assert.equal(arg.code, 1);
    assert.match(arg.out, /no spaces/);
    const asked = run(['create-admin'], 'npm start\nnpm start\nnpm start\n');          // three bad answers, then it gives up
    assert.equal(asked.code, 1);
    assert.match(asked.out, /Nothing was saved/);
    assert.equal(admins().length, before);
  });
  it('offers to turn a name with spaces into a valid one', () => {
    const r = run(['create-admin'], 'Mohammad Mushtaq Tahmid\ny\nlongpassword123\nlongpassword123\n');
    assert.equal(r.code, 0);
    assert.match(r.out, /Use "Mohammad_Mushtaq_Tahmid" instead\?/);
    assert.match(r.out, /Admin 'Mohammad_Mushtaq_Tahmid' created/);
    assert.ok(admins().some((a) => a.username === 'Mohammad_Mushtaq_Tahmid'));
  });
  it('lets you decline the suggestion and type another name, and ignores stray Enter presses', () => {
    const r = run(['create-admin'], '\n\nBad Name\nn\n\ngoodname\nlongpassword123\nlongpassword123\n');
    assert.equal(r.code, 0);
    assert.match(r.out, /Type a username and press Enter/);
    assert.match(r.out, /Admin 'goodname' created/);
    assert.ok(!admins().some((a) => a.username === 'Bad_Name'));
  });
  it('does not take a pasted command as an answer to the suggestion question', () => {
    const before = admins().length;
    const r = run(['create-admin'], 'npm start\nnpm run create-admin\nnpm start\nnpm start\n');
    assert.equal(r.code, 1);
    assert.equal(admins().length, before);
  });
  it('on the command line, a name with spaces gets a ready-to-copy suggestion', () => {
    const r = run(['create-admin', 'Mohammad Tahmid'], '');
    assert.equal(r.code, 1);
    assert.match(r.out, /Try:\s+node manage\.js create-admin Mohammad_Tahmid/);
  });
  it('lists and deletes admins', () => {
    assert.match(run(['list-admins']).out, /boss/);
    assert.equal(run(['delete-admin', 'third']).code, 0);
    assert.ok(!admins().some((a) => a.username === 'third'));
    assert.equal(run(['delete-admin', 'third']).code, 1);
    assert.equal(run(['delete-admin']).code, 1);
  });
  it('rejects a duplicate username', () => {
    const r = run(['create-admin', 'boss'], 'longpassword123\nlongpassword123\n');
    assert.equal(r.code, 1);
    assert.match(r.out, /already exists/);
  });
  it('resets a password and rejects unknown users', async () => {
    assert.equal(run(['reset-password', 'boss'], 'brandnewpass99\nbrandnewpass99\n').code, 0);
    assert.equal(await verifyPassword(admins().find((a) => a.username === 'boss').password_hash, 'brandnewpass99'), true);
    const r = run(['reset-password', 'nobody']);
    assert.equal(r.code, 1);
    assert.match(r.out, /No admin named/);
    assert.equal(run(['reset-password']).code, 1);
  });
  it('seeds and removes sample content', () => {
    assert.match(run(['seed-demo']).out, /Sample content loaded/);
    const db = openDatabase(path.join(dir, 'club.db'), false);
    assert.equal(db.get('SELECT COUNT(*) AS n FROM projects').n, 3);       // the club's own projects
    assert.equal(db.get('SELECT COUNT(*) AS n FROM events WHERE is_demo = 1').n, 6);
    db.close();
    assert.equal(run(['remove-demo']).code, 0);
    const again = openDatabase(path.join(dir, 'club.db'), false);
    assert.equal(again.get('SELECT COUNT(*) AS n FROM projects').n, 3);    // ...which sample removal never touches
    assert.equal(again.get('SELECT COUNT(*) AS n FROM events').n, 0);
    again.close();
  });
  it('swaps old sample projects for the club\'s own without touching anything else', () => {
    const file = path.join(dir, 'club.db');
    let db = openDatabase(file, false);
    db.run("INSERT INTO projects (slug, title, summary, capacity, is_demo) VALUES ('old-a', 'Old A', 's', 1, 1), ('old-b', 'Old B', 's', 1, 1)");
    db.run("INSERT INTO projects (slug, title, summary, capacity, is_demo) VALUES ('mine', 'My Own Project', 's', 1, 0)");
    db.run("UPDATE projects SET capacity = 9, stage = 'MVP' WHERE slug = 'tireguard'");           // an edit made in the admin
    db.run("DELETE FROM projects WHERE slug = 'raytracer-in-c'");                                  // one of the three is missing
    db.run("INSERT INTO posts (slug, title, body, is_demo) VALUES ('stale', 'Old A wins a prize', 'text', 1)");          // sample post about a sample project
    db.run("INSERT INTO posts (slug, title, body, is_demo) VALUES ('stale-body', 'News', 'We shipped Old B today.', 1)");
    db.run("INSERT INTO posts (slug, title, body, is_demo) VALUES ('unrelated', 'Welcome', 'Hello', 1)");                // other sample content stays
    db.run("INSERT INTO posts (slug, title, body, is_demo) VALUES ('mine-post', 'About Old A', 'I wrote this myself', 0)");   // your own posts are never touched
    db.close();
    const first = run(['replace-sample-projects']);
    assert.equal(first.code, 0);
    assert.match(first.out, /Removed 2 sample projects and 2 sample news posts that mentioned them, added 1 of the club's own project\./);
    db = openDatabase(file, false);
    assert.deepEqual(db.all('SELECT slug FROM posts ORDER BY slug').map((r) => r.slug), ['mine-post', 'unrelated']);
    assert.deepEqual(db.all('SELECT slug FROM projects ORDER BY slug').map((r) => r.slug), ['medicine-helper-robot', 'mine', 'raytracer-in-c', 'tireguard']);
    const edited = db.get("SELECT capacity, stage FROM projects WHERE slug = 'tireguard'");
    assert.deepEqual([edited.capacity, edited.stage], [9, 'MVP']);                                 // never overwritten
    db.close();
    assert.match(run(['replace-sample-projects']).out, /Removed 0 sample projects, added 0/);      // safe to run again
  });
  it('makes a backup that is a valid database', () => {
    const r = run(['backup']);
    assert.equal(r.code, 0);
    const file = fs.readdirSync(path.join(dir, 'backups'))[0];
    assert.equal(fs.readFileSync(path.join(dir, 'backups', file)).subarray(0, 15).toString(), 'SQLite format 3');
  });
  it('prints the command list for an unknown command', () => {
    const r = run(['frobnicate']);
    assert.equal(r.code, 1);
    assert.match(r.out, /Commands:/);
  });
});
