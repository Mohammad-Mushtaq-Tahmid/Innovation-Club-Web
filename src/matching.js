/*
 * Team matching for the Innovation Club (pure JavaScript, no database, no web framework).
 *
 * Goal: place accepted applicants into projects with open slots so that the result is STABLE:
 * no applicant and project would both rather be with each other than with what they were given
 * (Gale-Shapley deferred acceptance, with project capacities).
 *
 * Applicants rank projects by what they SAID they want: the projects they chose (1st, 2nd, 3rd),
 * then any other project whose needs overlap their skills, best overlap first. A project is
 * eligible if they chose it OR share at least one skill, so a motivated beginner with no matching
 * skills can still be placed in a project they asked for.
 *
 * Projects rank applicants by  score = coverage + interest bonus
 *   coverage = share of the project's needed skills the applicant has (|A & P| / |P|).
 *              Extra skills never lower it (the old Jaccard score punished exactly that).
 *   interest = +0.15 / +0.10 / +0.05 if the applicant ranked the project 1st / 2nd / 3rd.
 * Exact ties go to the EARLIER application. That rule is shown to users, not hidden.
 */
export const INTEREST_BONUS = { 1: 0.15, 2: 0.10, 3: 0.05 };

/** 'Python, react ,  API Design' -> Map('python' => 'Python', 'react' => 'react', 'api design' => 'API Design') */
export function skillMap(raw) {
  const out = new Map();
  for (const part of String(raw ?? '').split(',')) {
    const s = part.split(/\s+/).filter(Boolean).join(' ');
    if (s && !out.has(s.toLowerCase())) out.set(s.toLowerCase(), s);
  }
  return out;
}

/** Share of the project's needs that the applicant covers, in [0, 1]. Both arguments are Sets. */
export function coverage(applicantSkills, projectSkills) {
  if (!projectSkills.size) return 0;
  let n = 0;
  for (const k of projectSkills) if (applicantSkills.has(k)) n++;
  return n / projectSkills.size;
}

const cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);       // lower key = better for the project

export function buildPreferences(applicants, projects) {
  const open = projects.filter((p) => p.capacity > 0);
  const need = new Map(open.map((p) => [p.id, skillMap(p.skills)]));
  const order = new Map([...applicants]
    .sort((a, b) => String(a.submitted_at ?? '').localeCompare(String(b.submitted_at ?? '')) || a.id - b.id)
    .map((a, i) => [a.id, i]));
  const prefs = {}, rankKey = {}, detail = {};
  for (const a of applicants) {
    const has = skillMap(a.skills);
    const choices = a.choices ?? [];
    const eligible = [];
    for (const p of open) {
      const n = need.get(p.id);
      const cov = coverage(new Set(has.keys()), new Set(n.keys()));
      const idx = choices.indexOf(p.id);
      const rank = idx >= 0 ? idx + 1 : null;
      if (cov > 0 || rank) {
        eligible.push([p.id, cov, rank]);
        const score = cov + (INTEREST_BONUS[rank] ?? 0);
        rankKey[`${a.id}:${p.id}`] = [-Math.round(score * 1e6) / 1e6, order.get(a.id)];
        detail[`${a.id}:${p.id}`] = { coverage: cov, rank,
          covered: [...n].filter(([k]) => has.has(k)).map(([, v]) => v),
          missing: [...n].filter(([k]) => !has.has(k)).map(([, v]) => v) };
      }
    }
    eligible.sort((x, y) => ((x[2] ? 0 : 1) - (y[2] ? 0 : 1)) || ((x[2] ?? 0) - (y[2] ?? 0)) || (y[1] - x[1]) || (x[0] - y[0]));
    prefs[a.id] = eligible.map((e) => e[0]);
  }
  return { prefs, rankKey, detail };
}

/** applicants: [{id, skills, choices:[projectId], submitted_at}], projects: [{id, skills, capacity}] */
export function match(applicants, projects) {
  const { prefs, rankKey, detail } = buildPreferences(applicants, projects);
  const capacity = new Map(projects.map((p) => [p.id, p.capacity]));
  const held = new Map(projects.map((p) => [p.id, []]));        // [{key, a}] best first
  const matchOf = {}, nextI = {};
  for (const a of applicants) nextI[a.id] = 0;
  const free = applicants.filter((a) => prefs[a.id].length).map((a) => a.id);

  while (free.length) {
    const a = free.shift();
    if (nextI[a] >= prefs[a].length) continue;                  // asked everyone eligible
    const p = prefs[a][nextI[a]++];
    const key = rankKey[`${a}:${p}`], bucket = held.get(p);
    if (bucket.length < capacity.get(p)) {
      bucket.push({ key, a }); bucket.sort((x, y) => cmp(x.key, y.key)); matchOf[a] = p;
    } else if (cmp(key, bucket[bucket.length - 1].key) < 0) {   // strictly better than the worst held
      const { a: evicted } = bucket.pop();
      bucket.push({ key, a }); bucket.sort((x, y) => cmp(x.key, y.key));
      delete matchOf[evicted]; matchOf[a] = p; free.push(evicted);
    } else free.push(a);                                        // rejected: try the next choice
  }
  const unmatched = {};
  for (const a of applicants) {
    if (a.id in matchOf) continue;
    unmatched[a.id] = prefs[a.id].length
      ? 'Every project that fits is already full of stronger fits.'
      : 'No open project needs these skills and none was chosen.';
  }
  const kept = {};
  for (const [a, p] of Object.entries(matchOf)) kept[`${a}:${p}`] = detail[`${a}:${p}`];
  return { matches: matchOf, unmatched, detail: kept };
}
