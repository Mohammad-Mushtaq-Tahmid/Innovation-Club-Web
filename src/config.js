// Reads and checks club.config.js (the file you edit). Nothing else in the app reads that file directly.
// It uses the same rules as the admin forms, so a value is valid here exactly when it is valid there.
import { settings as fileSettings, projects as fileProjects } from '../club.config.js';
import { SKILL_OPTIONS } from './constants.js';
import { PROJECT_FIELDS, SETTINGS_FIELDS, parseForm } from './specs.js';
import { Form, slugify } from './util.js';

export class ConfigError extends Error {
  constructor(message) { super(message); this.name = 'ConfigError'; }
}

// Used for anything the file leaves out, so a short file still works.
const BUILT_IN = {
  club_name: 'Innovation Club', tagline: '', university: '', address: '', location: '', map_url: '', term_label: '',
  email: '', instagram_url: '', github_url: '', wechat_id: '', about_text: '', recruiting_open: true, auto_accept: false,
};
const PROJECT_DEFAULTS = { description: '', stage: 'Idea', tag: 'Other', skills: '', capacity: 0, repo_url: '', demo_url: '', featured: false, is_public: true };

const asText = (v) => (v === undefined || v === null ? '' : Array.isArray(v) ? v.join(', ') : String(v));
const toForm = (fields, source) => new Form(Object.fromEntries(fields.map((f) =>
  [f.name, f.type === 'checkbox' ? (source[f.name] ? '1' : '') : asText(source[f.name])])));

/** Check a settings object and a projects list. Returns clean values, or throws a ConfigError that lists every problem. */
export function validateClubConfig(settingsIn = {}, projectsIn = []) {
  const problems = [];

  const known = new Set(SETTINGS_FIELDS.map((f) => f.name));
  for (const key of Object.keys(settingsIn ?? {})) if (!known.has(key)) problems.push(`settings: "${key}" is not a setting. Check the spelling.`);
  const [values, errors] = parseForm(SETTINGS_FIELDS, toForm(SETTINGS_FIELDS, { ...BUILT_IN, ...settingsIn }));
  for (const [key, message] of Object.entries(errors)) problems.push(`settings: ${key}: ${message}`);

  const projects = [];
  if (!Array.isArray(projectsIn)) problems.push('projects: must be a list written like [ { ... }, { ... } ].');
  else {
    const seen = new Set();
    projectsIn.forEach((raw, i) => {
      const name = `projects #${i + 1}${raw?.title ? ` (${raw.title})` : ''}`;
      const source = { ...PROJECT_DEFAULTS, ...raw };
      const knownProject = new Set(PROJECT_FIELDS.map((f) => f.name));
      for (const key of Object.keys(raw ?? {})) if (!knownProject.has(key)) problems.push(`${name}: "${key}" is not a project field. Check the spelling.`);
      const [clean, projectErrors] = parseForm(PROJECT_FIELDS, toForm(PROJECT_FIELDS, source));
      for (const [key, message] of Object.entries(projectErrors)) problems.push(`${name}: ${key}: ${message}`);
      for (const skill of clean.skills.split(', ').filter(Boolean)) {
        if (!SKILL_OPTIONS.includes(skill)) problems.push(`${name}: skills: "${skill}" has no tick box on the application form. Use one of: ${SKILL_OPTIONS.join(', ')}.`);
      }
      const slug = slugify(clean.title);
      if (seen.has(slug)) problems.push(`${name}: another project already has this title.`);
      seen.add(slug);
      projects.push(clean);
    });
  }

  if (problems.length) {
    throw new ConfigError(`club.config.js has ${problems.length} problem${problems.length === 1 ? '' : 's'}. Nothing was changed.\n`
      + problems.map((p) => `  - ${p}`).join('\n') + '\n\nFix the file and try again.');
  }
  // The database stores every setting as text; true/false become '1'/'0'.
  const settings = Object.fromEntries(SETTINGS_FIELDS.map((f) => [f.name, f.type === 'checkbox' ? (values[f.name] ? '1' : '0') : values[f.name]]));
  return { settings, projects };
}

export const clubConfig = validateClubConfig(fileSettings, fileProjects);
