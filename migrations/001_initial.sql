-- Migration 1. Never edit a migration that has shipped: add 002_*.sql instead.
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
    CREATE TABLE admins (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, summary TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', stage TEXT NOT NULL DEFAULT 'Idea',
      tag TEXT NOT NULL DEFAULT 'Other', skills TEXT NOT NULL DEFAULT '',
      capacity INTEGER NOT NULL DEFAULT 0, repo_url TEXT NOT NULL DEFAULT '',
      demo_url TEXT NOT NULL DEFAULT '', featured INTEGER NOT NULL DEFAULT 0,
      is_public INTEGER NOT NULL DEFAULT 1, is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE applicants (
      id INTEGER PRIMARY KEY, ref_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      student_id TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE,
      role TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'Beginner',
      skills TEXT NOT NULL DEFAULT '', portfolio TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '', public_name INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'new', admin_note TEXT NOT NULL DEFAULT '',
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      is_demo INTEGER NOT NULL DEFAULT 0, submitted_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE UNIQUE INDEX ux_applicants_email ON applicants(email);
    CREATE UNIQUE INDEX ux_applicants_sid ON applicants(student_id COLLATE NOCASE);
    CREATE TABLE applicant_choices (
      applicant_id INTEGER NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      rank INTEGER NOT NULL, PRIMARY KEY (applicant_id, rank));
    CREATE TABLE project_members (
      id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', show_public INTEGER NOT NULL DEFAULT 1,
      applicant_id INTEGER REFERENCES applicants(id) ON DELETE CASCADE);
    CREATE TABLE events (
      id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', event_date TEXT NOT NULL,
      start_time TEXT NOT NULL DEFAULT '', end_time TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '', capacity INTEGER NOT NULL DEFAULT 0,
      is_public INTEGER NOT NULL DEFAULT 1, is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE rsvps (
      id INTEGER PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      name TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (event_id, email));
    CREATE TABLE posts (
      id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, body TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'News', published INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE officers (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0, is_public INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE faqs (
      id INTEGER PRIMARY KEY, question TEXT NOT NULL, answer TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0, is_demo INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE messages (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, subject TEXT NOT NULL,
      body TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE hits (id INTEGER PRIMARY KEY, bucket TEXT NOT NULL, key TEXT NOT NULL, ts INTEGER NOT NULL);
    CREATE INDEX ix_hits ON hits(bucket, key, ts);
