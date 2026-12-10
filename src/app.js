// Innovation Club website: Express app factory.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import nunjucks from 'nunjucks';
import { admin } from './admin.js';
import { loadSettings, openDatabase } from './db.js';
import { pages } from './pages.js';
import { HttpError, urlFor } from './router.js';
import { csrfField, csrfValid, sessionMiddleware } from './security.js';
import { Form, cut, fdate, paragraphs, splitSkills, tagSlug, timerange, truncate } from './util.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Use IC_SECRET_KEY if given, else generate once and keep it in instance/secret_key. */
function persistentSecret(dir) {
  const file = path.join(dir, 'secret_key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}

const ERROR_TEXT = {
  400: ['Something went wrong with that request', null],
  403: ['Not available', 'This part of the site is closed right now.'],
  404: ['Page not found', 'That page does not exist, or it has moved. Try the menu above.'],
  405: ['Not allowed', 'That action is not available here.'],
  413: ['That was too much data', 'Shorten your text and try again.'],
  429: ['Slow down a little', 'Too many requests. Please wait a few minutes.'],
};

const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; font-src 'self'; "
  + "form-action 'self'; frame-ancestors 'none'; base-uri 'self'";

/** options: { database, secret, seedDemo } (all optional; environment variables are the defaults) */
export function createApp(options = {}) {
  const databasePath = options.database ?? path.join(process.env.IC_INSTANCE ?? path.join(ROOT, 'instance'), 'club.db');
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const secret = options.secret ?? process.env.IC_SECRET_KEY ?? persistentSecret(path.dirname(databasePath));
  const db = openDatabase(databasePath, options.seedDemo ?? process.env.IC_SEED_DEMO !== '0');
  const dev = process.env.NODE_ENV === 'development';

  const app = express();
  app.locals.db = db;
  app.disable('x-powered-by');
  if (process.env.IC_PROXY === '1') app.set('trust proxy', 1);       // behind nginx / a PaaS load balancer

  const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(ROOT, 'views'), { noCache: dev }), { autoescape: true });
  Object.entries({ fdate, timerange, paragraphs, cut, truncate, tagslug: tagSlug, skills: splitSkills }).forEach(([name, fn]) => env.addFilter(name, fn));
  env.addGlobal('url_for', urlFor);
  env.express(app);
  app.set('view engine', 'html');

  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': CSP });
    if (req.path.startsWith('/admin') || req.path === '/status') res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/static', express.static(path.join(ROOT, 'public'), { maxAge: dev ? 0 : '1h' }));
  app.use(sessionMiddleware({ secret, secure: process.env.IC_HTTPS === '1' }));
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use((req, res, next) => {
    req.form = new Form(req.body);
    if (req.method === 'POST' && !csrfValid(req)) throw new HttpError(400, 'Your session expired or the form was invalid. Reload the page and try again.');
    res.locals.site = loadSettings(db);
    res.locals.csrf_field = () => csrfField(req);
    res.locals.is_admin = Boolean(req.session.admin_id);
    let cached = null;                                                  // flash messages are shown once, then cleared
    Object.defineProperty(res.locals, 'flashes', { enumerable: true, configurable: true, get() {
      if (!cached) { cached = (req.session._flashes ?? []).map(([category, msg]) => ({ category, msg })); delete req.session._flashes; }
      return cached;
    } });
    next();
  });

  app.use(pages.router);
  app.use('/admin', admin.router);

  const show = (res, status, text) => {
    const [title, fallback] = ERROR_TEXT[status] ?? ['Something went wrong', null];
    res.status(status).render('error.html', { code: status, title, text: text ?? fallback });
  };
  app.use((req, res) => show(res, 404));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) {
      console.error(err);
      return res.status(500).render('error.html', { code: 500, title: 'Something broke on our side', text: 'The error has been logged. Please try again in a moment.' });
    }
    show(res, status, status === 400 ? err.message : null);
  });
  return app;
}
