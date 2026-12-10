/* Loaded in <head> without defer so the right theme is set before the first paint (no flash).
   Light or dark follows the visitor's system, until they press the toggle. */
(function () {
  'use strict';
  var root = document.documentElement, KEY = 'ic-theme', stored = null;
  root.classList.add('js');
  try { stored = localStorage.getItem(KEY); } catch (e) { /* private mode: just follow the system */ }
  if (stored !== 'light' && stored !== 'dark') stored = null;
  var query = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var current = function () { return stored || (query && query.matches ? 'dark' : 'light'); };
  var apply = function () {
    root.setAttribute('data-theme', current());
    var b = document.querySelector('[data-theme-toggle]');
    if (b) b.setAttribute('aria-label', current() === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme');
  };
  apply();
  if (query && query.addEventListener) query.addEventListener('change', function () { if (!stored) apply(); });
  document.addEventListener('DOMContentLoaded', function () {
    apply();
    var b = document.querySelector('[data-theme-toggle]');
    if (!b) return;
    b.addEventListener('click', function () {
      stored = current() === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, stored); } catch (e) { /* ignore */ }
      apply();
    });
  });
})();
