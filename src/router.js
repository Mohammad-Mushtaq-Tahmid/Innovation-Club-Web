// Tiny route registry so templates can keep using url_for('endpoint', args) with the familiar Flask-style names.
import express from 'express';

const patterns = new Map();                                // endpoint -> full path pattern

export function urlFor(endpoint, kwargs = {}) {
  const { __keywords, ...args } = kwargs ?? {};
  if (endpoint === 'static') return `/static/${args.filename}`;
  const pattern = patterns.get(endpoint);
  if (!pattern) throw new Error(`Unknown endpoint: ${endpoint}`);
  const used = new Set();
  const path = pattern.replace(/:(\w+)/g, (_, name) => { used.add(name); return encodeURIComponent(String(args[name])); });
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(args)) {
    if (!used.has(k) && !k.startsWith('_') && v !== null && v !== undefined && v !== false && v !== '') query.set(k, String(v));
  }
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Create a router whose routes are named. `prefix` is where the router is mounted. */
export function namedRouter(prefix = '') {
  const router = express.Router();
  const add = (method) => (endpoint, pattern, ...handlers) => {
    patterns.set(endpoint, prefix + pattern);
    router[method](pattern, (req, res, next) => {
      req.endpoint = endpoint;
      res.locals.request = { endpoint, view_args: req.params };
      next();
    }, ...handlers);
  };
  return { router, get: add('get'), post: add('post') };
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const abort = (status, message) => { throw new HttpError(status, message); };
