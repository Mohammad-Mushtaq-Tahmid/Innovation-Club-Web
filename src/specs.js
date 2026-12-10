// Field specifications and validation, shared by the admin forms and by club.config.js,
// so a value is accepted or rejected by exactly the same rules in both places.
import { STAGES, TAGS } from './constants.js';
import { cleanSkills, isDate, isEmail, isTime, isUrl } from './util.js';

export const F = (name, label, type = 'text', o = {}) => ({ name, label, type, required: false, choices: [], help: '', maxlen: 200, default: '', ...o });

/** Validate a form against a field spec. Returns [clean values, {field: error}]. */
export function parseForm(fields, form) {
  const values = {}, errors = {};
  for (const f of fields) {
    const { name, type } = f;
    if (type === 'checkbox') { values[name] = form.get(name) ? 1 : 0; continue; }
    const raw = form.get(name);
    let v = type === 'textarea' ? raw.replace(/\r\n/g, '\n').trim() : raw.split(/\s+/).filter(Boolean).join(' ');
    if (f.required && !v) errors[name] = 'This field is required.';
    else if (v.length > f.maxlen) errors[name] = `Keep this under ${f.maxlen} characters.`;
    else if (type === 'select' && !f.choices.includes(v)) errors[name] = 'Choose one of the options.';
    else if (type === 'number' && v && !(/^\d+$/.test(v) && Number(v) <= 100000)) errors[name] = 'Enter a whole number, 0 or more.';
    else if (type === 'date' && v && !isDate(v)) errors[name] = 'Enter a valid date.';
    else if (type === 'time' && v && !isTime(v)) errors[name] = 'Use 24-hour time like 18:30.';
    else if (type === 'url' && v && !isUrl(v)) errors[name] = 'Enter a full link starting with https://';
    else if (type === 'email' && v && !isEmail(v)) errors[name] = 'Enter a valid email address.';
    if (type === 'skills') v = cleanSkills(v);
    values[name] = type === 'number' && !(name in errors) ? Number(v || 0) : v;
  }
  return [values, errors];
}

export const PROJECT_FIELDS = [
      F('title', 'Title', 'text', { required: true, maxlen: 80 }),
      F('summary', 'One-line summary', 'text', { required: true, maxlen: 160 }),
      F('description', 'Full description', 'textarea', { maxlen: 4000, help: 'Blank line starts a new paragraph.' }),
      F('stage', 'Stage', 'select', { choices: STAGES, default: 'Idea' }),
      F('tag', 'Category', 'select', { choices: TAGS, default: 'Other' }),
      F('skills', 'Skills needed', 'skills', { maxlen: 300, help: "Comma separated, e.g. Python, React. Team matching compares these with applicants' skills." }),
      F('capacity', 'Open slots', 'number', { help: 'How many new members can still join. Team matching only fills projects with at least 1.' }),
      F('repo_url', 'Code repository link', 'url', { maxlen: 300 }),
      F('demo_url', 'Demo or live link', 'url', { maxlen: 300 }),
      F('featured', 'Show first on the homepage', 'checkbox'),
      F('is_public', 'Visible on the website', 'checkbox', { default: 1 }),
];

export const SETTINGS_FIELDS = [
  F('club_name', 'Club name', 'text', { required: true, maxlen: 60 }),
  F('tagline', 'Tagline', 'text', { maxlen: 120, help: 'Shown large on the homepage.' }),
  F('university', 'University or school', 'text', { maxlen: 80 }),
  F('term_label', 'Current term', 'text', { maxlen: 40, help: 'For example: Fall 2026. Leave empty to hide.' }),
  F('address', 'Address', 'text', { maxlen: 200, help: 'The street address, shown in the footer and on the About page.' }),
  F('location', 'Where you meet (building or room)', 'text', { maxlen: 120, help: "For example: Building 3, Room 301. Events without their own place use this, or the address if this is empty." }),
  F('map_url', 'Map link', 'url', { maxlen: 300, help: 'Optional. A link to your location in a map app, shown next to the address.' }),
  F('email', 'Contact email', 'email', { maxlen: 120, help: 'Shown in the footer. Also receives notifications if email sending is set up.' }),
  F('instagram_url', 'Instagram link', 'url', { maxlen: 300 }),
  F('github_url', 'GitHub link', 'url', { maxlen: 300 }),
  F('wechat_id', 'WeChat ID', 'text', { maxlen: 60 }),
  F('about_text', 'About the club', 'textarea', { maxlen: 3000, help: 'Shown on the About page. Blank line starts a new paragraph.' }),
  F('recruiting_open', 'Accepting new applications', 'checkbox'),
  F('auto_accept', 'Accept applications automatically', 'checkbox', { help: 'Off means officers review each application before it can be matched.' }),
];

