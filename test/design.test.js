import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { TAGS } from '../src/constants.js';
import { tagSlug } from '../src/util.js';
import { startApp } from './helpers.js';

const PUBLIC = path.join(import.meta.dirname, '..', 'public');
let t;

describe('the design', () => {
  beforeEach(async () => { t = await startApp({ seed: true }); });
  afterEach(() => t.close());

  describe('homepage hero', () => {
    it('has the render canvas and one legend link per project, each in its category colour', async () => {
      const html = (await t.client.get('/')).text;
      assert.match(html, /data-render/);
      assert.match(html, /<canvas class="stage-canvas" aria-hidden="true">/);          // decorative: the legend links carry the meaning
      const links = [...html.matchAll(/class="legend-link tag-(\w+)" href="(\/projects\/[a-z-]+)" data-sphere/g)];
      assert.deepEqual(links.map((m) => m[1]), ['graphics', 'hardware', 'aiml']);
      assert.deepEqual(links.map((m) => m[2]), ['/projects/raytracer-in-c', '/projects/medicine-helper-robot', '/projects/tireguard']);
    });
    it('loads the ray tracer only on the homepage, and the theme script early with no defer', async () => {
      const home = (await t.client.get('/')).text, projects = (await t.client.get('/projects')).text;
      assert.match(home, /js\/render\.js" defer/);
      assert.doesNotMatch(projects, /render\.js/);
      const head = home.slice(0, home.indexOf('</head>'));
      assert.match(head, /<script src="\/static\/js\/theme\.js"><\/script>/);          // sync, so the theme is right before first paint
    });
    it('names the next event and counts down to it', async () => {
      const html = (await t.client.get('/')).text;
      assert.match(html, /class="stage-next"/);
      assert.match(html, /data-countdown="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00"/);
    });
  });

  describe('theme', () => {
    it('has a toggle button on every public page', async () => {
      for (const url of ['/', '/projects', '/events', '/about', '/join']) {
        assert.match((await t.client.get(url)).text, /<button class="theme-toggle" type="button" data-theme-toggle aria-label="Switch to the dark theme">/, url);
      }
    });
    it('defines a dark palette, and follows the system until the visitor chooses', () => {
      const css = fs.readFileSync(path.join(PUBLIC, 'css/style.css'), 'utf8');
      assert.match(css, /:root\[data-theme="dark"\]/);
      assert.match(css, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)/);
    });
  });

  describe('projects', () => {
    it('shows each project as a row in its colour, with the data the skill picker needs', async () => {
      const html = (await t.client.get('/projects')).text;
      const rows = html.split('<article class="prow').slice(1);
      assert.equal(rows.length, 3);
      assert.match(rows[0], /^ tag-graphics" data-project data-id="\d+"/);
      assert.match(rows[0], /data-skills="C \/ C\+\+, 3D \/ CAD"/);
      assert.match(rows[1], /tag-hardware/);
      assert.match(rows[2], /tag-aiml/);
      for (const r of rows) assert.match(r, /data-apply href="\/join\?project=\d+"/);
    });
    it('offers the skill picker (visible only with JavaScript) with a chip for every skill on the form', async () => {
      const html = (await t.client.get('/projects')).text;
      assert.match(html, /class="wrap finder js-only" data-finder/);
      const { SKILL_OPTIONS } = await import('../src/constants.js');
      for (const s of SKILL_OPTIONS) assert.ok(html.includes(`data-skill="${s}"`), s);
    });
    it('a project page carries the category colour in its header band', async () => {
      assert.match((await t.client.get('/projects/tireguard')).text, /<section class="phead tag-aiml">/);
    });
    it('every category has a colour in the stylesheet and a way to draw it', async () => {
      const css = fs.readFileSync(path.join(PUBLIC, 'css/style.css'), 'utf8');
      for (const tag of TAGS) {
        assert.match(css, new RegExp(`\\.tag-${tagSlug(tag)} \\{ --hue: #[0-9A-Fa-f]{6}; \\}`), `no colour for ${tag}`);
        t.db.run('INSERT INTO projects (slug, title, summary, tag, capacity) VALUES (?,?,?,?,1)', `t-${tagSlug(tag)}`, `Test ${tag}`, 's', tag);
      }
      const html = (await t.client.get('/projects')).text;
      for (const tag of TAGS) assert.match(html, new RegExp(`prow tag-${tagSlug(tag)}"`), tag);
      assert.equal((html.match(/<svg class="glyph"/g) || []).length, 3 + TAGS.length);       // every row has a drawing
    });
    it('tagSlug makes safe class names', () => {
      assert.equal(tagSlug('AI/ML'), 'aiml');
      assert.equal(tagSlug('Graphics'), 'graphics');
      assert.equal(tagSlug('<script>'), 'script');
      assert.equal(tagSlug(''), 'other');
    });
  });

  describe('the application form the skill picker links to', () => {
    it('opens with those skills ticked and that project chosen', async () => {
      const html = (await t.client.get('/join?project=2&skills=Python,Hardware')).text;
      assert.match(html, /<input type="checkbox" name="skills" value="Python" checked>/);
      assert.match(html, /<input type="checkbox" name="skills" value="Hardware" checked>/);
      assert.doesNotMatch(html, /name="skills" value="React" checked/);
      assert.match(html, /<option value="2" selected>/);
    });
    it('ignores skills that are not on the form', async () => {
      const html = (await t.client.get('/join?skills=Python,%3Cscript%3E,Underwater%20Welding')).text;
      assert.match(html, /value="Python" checked/);
      assert.doesNotMatch(html, /<script>|Underwater/);
    });
  });

  describe('events', () => {
    it('lists leave out the shared place, and the event page says where it happens', async () => {
      const row = (await t.client.get('/events')).text.split('class="event-row"')[1].split('</article>')[0];
      assert.doesNotMatch(row, /Puzhu/);                                                  // the same address on every row is noise
      assert.match((await t.client.get('/events/build-night')).text, /<p class="lede">[\s\S]*Puzhu Road/);
    });
    it('an event with its own place shows it in the list', async () => {
      t.db.run("UPDATE events SET location = 'Riverside Hall' WHERE slug = 'build-night'");
      assert.match((await t.client.get('/events')).text, /Riverside Hall/);
    });
  });

  describe('assets', () => {
    it('serves the fallback picture as a small JPEG', async () => {
      const r = await t.client.get('/static/img/render-poster.jpg');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual([...r.raw.subarray(0, 2)], [0xff, 0xd8]);
      assert.ok(r.raw.length < 200 * 1024, `poster is ${r.raw.length} bytes`);
    });
    it('the old font is gone and the new one has its licence', () => {
      assert.ok(!fs.existsSync(path.join(PUBLIC, 'fonts/space-grotesk-latin-wght-normal.woff2')));
      assert.ok(fs.existsSync(path.join(PUBLIC, 'fonts/OFL-BricolageGrotesque.txt')));
    });
    it('every browser script is valid JavaScript', () => {
      for (const f of fs.readdirSync(path.join(PUBLIC, 'js'))) {
        assert.doesNotThrow(() => new vm.Script(fs.readFileSync(path.join(PUBLIC, 'js', f), 'utf8'), { filename: f }), f);
      }
    });
    it('pages still use no inline scripts or styles (required by the CSP), including the new ones', async () => {
      for (const url of ['/', '/projects', '/projects/tireguard', '/events', '/events/build-night', '/join', '/about', '/news', '/status', '/contact']) {
        const html = (await t.client.get(url)).text;
        assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/, url);
        assert.doesNotMatch(html, /\sstyle="/, url);
      }
    });
  });
});

/**
 * Runs the real public/js/render.js against a stand-in browser and looks at the picture it draws.
 * This exists because an earlier version drew the scene upside down (floor at the top, sky at the bottom).
 */
describe('the ray tracer', () => {
  async function drawFrames(source) {
    const frames = [];
    let stop = false;
    const classList = { toggle() {}, add() {}, remove() {} };
    const links = ['#FFB000', '#35C9E8', '#FF6B81'].map((hue, i) => ({ hue, href: `/projects/p${i}`, classList, addEventListener() {} }));
    const canvas = {
      width: 0, height: 0, classList, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 500 }),
      getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), w, h }), putImageData: (img) => frames.push({ w: img.w, h: img.h, data: Uint8ClampedArray.from(img.data) }) }),
    };
    const stage = { classList, addEventListener() {}, querySelector: () => canvas, querySelectorAll: () => links };
    const matchMedia = () => ({ matches: false });
    vm.runInNewContext(source, {
      document: { querySelector: () => stage, addEventListener() {}, hidden: false }, window: { matchMedia, location: {} }, matchMedia,
      getComputedStyle: (a) => ({ getPropertyValue: () => a.hue }), performance,
      requestAnimationFrame: (cb) => { if (!stop) setTimeout(() => cb(performance.now()), 0); },
      setTimeout, clearTimeout, Math, Float64Array, Int8Array, Uint8Array, Uint8ClampedArray, isFinite, parseInt,
    });
    await new Promise((r) => setTimeout(r, 1800));
    stop = true;
    return frames;
  }
  /** Average, over rows, of how much brightness varies along the row (left third of the picture). Smooth sky ~ 0, a checkered floor is high. */
  function busyness(frame, fromRow, toRow) {
    let total = 0;
    const x1 = Math.floor(frame.w * 0.33);
    for (let y = fromRow; y < toRow; y++) {
      const lum = [];
      for (let x = 0; x < x1; x++) { const k = (y * frame.w + x) * 4; lum.push(0.3 * frame.data[k] + 0.6 * frame.data[k + 1] + 0.1 * frame.data[k + 2]); }
      const mean = lum.reduce((a, b) => a + b, 0) / lum.length;
      total += Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length);
    }
    return total / (toRow - fromRow);
  }
  const source = fs.readFileSync(path.join(PUBLIC, 'js/render.js'), 'utf8');

  it('draws the sky at the top and the checkered floor at the bottom', async () => {
    const frames = await drawFrames(source);
    assert.ok(frames.length >= 5, `only ${frames.length} frames drawn`);
    const f = frames.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    const sky = busyness(f, 0, Math.floor(f.h * 0.15)), floor = busyness(f, Math.floor(f.h * 0.7), f.h);
    assert.ok(floor > sky * 2 + 1, `floor ${floor.toFixed(1)} should be much busier than sky ${sky.toFixed(1)} (is the picture upside down?)`);
  });
  it('would catch an upside-down camera', async () => {
    const flipped = source.replace('ux = fy * rz - fz * ry; uy = fz * rx - fx * rz; uz = fx * ry - fy * rx;', 'ux = ry * fz - rz * fy; uy = rz * fx - rx * fz; uz = rx * fy - ry * fx;');
    assert.notEqual(flipped, source, 'the camera line was not found, so this test needs updating');
    const frames = await drawFrames(flipped);
    const f = frames.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    const sky = busyness(f, 0, Math.floor(f.h * 0.15)), floor = busyness(f, Math.floor(f.h * 0.7), f.h);
    assert.ok(!(floor > sky * 2 + 1), 'the flipped picture should fail the orientation check');
  });
  it('progressively sharpens: early frames are small, later ones larger', async () => {
    const frames = await drawFrames(source);
    assert.ok(frames[0].w < frames[frames.length - 1].w / 3, `first ${frames[0].w}px, last ${frames[frames.length - 1].w}px`);
    assert.ok(frames.every((f) => f.data.length === f.w * f.h * 4));
  });
  it('draws all three sphere colours', async () => {
    const frames = await drawFrames(source);
    const f = frames.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
    let gold = 0, cyan = 0, rose = 0;
    for (let k = 0; k < f.data.length; k += 4) {
      const [r, g, b] = [f.data[k], f.data[k + 1], f.data[k + 2]];
      if (r > 180 && g > 110 && g < 200 && b < 70) gold++;
      if (b > 190 && g > 150 && r < 120) cyan++;
      if (r > 200 && g < 140 && b > 90 && b < 170) rose++;
    }
    assert.ok(gold > 40 && cyan > 40 && rose > 40, `gold ${gold}, cyan ${cyan}, rose ${rose} pixels`);
  });
});
