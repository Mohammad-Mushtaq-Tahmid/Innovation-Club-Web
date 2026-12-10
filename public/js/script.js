/* Progressive enhancement only: every page works without this file. (Theme: theme.js. Homepage hero: render.js.) */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // Mobile menu
  var toggle = $('.nav-toggle'), nav = $('#site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    });
  }

  // Event countdown
  $$('[data-countdown]').forEach(function (el) {
    var target = new Date(el.getAttribute('data-countdown'));
    if (isNaN(target)) return;
    function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
    function render() {
      var ms = target - new Date();
      if (ms <= 0) { el.textContent = 'Happening now'; return; }
      var d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
      el.textContent = d > 0 ? 'in ' + plural(d, 'day') + ', ' + plural(h, 'hour')
                     : h > 0 ? 'in ' + plural(h, 'hour') + ', ' + plural(m, 'minute')
                     : 'in ' + plural(m, 'minute');
    }
    render();
    setInterval(render, 30000);
  });

  // Instant project filtering (the form still works as a normal GET without JavaScript)
  var form = $('[data-filter-form]');
  if (form) {
    var cards = $$('[data-project]'), empty = $('[data-empty]'), count = $('[data-result-count]');
    var q = $('#q', form), tag = $('#tag', form), stage = $('#stage', form), open = $('input[name="open"]', form);
    var apply = function () {
      var term = q.value.trim().toLowerCase(), n = 0;
      cards.forEach(function (c) {
        var ok = (!term || c.dataset.text.indexOf(term) > -1) && (!tag.value || c.dataset.tag === tag.value) &&
                 (!stage.value || c.dataset.stage === stage.value) && (!open.checked || c.dataset.open === '1');
        c.hidden = !ok;
        if (ok) n++;
      });
      if (empty) empty.hidden = n > 0;
      if (count) count.textContent = n + (n === 1 ? ' project' : ' projects');
    };
    form.addEventListener('input', apply);
    form.addEventListener('change', apply);
    form.addEventListener('submit', function (e) { e.preventDefault(); apply(); });
    apply();
  }

  // "What can you do?": pick skills, projects re-order by how much of what they need you already have,
  // and each Apply link carries your skills to the application form. Same measure the club's matcher uses.
  var finder = $('[data-finder]');
  if (finder) {
    var rows = $$('[data-project]'), picked = {}, summary = $('[data-finder-summary]', finder);
    var applyLinks = rows.map(function (r) { var a = $('[data-apply]', r); return a ? { a: a, base: a.getAttribute('href') } : null; });
    var needs = rows.map(function (r) { return (r.getAttribute('data-skills') || '').split(',').map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean); });
    var update = function () {
      var names = Object.keys(picked).map(function (k) { return picked[k]; });
      var scored = rows.map(function (row, i) {
        var have = needs[i].filter(function (s) { return picked[s]; }).length;
        return { row: row, i: i, have: have, total: needs[i].length, share: needs[i].length ? have / needs[i].length : 0 };
      });
      scored.slice().sort(function (a, b) { return (names.length ? b.share - a.share : 0) || a.i - b.i; }).forEach(function (s, pos) {
        s.row.style.order = pos;
        var fit = $('[data-fit]', s.row);
        if (fit) {
          fit.hidden = !names.length || !s.total;
          fit.textContent = 'You have ' + s.have + ' of ' + s.total + ' skills';
        }
        s.row.classList.toggle('is-dim', names.length > 0 && s.have === 0);
        var link = applyLinks[s.i];
        if (link) link.a.setAttribute('href', link.base + (names.length ? (link.base.indexOf('?') > -1 ? '&' : '?') + 'skills=' + encodeURIComponent(names.join(',')) : ''));
      });
      if (!names.length) { summary.textContent = ''; return; }
      var best = scored.slice().sort(function (a, b) { return b.share - a.share || a.i - b.i; })[0];
      var title = $('h3', best.row).textContent.trim();
      summary.textContent = best.have ? 'Best fit: ' + title + '. You already have ' + best.have + ' of the ' + best.total + ' skills it needs.'
                                      : 'None of these projects asks for those skills yet. Beginners are welcome: pick a project you like and tell us on the form.';
    };
    $$('[data-skill]', finder).forEach(function (b) {
      b.addEventListener('click', function () {
        var key = b.getAttribute('data-skill').toLowerCase(), on = !picked[key];
        if (on) picked[key] = b.getAttribute('data-skill'); else delete picked[key];
        b.setAttribute('aria-pressed', String(on));
        update();
      });
    });
  }

  // Do not allow the same project twice in the three choices
  var choices = $$('[data-choice]');
  if (choices.length) {
    var sync = function () {
      var used = choices.map(function (s) { return s.value; }).filter(Boolean);
      choices.forEach(function (s) {
        $$('option', s).forEach(function (o) { o.disabled = !!o.value && used.indexOf(o.value) > -1 && s.value !== o.value; });
      });
    };
    choices.forEach(function (s) { s.addEventListener('change', sync); });
    sync();
  }

  // Confirm before destructive admin actions
  $$('form[data-confirm]').forEach(function (f) {
    f.addEventListener('submit', function (e) { if (!window.confirm(f.getAttribute('data-confirm'))) e.preventDefault(); });
  });

  // Select-all checkbox in tables
  var all = $('[data-select-all]');
  if (all) all.addEventListener('change', function () {
    $$('input[name="ids"]').forEach(function (c) { c.checked = all.checked; });
  });

  // Copy the reference code
  var copy = $('[data-copy]'), source = $('[data-copy-source]');
  if (copy && source && navigator.clipboard) {
    copy.addEventListener('click', function () {
      navigator.clipboard.writeText(source.textContent.trim()).then(function () { copy.textContent = 'Copied'; });
    });
  } else if (copy) { copy.hidden = true; }
})();
