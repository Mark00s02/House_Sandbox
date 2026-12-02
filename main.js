import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Character, CHARACTERS, TRAITS, traitsFromText } from './character.js';
import { joinCall, canShareScreen } from './call.js';

const $ = (id) => document.getElementById(id);
const V3 = THREE.Vector3;

// ---------- renderer / camera ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('scene'), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
const OFFSET = new V3(10, 8, 10);
const HOME = { target: new V3(0, 0.9, 0), zoom: 1 };
camera.position.copy(HOME.target).add(OFFSET);

const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, {
  enableDamping: true, enablePan: false, minZoom: 0.45, maxZoom: 4,
  minPolarAngle: 0.05, maxPolarAngle: 1.5, // from almost straight down to almost eye level
});
controls.target.copy(HOME.target);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.7, 0.5, 0.85);
composer.addPass(bloom);
composer.addPass(new OutputPass());

function resize() {
  const w = innerWidth, h = innerHeight, a = w / h;
  const v = Math.max(5.2, 6.4 / a); // keep the whole house in frame on portrait screens
  Object.assign(camera, { left: -v * a, right: v * a, top: v, bottom: -v });
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
}
addEventListener('resize', resize);
resize();

// ---------- lights ----------
const hemi = new THREE.HemisphereLight(0x8fa4d8, 0x1a1410, 0.4);
const sky = new THREE.DirectionalLight(0x9db4ff, 0.6);
sky.position.set(-4, 12, 8);
sky.castShadow = true;
Object.assign(sky.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8 });
sky.shadow.mapSize.set(2048, 2048);
sky.shadow.normalBias = 0.02;
scene.add(hemi, sky);

// ---------- materials & procedural textures ----------
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
const slabMat = mat(0x141823);

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const plankTex = canvasTex(256, 256, (g, w, h) => {
  for (let y = 0; y < h; y += 16) {
    g.fillStyle = `hsl(20, 40%, ${16 + Math.random() * 6}%)`;
    g.fillRect(0, y, w, 15);
    g.fillStyle = 'rgba(0,0,0,.5)';
    g.fillRect(((y * 37) % w), y, 2, 16);
  }
});
plankTex.wrapS = plankTex.wrapT = THREE.RepeatWrapping;
plankTex.repeat.set(2, 2);
const tileTex = canvasTex(128, 128, (g) => {
  g.fillStyle = '#2b2d33'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#1a1b20'; g.lineWidth = 3;
  for (let i = 0; i <= 128; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.moveTo(0, i); g.lineTo(128, i); g.stroke(); }
});
tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping;
tileTex.repeat.set(3, 3);

// One shared animated window: city at night + rain streaks.
const win = { canvas: document.createElement('canvas'), base: document.createElement('canvas'), drops: [] };
win.canvas.width = win.base.width = 256;
win.canvas.height = win.base.height = 192;
const winTex = new THREE.CanvasTexture(win.canvas);
winTex.colorSpace = THREE.SRGBColorSpace;
for (let i = 0; i < 70; i++) win.drops.push({ x: Math.random() * 256, y: Math.random() * 192, v: 3 + Math.random() * 4 });
function drawWindowBase(night) {
  const g = win.base.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 192);
  grad.addColorStop(0, night ? '#070b1c' : '#8fbbe6');
  grad.addColorStop(1, night ? '#1d2a55' : '#e3edf6');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 192);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let x = 0; x < 256;) {
    const bw = 18 + rnd() * 30, bh = 50 + rnd() * 110;
    g.fillStyle = night ? '#0a0e1a' : '#8792a6';
    g.fillRect(x, 192 - bh, bw, bh);
    if (night) for (let wy = 192 - bh + 6; wy < 188; wy += 8) for (let wx = x + 3; wx < x + bw - 3; wx += 6)
      if (rnd() < 0.3) { g.fillStyle = rnd() < 0.8 ? '#ffcf7a' : '#9fd0ff'; g.fillRect(wx, wy, 3, 4); }
    x += bw + 2;
  }
}
function drawWindow() {
  const g = win.canvas.getContext('2d');
  g.drawImage(win.base, 0, 0);
  if (state.rain) {
    g.strokeStyle = 'rgba(190,210,255,.45)'; g.lineWidth = 1; g.beginPath();
    for (const d of win.drops) {
      d.y += d.v; if (d.y > 200) { d.y = -10; d.x = Math.random() * 256; }
      g.moveTo(d.x, d.y); g.lineTo(d.x - 1, d.y + 9);
    }
    g.stroke();
  }
  winTex.needsUpdate = true;
}
const winMat = new THREE.MeshBasicMaterial({ map: winTex, toneMapped: false });

// ---------- room shells & decor (fixed, not editable) ----------
const S = 3, H = 1.45, T = 0.08;
const L = Math.PI / 2; // rotation for things standing against the left wall

function box(parent, w, h, d, material, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
// Places a flat thing on the inside of a wall. u = position along the wall.
function onWall(g, side, u, y, mesh) {
  if (side === 'back') mesh.position.set(u, y, -S / 2 + 0.012);
  else { mesh.position.set(-S / 2 + 0.012, y, u); mesh.rotation.y = L; }
  g.userData.decor[side].push(mesh);
  g.add(mesh);
  return mesh;
}
const frameMat = mat(0x2a1a12);
function windowPane(w = 1.1, h = 0.75) {
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(new THREE.PlaneGeometry(w, h), winMat));
  for (const [bw, bh, bx, by] of [[w + .08, .05, 0, h / 2], [w + .08, .07, 0, -h / 2], [.05, h, -w / 2, 0], [.05, h, w / 2, 0], [.03, h, 0, 0]])
    box(grp, bw, bh, 0.05, frameMat, bx, by, 0.02);
  grp.userData.window = true; // hidden while the wall is shared with another room
  return grp;
}
function windowOn(g, side, u, w, h, y = 0.9) {
  return onWall(g, side, u, y, windowPane(w, h));
}
function art(g, side, u, y, w, h, hue) {
  const t = canvasTex(128, 128, (c) => {
    c.fillStyle = `hsl(${hue},35%,22%)`; c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 5; i++) {
      c.fillStyle = `hsla(${hue + i * 25},60%,${35 + i * 8}%,.8)`;
      c.beginPath(); c.arc(Math.random() * 128, Math.random() * 128, 15 + Math.random() * 35, 0, 7); c.fill();
    }
  });
  const grp = new THREE.Group();
  box(grp, w + .06, h + .06, .03, mat(0xc9a36a, { metalness: .4 }), 0, 0, 0);
  const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat(0xffffff, { map: t }));
  p.position.z = 0.02; grp.add(p);
  return onWall(g, side, u, y, grp);
}
const fixtures = []; // ceiling bulbs + neon, switched by the global lamp button
function ceiling(g, x, y, z, power, shadow = false) {
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa95c).multiplyScalar(4), toneMapped: false }));
  bulb.position.set(x, y, z);
  const l = new THREE.PointLight(0xffa95c, power, 4, 1.6);
  l.position.copy(bulb.position);
  if (shadow) { l.castShadow = true; l.shadow.mapSize.set(512, 512); l.shadow.bias = -0.002; }
  l.userData.power = power;
  g.add(bulb, l);
  fixtures.push({ bulb, light: l });
}
function neon(g, u) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.0, 0.04),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3d6bff).multiplyScalar(3), toneMapped: false }));
  m.userData.fixture = true; // the lamp button switches it, so the cutaway must not turn it back on
  onWall(g, 'back', u, 0.8, m);
  const l = new THREE.PointLight(0x3d6bff, 2, 2.5, 1.6);
  l.position.set(u, 0.8, -S / 2 + 0.2);
  l.userData.power = 2;
  g.userData.decor.back.push(l);
  g.add(l);
  fixtures.push({ bulb: m, light: l });
}

// The house is a grid of rooms that share walls: cell [x, z, floor], x 0..2 (left..right), z 0..1 (back..front).
// A hallway runs down the middle column on both floors; most rooms only open onto it.
const C = S + T, STOREY = H + 0.35;
const cellPos = ([gx, gz, lv]) => [(gx - 1) * C, lv * STOREY, (gz - 0.5) * C];
// Stairs in the back hall, climbing along its back wall (+x) to the landing upstairs. Room-local units.
const STAIRS = { x0: -1.0, x1: 1.0, z: -1.075, width: 0.85, bottom: [-1.27, -1.075], top: [1.25, -1.075], rise: STOREY };
const ROOMS = {
  lounge: {
    label: 'Lounge', cell: [2, 1, 0], wall: 0x23283a, floor: plankTex, call: true,
    decor(g) {
      windowOn(g, 'back', 0.3, 0.9, 0.6, 0.95);
      art(g, 'left', -0.6, 0.85, 0.5, 0.4, 340);
      neon(g, -0.35); neon(g, 0.95);
      ceiling(g, -0.15, 1.3, 0.3, 1.4, true);
    },
  },
  study: {
    label: 'Study', cell: [2, 0, 0], wall: 0x3a3430, floor: plankTex,
    decor(g) {
      windowOn(g, 'back', -0.45, 1.0);
      art(g, 'left', 0.9, 0.85, 0.45, 0.55, 200);
      ceiling(g, 0.1, 1.3, 0.3, 1.2, true);
    },
  },
  bedroom: {
    label: 'Bedroom', cell: [0, 0, 0], wall: 0x34323b, floor: plankTex,
    decor(g) {
      windowOn(g, 'left', -0.3);
      art(g, 'back', 0.1, 1.0, 0.7, 0.4, 20);
      ceiling(g, 0.2, 1.25, 0.2, 2.2, true);
    },
  },
  bath: {
    label: 'Bath', cell: [0, 1, 0], wall: 0x2f343a, floor: tileTex,
    decor(g) {
      windowOn(g, 'left', -0.3, 0.9);
      // dark opening behind the door, visible when it swings open
      onWall(g, 'left', 0.95, 0.64, new THREE.Mesh(new THREE.PlaneGeometry(0.56, 1.24), new THREE.MeshBasicMaterial({ color: 0x050608 })));
      ceiling(g, 0.25, 1.3, -1.3, 1.2);
      ceiling(g, 0, 1.25, 0.2, 2.0, true);
    },
  },
  hall: {
    label: 'Hall', cell: [1, 0, 0], wall: 0x2c2a33, floor: plankTex, hall: true,
    block: [[STAIRS.x0 - 0.05, STAIRS.x1, -1.5, -0.6]],
    decor(g) {
      const sm = mat(0x3b2c22), n = 12, run = (STAIRS.x1 - STAIRS.x0) / n;
      for (let i = 0; i < n; i++) {
        const h = ((i + 1) * STAIRS.rise) / n;
        box(g, run, h, STAIRS.width, sm, STAIRS.x0 + (i + 0.5) * run, h / 2, -S / 2 + STAIRS.width / 2);
      }
      art(g, 'left', 0.9, 0.85, 0.4, 0.5, 120);
      ceiling(g, 0, 1.3, 0.6, 1.0);
    },
  },
  entry: {
    label: 'Front hall', cell: [1, 1, 0], wall: 0x2c2a33, floor: plankTex, hall: true, tab: false,
    decor(g) { ceiling(g, 0, 1.3, 0, 1.0); },
  },
  landing: {
    label: 'Landing', cell: [1, 0, 1], wall: 0x2c2a33, floor: plankTex, hall: true,
    hole: [STAIRS.x1, -0.6], // stairwell: open floor behind z -0.6, left of x1
    block: [[-1.5, STAIRS.x1, -1.5, -0.5]],
    decor(g) {
      const rm = mat(0x3b2c22);
      box(g, S / 2 + STAIRS.x1, 0.05, 0.05, rm, (STAIRS.x1 - S / 2) / 2, 0.8, -0.6); // railing round the stairwell
      for (let x = -1.4; x < STAIRS.x1; x += 0.3) box(g, 0.03, 0.8, 0.03, rm, x, 0.4, -0.6);
      ceiling(g, 0.2, 1.3, 0.4, 1.0);
    },
  },
  upHall: {
    label: 'Upstairs hall', cell: [1, 1, 1], wall: 0x2c2a33, floor: plankTex, hall: true, tab: false,
    decor(g) { ceiling(g, 0, 1.3, 0, 1.0); },
  },
};

// Editable furniture: [modelName, x, z, { rot, y, scale, take }] in room-local units.
const DEFAULT_LAYOUT = {
  lounge: [
    ['rugRound', -0.1, 0.1, { scale: 1.5 }],
    ['loungeSofa', -1.2, 0.1, { rot: L, scale: 1.3 }],
    ['tableCoffee', -0.15, 0.1, { rot: L }],
    ['laptop', -0.15, 0.1, { y: 0.23, scale: 0.5 }],
    ['loungeChair', 0.9, 0.1, { rot: -L, scale: 1.2 }],
    ['cabinetTelevisionDoors', 0.3, -1.36],
    ['speaker', 1.25, -1.3],
    ['lampSquareFloor', -0.55, -1.3],
    ['sideTableDrawers', -1.3, 1.05, { rot: L }],
    ['lampRoundTable', -1.3, 1.05, { y: 0.38 }],
    ['pottedPlant', 1.2, 1.15, { scale: 1.3 }],
  ],
  study: [
    ['rugRectangle', 0.1, 0.1],
    ['desk', 0.1, -0.15, { scale: 1.3 }],
    ['computerScreen', 0.0, -0.3, { y: 0.49 }],
    ['lampRoundTable', 0.48, -0.3, { y: 0.49 }],
    ['books', -0.3, -0.05, { y: 0.49, take: true }],
    ['chairDesk', 0.1, 0.45, { rot: Math.PI, scale: 1.2 }],
    ['bookcaseClosedDoors', 0.85, -1.36],
    ['radio', 0.85, -1.38, { y: 0.85 }],
    ['bookcaseOpen', -1.36, -0.5, { rot: L }],
    ['bookcaseOpen', -1.36, -0.1, { rot: L }],
    ['lampSquareFloor', 1.25, 0.6],
    ['pottedPlant', 1.15, 1.15, { scale: 1.3 }],
  ],
  bedroom: [
    ['bedDouble', 0.1, -0.62, { rot: L }],
    ['cabinetBedDrawer', -1.15, -1.3],
    ['cabinetBedDrawer', 1.35, -1.3],
    ['lampRoundTable', -1.15, -1.32, { y: 0.26 }],
    ['lampRoundTable', 1.35, -1.32, { y: 0.26 }],
    ['rugRectangle', 0.1, 0.85, { scale: 0.9 }],
    ['bookcaseOpen', -1.36, 0.95, { rot: L }],
    ['pottedPlant', 1.2, 1.15, { scale: 1.3 }],
    ['bear', 0.5, -0.2, { y: 0.38, scale: 1.4, take: true }],
    ['books', 1.0, 0.9, { rot: 0.4, scale: 1.4, take: true }],
  ],
  bath: [
    ['bathtub', -1.2, -0.3, { rot: L, scale: 1.2 }],
    ['bathroomSink', 0.25, -1.32, { scale: 1.2 }],
    ['bathroomMirror', 0.25, -1.45, { y: 0.8, scale: 1.2 }],
    ['bathroomCabinetDrawer', 0.85, -1.25],
    ['washer', 1.25, -0.3, { rot: -L }],
    ['doorway', -1.45, 0.95, { rot: L, scale: 1.3 }],
    ['rugRounded', 0.0, 0.4, { scale: 0.6 }],
    ['trashcan', 1.25, 0.5],
    ['pottedPlant', 1.2, 1.2, { scale: 1.2 }],
    ['plantSmall2', 0.4, 1.1, { scale: 1.8, take: true }],
  ],
};

Object.assign(DEFAULT_LAYOUT, {
  hall: [
    ['rugRectangle', 0.1, 0.55, { rot: L, scale: 0.8 }],
    ['pottedPlant', 1.2, 1.15, { scale: 1.2 }],
    ['bench', -1.15, 0.9, { rot: L }],
  ],
  entry: [
    ['rugDoormat', 0, 1.2],
    ['rugRectangle', 0, 0.1, { rot: L, scale: 0.8 }],
    ['coatRackStanding', 1.25, 1.2],
    ['sideTable', -1.25, -1.15],
    ['lampSquareTable', -1.25, -1.15, { y: 0.42 }],
    ['plantSmall1', -1.25, 1.2, { scale: 1.6 }],
  ],
  landing: [
    ['pottedPlant', -1.2, 1.15, { scale: 1.2 }],
    ['rugRectangle', 0, 0.45, { rot: L, scale: 0.7 }],
  ],
  upHall: [
    ['rugRectangle', 0, 0, { rot: L, scale: 0.8 }],
    ['bookcaseOpen', 1.3, 1.25, { rot: Math.PI }],
    ['pottedPlant', -1.2, 1.2, { scale: 1.2 }],
  ],
});

// Roommates are shared by everyone through the server (/state, see server/state.js) and edited under People.
// This list is only used when the site is opened without that server (e.g. plain static hosting).
const FALLBACK_ROOMMATES = [
  { id: 'markoos', name: 'Markoos', link: 'https://artiaga-portfolio.pages.dev/' },
  { id: 'roommate', name: 'Roommate', link: '' },
];
// Upstairs bedrooms either side of the hall. Roommates take them in order; the rest are spare bedrooms.
const SLOTS = [[0, 0, 1], [2, 0, 1], [0, 1, 1], [2, 1, 1]];
const WALLS = [0x2e3340, 0x3a2f36, 0x2f3a34, 0x3b3528];
const ROOMMATE_LAYOUT = [
  ['bedSingle', -0.85, -0.7, { rot: L }],
  ['desk', 0.75, -1.2, { scale: 1.3 }],
  ['laptop', 0.65, -1.25, { y: 0.49, scale: 0.5 }],
  ['lampRoundTable', 1.15, -1.3, { y: 0.49 }],
  ['chairDesk', 0.75, -0.65, { rot: Math.PI, scale: 1.2 }],
  ['rugRectangle', 0.1, 0.6, { scale: 0.8 }],
  ['bookcaseOpen', -1.36, 0.9, { rot: L }],
  ['pottedPlant', 1.2, 1.15, { scale: 1.3 }],
];
const defaultLayout = (key) => DEFAULT_LAYOUT[key] ?? ROOMMATE_LAYOUT;
const BASE_ROOMS = Object.keys(ROOMS);

const rooms = {};
function createRoom(key) {
  const def = ROOMS[key];
  const g = new THREE.Group();
  g.position.set(...cellPos(def.cell));
  g.userData = { key, items: [], walls: {}, decor: { left: [], back: [] }, wallMat: mat(def.wall) };
  const fm = mat(0xffffff, { map: def.floor, roughness: 0.6 }), e = S / 2, b = -S / 2 - T;
  // floor as rectangles [x0, x1, z0, z1]; a stairwell leaves the back-left part open
  const parts = def.hole ? [[b, e, def.hole[1], e], [def.hole[0], e, b, def.hole[1]]] : [[b, e, b, e]];
  for (const [x0, x1, z0, z1] of parts) {
    box(g, x1 - x0, 0.35, z1 - z0, slabMat, (x0 + x1) / 2, -0.175, (z0 + z1) / 2);
    g.userData.floor ??= [];
    g.userData.floor.push(box(g, Math.min(x1, e) - Math.max(x0, -e), 0.02, Math.min(z1, e) - Math.max(z0, -e), fm, (Math.max(x0, -e) + Math.min(x1, e)) / 2, 0.01, (Math.max(z0, -e) + Math.min(z1, e)) / 2));
  }
  def.decor(g);
  scene.add(g);
  rooms[key] = g;
}
BASE_ROOMS.forEach(createRoom);

// ---------- walls, doorways, stairs ----------
// Each room owns its left and back walls; right/front walls exist only on the outside of the house
// (inside, the neighbour's left/back wall is the shared one). Rebuilt whenever roommates move in or out.
const SIDES = { left: [-1, 0], back: [0, -1], right: [1, 0], front: [0, 1] };
const cellKey = ([x, z, lv]) => `${x},${z},${lv}`;
const roomAt = () => new Map(Object.keys(rooms).map((k) => [cellKey(ROOMS[k].cell), k]));
const neighbour = (at, key, side) => {
  const [x, z, lv] = ROOMS[key].cell, [dx, dz] = SIDES[side];
  return at.get(cellKey([x + dx, z + dz, lv]));
};
// Doorway centres (room-local x for back walls, z for side walls), where the default furniture leaves a gap on both sides.
// Rooms open onto the hall only; walls between two hall cells are left out so the hallway runs through.
const DOORS = {
  '1,0,0:left': 0.3, '2,0,0:left': 0.5, '1,1,0:left': -0.85, '2,1,0:left': -0.95, '1,1,0:front': 0, // ground floor + front door
  '1,0,1:left': 0.15, '2,0,1:left': 0.15, '1,1,1:left': 0.15, '2,1,1:left': 0.15, // upstairs bedrooms
};
const doorFor = (cell, side) => DOORS[`${cellKey(cell)}:${side}`];
const DW = 0.62, DH = 1.08;
// A wall along local x (inside face = local +z) with an optional doorway at d. `tall` parts hide when it is lowered.
function wallMesh(wm, d, withWindow) {
  const grp = new THREE.Group(), len = S + 2 * T;
  grp.userData.tall = [];
  const seg = (a, b) => b - a > 0.01 && box(grp, b - a, H, T, wm, (a + b) / 2, H / 2, 0);
  if (d === undefined) seg(-len / 2, len / 2);
  else {
    seg(-len / 2, d - DW / 2); seg(d + DW / 2, len / 2);
    grp.userData.tall.push(box(grp, DW, H - DH, T, wm, d, (H + DH) / 2, 0));
    // shown when a doorway leads outside, so it reads as a shut door
    const dark = new THREE.Mesh(new THREE.PlaneGeometry(DW, DH), new THREE.MeshBasicMaterial({ color: 0x050608, side: THREE.DoubleSide }));
    dark.position.set(d, DH / 2, 0);
    grp.userData.dark = dark; grp.add(dark);
  }
  if (withWindow) { const w = windowPane(); w.position.set(0, 0.9, T / 2 + 0.012); grp.add(w); grp.userData.tall.push(w); }
  return grp;
}
const WALL_AT = { left: [-1, 0, L, -1], right: [1, 0, -L, 1], back: [0, -1, 0, 1], front: [0, 1, Math.PI, -1] }; // x, z, rotation, door sign
function buildWalls(key, at) {
  const g = rooms[key], u = g.userData, cell = ROOMS[key].cell;
  for (const w of Object.values(u.walls)) w.removeFromParent();
  u.walls = {};
  for (const side of Object.keys(SIDES)) {
    const other = neighbour(at, key, side), outside = !other;
    if (!outside && (side === 'right' || side === 'front')) continue; // the neighbour's wall
    if (other && ROOMS[key].hall && ROOMS[other].hall) continue; // the hallway carries on
    const door = doorFor(cell, side);
    const [x, z, rot, sign] = WALL_AT[side], off = S / 2 + T / 2;
    const w = wallMesh(u.wallMat, door === undefined ? undefined : door * sign, outside && (side === 'right' || side === 'front') && door === undefined);
    w.position.set(x * off, 0, z * off);
    w.rotation.y = rot;
    w.userData.door = door;
    g.add(w);
    u.walls[side] = w;
  }
}
// Walking routes between rooms: through doorways and open hall, plus the stairs. Positions are room-local.
const IN = S / 2 - 0.3; // a step inside the room from the wall
function links(at) {
  const out = new Map(Object.keys(rooms).map((k) => [k, []]));
  for (const k of Object.keys(rooms)) for (const side of ['left', 'back']) {
    const other = neighbour(at, k, side), w = rooms[k].userData.walls[side];
    if (!other || (w && w.userData.door === undefined)) continue;
    const u = w ? w.userData.door : 0, edge = S / 2 + T / 2;
    const p = (a) => (side === 'left' ? [a, u] : [u, a]); // a = position across the wall
    out.get(k).push({ to: other, a: p(-IN), mid: p(-edge), b: p(IN) });
    out.get(other).push({ to: k, a: p(IN), mid: p(edge), b: p(-IN) });
  }
  const lo = at.get('1,0,0'), hi = at.get('1,0,1');
  if (lo && hi) { out.get(lo).push({ to: hi, stairs: 'up' }); out.get(hi).push({ to: lo, stairs: 'down' }); }
  return out;
}
// Shortest list of hops from one room to another (breadth-first), or null.
function route(from, to) {
  const g = links(roomAt()), prev = new Map([[from, null]]), q = [from];
  while (q.length) {
    const k = q.shift();
    if (k === to) break;
    for (const h of g.get(k) ?? []) if (!prev.has(h.to)) { prev.set(h.to, [k, h]); q.push(h.to); }
  }
  if (!prev.has(to)) return null;
  const hops = [];
  for (let k = to; prev.get(k); k = prev.get(k)[0]) hops.unshift(prev.get(k)[1]);
  return hops;
}
function buildAllWalls() {
  const at = roomAt();
  for (const k of Object.keys(rooms)) buildWalls(k, at);
}
buildAllWalls();

// Frame the whole house: centre on the rooms, zoom out by how far they spread across the screen.
function frameHome(jump) {
  const ps = Object.values(rooms).map((g) => g.position);
  const top = Math.max(...ps.map((p) => p.y));
  const spread = Math.max(...ps.map((p) => Math.abs(p.x - p.z) / Math.SQRT2)) + 2.2 + top * 0.45;
  HOME.target.set(ps.reduce((s, p) => s + p.x, 0) / ps.length, 0.9 + top / 2, ps.reduce((s, p) => s + p.z, 0) / ps.length);
  HOME.zoom = Math.min(1, 4.7 / spread);
  if (jump) { controls.target.copy(HOME.target); camera.position.copy(HOME.target).add(OFFSET); camera.zoom = HOME.zoom; camera.updateProjectionMatrix(); }
  else if (state.room === 'all') flyTo(HOME.target, HOME.zoom);
}

// Fills the upstairs bedrooms from the shared roommate list (spare bedrooms for the rest):
// add new rooms, move/rename existing ones, remove gone ones.
async function applyRoommates(list) {
  list = list.slice(0, SLOTS.length);
  const want = SLOTS.map((_, i) => (list[i] ? { key: list[i].id, owner: list[i], label: `${list[i].name}'s room` } : { key: `spare-${i}`, label: `Bedroom ${i - list.length + 2}` }));
  const keys = want.map((w) => w.key);
  for (const key of Object.keys(ROOMS)) if (ROOMS[key].slot && !keys.includes(key)) removeRoom(key);
  const fresh = [];
  want.forEach(({ key, owner, label }, i) => {
    if (ROOMS[key]) {
      if (owner) Object.assign(ROOMS[key].owner, owner);
      ROOMS[key].label = label;
      ROOMS[key].cell = SLOTS[i];
      rooms[key].position.set(...cellPos(SLOTS[i]));
    } else {
      ROOMS[key] = {
        label, owner: owner && { ...owner }, slot: true, wall: WALLS[i], floor: plankTex, cell: SLOTS[i],
        decor(g) {
          windowOn(g, 'left', -0.3);
          art(g, 'back', -0.6, 1.0, 0.6, 0.4, 40 + i * 70);
          ceiling(g, 0, 1.25, 0.2, 2.0, true);
        },
      };
      createRoom(key);
      fresh.push(key);
    }
  });
  buildAllWalls();
  frameHome(false);
  renderRoomLists();
  const saved = loadSaved();
  await Promise.all(fresh.map((k) => buildRoom(k, saved[k] ?? ROOMMATE_LAYOUT)));
  applyLights();
  if (!$('linkCard').hidden && linkAnchor) showLink(ROOMS[linkAnchor.userData.room].owner, linkAnchor); // refresh a link that just changed
}
function removeRoom(key) {
  if (state.selected?.userData.room === key) select(null);
  if (linkAnchor?.userData.room === key) { $('linkCard').hidden = true; linkAnchor = null; }
  for (const c of people) if (c.room === key) c.command(async () => c.placeIn(c.def.home));
  rooms[key].removeFromParent();
  delete rooms[key];
  delete ROOMS[key];
  if (state.room === key) focus('all');
}

// ---------- furniture: loading, rigging moving parts ----------
const loader = new GLTFLoader();
const cache = {};
const load = (name) => (cache[name] ??= loader.loadAsync(`/models/${name}.glb`).then((g) => {
  g.scene.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return g.scene;
}));

const SCREENS = ['televisionModern', 'televisionVintage', 'computerScreen', 'laptop'];
const PART = /^((door|drawer)(Left|Right|Top|Bottom|Fridge|Freezer)?|washerDoor)$/i;
const human = (name) => name.replace(/([A-Z])/g, ' $1').replace(/(\d)/, ' $1').toLowerCase().trim();

// Kenney models keep doors/drawers as child nodes. Give doors a hinge pivot, drawers a slide vector.
function rigParts(w, model) {
  const parts = [];
  model.traverse((o) => { if (PART.test(o.name)) parts.push(o); });
  w.updateMatrixWorld(true);
  return parts.map((node) => {
    // bounds in the part's own space (parts are groups of meshes, one per material)
    const bb = new THREE.Box3(), inv = node.matrixWorld.clone().invert();
    node.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.computeBoundingBox();
      bb.union(o.geometry.boundingBox.clone().applyMatrix4(inv.clone().multiply(o.matrixWorld)));
    });
    if (/drawer/i.test(node.name)) {
      const depth = (bb.max.z - bb.min.z) * node.scale.z;
      return { kind: 'slide', node, base: node.position.clone(), off: new V3(0, 0, depth * 0.75), cur: 0 };
    }
    const right = /Right$/.test(node.name);
    const hingeWorld = node.localToWorld(new V3(right ? bb.max.x : bb.min.x, (bb.min.y + bb.max.y) / 2, bb.max.z));
    const pivot = new THREE.Object3D();
    pivot.position.copy(node.parent.worldToLocal(hingeWorld));
    node.parent.add(pivot);
    pivot.updateMatrixWorld(true);
    pivot.attach(node);
    return { kind: 'hinge', node: pivot, angle: right ? 1.6 : -1.6, cur: 0 };
  });
}

// Places a model by the centre of its footprint, standing on y (pivots in the pack are inconsistent).
async function put(roomKey, [name, x, z, opts = {}]) {
  const { rot = 0, y = 0, scale = 1, take = false } = opts;
  const m = (await load(name)).clone(true);
  m.traverse((o) => { if (o.isMesh) o.material = o.material.clone(); }); // per-item so glow/emissive don't leak
  m.scale.setScalar(scale);
  m.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(m);
  const c = bb.getCenter(new V3());
  m.position.set(-c.x, -bb.min.y, -c.z);
  const w = new THREE.Group();
  w.add(m);
  w.rotation.y = rot;
  w.position.set(x, y, z);
  rooms[roomKey].add(w);

  const d = w.userData = { item: true, name, room: roomKey, scale, take, open: false, on: true, kind: null };
  const mats = (matName) => { const r = []; m.traverse((o) => { if (o.isMesh && o.material.name === matName) r.push(o.material); }); return r; };
  d.parts = rigParts(w, m);
  if (d.parts.length) d.kind = 'open';
  else if (name.startsWith('lamp')) {
    d.kind = 'light';
    d.light = new THREE.PointLight(0xffa95c, 1.4, 3, 1.6);
    d.light.position.set(0, (bb.max.y - bb.min.y) * 0.8, 0);
    d.light.userData.power = 1.4;
    w.add(d.light);
    d.glow = mats('lamp');
    d.glow.forEach((g) => g.emissive.set(0xffa95c));
  } else if (SCREENS.includes(name)) {
    d.kind = 'screen'; d.on = false;
    d.glow = mats('metalDark');
    d.glow.forEach((g) => g.emissive.set(0x7fb4ff));
  } else if (name === 'radio') { d.kind = 'radio'; d.on = false; }
  else if (take) d.kind = 'take';
  return w;
}

const allItems = () => Object.values(rooms).flatMap((r) => r.userData.items);

// ---------- layout persistence (per viewer, best effort) ----------
const SAVE_KEY = 'ember-rooms-layout-v1';
function loadSaved() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; } catch { return {}; } }
const r3 = (v) => Math.round(v * 1000) / 1000;
function serialize(w) {
  const d = w.userData;
  return [d.name, r3(w.position.x), r3(w.position.z), { rot: r3(w.rotation.y), y: r3(w.position.y), scale: d.scale, take: d.take }];
}
function save() {
  const data = {};
  for (const [k, r] of Object.entries(rooms)) data[k] = r.userData.items.map(serialize);
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* private mode: layout just won't persist */ }
}

async function buildRoom(key, layout) {
  const r = rooms[key];
  r.userData.items.forEach((w) => w.removeFromParent());
  r.userData.items = await Promise.all(layout.map((it) => put(key, it)));
}

// ---------- state ----------
const state = { night: true, lights: true, rain: true, sound: false, bag: [], room: 'all', mode: 'discover', selected: null };

function applyLights() {
  const k = state.night ? 1 : 0.4;
  for (const { bulb, light } of fixtures) {
    bulb.visible = state.lights;
    light.intensity = state.lights ? light.userData.power * k : 0;
  }
  for (const w of allItems()) {
    const d = w.userData;
    if (d.kind === 'light') {
      const lit = state.lights && d.on;
      d.light.intensity = lit ? d.light.userData.power * k : 0;
      d.glow.forEach((g) => (g.emissiveIntensity = lit ? 2.5 : 0));
    }
    if (d.kind === 'screen') d.glow.forEach((g) => (g.emissiveIntensity = d.on ? 1.4 : 0));
  }
}
function applyMode() {
  const n = state.night;
  document.documentElement.dataset.mode = n ? 'night' : 'day';
  scene.background = new THREE.Color(n ? 0x0b1020 : 0xcfd8e6);
  hemi.intensity = n ? 0.4 : 1.6;
  sky.color.set(n ? 0x9db4ff : 0xfff1dc);
  sky.intensity = n ? 0.6 : 2.4;
  renderer.toneMappingExposure = n ? 1.15 : 1.0;
  bloom.strength = n ? 0.7 : 0.15;
  applyLights();
  drawWindowBase(n);
  $('mode').querySelector('span').textContent = n ? 'Night' : 'Day';
  $('mode').setAttribute('aria-pressed', n);
  $('lights').setAttribute('aria-pressed', state.lights);
  $('rain').setAttribute('aria-pressed', state.rain);
}

// ---------- audio: Kenney CC0 sound effects + generated rain / radio ----------
function sfx(name) {
  if (!state.sound) return;
  const a = new Audio(`/sounds/${name}.ogg`);
  a.volume = 0.5;
  a.play().catch(() => {});
}
let ctx = null;
const audio = {};
function getCtx() {
  if (ctx) return ctx;
  ctx = new AudioContext();
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100;
  audio.rain = ctx.createGain(); audio.rain.gain.value = 0;
  src.connect(lp).connect(audio.rain).connect(ctx.destination); src.start();
  // radio: a slow, warm chord with a little wobble
  audio.radio = ctx.createGain(); audio.radio.gain.value = 0;
  const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 900;
  tone.connect(audio.radio).connect(ctx.destination);
  for (const f of [220, 277.2, 329.6, 415.3]) {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.2 + Math.random() * 0.3;
    const lg = ctx.createGain(); lg.gain.value = 1.5; lfo.connect(lg).connect(o.detune);
    o.connect(tone); o.start(); lfo.start();
  }
  return ctx;
}
function updateAudio() {
  $('sound').textContent = state.sound ? '♪ Sound on' : '♪ Sound off';
  $('sound').setAttribute('aria-pressed', state.sound);
  if (!state.sound && !ctx) return;
  const c = getCtx(), t = c.currentTime + 0.6;
  const radioOn = allItems().some((w) => w.userData.kind === 'radio' && w.userData.on);
  audio.rain.gain.linearRampToValueAtTime(state.sound && state.rain ? 0.18 : 0, t);
  audio.radio.gain.linearRampToValueAtTime(state.sound && radioOn ? 0.035 : 0, t);
}

// ---------- camera moves ----------
let tween = null;
function flyTo(target, zoom) {
  tween = { t: 0, fromT: controls.target.clone(), toT: target.clone(), fromP: camera.position.clone(), toP: target.clone().add(camera.position.clone().sub(controls.target)), fromZ: camera.zoom, toZ: zoom }; // keeps the angle you turned to
}
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
function stepTween(dt) {
  if (!tween) return;
  tween.t = Math.min(1, tween.t + dt / 1.4);
  const k = ease(tween.t);
  controls.target.lerpVectors(tween.fromT, tween.toT, k);
  camera.position.lerpVectors(tween.fromP, tween.toP, k);
  camera.zoom = THREE.MathUtils.lerp(tween.fromZ, tween.toZ, k);
  camera.updateProjectionMatrix();
  if (tween.t === 1) tween = null;
}

let TABS = [];
// Room tabs + the "Your room" select; labels come from other people, so text only, never HTML.
function renderRoomLists() {
  const listed = Object.entries(ROOMS).filter(([, r]) => r.tab !== false);
  TABS = [['all', 'All rooms'], ...listed.map(([k, r]) => [k, r.label])];
  $('tabs').replaceChildren(...TABS.map(([key, label]) => {
    const b = document.createElement('button');
    b.textContent = label; b.dataset.key = key;
    b.setAttribute('aria-current', key === state.room);
    b.onclick = () => { stopTour(); focus(key); };
    return b;
  }));
  const sel = $('roomSel'), keep = sel.value;
  sel.replaceChildren(...listed.map(([k, r]) => new Option(r.label, k)));
  sel.value = ROOMS[keep] ? keep : 'lounge';
}
// Runs every frame, so it follows the camera as you turn the house. Walls facing the camera drop to a
// low edge: outside walls always, a shared wall only when it stands between you and the room you're
// looking at. Looking into a room also hides the floors above it, like lifting the lid off a dollhouse.
const LOW = 0.3, view = new V3();
function cutaway() {
  const f = state.room === 'all' ? null : state.room;
  const fl = f ? ROOMS[f].cell[2] : Infinity;
  const at = roomAt();
  view.subVectors(camera.position, controls.target);
  for (const [k, g] of Object.entries(rooms)) {
    g.visible = ROOMS[k].cell[2] <= fl;
    for (const [side, w] of Object.entries(g.userData.walls)) {
      const [nx, nz] = SIDES[side], other = neighbour(at, k, side);
      const low = nx * view.x + nz * view.z > 0 ? !other || f === k : !!other && f === other;
      w.scale.y = low ? LOW : 1;
      w.userData.tall.forEach((t) => (t.visible = !low));
      if (w.userData.dark) w.userData.dark.visible = !low && !other;
      for (const d of g.userData.decor[side] ?? []) d.visible = !low && !(d.userData.window && other) && !(d.userData.fixture && !state.lights);
    }
  }
}
function focus(key) {
  state.room = key;
  follow = null;
  if (key === 'all') flyTo(HOME.target, HOME.zoom);
  else {
    // on phones the panel is a bottom sheet: aim lower so the room sits in the visible top half
    const lift = innerWidth < 640 && panelOpen() ? (camera.top / 2.1) * 0.45 : 0;
    flyTo(rooms[key].position.clone().add(new V3(0, 0.6 - lift, 0)), 2.1);
  }
  for (const b of $('tabs').children) b.setAttribute('aria-current', b.dataset.key === key);
  if (key !== 'all') $('roomSel').value = key;
  if (state.selected && state.selected.userData.room !== key) select(null);
  fillObjects();
}

let tourTimer = null;
function stopTour() { clearInterval(tourTimer); tourTimer = null; $('tour').textContent = '▷ Take a tour'; }
$('tour').onclick = () => {
  if (tourTimer) return stopTour();
  let i = 1;
  focus(TABS[i][0]);
  tourTimer = setInterval(() => { i = (i + 1) % TABS.length; focus(TABS[i][0]); if (i === 0) stopTour(); }, 4000);
  $('tour').textContent = '❚❚ Stop tour';
};

// ---------- the "Make it yours" panel ----------
const panelOpen = () => !$('panel').hidden;
const VERB = {
  open: (d) => (d.open ? 'Close it' : 'Open it'),
  light: (d) => (d.on ? 'Switch off' : 'Switch on'),
  screen: (d) => (ROOMS[d.room].owner ? 'Open the laptop' : ROOMS[d.room].call ? 'Join the call' : d.on ? 'Turn off' : 'Turn on'),
  radio: (d) => (d.on ? 'Stop the radio' : 'Play the radio'),
  take: () => 'Put it in your bag',
};
function setStatus(msg) { $('status').textContent = msg; }

function roomItems() {
  const r = rooms[state.room === 'all' ? $('roomSel').value : state.room];
  const items = r.userData.items.filter((w) => w.visible);
  return state.mode === 'discover' ? items.filter((w) => w.userData.kind) : items;
}
function labelOf(w) {
  const same = roomItems().filter((o) => o.userData.name === w.userData.name);
  return human(w.userData.name) + (same.length > 1 ? ` ${same.indexOf(w) + 1}` : '');
}
function fillObjects() {
  const sel = $('objSel');
  const items = roomItems();
  sel.innerHTML = `<option value="">Select an object</option>` + items.map((w, i) => `<option value="${i}">${labelOf(w)}</option>`).join('');
  sel.value = state.selected ? String(items.indexOf(state.selected)) : '';
  syncAction();
}
function syncAction() {
  const w = state.selected, d = w?.userData;
  const btn = $('actBtn');
  btn.disabled = !d?.kind;
  btn.textContent = d?.kind ? VERB[d.kind](d) : 'Pick something to use';
  for (const b of document.querySelectorAll('#arrangeBox [data-op]')) b.disabled = !w;
}

const selBox = new THREE.BoxHelper(new THREE.Object3D(), 0xf0a85a);
selBox.visible = false;
scene.add(selBox);
function select(w) {
  state.selected = w;
  selBox.visible = !!w;
  if (w) selBox.setFromObject(w);
  const items = roomItems();
  $('objSel').value = w && items.includes(w) ? String(items.indexOf(w)) : '';
  syncAction();
}

// byUser: only a person clicking opens links / the call (characters just switch screens on and off).
function act(w, byUser = false) {
  const d = w.userData;
  const what = human(d.name);
  const room = ROOMS[d.room];
  if (byUser && d.kind === 'screen' && (room.owner || room.call)) {
    d.on = true;
    applyLights();
    sfx('click_002');
    if (room.owner) showLink(room.owner, w);
    else openCall();
    syncAction();
    return;
  }
  if (d.kind === 'open') {
    d.open = !d.open;
    sfx(d.name.startsWith('doorway') ? (d.open ? 'doorOpen_1' : 'doorClose_1') : d.open ? 'creak1' : 'metalLatch');
    setStatus(`${what}: ${d.open ? 'opened' : 'closed'}`);
  } else if (d.kind === 'light' || d.kind === 'screen') {
    d.on = !d.on;
    applyLights();
    sfx(d.kind === 'light' ? 'switch_002' : 'click_002');
    setStatus(`${what}: ${d.on ? 'on' : 'off'}`);
  } else if (d.kind === 'radio') {
    d.on = !d.on;
    if (d.on && !state.sound) state.sound = true; // playing a radio implies wanting sound
    sfx('click_002');
    updateAudio();
    setStatus(d.on ? 'The radio hums along' : 'Radio off');
  } else if (d.kind === 'take') {
    w.visible = false;
    state.bag.push({ name: what, room: d.room });
    renderBag();
    sfx('pluck_001');
    setStatus(`Picked up the ${what}`);
    toast(`Picked up the ${what}.`);
    select(null);
    fillObjects();
    return;
  }
  syncAction();
}

function setMode(mode) {
  state.mode = mode;
  for (const m of ['discover', 'arrange', 'people']) {
    $('tab' + m[0].toUpperCase() + m.slice(1)).setAttribute('aria-selected', mode === m);
    $(m + 'Box').hidden = mode !== m;
  }
  $('objField').hidden = mode === 'people';
  $('objLabel').textContent = mode === 'discover' ? 'Choose an object, or touch it in the room' : 'Choose furniture, or drag it in the room';
  select(null);
  fillObjects();
  setStatus({ discover: 'Ready to explore', arrange: 'Ready to arrange', people: 'Give them a personality' }[mode]);
  if (mode === 'people') renderPerson();
}

function openPanel(open) {
  $('panel').hidden = !open;
  document.body.classList.toggle('panel-open', open);
  $('explore').setAttribute('aria-expanded', open);
  if (open && state.room === 'all') focus($('roomSel').value);
  if (!open) select(null);
}

renderRoomLists();
// Every model in public/models (list regenerated by hand if models are added).
fetch('/models/index.json').then((r) => r.json()).then((names) => {
  $('addSel').innerHTML = names.map((n) => `<option value="${n}">${human(n)}</option>`).join('');
});
$('explore').onclick = () => openPanel(!panelOpen());
$('panelClose').onclick = () => openPanel(false);
$('tabDiscover').onclick = () => setMode('discover');
$('tabArrange').onclick = () => setMode('arrange');
$('tabPeople').onclick = () => setMode('people');
$('roomSel').onchange = (e) => { stopTour(); focus(e.target.value); };
$('objSel').onchange = (e) => { select(roomItems()[e.target.value] ?? null); sfx('select_002'); };
$('actBtn').onclick = () => state.selected && act(state.selected, true);

// Arrange: nudge / rotate / duplicate / remove / add
const LIM = S / 2 - 0.12;
// Moves furniture and whatever stands on it (a lamp on a cabinet, a mirror over a sink).
function moveItem(w, x, z, rot = w.rotation.y) {
  const box = new THREE.Box3().setFromObject(w), p = new V3();
  const riders = rooms[w.userData.room].userData.items.filter((o) => {
    if (o === w || o.position.y < w.position.y + 0.05) return false;
    o.getWorldPosition(p);
    return p.x > box.min.x && p.x < box.max.x && p.z > box.min.z && p.z < box.max.z;
  });
  x = THREE.MathUtils.clamp(x, -LIM, LIM);
  z = THREE.MathUtils.clamp(z, -LIM, LIM);
  const d = rot - w.rotation.y, cos = Math.cos(d), sin = Math.sin(d);
  for (const o of riders) {
    const rx = o.position.x - w.position.x, rz = o.position.z - w.position.z;
    o.position.x = x + rx * cos + rz * sin;
    o.position.z = z - rx * sin + rz * cos;
    o.rotation.y += d;
  }
  w.position.x = x; w.position.z = z; w.rotation.y = rot;
  if (state.selected) selBox.setFromObject(state.selected);
}
function moveSelected(dx, dz, dr = 0) {
  const w = state.selected;
  moveItem(w, w.position.x + dx, w.position.z + dz, w.rotation.y + dr);
  save();
}
const OPS = {
  left: () => moveSelected(-0.1, 0), right: () => moveSelected(0.1, 0),
  up: () => moveSelected(0, -0.1), down: () => moveSelected(0, 0.1),
  rotl: () => moveSelected(0, 0, Math.PI / 4),
  rotr: () => moveSelected(0, 0, -Math.PI / 4),
  dup: async () => {
    const src = state.selected;
    const [n, x, z, o] = serialize(src);
    const w = await put(src.userData.room, [n, x + 0.25, z + 0.25, o]);
    rooms[src.userData.room].userData.items.push(w);
    applyLights(); save(); fillObjects(); select(w);
    setStatus(`Added another ${human(n)}`);
  },
  remove: () => {
    const w = state.selected, r = rooms[w.userData.room];
    r.userData.items = r.userData.items.filter((o) => o !== w);
    w.removeFromParent();
    select(null); save(); fillObjects(); updateAudio();
    sfx('drop_002');
    setStatus(`Removed the ${human(w.userData.name)}`);
  },
};
for (const b of document.querySelectorAll('#arrangeBox [data-op]')) b.onclick = () => state.selected && OPS[b.dataset.op]();
$('addBtn').onclick = async () => {
  const key = $('roomSel').value;
  const w = await put(key, [$('addSel').value, 0, 0.3, {}]);
  rooms[key].userData.items.push(w);
  applyLights(); save(); fillObjects(); select(w);
  sfx('drop_002');
  setStatus(`Added a ${human(w.userData.name)} — drag it into place`);
};
addEventListener('keydown', (e) => {
  if (!panelOpen() || state.mode !== 'arrange' || !state.selected || e.target.closest('select, input')) return;
  const op = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', r: 'rotl', R: 'rotr', Delete: 'remove', Backspace: 'remove' }[e.key];
  if (op) { e.preventDefault(); OPS[op](); }
});
$('resetRoom').onclick = async () => {
  const key = $('roomSel').value;
  select(null);
  await buildRoom(key, defaultLayout(key));
  state.bag = state.bag.filter((b) => b.room !== key);
  renderBag(); applyLights(); save(); fillObjects(); updateAudio();
  setStatus(`${ROOMS[key].label} is back to how it was`);
};

// ---------- pointer: touch things in the room ----------
const ray = new THREE.Raycaster();
const ptr = new THREE.Vector2();
let downAt = null, drag = null;
function pick(e, onlyRoom) {
  ptr.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ptr, camera);
  const pool = (onlyRoom ? rooms[onlyRoom].userData.items : allItems()).filter((w) => w.visible && rooms[w.userData.room].visible);
  const h = ray.intersectObjects(pool, true)[0];
  let o = h?.object;
  while (o && !o.userData.item) o = o.parent;
  return o ? { w: o, point: h.point } : null;
}
const arranging = () => panelOpen() && state.mode === 'arrange';
const floorPlane = new THREE.Plane();
const tmp = new V3();

renderer.domElement.addEventListener('pointerdown', (e) => {
  downAt = [e.clientX, e.clientY];
  stopTour();
  if (!arranging()) return;
  const hit = pick(e, $('roomSel').value);
  if (!hit) return;
  select(hit.w);
  const r = rooms[hit.w.userData.room];
  floorPlane.set(new V3(0, 1, 0), -(r.position.y + hit.w.position.y));
  ray.ray.intersectPlane(floorPlane, tmp);
  drag = { w: hit.w, grab: r.worldToLocal(tmp.clone()).sub(hit.w.position), moved: false };
  controls.enabled = false;
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (drag) {
    ptr.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    if (!ray.ray.intersectPlane(floorPlane, tmp)) return;
    const local = rooms[drag.w.userData.room].worldToLocal(tmp).sub(drag.grab);
    moveItem(drag.w, local.x, local.z);
    drag.moved = true;
    return;
  }
  const hit = pick(e, arranging() ? $('roomSel').value : null);
  renderer.domElement.style.cursor = hit && (arranging() || hit.w.userData.kind) ? (arranging() ? 'grab' : 'pointer') : '';
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (drag) {
    if (drag.moved) { save(); sfx('drop_002'); setStatus(`Moved the ${human(drag.w.userData.name)}`); }
    drag = null;
    controls.enabled = true;
    return;
  }
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5 || arranging()) return;
  ptr.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ptr, camera);
  const who = ray.intersectObjects(people.map((c) => c.hitbox))[0]?.object.userData.character;
  if (who) return openCharMenu(who);
  $('charMenu').hidden = true;
  if (steering) return steerTo(e);
  const hit = pick(e);
  if (!hit?.w.userData.kind) return;
  if (panelOpen()) {
    if (hit.w.userData.room !== $('roomSel').value) focus(hit.w.userData.room);
    select(hit.w);
  }
  act(hit.w, true);
});

// ---------- characters: click menu, steering, chat ----------
let menuFor = null, steering = null, chatWith = null;
function openCharMenu(c) {
  menuFor = c;
  $('charMenuWho').textContent = c.name;
  $('menuControl').textContent = steering === c ? 'Let go' : 'Control';
  $('menuInteract').hidden = !steering || steering === c;
  $('menuInteract').textContent = steering && steering !== c ? `${steering.name}: go talk to ${c.name}` : 'Interact';
  $('charMenu').hidden = false;
}
function placeCharMenu() {
  if ($('charMenu').hidden || !menuFor) return;
  placeAbove($('charMenu'), menuFor.worldPos().add(new V3(0, 1.15, 0)));
}
$('menuClose').onclick = () => ($('charMenu').hidden = true);
$('menuWave').onclick = () => { poke(menuFor); $('charMenu').hidden = true; };
$('menuControl').onclick = () => { steer(steering === menuFor ? null : menuFor); $('charMenu').hidden = true; };
$('menuChat').onclick = () => { openChat(menuFor); $('charMenu').hidden = true; };
// The one you're steering walks over to the clicked character, they greet each other and chat.
$('menuInteract').onclick = () => {
  const a = steering, o = menuFor;
  $('charMenu').hidden = true;
  if (o.talking || o.chatting) return a.say(`${o.name} looks busy.`);
  a.command(() => a.talkTo(o));
};

// Steering: he stops doing his own thing; clicking the floor walks him there (across rooms and stairs),
// clicking furniture makes him go and use it. The camera follows him.
function steer(c) {
  if (steering) steering.controlled = false;
  steering = c;
  $('steerHud').hidden = !c;
  if (!c) { follow = null; return; }
  c.controlled = true;
  c.command(async () => { c.play('idle'); c.faceCamera(); c.say('Where to?'); });
  $('steerWho').textContent = c.name;
  follow = c;
  flyTo(c.worldPos().add(new V3(0, 0.5, 0)), 2.1);
}
$('steerStop').onclick = () => steer(null);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && steering) steer(null); });
function steerTo(e) {
  const c = steering, hit = pick(e);
  if (hit) {
    const w = hit.w;
    return c.command(async () => { await c.goToRoom(w.userData.room); if (w.userData.kind) await c.use(w); else await c.goTo(w); });
  }
  const floors = Object.values(rooms).filter((g) => g.visible).flatMap((g) => g.userData.floor);
  const f = ray.intersectObjects(floors)[0];
  if (!f) return;
  const g = f.object.parent, p = g.worldToLocal(f.point.clone());
  c.command(async () => { await c.goToRoom(g.userData.key); await c.walkTo(p.x, p.z); });
}

// Chat: replies come from Claude through the server (server/chat.js); without it, simple canned replies.
let offline = false;
function openChat(c) {
  chatWith = c;
  c.history ??= [];
  c.chatting = true;
  c.command(async () => { c.play('idle'); c.faceCamera(); });
  $('chatWho').textContent = `Chatting with ${c.name}`;
  $('chatLog').replaceChildren(...c.history.map(chatLine));
  $('chat').hidden = false;
  $('chatInput').focus();
}
function chatLine({ role, content }) {
  const p = document.createElement('p');
  p.className = role === 'user' ? 'me' : 'them';
  p.textContent = content; // character replies are model output, shown as text only
  return p;
}
function closeChat() {
  if (chatWith) chatWith.chatting = false;
  chatWith = null;
  $('chat').hidden = true;
}
$('chatClose').onclick = closeChat;
$('chatForm').onsubmit = async (e) => {
  e.preventDefault();
  const c = chatWith, message = $('chatInput').value.trim();
  if (!c || !message) return;
  $('chatInput').value = '';
  const add = (m) => { c.history.push(m); $('chatLog').append(chatLine(m)); $('chatLog').scrollTop = 1e9; };
  add({ role: 'user', content: message });
  $('chatSend').disabled = true;
  c.say('…', 30);
  let reply = null;
  if (!offline) {
    try {
      const r = await fetch('/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: c.name, bio: c.bio, traits: c.t, room: ROOMS[c.room]?.label, history: c.history.slice(0, -1), message }) });
      if (r.ok) reply = (await r.json()).reply;
      else if (r.status === 503 || r.status === 404) offline = true;
      else $('chatNote').textContent = r.status === 429 ? 'Lots of chatting right now. Try again in a minute.' : 'Could not reach the chat service.';
    } catch { offline = true; }
    if (offline) $('chatNote').textContent = 'Claude is not connected on the server, so replies are simple canned ones. Set ANTHROPIC_API_KEY where the server runs and restart it to turn it on.';
  }
  reply ??= c.reply(message);
  add({ role: 'assistant', content: reply });
  c.say(reply, Math.min(10, 2 + reply.length / 15));
  $('chatSend').disabled = false;
  $('chatInput').focus();
};

// ---------- roommate links ----------
let linkAnchor = null;
function showLink(owner, laptop) {
  linkAnchor = laptop;
  $('linkWho').textContent = `${owner.name}'s laptop`;
  const ok = /^https?:\/\//i.test(owner.link);
  $('linkA').hidden = !ok;
  $('linkNone').hidden = ok;
  if (ok) { $('linkA').href = owner.link; $('linkA').textContent = owner.link.replace(/^https?:\/\//, '').replace(/\/$/, ''); }
  $('linkCard').hidden = false;
  setStatus(`Opened ${owner.name}'s laptop`);
}
$('linkClose').onclick = () => ($('linkCard').hidden = true);
// Keeps the card floating just above the laptop, clamped to the screen; the tip still points at the laptop.
function placeLinkCard() {
  const card = $('linkCard');
  if (card.hidden || !linkAnchor) return;
  placeAbove(card, linkAnchor.getWorldPosition(new V3()).add(new V3(0, 0.25, 0)));
}
function placeAbove(card, world) {
  const v = world.project(camera);
  const x = (v.x + 1) / 2 * innerWidth, y = (1 - v.y) / 2 * innerHeight;
  const w = card.offsetWidth, h = card.offsetHeight;
  const left = THREE.MathUtils.clamp(x - w / 2, 16, innerWidth - w - 16);
  const top = THREE.MathUtils.clamp(y - h - 14, 16, innerHeight - h - 16);
  card.style.transform = `translate(${left}px, ${top}px)`;
  card.style.setProperty('--tip', `${THREE.MathUtils.clamp(x - left, 20, w - 20)}px`);
}

// ---------- shared roommates editor (People tab) ----------
let mates = [];
function listenRoommates() {
  const es = new EventSource('/state/events');
  es.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type !== 'roommates') return;
    mates = msg.roommates;
    applyRoommates(mates);
    renderMates();
  };
  es.onerror = () => { $('mateNote').textContent = 'Offline: roommate changes won’t sync until the server is back.'; };
  es.onopen = () => { $('mateNote').textContent = 'Shared with everyone in the house.'; };
}
async function mateOp(op) {
  try {
    const r = await fetch('/state/roommates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(op) });
    if (!r.ok) throw new Error(await r.text() || 'Could not save.');
    $('mateNote').textContent = 'Saved for everyone.';
    return true;
  } catch (e) {
    // own line, not the shared status bar (Marc's activity would overwrite it)
    $('mateNote').textContent = e.message === 'Failed to fetch' ? 'No server to save to (run npm run dev or npm run serve).' : e.message;
    return false;
  }
}
// Rebuilt from data with .value/.textContent only (names and links come from other people).
function renderMates() {
  const box = $('mateList');
  if (box.contains(document.activeElement)) { box.dataset.stale = '1'; return; } // don't wipe what someone is typing
  box.dataset.stale = '';
  box.replaceChildren(...mates.map((m) => {
    const row = document.createElement('form');
    row.className = 'mate';
    row.innerHTML = '<input name="who" maxlength="30" required aria-label="Name"><input name="url" maxlength="300" placeholder="https://…" aria-label="Link"><button>Save</button><button type="button" class="x" aria-label="Remove">✕</button>';
    row.elements.who.value = m.name;
    row.elements.url.value = m.link;
    row.querySelector('.x').setAttribute('aria-label', `Remove ${m.name}`);
    row.onsubmit = (e) => { e.preventDefault(); mateOp({ action: 'update', id: m.id, name: row.elements.who.value, link: row.elements.url.value }); };
    row.querySelector('.x').onclick = () => { if (confirm(`Remove ${m.name}'s room for everyone?`)) mateOp({ action: 'remove', id: m.id }); };
    return row;
  }));
  $('mateAdd').hidden = mates.length >= SLOTS.length;
}
$('mateList').addEventListener('focusout', () => setTimeout(() => { if ($('mateList').dataset.stale && !$('mateList').contains(document.activeElement)) renderMates(); }));
$('mateAdd').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  if (await mateOp({ action: 'add', name: f.elements.who.value, link: f.elements.url.value })) f.reset();
};

// ---------- living-room call ----------
let call = null;
function videoTile(key, stream, label, muted) {
  let v = $('callGrid').querySelector(`[data-peer="${key}"] video`);
  if (!v) {
    const fig = document.createElement('figure');
    fig.dataset.peer = key;
    fig.innerHTML = '<video autoplay playsinline></video><figcaption></figcaption>';
    $('callGrid').append(fig);
    v = fig.querySelector('video');
  }
  v.nextElementSibling.textContent = label;
  v.muted = muted;
  v.srcObject = stream;
}
async function openCall() {
  $('call').hidden = false;
  if (call) return;
  $('callStatus').textContent = 'Asking for your camera and microphone…';
  call = await joinCall({
    onPeer: (peer, stream) => {
      videoTile(peer, stream, 'Guest', false);
      $('callStatus').textContent = 'Connected.';
    },
    onPeerLeft: (peer) => $('callGrid').querySelector(`[data-peer="${peer}"]`)?.remove(),
    onStatus: (msg) => ($('callStatus').textContent = msg),
    onLocal: (stream, sharing) => {
      videoTile('me', stream, sharing ? 'Your screen' : 'You', true);
      $('callShare').textContent = sharing ? 'Stop sharing' : 'Share screen';
      $('callShare').setAttribute('aria-pressed', sharing);
    },
  });
  if (call.local) videoTile('me', call.local, 'You', true);
  setStatus('In the living-room call');
}
function leaveCall() {
  call?.leave();
  call = null;
  $('callGrid').innerHTML = '';
  $('callShare').textContent = 'Share screen';
  $('callShare').setAttribute('aria-pressed', false);
  $('call').hidden = true;
  setStatus('Left the call');
}
$('callLeave').onclick = leaveCall;
$('callMic').onclick = (e) => { const on = call?.toggle('audio'); e.currentTarget.setAttribute('aria-pressed', !on); e.currentTarget.textContent = on ? 'Mute' : 'Unmute'; };
$('callCam').onclick = (e) => { const on = call?.toggle('video'); e.currentTarget.setAttribute('aria-pressed', !on); e.currentTarget.textContent = on ? 'Camera off' : 'Camera on'; };
$('callShare').hidden = !canShareScreen(); // phones can't share their screen from a browser
$('callShare').onclick = async () => {
  try { await call?.share(); } catch { $('callStatus').textContent = 'Screen sharing was cancelled.'; }
};
// Click a tile to make it big (handy for a shared screen).
$('callGrid').addEventListener('click', (e) => e.target.closest('figure')?.classList.toggle('big'));
addEventListener('pagehide', () => call?.leave());

// ---------- bag, toast, misc buttons ----------
function renderBag() {
  $('bagCount').textContent = state.bag.length;
  $('bagList').innerHTML = state.bag.length
    ? `<ul>${state.bag.map((b) => `<li>${b.name}</li>`).join('')}</ul>`
    : 'Empty. Look for small things to pick up.';
}
$('bag').onclick = () => {
  const open = $('bagList').hidden;
  $('bagList').hidden = !open;
  $('bag').setAttribute('aria-expanded', open);
};
let toastTimer;
function toast(msg) {
  $('toast').textContent = msg; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => ($('toast').hidden = true), 2600);
}

$('mode').onclick = () => { state.night = !state.night; applyMode(); };
const turn = (dir) => {
  stopTour();
  const off = camera.position.clone().sub(controls.target).applyAxisAngle(new V3(0, 1, 0), dir * L);
  tween = { t: 0, fromT: controls.target.clone(), toT: controls.target.clone(), fromP: camera.position.clone(), toP: controls.target.clone().add(off), fromZ: camera.zoom, toZ: camera.zoom };
};
$('turnL').onclick = () => turn(-1);
$('turnR').onclick = () => turn(1);
$('lights').onclick = () => { state.lights = !state.lights; applyMode(); sfx('switch_002'); };
$('rain').onclick = () => { state.rain = !state.rain; applyMode(); updateAudio(); };
$('sound').onclick = () => { state.sound = !state.sound; updateAudio(); };
$('reset').onclick = async () => {
  stopTour(); select(null);
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
  await Promise.all(Object.keys(rooms).map((k) => buildRoom(k, defaultLayout(k))));
  state.bag = []; renderBag(); applyLights(); fillObjects(); updateAudio();
  focus('all');
};
$('help').onclick = () => $('helpDialog').showModal();

// ---------- people ----------
const people = [];
const PEOPLE_KEY = 'ember-rooms-people-v1';
let follow = null;
function loadPeople() { try { return JSON.parse(localStorage.getItem(PEOPLE_KEY)) || {}; } catch { return {}; } }
function savePeople() {
  const data = Object.fromEntries(people.map((c) => [c.def.id, { bio: c.bio, traits: c.t }]));
  try { localStorage.setItem(PEOPLE_KEY, JSON.stringify(data)); } catch { /* private mode: personality just won't persist */ }
}
const person = () => people.find((c) => c.def.id === $('charSel').value) ?? people[0];
function renderPerson() {
  const c = person();
  if (!c) return;
  $('charBio').value = c.bio;
  $('traits').innerHTML = TRAITS.map(([k, label]) =>
    `<label class="trait"><span>${label}</span><input type="range" min="0" max="100" value="${Math.round(c.t[k] * 100)}" data-trait="${k}"></label>`).join('');
  $('charPause').textContent = c.paused ? '▷ Carry on' : '❚❚ Pause';
  $('charFollow').setAttribute('aria-pressed', follow === c);
}
function poke(c) {
  c.command(async () => { c.faceCamera(); c.sayFrom('poke'); await c.play('wave'); });
}
$('traits').addEventListener('input', (e) => {
  const k = e.target.dataset.trait;
  if (k) { person().t[k] = e.target.value / 100; savePeople(); }
});
$('charBio').addEventListener('change', (e) => { person().bio = e.target.value; savePeople(); });
$('charRead').onclick = () => {
  const c = person();
  c.bio = $('charBio').value;
  c.t = traitsFromText(c.bio, c.t);
  savePeople(); renderPerson();
  c.say('Got it. That sounds like me.');
  setStatus(`${c.name}'s personality updated`);
};
$('charSel').onchange = renderPerson;
$('charCall').onclick = () => {
  const c = person(), key = $('roomSel').value;
  c.command(async () => { await c.goToRoom(key); c.faceCamera(); c.say('You called?'); });
};
$('charWave').onclick = () => poke(person());
$('charArrange').onclick = () => {
  const c = person(), key = $('roomSel').value;
  c.command(async () => { await c.goToRoom(key); for (let i = 0; i < 3; i++) await c.rearrange(); c.say('How about that?'); });
  setStatus(`${c.name} is making the ${ROOMS[key].label.toLowerCase()} their own`);
};
$('charPause').onclick = () => { const c = person(); c.paused = !c.paused; renderPerson(); };
$('charFollow').onclick = () => {
  follow = follow === person() ? null : person();
  if (follow) flyTo(follow.worldPos().add(new V3(0, 0.5, 0)), 2.1);
  renderPerson();
};
setInterval(() => { const c = person(); if (c && state.mode === 'people') $('charDoing').textContent = `${c.name} is ${c.doing}.`; }, 500);

async function startPeople() {
  const saved = loadPeople();
  const heading = () => Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
  const api = { rooms, ROOMS, state, act, moveItem, save, sfx, human, route, STAIRS, people, heading };
  for (const def of CHARACTERS) {
    const c = await new Character(api, def, saved[def.id]).load();
    c.placeIn(def.home);
    people.push(c);
    c.live();
  }
  $('charSel').innerHTML = people.map((c) => `<option value="${c.def.id}">${c.name}</option>`).join('');
}

function tickClock() {
  const d = new Date(), h = d.getHours();
  const part = h < 5 ? 'Late night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Late night';
  $('clock').textContent = `${part} · ${d.toTimeString().slice(0, 5)}`;
}
setInterval(tickClock, 10000);
tickClock();

// ---------- go ----------
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  stepTween(dt);
  cutaway();
  for (const c of people) c.update(dt, camera);
  placeLinkCard();
  placeCharMenu();
  if (follow && !tween) {
    const d = follow.worldPos().add(new V3(0, 0.5, 0)).sub(controls.target).multiplyScalar(Math.min(1, dt * 3));
    controls.target.add(d); camera.position.add(d);
  }
  if (!tween) controls.update();
  for (const w of allItems()) {
    const d = w.userData;
    for (const p of d.parts) {
      p.cur += ((d.open ? 1 : 0) - p.cur) * Math.min(1, dt * 7);
      if (p.kind === 'slide') p.node.position.copy(p.base).addScaledVector(p.off, p.cur);
      else p.node.rotation.y = p.angle * p.cur;
    }
  }
  drawWindow();
  composer.render();
});

applyMode();
const saved = loadSaved();
const firstRoommates = fetch('/state/roommates').then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => FALLBACK_ROOMMATES);
Promise.all([...BASE_ROOMS.map((k) => buildRoom(k, saved[k] ?? DEFAULT_LAYOUT[k])), firstRoommates.then((list) => { mates = list; return applyRoommates(list); })])
  .then(() => {
    frameHome(true);
    applyLights(); renderBag(); setMode('discover'); focus('all'); $('loading').classList.add('done');
    listenRoommates();
    return startPeople();
  })
  .catch((err) => { $('loading').textContent = 'Could not load the models. ' + err.message; console.error(err); });
