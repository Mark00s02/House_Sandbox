// Shared house state (roommates + their links), synced to every open page over Server-Sent Events.
// Edits are small operations (add / update / remove) so two people editing at once don't overwrite each other.
// shortcut: no accounts, anyone who can open the site can edit roommates; add auth before putting this on the public internet.
import fs from 'node:fs';
import path from 'node:path';

export const MAX_ROOMMATES = 4; // rooms that fit around the house
const FILE = path.join(process.cwd(), 'server', 'data', 'roommates.json');
const DEFAULT = [
  { id: 'markoos', name: 'Markoos', link: 'https://artiaga-portfolio.pages.dev/' },
  { id: 'roommate', name: 'Roommate', link: '' },
];

function load() {
  try {
    const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return list.map((r) => ({ id: r.id, ...clean(r) }));
  } catch {
    return DEFAULT.map((r) => ({ ...r }));
  }
}
let roommates = load();
const listeners = new Set();

function persist() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(roommates, null, 2));
  } catch (e) {
    console.warn('[state] could not save roommates:', e.message); // keep serving from memory
  }
}

// Trust boundary: everything a browser sends is checked here.
export function clean({ name, link }) {
  name = String(name ?? '').trim().replace(/\s+/g, ' ');
  link = String(link ?? '').trim();
  if (!name || name.length > 30) throw new Error('Name must be 1–30 characters.');
  if (link) {
    let url;
    try { url = new URL(link); } catch { throw new Error('Link must be a full web address, like https://example.com'); }
    if (!/^https?:$/.test(url.protocol) || link.length > 300) throw new Error('Link must start with http:// or https:// (max 300 characters).');
    link = url.href;
  }
  return { name, link };
}

export function apply(list, op) {
  if (op?.action === 'add') {
    if (list.length >= MAX_ROOMMATES) throw new Error(`The house only has room for ${MAX_ROOMMATES} roommates.`);
    const fields = clean(op);
    const slug = fields.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'mate';
    return [...list, { id: `${slug}-${Math.random().toString(36).slice(2, 6)}`, ...fields }];
  }
  const i = list.findIndex((r) => r.id === op?.id);
  if (i < 0) throw new Error('That roommate no longer exists.');
  if (op.action === 'update') return list.map((r, j) => (j === i ? { id: r.id, ...clean(op) } : r));
  if (op.action === 'remove') return list.filter((_, j) => j !== i);
  throw new Error('Unknown action.');
}

const push = (res, msg) => res.write(`data: ${JSON.stringify(msg)}\n\n`);

export function state(req, res, next) {
  const url = new URL(req.url, 'http://local');
  if (!url.pathname.startsWith('/state/')) return next();

  if (url.pathname === '/state/roommates' && req.method === 'GET') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(roommates));
  }

  if (url.pathname === '/state/events' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    push(res, { type: 'roommates', roommates });
    listeners.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    res.on('close', () => { clearInterval(ping); listeners.delete(res); });
    return;
  }

  if (url.pathname === '/state/roommates' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 10_000) req.destroy(); });
    req.on('end', () => {
      try {
        roommates = apply(roommates, JSON.parse(body));
      } catch (e) {
        res.statusCode = 400;
        return res.end(e instanceof SyntaxError ? 'Bad request.' : e.message);
      }
      persist();
      for (const l of listeners) push(l, { type: 'roommates', roommates });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(roommates));
    });
    return;
  }

  res.statusCode = 404;
  res.end();
}
