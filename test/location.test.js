import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { clubConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { startApp } from './helpers.js';

const INVENTED = /Room 204|Innovation Lab|Lecture Hall B|Main Auditorium|Computer Lab 3/;

describe('the club\'s location', () => {
  it('uses the university\'s real address and no invented room', () => {
    assert.equal(clubConfig.settings.university, 'Nanjing Tech University');
    assert.match(clubConfig.settings.address, /Puzhu Road, Nanjing 211816/);
    assert.equal(clubConfig.settings.location, '');                     // only the club knows its real room
  });

  describe('on the website', () => {
    let t;
    beforeEach(async () => { t = await startApp({ seed: true }); });
    afterEach(() => t.close());
    const setLocation = (value) => t.db.run("UPDATE settings SET value = ? WHERE key = 'location'", value);

    it('shows the campus address in the footer and on the About page, with no invented rooms anywhere', async () => {
      for (const url of ['/', '/about', '/contact', '/events', '/events/build-night', '/events/demo-day', '/news', '/projects']) {
        const html = (await t.client.get(url)).text;
        assert.doesNotMatch(html, INVENTED, url);
      }
      assert.match((await t.client.get('/')).text, /Puzhu Road, Nanjing 211816/);
      assert.match((await t.client.get('/about')).text, /Where we meet/);
    });
    it('events without a place of their own happen at the campus address', async () => {
      assert.match((await t.client.get('/events/build-night')).text, /South Puzhu Road/);
      assert.match((await t.client.get('/events')).text, /South Puzhu Road/);
      assert.match((await t.client.get('/')).text, /South Puzhu Road/);               // the "next event" card
    });
    it('once you set a room, events use the room, and an event with its own place keeps it', async () => {
      setLocation('Building 9, Room 301');
      t.db.run("INSERT INTO events (slug, title, event_date, start_time, location) VALUES ('offsite', 'Offsite Demo', ?, '10:00', 'Riverside Hall')",
        new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10));
      const where = (html) => /<p class="lede">([\s\S]*?)<\/p>/.exec(html)[1];                   // the event's own date and place line
      const build = where((await t.client.get('/events/build-night')).text);
      assert.match(build, /Building 9, Room 301/);
      assert.doesNotMatch(build, /Puzhu/);
      const offsite = where((await t.client.get('/events/offsite')).text);
      assert.match(offsite, /Riverside Hall/);
      assert.doesNotMatch(offsite, /Building 9|Puzhu/);
    });
    it('calendar files carry the room and the address so a map app can find it', async () => {
      setLocation('Building 9, Room 301');
      const ics = (await t.client.get('/events/build-night.ics')).text;
      assert.match(ics, /LOCATION:Building 9\\, Room 301\\, 30 South Puzhu Road/);
      t.db.run("UPDATE events SET location = 'Riverside Hall' WHERE slug = 'pitch-practice'");
      assert.match((await t.client.get('/events/pitch-practice.ics')).text, /LOCATION:Riverside Hall\r\n/);
    });
    it('shows nothing (not an empty comma) when neither a room nor an address is set', async () => {
      setLocation('');
      t.db.run("UPDATE settings SET value = '' WHERE key = 'address'");
      const html = (await t.client.get('/events/build-night')).text;
      assert.doesNotMatch(html, /<br>\s*<\/p>/);
      const ics = (await t.client.get('/events/build-night.ics')).text;
      assert.doesNotMatch(ics, /LOCATION/);                                  // no empty or comma-only location line
      assert.match(ics, /SUMMARY:Build Night/);
    });
    it('the map link appears next to the address once you set one', async () => {
      assert.doesNotMatch((await t.client.get('/about')).text, /Open in maps|>Map</);
      t.db.run("UPDATE settings SET value = 'https://surl.amap.com/example' WHERE key = 'map_url'");
      assert.match((await t.client.get('/about')).text, /href="https:\/\/surl\.amap\.com\/example"/);
    });
    it('an event\'s admin form explains the fallback', async () => {
      await t.login();
      assert.match((await t.client.get('/admin/events/new')).text, /Leave empty to use the club&#39;s usual meeting place|Leave empty to use the club's usual meeting place/);
    });
  });

  describe('cleaning up a database made by an earlier version', () => {
    let dir, file;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ic-mig-')); file = path.join(dir, 'm.db'); });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
    const get = (db, sql, ...a) => db.get(sql, ...a);

    it('removes the invented places where nobody changed them, and keeps everything you typed', () => {
      let db = openDatabase(file, true);
      db.exec('PRAGMA user_version = 1');                                   // pretend this database was made before the cleanup existed
      db.run("UPDATE settings SET value = 'Innovation Lab, Room 204' WHERE key = 'location'");
      db.run("UPDATE settings SET value = 'Nanjing Tech' WHERE key = 'university'");
      db.run("UPDATE events SET location = 'Lecture Hall B' WHERE slug = 'build-night'");           // untouched sample values
      db.run("UPDATE events SET location = 'Main Auditorium' WHERE slug = 'demo-day'");
      db.run("UPDATE events SET location = 'Riverside Hall' WHERE slug = 'pitch-practice'");        // a sample event whose place you edited
      db.run("INSERT INTO events (slug, title, event_date, location, is_demo) VALUES ('mine', 'Mine', '2026-12-01', 'Lecture Hall B', 0)");  // your own event
      db.close();

      db = openDatabase(file, false);
      assert.equal(get(db, "SELECT value FROM settings WHERE key = 'location'").value, '');
      assert.equal(get(db, "SELECT value FROM settings WHERE key = 'university'").value, 'Nanjing Tech University');
      assert.equal(get(db, "SELECT location FROM events WHERE slug = 'build-night'").location, '');
      assert.equal(get(db, "SELECT location FROM events WHERE slug = 'demo-day'").location, '');
      assert.equal(get(db, "SELECT location FROM events WHERE slug = 'pitch-practice'").location, 'Riverside Hall');
      assert.equal(get(db, "SELECT location FROM events WHERE slug = 'mine'").location, 'Lecture Hall B');
      assert.equal(get(db, 'PRAGMA user_version').user_version, fs.readdirSync(path.join(import.meta.dirname, '..', 'migrations')).length);
      db.close();
    });
    it('keeps a room you set yourself, even if the database is old', () => {
      let db = openDatabase(file, true);
      db.exec('PRAGMA user_version = 1');
      db.run("UPDATE settings SET value = 'Building 9, Room 301' WHERE key = 'location'");
      db.run("UPDATE settings SET value = 'Nanjing Tech University (NJTech)' WHERE key = 'university'");
      db.close();
      db = openDatabase(file, false);
      assert.equal(get(db, "SELECT value FROM settings WHERE key = 'location'").value, 'Building 9, Room 301');
      assert.equal(get(db, "SELECT value FROM settings WHERE key = 'university'").value, 'Nanjing Tech University (NJTech)');
      db.close();
    });
  });
});
