// Tiny WebRTC signaling relay for the living-room call: Server-Sent Events down, POST up. No dependencies.
// Media never passes through here; peers connect to each other directly.
// shortcut: one global call, no auth, peer ids are visible to everyone in the call; add rooms/auth before going public.
const MAX_PEERS = 8; // full mesh: every peer sends video to every other peer
const ID = /^[a-z0-9]{8,32}$/;
const clients = new Map(); // id -> SSE response

const push = (res, msg) => res.write(`data: ${JSON.stringify(msg)}\n\n`);

export function signal(req, res, next) {
  const url = new URL(req.url, 'http://local');
  if (!url.pathname.startsWith('/signal/')) return next();

  if (url.pathname === '/signal/events' && req.method === 'GET') {
    const id = url.searchParams.get('id') ?? '';
    if (!ID.test(id) || clients.has(id)) { res.statusCode = 400; return res.end(); }
    if (clients.size >= MAX_PEERS) { res.statusCode = 503; return res.end('call is full'); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' }); // no Connection header: invalid under HTTP/2
    push(res, { type: 'peers', peers: [...clients.keys()] });
    for (const other of clients.values()) push(other, { type: 'joined', id });
    clients.set(id, res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    res.on('close', () => { // res, not req: under HTTP/2 req 'close' fires as soon as the request is read
      clearInterval(ping);
      clients.delete(id);
      for (const other of clients.values()) push(other, { type: 'left', id });
    });
    return;
  }

  if (url.pathname === '/signal/send' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 200_000) req.destroy(); });
    req.on('end', () => {
      try {
        const { from, to, data } = JSON.parse(body);
        const target = clients.get(to);
        if (!clients.has(from) || !target) { res.statusCode = 404; return res.end(); }
        push(target, { type: 'signal', from, data });
        res.statusCode = 204;
      } catch {
        res.statusCode = 400;
      }
      res.end();
    });
    return;
  }

  res.statusCode = 404;
  res.end();
}
