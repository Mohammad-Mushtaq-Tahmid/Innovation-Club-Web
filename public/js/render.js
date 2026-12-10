/* The homepage hero is a small ray tracer, because that is one of the things this club builds.
 *
 * For every pixel it fires a ray into a scene (three spheres on a mirror floor), finds the nearest
 * thing the ray hits, and works out the colour from light, shadow, reflection and a glowing rim.
 * The picture starts as a few chunky pixels and sharpens in steps, the way a real tracer's output does.
 * The light sits where your cursor is. Each sphere is one project, in its category's colour; click one to open it.
 *
 * Plain JavaScript, no libraries. Honours prefers-reduced-motion and pauses when off screen.
 * Without JavaScript the page shows a pre-rendered picture (img/render-poster.jpg) instead.
 */
(function () {
  'use strict';
  var stage = document.querySelector('[data-render]');
  var canvas = stage && stage.querySelector('canvas');
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var links = Array.prototype.slice.call(stage.querySelectorAll('[data-sphere]')).slice(0, 3);
  if (!links.length) return;

  // ---- the scene -------------------------------------------------------------------------------
  var LAYOUT = [{ x: -1.75, z: 0.7, r: 1.0 }, { x: 0.35, z: -0.4, r: 0.85 }, { x: 2.1, z: 0.9, r: 0.95 }];
  var N = links.length;
  var SX = new Float64Array(N), SY = new Float64Array(N), SZ = new Float64Array(N), SR = new Float64Array(N), SR2 = new Float64Array(N), IR = new Float64Array(N);
  var SC = []; // linear colour of each sphere
  function parseColour(text) {
    var m = /#?([0-9a-f]{6})/i.exec(text || '');
    var n = parseInt(m ? m[1] : 'FFB000', 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  links.forEach(function (a, i) {
    var c = parseColour(getComputedStyle(a).getPropertyValue('--hue'));
    SC.push([c[0] * c[0], c[1] * c[1], c[2] * c[2]]);               // sRGB -> roughly linear
    SR[i] = LAYOUT[i].r; SR2[i] = SR[i] * SR[i]; IR[i] = 1 / SR[i];
  });
  function placeSpheres(time) {
    for (var i = 0; i < N; i++) { SX[i] = LAYOUT[i].x; SZ[i] = LAYOUT[i].z; SY[i] = SR[i] + 0.03 + Math.sin(time * 1.3 + i * 2.1) * 0.05; }
  }

  var EX = 0, EY = 2.6, EZ = -12.6;                                  // the eye
  var TAN = Math.tan(19 * Math.PI / 180);                            // half the vertical field of view
  var fx, fy, fz, rx, ry, rz, ux, uy, uz, aspectNow = 1.78;          // camera basis
  function camera(aspect) {
    aspectNow = aspect;
    var dist = 12.6 - Math.max(0, Math.min(1, (1.55 - aspect) / 0.5)) * 3.4;   // narrow screens: move in closer so the spheres stay big
    EZ = -dist;
    var halfW = TAN * dist * aspect;                                  // half the visible width at the scene's distance
    var frac = Math.max(0, Math.min(0.24, (aspect - 1.1) * 0.46));    // wide screens: the scene sits right of the text
    var tx = 0.2 - 2 * frac * halfW, ty = 0.55, tz = 0;
    fx = tx - EX; fy = ty - EY; fz = tz - EZ;
    var l = Math.sqrt(fx * fx + fy * fy + fz * fz); fx /= l; fy /= l; fz /= l;
    rx = fz; ry = 0; rz = -fx;                                       // right = forward x up(0,1,0)
    l = Math.sqrt(rx * rx + rz * rz); rx /= l; rz /= l;
    ux = fy * rz - fz * ry; uy = fz * rx - fx * rz; uz = fx * ry - fy * rx;                // up = forward x right (this scene is left-handed)
  }
  /** The ray through a point of the canvas, given as 0..1 across and down. Returns it in dirX/dirY/dirZ. */
  var dirX, dirY, dirZ;
  function rayThrough(px, py) {
    var u = (2 * px - 1) * TAN * aspectNow, v = (1 - 2 * py) * TAN;
    dirX = fx + rx * u + ux * v; dirY = fy + ry * u + uy * v; dirZ = fz + rz * u + uz * v;
    var l = Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ); dirX /= l; dirY /= l; dirZ /= l;
  }

  // ---- the light: it follows the cursor -----------------------------------------------------------
  var LX = 0.4, LY = 4.1, LZ = -3.0;                                 // current position
  var tgtX = LX, tgtY = LY, tgtZ = LZ;                                // where it is heading
  var hot = -1;                                                       // sphere under the cursor or legend link
  var driftUntil = 0, started = 0;

  function aimLightAtCursor(px, py) {
    rayThrough(px, py);
    var d = 10.4, y = EY + dirY * d;
    var k = y < 0.9 ? (0.9 - EY) / (dirY * d) : 1;                    // keep the light above the floor
    if (!isFinite(k) || k <= 0) k = 1;
    tgtX = EX + dirX * d * k; tgtY = EY + dirY * d * k; tgtZ = EZ + dirZ * d * k;
  }

  // ---- tracing ---------------------------------------------------------------------------------------
  var cr = 0, cg = 0, cb = 0, tHit = 0, hitId = 0;      // hitId: which sphere, which floor square colour, or sky
  function nearestSphere(ox, oy, oz, dx, dy, dz) {
    var best = -1, tb = 1e9;
    for (var s = 0; s < N; s++) {
      var ocx = ox - SX[s], ocy = oy - SY[s], ocz = oz - SZ[s];
      var b = ocx * dx + ocy * dy + ocz * dz, disc = b * b - (ocx * ocx + ocy * ocy + ocz * ocz - SR2[s]);
      if (disc > 0) { var q = Math.sqrt(disc), t = -b - q; if (t < 1e-3) t = -b + q; if (t > 1e-3 && t < tb) { tb = t; best = s; } }
    }
    tHit = tb; return best;
  }
  function blocked(ox, oy, oz, dx, dy, dz, dist) {
    for (var s = 0; s < N; s++) {
      var ocx = ox - SX[s], ocy = oy - SY[s], ocz = oz - SZ[s];
      var b = ocx * dx + ocy * dy + ocz * dz, disc = b * b - (ocx * ocx + ocy * ocy + ocz * ocz - SR2[s]);
      if (disc > 0) { var t = -b - Math.sqrt(disc); if (t > 1e-3 && t < dist) return true; }
    }
    return false;
  }
  var GLX = 0, GLY = 0, GLZ = 1;                                      // direction from the eye to the light (for its glow)

  function trace(ox, oy, oz, dx, dy, dz, depth) {
    var s = nearestSphere(ox, oy, oz, dx, dy, dz), ts = tHit;
    var tf = dy < -1e-4 ? -oy / dy : 1e9;
    var r, g, b, id;
    if (s >= 0 && ts < tf) {
      id = s;
      var px = ox + dx * ts, py = oy + dy * ts, pz = oz + dz * ts;
      var nx = (px - SX[s]) * IR[s], ny = (py - SY[s]) * IR[s], nz = (pz - SZ[s]) * IR[s];
      var lx = LX - px, ly = LY - py, lz = LZ - pz, ld = Math.sqrt(lx * lx + ly * ly + lz * lz); lx /= ld; ly /= ld; lz /= ld;
      var ndl = nx * lx + ny * ly + nz * lz;
      var lit = ndl > 0 && !blocked(px + nx * 2e-3, py + ny * 2e-3, pz + nz * 2e-3, lx, ly, lz, ld);
      var vn = -(dx * nx + dy * ny + dz * nz); if (vn < 0) vn = 0;
      var rim = Math.pow(1 - vn, 3), spec = 0;
      if (lit) { var qx = 2 * ndl * nx - lx, qy = 2 * ndl * ny - ly, qz = 2 * ndl * nz - lz, rv = -(qx * dx + qy * dy + qz * dz); if (rv > 0) spec = Math.pow(rv, 70); }
      var c = SC[s], glow = hot === s ? 0.3 : 0, light = (lit ? ndl : 0) * 1.0 + 0.1 + 0.05 * (ny + 1) + rim * 0.45 + glow;
      r = c[0] * light + spec * 0.95; g = c[1] * light + spec * 0.9; b = c[2] * light + spec * 0.8;
      if (depth === 0) {
        var kk = 0.1 + rim * 0.35, dn = dx * nx + dy * ny + dz * nz;
        trace(px + nx * 2e-3, py + ny * 2e-3, pz + nz * 2e-3, dx - 2 * dn * nx, dy - 2 * dn * ny, dz - 2 * dn * nz, 1);
        r = r * (1 - kk) + cr * kk; g = g * (1 - kk) + cg * kk; b = b * (1 - kk) + cb * kk;
      }
    } else if (tf < 80) {                                              // the floor
      var fxp = ox + dx * tf, fzp = oz + dz * tf;
      var checker = (Math.floor(fxp * 0.7) + Math.floor(fzp * 0.7)) & 1;
      id = N + checker;
      var br = checker ? 0.05 : 0.016, bg = checker ? 0.085 : 0.03, bb = checker ? 0.2 : 0.085;
      var flx = LX - fxp, fly = LY, flz = LZ - fzp, fld = Math.sqrt(flx * flx + fly * fly + flz * flz);
      var pool = (fly / fld) * 34 / (fld * fld + 9);
      var fl = blocked(fxp, 0.002, fzp, flx / fld, fly / fld, flz / fld, fld) ? 0.15 : 1;
      r = br * (0.35 + pool * fl * 3.1); g = bg * (0.35 + pool * fl * 2.6); b = bb * (0.35 + pool * fl * 1.9);
      if (depth === 0) {
        var cosT = -dy, kf = 0.2 + 0.6 * Math.pow(1 - cosT, 3);
        trace(fxp, 0.002, fzp, dx, -dy, dz, 1);
        r = r * (1 - kf) + cr * kf; g = g * (1 - kf) + cg * kf; b = b * (1 - kf) + cb * kf;
      }
      var fog = 1 - Math.exp(-tf * 0.028);                             // distance fades into the sky
      r = r * (1 - fog) + 0.05 * fog; g = g * (1 - fog) + 0.08 * fog; b = b * (1 - fog) + 0.19 * fog;
    } else {                                                           // sky
      id = N + 2;
      var t = Math.max(0, Math.min(1, dy * 1.6 + 0.1));
      r = 0.05 * (1 - t) + 0.012 * t; g = 0.08 * (1 - t) + 0.02 * t; b = 0.19 * (1 - t) + 0.06 * t;
    }
    if (depth === 0) {                                                 // the light itself glows
      var gd = dx * GLX + dy * GLY + dz * GLZ;
      if (gd > 0) { var gl = Math.pow(gd, 2600) * 1.6 + Math.pow(gd, 150) * 0.06; r += gl; g += gl * 0.72; b += gl * 0.25; }
    }
    if (depth === 0) hitId = id;
    cr = r; cg = g; cb = b;
  }

  // ---- drawing -----------------------------------------------------------------------------------------
  var image = null, imageW = 0, imageH = 0, ids = null;
  function pixel(data, k, px, py) {
    rayThrough(px, py);
    trace(EX, EY, EZ, dirX, dirY, dirZ, 0);
    data[k] = Math.min(255, Math.sqrt(cr) * 255); data[k + 1] = Math.min(255, Math.sqrt(cg) * 255); data[k + 2] = Math.min(255, Math.sqrt(cb) * 255); data[k + 3] = 255;
  }
  /** Trace the whole picture. With smooth=true, pixels on an edge (a sphere's outline, a floor square's border) are traced 9 times and averaged. */
  function render(w, h, smooth) {
    if (!image || imageW !== w || imageH !== h) { canvas.width = w; canvas.height = h; image = ctx.createImageData(w, h); imageW = w; imageH = h; ids = new Int8Array(w * h); }
    camera(w / h);
    var gl = Math.sqrt((LX - EX) * (LX - EX) + (LY - EY) * (LY - EY) + (LZ - EZ) * (LZ - EZ));
    GLX = (LX - EX) / gl; GLY = (LY - EY) / gl; GLZ = (LZ - EZ) / gl;
    var data = image.data, i, j, k = 0;
    for (j = 0; j < h; j++) {
      for (i = 0; i < w; i++) { pixel(data, k, (i + 0.5) / w, (j + 0.5) / h); ids[j * w + i] = hitId; k += 4; }
    }
    if (smooth) {
      var edge = new Uint8Array(w * h);
      for (j = 0; j < h - 1; j++) for (i = 0; i < w - 1; i++) {
        var q = j * w + i;
        if (ids[q] !== ids[q + 1]) { edge[q] = 1; edge[q + 1] = 1; }
        if (ids[q] !== ids[q + w]) { edge[q] = 1; edge[q + w] = 1; }
      }
      var tmp = new Uint8ClampedArray(4);
      for (j = 0; j < h; j++) for (i = 0; i < w; i++) {
        if (!edge[j * w + i]) continue;
        var sr = 0, sg = 0, sb = 0;
        for (var sy = 0; sy < 3; sy++) for (var sx = 0; sx < 3; sx++) {
          rayThrough((i + (sx + 0.5) / 3) / w, (j + (sy + 0.5) / 3) / h);
          trace(EX, EY, EZ, dirX, dirY, dirZ, 0);
          sr += cr; sg += cg; sb += cb;                                // average in linear light, then convert
        }
        var o = (j * w + i) * 4;
        data[o] = Math.min(255, Math.sqrt(sr / 9) * 255); data[o + 1] = Math.min(255, Math.sqrt(sg / 9) * 255); data[o + 2] = Math.min(255, Math.sqrt(sb / 9) * 255);
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  /** Which sphere is under this point (0..1 across and down)? -1 if none. */
  function pick(px, py) {
    camera(aspectNow);
    rayThrough(px, py);
    var s = nearestSphere(EX, EY, EZ, dirX, dirY, dirZ), tf = dirY < -1e-4 ? -EY / dirY : 1e9;
    return s >= 0 && tHit < tf ? s : -1;
  }

  // ---- the loop ------------------------------------------------------------------------------------------
  var STEPS = [0.06, 0.12, 0.25, 0.5, 1];                              // the picture sharpens in these steps
  var step = reduce ? STEPS.length - 1 : 0, finalW = 360, maxW = 900, running = false, dirty = true, visible = true, slow = 0;
  var settled = false, settleTimer = 0, cost = 8;                      // once everything is still, it renders one sharper picture

  function size() {
    var box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    finalW = Math.max(150, Math.min(420, Math.round(box.width / 3.2)));
    maxW = Math.min(960, Math.round(box.width / 1.4));
    return box.width / box.height;
  }

  function frame(now) {
    running = false;
    if (!visible || document.hidden) return;
    var aspect = size();
    if (!aspect) return;
    var t = (now || performance.now()) / 1000;
    if (!started) started = t;

    // the light eases toward its target; before anyone touches the mouse it drifts slowly
    var drifting = !reduce && t < driftUntil;
    if (drifting) { var a = (t - started) * 0.55; tgtX = 0.4 + Math.sin(a) * 3.2; tgtY = 4.1 + Math.sin(a * 0.7) * 0.6; tgtZ = -3.0 + Math.cos(a) * 1.2; }
    var ease = reduce ? 1 : 0.16, moving = Math.abs(tgtX - LX) + Math.abs(tgtY - LY) + Math.abs(tgtZ - LZ) > 0.01;
    LX += (tgtX - LX) * ease; LY += (tgtY - LY) * ease; LZ += (tgtZ - LZ) * ease;
    placeSpheres(reduce ? 0 : t);

    // interactive frames stay cheap; the settled frame spends what the machine can afford (about 110ms)
    var w = settled ? Math.min(maxW, Math.round(finalW * Math.sqrt(Math.max(1, Math.min(6, 110 / cost)))))
                    : Math.max(8, Math.round(finalW * STEPS[step]));
    var h = Math.max(5, Math.round(w / aspect));
    canvas.classList.toggle('is-chunky', !settled && step < STEPS.length - 1);
    var t0 = performance.now();
    render(w, h, settled);
    var spent = performance.now() - t0;
    if (!settled && step === STEPS.length - 1) {
      cost = cost * 0.6 + spent * 0.4;
      if (spent > 26 && ++slow > 2 && finalW > 150) { finalW = Math.max(150, Math.round(finalW * 0.8)); slow = 0; }
    }

    if (settled) return;                                               // the sharp picture stays until something changes
    if (step < STEPS.length - 1) { step++; schedule(80); return; }     // keep sharpening
    if (drifting || moving || dirty) { dirty = false; schedule(0); return; }
    clearTimeout(settleTimer);                                         // everything is still: render the sharp one
    settleTimer = setTimeout(function () { settled = true; schedule(0); }, reduce ? 0 : 260);
  }
  function schedule(delay) {
    if (running) return;
    running = true;
    if (delay) setTimeout(function () { requestAnimationFrame(frame); }, delay); else requestAnimationFrame(frame);
  }
  function kick() { settled = false; clearTimeout(settleTimer); dirty = true; schedule(0); }

  // ---- input -------------------------------------------------------------------------------------------------
  function relative(e) {
    var box = canvas.getBoundingClientRect();
    return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
  }
  stage.addEventListener('pointermove', function (e) {
    var p = relative(e);
    if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return;
    driftUntil = 0;
    camera(aspectNow);
    aimLightAtCursor(p.x, p.y);
    var s = pick(p.x, p.y);
    if (s !== hot) { hot = s; paintLegend(); }
    stage.classList.toggle('can-click', s >= 0);
    kick();
  });
  stage.addEventListener('pointerleave', function () { if (hot !== -1) { hot = -1; paintLegend(); stage.classList.remove('can-click'); kick(); } });
  stage.addEventListener('click', function (e) {
    if (e.target.closest('a, button')) return;
    var p = relative(e), s = pick(p.x, p.y);
    if (s >= 0) window.location.href = links[s].href;
  });
  function paintLegend() { links.forEach(function (a, i) { a.classList.toggle('is-hot', i === hot); }); }
  links.forEach(function (a, i) {                                      // the legend links also drive the scene, and work from the keyboard
    function on() { hot = i; driftUntil = 0; tgtX = SX[i] - 1.7; tgtY = 3.3; tgtZ = SZ[i] - 2.6; paintLegend(); kick(); }
    function off() { if (hot === i) { hot = -1; paintLegend(); kick(); } }
    a.addEventListener('mouseenter', on); a.addEventListener('focus', on); a.addEventListener('mouseleave', off); a.addEventListener('blur', off);
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) { visible = entries[0].isIntersecting; if (visible) kick(); }).observe(stage);
  }
  if ('ResizeObserver' in window) new ResizeObserver(function () { step = STEPS.length - 1; kick(); }).observe(canvas);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) kick(); });

  driftUntil = (performance.now() / 1000) + 7;                         // a few seconds of slow drift, then it rests until you move
  placeSpheres(0);
  schedule(0);
})();
