import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPreferences, coverage, match, skillMap } from '../src/matching.js';

const A = (id, skills = '', choices = [], at = `2026-01-01 10:${String(id).padStart(2, '0')}`) => ({ id, skills, choices, submitted_at: at });
const P = (id, skills, capacity = 1) => ({ id, skills, capacity });
const SKILLS = ['Python', 'React', 'Mobile', 'Hardware', 'Marketing', 'Figma', 'Data', 'Writing'];

/** Small seeded random generator so the "random" stability test is repeatable. */
function rng(seed) { let s = seed; return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296; }
const sample = (r, arr, n) => { const a = [...arr]; const out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(r() * a.length), 1)[0]); return out; };

describe('skills', () => {
  it('parses, trims and de-duplicates case-insensitively', () => {
    assert.deepEqual([...skillMap(' Python ,python,  API Design ,')], [['python', 'Python'], ['api design', 'API Design']]);
    assert.equal(skillMap('').size, 0);
    assert.equal(skillMap(null).size, 0);
  });
  it('coverage is the share of the project needs', () => {
    assert.equal(coverage(new Set(['a', 'b']), new Set(['a', 'b'])), 1);
    assert.equal(coverage(new Set(['a']), new Set(['a', 'b'])), 0.5);
    assert.equal(coverage(new Set(['a']), new Set()), 0);
  });
  it('extra skills never lower coverage (the old Jaccard score gave 1.0 vs 0.4)', () => {
    const need = new Set(['python', 'react']);
    assert.equal(coverage(new Set(['python', 'react']), need), coverage(new Set(['python', 'react', 'mobile', 'data', 'api']), need));
  });
});

describe('matching', () => {
  it('respects capacity', () => {
    const r = match([1, 2, 3, 4, 5].map((i) => A(i, 'Python')), [P(1, 'Python', 2)]);
    assert.equal(Object.keys(r.matches).length, 2);
    assert.equal(Object.keys(r.unmatched).length, 3);
  });
  it('a stronger fit displaces a weaker one when full', () => {
    const r = match([A(1, 'Python', [], '2026-01-01 09:00'), A(2, 'Python, React', [], '2026-01-02 09:00')], [P(1, 'Python, React')]);
    assert.deepEqual(r.matches, { 2: 1 });
    assert.ok(1 in r.unmatched);
  });
  it('a broader skill set is not penalised', () => {
    const r = match([A(1, 'Python, React', [], '2026-01-02 09:00'), A(2, 'Python, React, Mobile, Data / AI', [], '2026-01-01 09:00')], [P(1, 'Python, React')]);
    assert.deepEqual(r.matches, { 2: 1 });
  });
  it('exact ties go to the earlier application', () => {
    assert.deepEqual(match([A(2, 'Python', [], '2026-01-02 09:00'), A(1, 'Python', [], '2026-01-01 09:00')], [P(1, 'Python')]).matches, { 1: 1 });
  });
  it('a beginner with no skills is placed in the project they chose', () => {
    assert.deepEqual(match([A(1, '', [1])], [P(1, 'Hardware, Python')]).matches, { 1: 1 });
  });
  it('the choice bonus breaks near-ties but skills still dominate', () => {
    assert.deepEqual(match([A(1, 'Python', [], '2026-01-01 09:00'), A(2, 'Python', [1], '2026-01-02 09:00')], [P(1, 'Python, React')]).matches, { 2: 1 });
    assert.deepEqual(match([A(1, 'Python, React', [], '2026-01-02 09:00'), A(2, 'Python', [1], '2026-01-01 09:00')], [P(1, 'Python, React')]).matches, { 1: 1 });
  });
  it('applicants get their first choice when it is available', () => {
    assert.deepEqual(match([A(1, 'Python', [2, 1])], [P(1, 'Python'), P(2, 'Python')]).matches, { 1: 2 });
  });
  it('no overlap and no choice means unmatched, with a reason', () => {
    const r = match([A(1, 'Writing')], [P(1, 'Hardware')]);
    assert.deepEqual(r.matches, {});
    assert.match(r.unmatched[1], /No open project/);
  });
  it('full projects are ignored', () => assert.deepEqual(match([A(1, 'Python')], [P(1, 'Python', 0)]).matches, {}));
  it('explains covered and missing skills', () => {
    const d = match([A(1, 'python')], [P(1, 'Python, React')]).detail['1:1'];
    assert.deepEqual([d.covered, d.missing], [['Python'], ['React']]);
  });
  it('is deterministic regardless of input order', () => {
    const r = rng(7);
    const apps = Array.from({ length: 11 }, (_, i) => A(i + 1, sample(r, SKILLS, 3).join(', ')));
    const projs = Array.from({ length: 4 }, (_, j) => P(j + 1, sample(r, SKILLS, 2).join(', '), 2));
    assert.deepEqual(match(apps, projs).matches, match([...apps].reverse(), projs).matches);
  });
});

describe('stability: no applicant and project both prefer each other over what they got', () => {
  function blockingPairs(apps, projs, result) {
    const { prefs, rankKey } = buildPreferences(apps, projs);
    const cap = Object.fromEntries(projs.map((p) => [p.id, p.capacity]));
    const members = Object.fromEntries(projs.map((p) => [p.id, Object.entries(result.matches).filter(([, pid]) => pid === p.id).map(([a]) => +a)]));
    const better = (k1, k2) => k1[0] < k2[0] || (k1[0] === k2[0] && k1[1] < k2[1]);
    const problems = [];
    for (const a of apps) {
      const got = result.matches[a.id];
      const preferred = got === undefined ? prefs[a.id] : prefs[a.id].slice(0, prefs[a.id].indexOf(got));
      for (const p of preferred) {
        if (members[p].length < cap[p] || members[p].some((m) => better(rankKey[`${a.id}:${p}`], rankKey[`${m}:${p}`]))) problems.push([a.id, p]);
      }
    }
    return problems;
  }

  it('holds on 300 random instances and every placement is valid', () => {
    const r = rng(2026);
    for (let trial = 0; trial < 300; trial++) {
      const projs = Array.from({ length: 1 + Math.floor(r() * 5) }, (_, j) => P(j + 1, sample(r, SKILLS, 1 + Math.floor(r() * 3)).join(', '), Math.floor(r() * 4)));
      const apps = Array.from({ length: 1 + Math.floor(r() * 15) }, (_, i) =>
        A(i + 1, sample(r, SKILLS, Math.floor(r() * 5)).join(', '), sample(r, projs.map((p) => p.id), Math.floor(r() * Math.min(3, projs.length) + 1) - 1)));
      const result = match(apps, projs);
      for (const p of projs) assert.ok(Object.values(result.matches).filter((v) => v === p.id).length <= p.capacity, 'capacity');
      const { prefs } = buildPreferences(apps, projs);
      for (const [a, p] of Object.entries(result.matches)) assert.ok(prefs[a].includes(p), 'only eligible placements');
      assert.deepEqual(blockingPairs(apps, projs, result), [], `unstable in trial ${trial}`);
      assert.deepEqual([...Object.keys(result.matches), ...Object.keys(result.unmatched)].map(Number).sort((x, y) => x - y), apps.map((a) => a.id).sort((x, y) => x - y));
    }
  });
});
