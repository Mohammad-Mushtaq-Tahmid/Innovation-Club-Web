// The club's own projects: adding them, swapping out the sample ones, and applying club.config.js.
// The project details themselves live in club.config.js (the file you edit). They are real content (is_demo = 0),
// so "Remove sample content" never deletes them. After the first run, edit projects in Admin > Projects:
// changes made there are never overwritten from the file.
import { clubConfig } from './config.js';
import { slugify } from './util.js';

export const CLUB_PROJECTS = clubConfig.projects;

/** Add any club project that is not there yet (matched by its web address). Never overwrites edits. Returns how many were added. */
export function addClubProjects(db) {
  let added = 0;
  for (const p of [...CLUB_PROJECTS].reverse()) {
    const slug = slugify(p.title);
    if (db.get('SELECT 1 AS x FROM projects WHERE slug = ?', slug)) continue;
    db.run('INSERT INTO projects (slug, title, summary, description, stage, tag, skills, capacity, repo_url, demo_url, featured, is_public, is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)',
      slug, p.title, p.summary, p.description, p.stage, p.tag, p.skills, p.capacity, p.repo_url, p.demo_url, p.featured, p.is_public);
    added++;
  }
  return added;
}

/**
 * Delete the sample projects and add the club's own. Safe to run again.
 * Sample news posts that mention a removed sample project are deleted too, so the site never talks about projects that are gone.
 * Posts you wrote yourself are never touched.
 */
export function replaceSampleProjects(db) {
  return db.tx(() => {
    let posts = 0;
    for (const { title } of db.all('SELECT title FROM projects WHERE is_demo = 1')) {
      posts += db.run('DELETE FROM posts WHERE is_demo = 1 AND (instr(title, ?) > 0 OR instr(body, ?) > 0)', title, title).changes;
    }
    const removed = removeDemoProjects(db);
    return { removed, added: addClubProjects(db), posts };
  });
}

/** Delete sample projects. Anyone placed in one goes back to the matching pool instead of being left half-placed. */
export function removeDemoProjects(db) {
  db.run("UPDATE applicants SET status = 'accepted', project_id = NULL WHERE project_id IN (SELECT id FROM projects WHERE is_demo = 1)");
  return db.run('DELETE FROM projects WHERE is_demo = 1').changes;
}

/**
 * Write club.config.js into the database: every setting in the file replaces what is stored, and any project that is
 * missing is added. Existing projects are never changed. Returns the list of changed settings.
 */
export function applyClubConfig(db) {
  return db.tx(() => {
    const changes = [];
    for (const [key, value] of Object.entries(clubConfig.settings)) {
      const row = db.get('SELECT value FROM settings WHERE key = ?', key);
      if (row?.value === value) continue;
      db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
      changes.push({ key, from: row?.value ?? '', to: value });
    }
    return { changes, added: addClubProjects(db) };
  });
}
