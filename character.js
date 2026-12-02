// Autonomous characters: Mixamo FBX model + clips, a trait-driven "brain", grid pathfinding per room.
// Built so more characters can be added to CHARACTERS later (conversations will hook into say()/command()).
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const V3 = THREE.Vector3;
const HEIGHT = 0.95; // world units; doors are ~1.3
const S = 3, CELL = 0.1, N = S / CELL;
const CANCEL = Symbol('cancel');
const LOOPED = new Set(['idle', 'walk', 'jacks']);
const CAMERA_HEADING = Math.PI / 4; // camera sits at +x +z
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export const CHARACTERS = [{
  id: 'marc',
  name: 'Marc',
  dir: '/characters/marc/',
  clips: { idle: 'stand', walk: 'walking', wave: 'greeting', jump: 'jump', jacks: 'jumping-jacks', pose: 'dynamic-pose', trip: 'tripping' },
  home: 'lounge',
  bio: 'Marc likes a warm, cozy room and stays up late reading. Fairly tidy, a little curious, always up for music.',
  traits: { tidy: 0.6, cozy: 0.75, bookish: 0.65, energy: 0.45, social: 0.6, curious: 0.5, music: 0.55, nightOwl: 0.7 },
}, {
  // shortcut: shares Marc's model with a colour tint; drop a new Mixamo character in public/characters/ and point dir at it.
  id: 'juno',
  name: 'Juno',
  dir: '/characters/marc/',
  tint: 0x9cc8ff,
  clips: { idle: 'stand', walk: 'walking', wave: 'greeting', jump: 'jump', jacks: 'jumping-jacks', pose: 'dynamic-pose', trip: 'tripping' },
  home: 'study',
  bio: 'Juno is sporty and chatty, always humming something, and a little messy. Up early, out the door, back with stories.',
  traits: { tidy: 0.3, cozy: 0.4, bookish: 0.35, energy: 0.8, social: 0.85, curious: 0.7, music: 0.75, nightOwl: 0.25 },
}];

export const TRAITS = [
  ['tidy', 'Tidy', /tidy|neat|clean|organi[sz]|minimal|orderly/, /messy|chaotic|clutter|sloppy|careless/],
  ['cozy', 'Cozy', /cozy|cosy|warm|comfy|homebody|snug/, /cold|austere|stark/],
  ['bookish', 'Bookish', /book|read|stud|nerd|writ|scholar/, /hates reading/],
  ['energy', 'Energetic', /energ|sport|active|gym|fit|athlet|hyper|restless/, /lazy|calm|sleepy|chill|slow/],
  ['social', 'Social', /social|friendly|outgoing|chatty|extrovert|warm-hearted/, /shy|introvert|quiet|loner|private/],
  ['curious', 'Curious', /curious|explor|nosy|advent|snoop/, /routine|cautious/],
  ['music', 'Music lover', /music|dj|sing|band|guitar|radio|song|danc/, /silence|hates music/],
  ['nightOwl', 'Night owl', /night|owl|late|insomni|nocturnal/, /morning|early bird|early riser/],
];
// Reads a free-text personality into trait values; traits the text doesn't mention keep their value.
export function traitsFromText(text, current) {
  const t = { ...current };
  const s = text.toLowerCase();
  for (const [key, , pos, neg] of TRAITS) {
    if (neg.test(s)) t[key] = 0.15;
    else if (pos.test(s)) t[key] = 0.85;
  }
  return t;
}

const LINES = {
  lampsOn: ['Better. Warmer.', 'There we go.', 'Light makes it home.'],
  lampsOff: ['Too bright in here.', 'Saving some light.', 'Dimmer is nicer.'],
  close: ['Drawers stay closed.', 'Neat.', 'Back where it belongs.'],
  snoop: ["What's in here…", 'Hm, just checking.', 'Ooh, socks.'],
  computer: ['Just checking one thing…', 'One more email.', 'Ok, focus.'],
  radioOn: ['Need some music.', 'Ah, this song.'],
  radioOff: ['A little quiet now.'],
  read: ['Chapter twelve…', 'Where was I?', 'One more page.'],
  exercise: ['Ten more!', 'Gotta move.', 'Whew.'],
  wave: ['Oh hey!', 'Hi there!', 'Welcome in.'],
  poke: ['Hey, that tickles.', 'Hi!', 'Need something?'],
  arrangeTidy: ['That was crooked.', 'Straighten this up.', 'Much better.'],
  arrangeMessy: ['Eh, looks fine.', 'Whatever, it works.', 'Lived-in.'],
  arrangeCozy: ['Light by the seat.', 'Cozier like this.'],
  arrangeSocial: ['Chairs should face each other.', 'Better for company.'],
  nothing: ['Everything is in its place.', 'Nothing to change here.'],
};

const fbx = new FBXLoader();

export class Character {
  constructor(api, def, saved = {}) {
    this.api = api;
    this.def = def;
    this.name = def.name;
    this.bio = saved.bio ?? def.bio;
    this.t = { ...def.traits, ...saved.traits };
    this.paused = false;
    this.follow = false;
    this.doing = 'settling in';
    this.queue = [];
    this.pending = new Set();
    this.path = null;
    this.fade = null;
    this.clips = {};
    this.actions = {};
    this.current = null;
  }

  // ---------- loading ----------
  async load() {
    const base = await fbx.loadAsync(this.def.dir + this.def.clips.idle + '.fbx');
    const size = new THREE.Box3().setFromObject(base).getSize(new V3());
    base.scale.multiplyScalar(HEIGHT / size.y);
    this.mats = [];
    base.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false; // skinned bounds are stale once animated
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals(); // Mixamo export has none -> NaN lighting
      const src = Array.isArray(o.material) ? o.material[0] : o.material;
      o.material = new THREE.MeshStandardMaterial({ map: src.map, roughness: 0.8, color: this.def.tint ?? 0xffffff });
      this.mats.push(o.material);
    });
    this.model = base;
    this.root = new THREE.Group();
    this.root.add(base);
    this.hitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, HEIGHT), new THREE.MeshBasicMaterial({ visible: false }));
    this.hitbox.position.y = HEIGHT / 2;
    this.hitbox.userData.character = this;
    this.root.add(this.hitbox);
    this.mixer = new THREE.AnimationMixer(base);
    this.mixer.addEventListener('finished', (e) => { if (e.action === this.once?.action) this.once.resolve(); });
    this.clips.idle = Promise.resolve(this.prep(base.animations[0]));
    await this.clip('walk');
    this.bubble = document.createElement('div');
    this.bubble.className = 'bubble';
    this.bubble.hidden = true;
    this.tag = document.createElement('div');
    this.tag.className = 'tag';
    this.tag.textContent = this.name;
    this.tag.style.setProperty('--tint', `#${new THREE.Color(this.def.tint ?? 0xf0a85a).getHexString()}`);
    document.body.append(this.bubble, this.tag);
    return this;
  }

  clip(name) {
    return (this.clips[name] ??= fbx.loadAsync(this.def.dir + this.def.clips[name] + '.fbx').then((o) => this.prep(o.animations[0], name)));
  }

  // Mixamo clips carry root motion in the hips; keep height, drop travel (we move the character ourselves).
  prep(clip, name) {
    const hips = clip.tracks.find((t) => t.name.endsWith('Hips.position'));
    if (hips) {
      const v = hips.values, n = v.length / 3;
      if (name === 'walk') {
        const unit = this.model.getObjectByName('mixamorigHips').parent.getWorldScale(new V3()).z;
        this.speed = THREE.MathUtils.clamp(Math.abs(v[v.length - 1] - v[2]) * unit / clip.duration, 0.3, 1.0);
      }
      for (let i = 1; i < n; i++) { v[i * 3] = v[0]; v[i * 3 + 2] = v[2]; }
    }
    return clip;
  }

  // ---------- placement ----------
  get room() { return this.root.parent?.userData.key; }
  placeIn(key, x = 0.6, z = 0.9) {
    this.api.rooms[key].add(this.root);
    const [fx, fz] = this.nearestFree(this.grid(key), x, z);
    this.slope = null;
    this.root.position.set(fx, 0, fz);
    this.root.rotation.y = CAMERA_HEADING;
  }
  worldPos() { return this.root.getWorldPosition(new V3()); }

  // ---------- animation ----------
  async play(name, { fade = 0.3, once = !LOOPED.has(name) } = {}) {
    const clip = await this.clip(name);
    const action = (this.actions[name] ??= this.mixer.clipAction(clip));
    if (this.current !== action) {
      action.reset();
      if (once) { action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; }
      action.fadeIn(fade).play();
      this.current?.fadeOut(fade);
      this.current = action;
    }
    if (!once) return;
    await this.wait((resolve) => { this.once = { action, resolve }; });
    this.play('idle');
  }

  // Awaitable that rejects with CANCEL when the character is interrupted.
  wait(start) {
    return new Promise((resolve, reject) => {
      const entry = { reject };
      this.pending.add(entry);
      start(() => { this.pending.delete(entry); resolve(); });
    });
  }
  sleep(s) { return this.wait((done) => setTimeout(done, s * 1000)); }

  // Interrupt whatever is running and do fn next.
  command(fn) {
    this.queue.push(fn);
    if (this.onStairs) { this.interrupted = true; return; } // finish the flight first, then obey (see takeStairs)
    this.path = null;
    for (const p of this.pending) p.reject(CANCEL);
    this.pending.clear();
  }

  // ---------- speech ----------
  say(text, secs = 3.5) {
    this.bubble.textContent = text;
    this.bubble.hidden = false;
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(() => (this.bubble.hidden = true), secs * 1000);
  }
  sayFrom(key) { this.say(pick(LINES[key])); }

  // ---------- navigation ----------
  // Occupancy grid of the room floor; furniture is inflated by the character's radius.
  grid(key) {
    const room = this.api.rooms[key];
    const g = new Uint8Array(N * N);
    const edge = 0.18;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const x = -S / 2 + (i + 0.5) * CELL, z = -S / 2 + (j + 0.5) * CELL;
      if (x < -S / 2 + edge || x > S / 2 - edge || z < -S / 2 + edge || z > S / 2 - edge) g[i * N + j] = 1;
    }
    for (const [x0, x1, z0, z1] of this.api.ROOMS[key].block ?? []) // stairs, stairwell
      for (let i = Character.cell(x0); i <= Character.cell(x1); i++) for (let j = Character.cell(z0); j <= Character.cell(z1); j++) g[i * N + j] = 1;
    const box = new THREE.Box3();
    for (const w of room.userData.items) {
      if (!w.visible || w.position.y > 0.3) continue;
      box.setFromObject(w);
      if (box.max.y - box.min.y < 0.06) continue; // rugs
      const p = room.position, pad = 0.13;
      const i0 = Math.floor((box.min.x - p.x - pad + S / 2) / CELL), i1 = Math.floor((box.max.x - p.x + pad + S / 2) / CELL);
      const j0 = Math.floor((box.min.z - p.z - pad + S / 2) / CELL), j1 = Math.floor((box.max.z - p.z + pad + S / 2) / CELL);
      for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) for (let j = Math.max(0, j0); j <= Math.min(N - 1, j1); j++) g[i * N + j] = 1;
    }
    return g;
  }
  static cell(v) { return THREE.MathUtils.clamp(Math.floor((v + S / 2) / CELL), 0, N - 1); }
  static center(i) { return -S / 2 + (i + 0.5) * CELL; }
  nearestFree(g, x, z) {
    const ci = Character.cell(x), cj = Character.cell(z);
    for (let r = 0; r < N; r++) {
      let best = null, bd = Infinity;
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
        if (i < 0 || j < 0 || i >= N || j >= N || g[i * N + j]) continue;
        const d = (i - ci) ** 2 + (j - cj) ** 2;
        if (d < bd) { bd = d; best = [i, j]; }
      }
      if (best) return [Character.center(best[0]), Character.center(best[1])];
    }
    return [x, z];
  }
  static astar(g, si, sj, gi, gj) {
    const open = [[si, sj]], cost = new Float32Array(N * N).fill(Infinity), from = new Int32Array(N * N).fill(-1);
    const h = (i, j) => Math.hypot(i - gi, j - gj);
    const f = new Float32Array(N * N).fill(Infinity);
    cost[si * N + sj] = 0; f[si * N + sj] = h(si, sj);
    while (open.length) {
      let bi = 0;
      for (let k = 1; k < open.length; k++) if (f[open[k][0] * N + open[k][1]] < f[open[bi][0] * N + open[bi][1]]) bi = k;
      const [i, j] = open.splice(bi, 1)[0];
      if (i === gi && j === gj) {
        const out = [];
        for (let c = i * N + j; c !== -1; c = from[c]) out.push([Math.floor(c / N), c % N]);
        return out.reverse();
      }
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const ni = i + di, nj = j + dj;
        if ((!di && !dj) || ni < 0 || nj < 0 || ni >= N || nj >= N || g[ni * N + nj]) continue;
        if (di && dj && (g[i * N + nj] || g[ni * N + j])) continue; // no corner cutting
        const c = cost[i * N + j] + (di && dj ? 1.414 : 1);
        if (c < cost[ni * N + nj]) {
          cost[ni * N + nj] = c; from[ni * N + nj] = i * N + j; f[ni * N + nj] = c + h(ni, nj);
          if (!open.some(([a, b]) => a === ni && b === nj)) open.push([ni, nj]);
        }
      }
    }
    return null;
  }
  static clear(g, ax, az, bx, bz) {
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.05);
    for (let s = 0; s <= steps; s++) {
      const t = s / (steps || 1);
      if (g[Character.cell(ax + (bx - ax) * t) * N + Character.cell(az + (bz - az) * t)]) return false;
    }
    return true;
  }

  async walkTo(x, z) {
    const g = this.grid(this.room);
    const p = this.root.position;
    const [sx, sz] = this.nearestFree(g, p.x, p.z);
    const [tx, tz] = this.nearestFree(g, x, z);
    const cells = Character.astar(g, Character.cell(sx), Character.cell(sz), Character.cell(tx), Character.cell(tz));
    if (!cells) return false;
    // string-pull the cell path into a few straight segments
    const pts = cells.map(([i, j]) => [Character.center(i), Character.center(j)]);
    pts[pts.length - 1] = [tx, tz];
    const way = [];
    let from = [p.x, p.z], k = 0;
    while (k < pts.length - 1) {
      let far = k + 1;
      for (let m = pts.length - 1; m > k + 1; m--) if (Character.clear(g, from[0], from[1], pts[m][0], pts[m][1])) { far = m; break; }
      way.push(pts[far]); from = pts[far]; k = far;
    }
    const reached = Math.hypot(tx - x, tz - z) < 0.2; // nearestFree moved the goal: something stands there
    if (!way.length || Math.hypot(tx - p.x, tz - p.z) < 0.05) return reached;
    this.play('walk');
    try {
      await this.wait((done) => { this.path = { way, done }; });
    } finally {
      this.path = null;
      this.play('idle');
    }
    return reached;
  }

  face(x, z) { this.turnTo = Math.atan2(x - this.root.position.x, z - this.root.position.z); }
  faceCamera() { this.turnTo = this.api.heading?.() ?? CAMERA_HEADING; }

  // Spot in front of a piece of furniture where he can reach it.
  spotFor(w) {
    const size = new THREE.Box3().setFromObject(w).getSize(new V3());
    const reach = Math.max(size.x, size.z) / 2 + 0.22;
    return [w.position.x + Math.sin(w.rotation.y) * reach, w.position.z + Math.cos(w.rotation.y) * reach];
  }
  async goTo(w) {
    await this.walkTo(...this.spotFor(w));
    this.face(w.position.x, w.position.z);
    await this.sleep(0.4);
  }
  async use(w, line) {
    this.doing = `using the ${this.api.human(w.userData.name)}`;
    await this.goTo(w);
    this.api.act(w);
    if (line) this.say(line);
    await this.sleep(0.8);
  }

  // Walks there through the doorways, hallway and stairs (see route() in main.js).
  async goToRoom(key) {
    if (key === this.room) return;
    this.doing = `heading to the ${this.api.ROOMS[key].label.toLowerCase()}`;
    for (const hop of this.api.route(this.room, key) ?? [{ to: key }]) {
      if (hop.stairs) await this.takeStairs(hop);
      else if (hop.a && (await this.walkTo(...hop.a))) {
        await this.stride(...hop.mid);
        this.enter(hop.to);
        await this.stride(...hop.b);
      } else await this.blink(hop.to, hop.b); // no way through (furniture in the doorway): fade across instead
    }
    this.play('idle');
  }
  async blink(key, at = [0.6, 0.9]) {
    await this.fadeTo(0);
    this.placeIn(key, ...at);
    await this.fadeTo(1);
  }
  // Moves into another room's group without moving in the world.
  enter(key) {
    const room = this.api.rooms[key], wp = this.worldPos();
    room.add(this.root);
    this.root.position.copy(room.worldToLocal(wp));
  }
  // Straight-line walk, ignoring the grid (doorways, stairs).
  async stride(x, z) {
    this.play('walk');
    try { await this.wait((done) => { this.path = { way: [[x, z]], done }; }); } finally { this.path = null; }
  }
  // Once on the stairs he always finishes the flight: being stopped halfway would leave him at stair
  // height, walking off through the floor. Orders that arrive meanwhile run as soon as he's off.
  async takeStairs(hop) {
    const st = this.api.STAIRS;
    const up = hop.stairs === 'up';
    if (!(await this.walkTo(...(up ? st.bottom : st.top)))) return this.blink(hop.to, up ? st.top : st.bottom);
    this.onStairs = true;
    try {
      if (up) {
        this.slope = st;
        await this.stride(st.x0, st.z); await this.stride(st.x1, st.z); await this.stride(...st.top);
        this.slope = null;
        this.enter(hop.to);
      } else {
        this.enter(hop.to);
        this.slope = st;
        await this.stride(st.x1, st.z); await this.stride(st.x0, st.z); await this.stride(...st.bottom);
      }
    } finally {
      this.onStairs = false;
      this.slope = null;
      this.root.position.y = 0;
    }
    if (this.interrupted) { this.interrupted = false; this.play('idle'); throw CANCEL; } // now run what was asked
  }
  fadeTo(to) {
    this.mats.forEach((m) => { m.transparent = true; });
    return this.wait((done) => { this.fade = { from: this.mats[0].opacity, to, t: 0, done }; });
  }

  // ---------- brain ----------
  items(filter) { return this.api.rooms[this.room].userData.items.filter((w) => w.visible && filter(w)); }
  wantsLampsOn() { return this.api.state.night ? this.t.cozy > 0.35 || this.t.nightOwl > 0.5 : this.t.cozy > 0.75; }

  choose() {
    const scored = ACTIVITIES.map((a) => [a, Math.max(0, a.score(this)) * (a.id === this.last ? 0.25 : 1) * rand(0.7, 1.3)]);
    const total = scored.reduce((s, [, v]) => s + v, 0);
    let r = Math.random() * total;
    for (const [a, v] of scored) if ((r -= v) <= 0) return a;
    return ACTIVITIES[0];
  }

  async live() {
    for (;;) {
      try {
        if (this.queue.length) await this.queue.shift()();
        else if (this.controlled) { this.doing = 'waiting for you to steer'; await this.sleep(0.3); }
        else if (this.chatting) { this.doing = 'chatting with you'; await this.sleep(0.3); }
        else if (this.paused) { this.doing = 'taking a break'; await this.sleep(0.5); }
        else {
          const a = this.choose();
          this.last = a.id;
          await a.run(this);
          this.doing = 'hanging out';
          await this.sleep(rand(1.5, 4) * (1.3 - this.t.energy));
        }
      } catch (e) {
        if (e !== CANCEL) { console.warn(e); await new Promise((r) => setTimeout(r, 1000)); }
      }
    }
  }

  // Rearranges one thing in the current room according to his personality.
  async rearrange() {
    const free = this.items((w) => w.position.y < 0.05 && !/^(doorway|bathroomMirror)/.test(w.userData.name));
    const t = this.t, R = Math.PI / 2;
    const plans = [];
    if (t.tidy > 0.45) {
      const crooked = free.filter((w) => Math.abs(w.rotation.y - Math.round(w.rotation.y / R) * R) > 0.05);
      if (crooked.length) plans.push([t.tidy, 'arrangeTidy', () => {
        const w = pick(crooked);
        return [w, Math.round(w.position.x * 20) / 20, Math.round(w.position.z * 20) / 20, Math.round(w.rotation.y / R) * R];
      }]);
    }
    if (t.tidy < 0.45) {
      const small = free.filter((w) => { const s = new THREE.Box3().setFromObject(w).getSize(new V3()); return Math.max(s.x, s.z) < 1.1; });
      if (small.length) plans.push([1 - t.tidy, 'arrangeMessy', () => {
        const w = pick(small);
        return [w, w.position.x + rand(-0.35, 0.35), w.position.z + rand(-0.35, 0.35), w.rotation.y + rand(-0.6, 0.6)];
      }]);
    }
    const seats = free.filter((w) => /sofa|chair|bed/i.test(w.userData.name) && !/chairDesk/.test(w.userData.name));
    const lamps = free.filter((w) => /lamp|plant/i.test(w.userData.name));
    if (t.cozy > 0.5 && seats.length && lamps.length) plans.push([t.cozy, 'arrangeCozy', () => {
      const seat = pick(seats), lamp = pick(lamps);
      const half = new THREE.Box3().setFromObject(seat).getSize(new V3()).length() / 3;
      const side = seat.rotation.y + (Math.random() < 0.5 ? R : -R);
      return [lamp, seat.position.x + Math.sin(side) * (half + 0.2), seat.position.z + Math.cos(side) * (half + 0.2), lamp.rotation.y];
    }]);
    const chairs = free.filter((w) => /chair/i.test(w.userData.name));
    if (t.social > 0.5 && chairs.length) plans.push([t.social, 'arrangeSocial', () => {
      const w = pick(chairs);
      const anchor = seats.find((s) => s !== w) ?? { position: new V3(0, 0, 0) };
      return [w, w.position.x, w.position.z, Math.atan2(anchor.position.x - w.position.x, anchor.position.z - w.position.z)];
    }]);
    if (!plans.length) { this.sayFrom('nothing'); return; }

    const total = plans.reduce((s, p) => s + p[0], 0);
    let r = Math.random() * total, plan = plans[0];
    for (const p of plans) if ((r -= p[0]) <= 0) { plan = p; break; }
    const [w, x, z, rot] = plan[2]();
    this.doing = `rearranging the ${this.api.human(w.userData.name)}`;
    await this.goTo(w);
    this.sayFrom(plan[1]);
    await this.play('pose', { fade: 0.2 }).catch(() => {}); // a little "hup" before moving it
    await this.glide(w, x, z, rot);
    this.api.save();
    this.api.sfx('drop_002');
  }
  glide(w, x, z, rot) {
    const from = [w.position.x, w.position.z, w.rotation.y];
    const lim = S / 2 - 0.12;
    x = THREE.MathUtils.clamp(x, -lim, lim); z = THREE.MathUtils.clamp(z, -lim, lim);
    return this.wait((done) => { this.moving = { w, from, to: [x, z, rot], t: 0, done }; });
  }

  // ---------- conversations ----------
  // Someone free to talk to: not steered by the user, not chatting with them, not already in a conversation.
  free() { return !this.controlled && !this.chatting && !this.paused && !this.talking; }
  partner() { return this.api.people.find((o) => o !== this && o.free()); }
  // Walks over to o and has a short back-and-forth; o waits where it is until it's over.
  async talkTo(o) {
    let release = null, over = false;
    this.talking = o.talking = true;
    o.command(() => (over ? null : o.wait((done) => { release = done; o.doing = `chatting with ${this.name}`; })));
    try {
      this.doing = `going to talk to ${o.name}`;
      await this.goToRoom(o.room);
      const op = o.root.position;
      await this.walkTo(op.x + 0.5, op.z + 0.35);
      this.face(op.x, op.z); o.face(this.root.position.x, this.root.position.z);
      this.doing = `chatting with ${o.name}`;
      this.play('wave').catch(() => {}); o.play('wave').catch(() => {}); // interrupted waves just stop
      for (const [who, line] of dialogue(this, o)) {
        (who ? o : this).say(line, 3);
        await this.sleep(2.8);
      }
    } finally {
      over = true;
      this.talking = o.talking = false;
      release?.();
    }
  }
  // Used when the server can't reach Claude: a simple keyword reply in his voice.
  reply(text) {
    const s = text.toLowerCase(), t = this.t;
    if (/\b(hi|hey|hello|yo|sup)\b/.test(s)) return pick(LINES.wave);
    if (/how are you|how's it going|you ok/.test(s)) return t.energy > 0.6 ? 'Great! Full of beans.' : t.cozy > 0.6 ? 'Cozy and content, thanks.' : "Not bad. Can't complain.";
    if (/what.*(doing|up to)/.test(s)) return `Just ${this.doing}.`;
    if (/name|who are you/.test(s)) return `I'm ${this.name}. I live here.`;
    if (/music|song|radio/.test(s)) return t.music > 0.5 ? 'Music makes this place. Put the radio on?' : 'I like it quiet, honestly.';
    if (/book|read/.test(s)) return t.bookish > 0.5 ? "I'm halfway through something good." : 'Reading puts me to sleep.';
    if (/bye|see you|later/.test(s)) return 'See you around!';
    return pick(['Ha, maybe.', 'Hm, tell me more.', 'I was just thinking that.', 'Sure, why not.', "That's a good question."]);
  }

  // ---------- per frame ----------
  update(dt, camera) {
    this.mixer.update(dt);
    const p = this.root.position;
    if (this.path) {
      const [tx, tz] = this.path.way[0];
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      const step = (this.speed ?? 0.5) * dt;
      this.turnTo = Math.atan2(dx, dz);
      if (d <= step) { p.x = tx; p.z = tz; this.path.way.shift(); if (!this.path.way.length) this.path.done(); }
      else { p.x += (dx / d) * step; p.z += (dz / d) * step; }
      if (this.slope) p.y = this.slope.rise * THREE.MathUtils.clamp((p.x - this.slope.x0) / (this.slope.x1 - this.slope.x0), 0, 1);
    }
    if (!this.slope && p.y !== 0) p.y = 0; // off the stairs means on the floor
    if (this.turnTo !== undefined) {
      let diff = this.turnTo - this.root.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.root.rotation.y += diff * Math.min(1, dt * 8);
    }
    if (this.fade) {
      const f = this.fade;
      f.t = Math.min(1, f.t + dt / 0.4);
      const o = THREE.MathUtils.lerp(f.from, f.to, f.t);
      this.mats.forEach((m) => { m.opacity = o; m.transparent = o < 1; });
      if (f.t === 1) { this.fade = null; f.done(); }
    }
    if (this.moving) {
      const m = this.moving;
      m.t = Math.min(1, m.t + dt / 1.2);
      const k = m.t * m.t * (3 - 2 * m.t);
      this.api.moveItem(m.w, THREE.MathUtils.lerp(m.from[0], m.to[0], k), THREE.MathUtils.lerp(m.from[1], m.to[1], k), THREE.MathUtils.lerp(m.from[2], m.to[2], k));
      if (m.t === 1) { this.moving = null; m.done(); }
    }
    // name tag over the head, speech bubble above it; both hide when his floor is hidden by the cutaway
    const shown = !!this.root.parent?.visible;
    const toScreen = (el, up) => {
      const v = this.worldPos().add(new V3(0, up, 0)).project(camera);
      el.style.transform = `translate(-50%, -100%) translate(${(v.x + 1) / 2 * innerWidth}px, ${(1 - v.y) / 2 * innerHeight}px)`;
    };
    this.tag.hidden = !shown;
    if (shown) toScreen(this.tag, HEIGHT + 0.08);
    if (!this.bubble.hidden && shown) toScreen(this.bubble, HEIGHT + 0.08);
    this.bubble.style.visibility = shown ? '' : 'hidden';
  }
}

// Short scripted chats between two characters, picked by what they both like. [0 = starter / 1 = the other one, line]
const TALKS = {
  music: [[0, 'Did you hear that song on the radio earlier?'], [1, 'The one with the piano? On repeat all day.'], [0, 'Same. Turn it up next time.']],
  bookish: [[0, 'Finished anything good lately?'], [1, "Halfway through a mystery. Don't spoil it."], [0, "I'd never. It was the gardener."], [1, 'Hey!']],
  energy: [[0, 'Run tomorrow morning?'], [1, 'Only if you wake me up.'], [0, "Six o'clock. No excuses."]],
  nightOwl: [[0, "You're still up too?"], [1, 'Best hours of the day.'], [0, 'Tea?'], [1, 'Always.']],
  cozy: [[0, 'This lamp makes the whole room.'], [1, 'Blanket, lamp, rain. Perfect.']],
  tidy: [[0, 'Did you move my mug again?'], [1, 'It was on the stairs!'], [0, '...fair.']],
  curious: [[0, 'Have you seen the new roommate yet?'], [1, 'Not yet. I heard their room has a laptop with a secret link.'], [0, 'Of course it does.']],
  social: [[0, "How's your day going?"], [1, 'Better now. What have you been up to?'], [0, 'Oh, you know. Moving furniture.']],
};
function dialogue(a, b) {
  const topics = Object.keys(TALKS).filter((k) => k === 'social' || a.t[k] + b.t[k] > 1);
  return TALKS[pick(topics)];
}

// Each activity scores itself from his traits + what's in the room, then runs as an async script.
const ACTIVITIES = [
  {
    id: 'talk', score: (c) => (c.partner() ? 0.1 + c.t.social * 0.5 : 0),
    run: async (c) => { const o = c.partner(); if (o) await c.talkTo(o); },
  },
  { id: 'wander', score: () => 0.25, run: async (c) => { c.doing = 'pottering about'; await c.walkTo(rand(-1.1, 1.2), rand(-1.1, 1.2)); } },
  {
    id: 'visit', score: (c) => 0.12 + c.t.curious * 0.3,
    run: async (c) => {
      const key = pick(Object.keys(c.api.rooms).filter((k) => k !== c.room && !c.api.ROOMS[k].hall));
      c.say(`Off to the ${c.api.ROOMS[key].label.toLowerCase()}.`);
      await c.goToRoom(key);
    },
  },
  {
    id: 'lamps',
    score: (c) => (c.items((w) => w.userData.kind === 'light' && w.userData.on !== c.wantsLampsOn()).length ? 0.3 + (c.wantsLampsOn() ? c.t.cozy : c.t.tidy) * 0.6 : 0),
    run: async (c) => {
      const on = c.wantsLampsOn();
      const w = pick(c.items((o) => o.userData.kind === 'light' && o.userData.on !== on));
      await c.use(w, pick(LINES[on ? 'lampsOn' : 'lampsOff']));
    },
  },
  {
    id: 'close', score: (c) => (c.items((w) => w.userData.kind === 'open' && w.userData.open).length ? c.t.tidy * 0.9 : 0),
    run: async (c) => c.use(pick(c.items((w) => w.userData.kind === 'open' && w.userData.open)), pick(LINES.close)),
  },
  {
    id: 'snoop', score: (c) => (c.items((w) => w.userData.kind === 'open' && !w.userData.open).length ? c.t.curious * 0.5 + (1 - c.t.tidy) * 0.2 : 0),
    run: async (c) => {
      const w = pick(c.items((o) => o.userData.kind === 'open' && !o.userData.open));
      await c.use(w, pick(LINES.snoop));
      await c.sleep(rand(1.5, 3));
      if (c.t.tidy > 0.5) await c.use(w); // tidy people close what they open
    },
  },
  {
    id: 'computer', score: (c) => (c.items((w) => w.userData.kind === 'screen').length ? 0.12 + (1 - c.t.energy) * 0.25 + c.t.curious * 0.15 : 0),
    run: async (c) => {
      const w = pick(c.items((o) => o.userData.kind === 'screen'));
      if (!w.userData.on) await c.use(w, pick(LINES.computer)); else { await c.goTo(w); c.sayFrom('computer'); }
      c.doing = 'on the computer';
      await c.sleep(rand(4, 8));
      if (c.t.tidy > 0.5) await c.use(w);
    },
  },
  {
    id: 'radio',
    score: (c) => { const r = c.items((w) => w.userData.kind === 'radio')[0]; return r ? (r.userData.on ? (1 - c.t.music) * 0.4 : c.t.music * 0.8) : 0; },
    run: async (c) => {
      const w = c.items((o) => o.userData.kind === 'radio')[0];
      await c.use(w, pick(LINES[w.userData.on ? 'radioOff' : 'radioOn']));
    },
  },
  {
    id: 'read', score: (c) => (c.items((w) => /bookcase|books/.test(w.userData.name)).length ? c.t.bookish * 0.8 : 0),
    run: async (c) => {
      await c.goTo(pick(c.items((w) => /bookcase|books/.test(w.userData.name))));
      c.doing = 'reading';
      c.sayFrom('read');
      await c.sleep(rand(5, 9));
    },
  },
  {
    id: 'exercise', score: (c) => c.t.energy * 0.5,
    run: async (c) => {
      await c.walkTo(rand(-0.6, 0.9), rand(-0.6, 0.9));
      c.faceCamera();
      c.doing = 'exercising';
      c.sayFrom('exercise');
      c.play('jacks');
      await c.sleep(3 + c.t.energy * 4);
      c.play('idle');
    },
  },
  {
    id: 'jump', score: (c) => c.t.energy * 0.15 + (c.items((w) => w.userData.kind === 'radio' && w.userData.on).length ? c.t.music * 0.6 : 0),
    run: async (c) => { c.doing = 'feeling the music'; c.faceCamera(); c.say('♪'); await c.play('jump'); },
  },
  { id: 'wave', score: (c) => c.t.social * 0.25, run: async (c) => { c.doing = 'saying hi'; c.faceCamera(); await c.sleep(0.3); c.sayFrom('wave'); await c.play('wave'); } },
  { id: 'arrange', score: (c) => 0.15 + Math.max(c.t.tidy, 1 - c.t.tidy, c.t.cozy, c.t.social) * 0.35, run: (c) => c.rearrange() },
];
