// Character chat: POST /chat {name, bio, traits, room, history, message} -> { reply } in that character's voice, from Claude.
// Needs Anthropic credentials where the server runs (ANTHROPIC_API_KEY, or `ant auth login`). Without them it answers 503
// and the page falls back to simple canned replies.
import Anthropic from '@anthropic-ai/sdk';

const TRAITS = ['tidy', 'cozy', 'bookish', 'energy', 'social', 'curious', 'music', 'nightOwl'];
const TRAIT_WORDS = { tidy: 'tidy', cozy: 'loves cozy things', bookish: 'bookish', energy: 'energetic', social: 'social', curious: 'curious', music: 'loves music', nightOwl: 'a night owl' };
// shortcut: one shared limit for everyone on this server and no accounts; add auth before putting the site on the public internet.
const PER_MINUTE = 30;
let windowStart = 0, used = 0;

const text = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

// Validates the page's input (it comes from any browser) and builds the Messages API request. Throws on bad input.
export function buildRequest(body) {
  const name = text(body?.name, 40), message = text(body?.message, 500);
  if (!name || !message) throw new Error('name and message are required');
  const bio = text(body.bio, 600), room = text(body.room, 40) || 'house';
  const strong = TRAITS.filter((k) => typeof body.traits?.[k] === 'number' && body.traits[k] >= 0.6).map((k) => TRAIT_WORDS[k]);
  const history = (Array.isArray(body.history) ? body.history : []).slice(-20)
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && text(m.content, 500))
    .map((m) => ({ role: m.role, content: text(m.content, 500) }));
  while (history[0]?.role === 'assistant') history.shift(); // the conversation has to open with the visitor
  return {
    model: 'claude-opus-5-5',
    max_tokens: 2000,
    output_config: { effort: 'low' }, // short chat replies; no deep reasoning needed
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // if a reply is declined, the API retries on a fallback model instead of failing
    system: [
      `You are ${name}, one of the people living in a small shared house in a cozy little web world called ember rooms.`,
      `You are in the ${room.toLowerCase()} right now.`,
      bio && `Your personality, as described by whoever set you up: ${bio}`,
      strong.length && `You are ${strong.join(', ')}.`,
      'A visitor to the house is chatting with you. Stay in character and talk like a real person would in passing:',
      'warm, natural, one to three short sentences. Plain text only: no markdown, no lists, no stage directions or actions in asterisks.',
    ].filter(Boolean).join('\n'),
    messages: [...history, { role: 'user', content: message }],
  };
}

let client = null;
export async function chat(req, res, next) {
  if (req.url !== '/chat' || req.method !== 'POST') return next();
  const reply = (status, data) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 20000) return reply(413, { error: 'too long' }); }
  let params;
  try { params = buildRequest(JSON.parse(raw)); } catch (e) { return reply(400, { error: e.message }); }
  const now = Date.now();
  if (now - windowStart > 60000) { windowStart = now; used = 0; }
  if (++used > PER_MINUTE) return reply(429, { error: 'busy' });
  try {
    client ??= new Anthropic();
    const msg = await client.beta.messages.create(params);
    if (msg.stop_reason === 'refusal') return reply(200, { reply: "Hm, let's talk about something else." });
    const out = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim();
    reply(200, { reply: out || '…' });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return reply(429, { error: 'busy' });
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return reply(503, { error: 'not configured' });
    if (e instanceof Anthropic.APIError) { console.warn('[chat]', e.status, e.message); return reply(502, { error: 'unavailable' }); }
    reply(503, { error: 'not configured' }); // no credentials found on the server
  }
}
