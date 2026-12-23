export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const PLANET_RADIUS = 24.0;
export const WATER_RADIUS = 23.6;
export const PLAYER_COLLISION_RADIUS = 0.65;

export interface TangentBasis {
  up: Vec3;
  east: Vec3;
  north: Vec3;
}

export interface LandmarkDef {
  id: string;
  name: string;
  npcName: string;
  npcRole: string;
  parcelTitle: string;
  parcelColor: string;
  accentColor: string;
  dir: Vec3;
  radius: number; // solid building footprint radius
  npcOffsetRight: number;
  npcOffsetForward: number;
  npcDir: Vec3; // unit direction where the villager stands
  greetingEmoji: string;
  dialogue: [string, string];
  isHub?: boolean;
}

export interface StampDef {
  id: string;
  name: string;
  dir: Vec3;
  color: string;
}

export interface CircleCollider {
  dir: Vec3;
  radius: number; // surface arc radius in meters
}

export interface PathSegment {
  a: Vec3;
  b: Vec3;
  width: number; // arc width in meters
}

// ---------- Vector math helpers (pure, zero allocations when using out params) ----------

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function lengthSq(v: Vec3): number {
  return v.x * v.x + v.y * v.y + v.z * v.z;
}

export function length(v: Vec3): number {
  return Math.sqrt(lengthSq(v));
}

export function normalize(v: Vec3): Vec3 {
  const len = length(v);
  if (len < 1e-8) return { x: 0, y: 1, z: 0 };
  const inv = 1 / len;
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

export function scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Converts latitude/longitude (degrees) to a unit direction vector. lat=90 is +Y. */
export function latLonToDir(latDeg: number, lonDeg: number): Vec3 {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const cosLat = Math.cos(lat);
  return normalize({
    x: cosLat * Math.sin(lon),
    y: Math.sin(lat),
    z: cosLat * Math.cos(lon),
  });
}

/** Great-circle angular distance (radians) between two unit vectors. */
export function angularDistance(a: Vec3, b: Vec3): number {
  return Math.acos(clamp(dot(a, b), -1, 1));
}

/** Surface arc distance (meters) between two unit vectors on the base sphere. */
export function surfaceDistance(a: Vec3, b: Vec3): number {
  return angularDistance(a, b) * PLANET_RADIUS;
}

/** Builds a smooth orthonormal tangent frame at any point on the sphere. */
export function buildTangentBasis(upDir: Vec3, preferredForward?: Vec3): TangentBasis {
  const up = normalize(upDir);
  let ref = preferredForward ? projectOntoTangent(preferredForward, up) : { x: 0, y: 0, z: 0 };
  if (lengthSq(ref) < 1e-6) {
    // Stable fallback away from pole singularity
    const helper = Math.abs(up.y) > 0.92 ? { x: 0, y: 0, z: -1 } : { x: 0, y: 1, z: 0 };
    ref = projectOntoTangent(helper, up);
  }
  const north = normalize(ref);
  const east = normalize(cross(north, up));
  return { up, east, north };
}

/** Projects a vector onto the tangent plane perpendicular to unit normal `up`. */
export function projectOntoTangent(v: Vec3, up: Vec3): Vec3 {
  const d = dot(v, up);
  return {
    x: v.x - up.x * d,
    y: v.y - up.y * d,
    z: v.z - up.z * d,
  };
}

/** Rotates vector `v` around unit axis `k` by `angle` radians (Rodrigues' formula). */
export function rotateAroundAxis(v: Vec3, k: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kCrossV = cross(k, v);
  const kDotV = dot(k, v);
  return {
    x: v.x * c + kCrossV.x * s + k.x * kDotV * (1 - c),
    y: v.y * c + kCrossV.y * s + k.y * kDotV * (1 - c),
    z: v.z * c + kCrossV.z * s + k.z * kDotV * (1 - c),
  };
}

/**
 * Moves a unit direction `dir` along a tangent velocity vector `tangentDelta` (arc meters),
 * also parallel-transporting the `facing` tangent vector so orientation never flips or drifts.
 */
export function stepOnSphere(
  dir: Vec3,
  facing: Vec3,
  tangentDelta: Vec3,
): { dir: Vec3; facing: Vec3 } {
  const up = normalize(dir);
  const tangent = projectOntoTangent(tangentDelta, up);
  const dist = length(tangent);
  if (dist < 1e-6) {
    return { dir: up, facing: normalize(projectOntoTangent(facing, up)) };
  }
  const angle = dist / PLANET_RADIUS;
  const moveDir = scale(tangent, 1 / dist);
  const axis = normalize(cross(up, moveDir));
  const nextDir = normalize(rotateAroundAxis(up, axis, angle));
  const transportedFacing = projectOntoTangent(rotateAroundAxis(facing, axis, angle), nextDir);
  return {
    dir: nextDir,
    facing: lengthSq(transportedFacing) > 1e-6 ? normalize(transportedFacing) : moveDir,
  };
}

/**
 * Computes signed angle (radians) from `facing` toward the great-circle path to `targetDir`.
 * 0 = straight ahead, +PI/2 = right, -PI/2 = left.
 */
export function bearingToTarget(
  posDir: Vec3,
  facing: Vec3,
  targetDir: Vec3,
): number {
  const up = normalize(posDir);
  const fwd = normalize(projectOntoTangent(facing, up));
  const right = normalize(cross(fwd, up));
  const toTarget = projectOntoTangent(targetDir, up);
  if (lengthSq(toTarget) < 1e-6) return 0;
  const targetDirTan = normalize(toTarget);
  return Math.atan2(dot(targetDirTan, right), dot(targetDirTan, fwd));
}

// ---------- Deterministic Planet Geography ----------

export const BAY_CENTER = latLonToDir(-12, 92);
export const BAY_RADIUS_ANGLE = 0.68; // ~16.3m radius cove
export const COVE_CENTER = latLonToDir(-64, -22);
export const COVE_RADIUS_ANGLE = 0.44; // smaller tranquil tide lagoon

export const POST_OFFICE_DIR = latLonToDir(86, 180);
export const SPAWN_DIR = latLonToDir(68, 0);
export const SPAWN_FACING = normalize(projectOntoTangent(sub(latLonToDir(46, 0), SPAWN_DIR), SPAWN_DIR));

function makeNpcDir(center: Vec3, offsetRight: number, offsetForward: number): Vec3 {
  const basis = buildTangentBasis(center, sub({ x: 0, y: 1, z: 0 }, center));
  const delta = add(scale(basis.east, offsetRight), scale(basis.north, offsetForward));
  return stepOnSphere(center, basis.north, delta).dir;
}

const RAW_LANDMARKS: Omit<LandmarkDef, 'npcDir'>[] = [
  {
    id: 'post_office',
    name: 'Central Post Office',
    npcName: 'Postmaster Clem',
    npcRole: 'Head Sorter',
    parcelTitle: 'Satchel Ready',
    parcelColor: '#cf563c',
    accentColor: '#e09f3e',
    dir: POST_OFFICE_DIR,
    radius: 3.1,
    npcOffsetRight: 0,
    npcOffsetForward: -4.2,
    greetingEmoji: '📯',
    dialogue: [
      'Six warm letters for our little world today. Take your time and enjoy the breeze!',
      'Press E when you reach a neighbor to hand over their parcel.',
    ],
    isHub: true,
  },
  {
    id: 'bakery',
    name: 'Morning Crust Bakery',
    npcName: 'Mira',
    npcRole: 'Baker',
    parcelTitle: 'Vanilla Bean Tin',
    parcelColor: '#d97a54',
    accentColor: '#f2b880',
    dir: latLonToDir(54, -36),
    radius: 2.5,
    npcOffsetRight: 2.3,
    npcOffsetForward: 2.1,
    greetingEmoji: '🥐',
    dialogue: [
      'My vanilla beans arrived just as the brioche came out of the oven!',
      'Slip one warm roll into your satchel for the uphill walk to the windmill.',
    ],
  },
  {
    id: 'fountain',
    name: 'Fountain Square',
    npcName: 'Toby',
    npcRole: 'Violinist',
    parcelTitle: 'Sheet Music Roll',
    parcelColor: '#4c8ea3',
    accentColor: '#f4c95d',
    dir: latLonToDir(42, 24),
    radius: 2.1,
    npcOffsetRight: -2.9,
    npcOffsetForward: 1.5,
    greetingEmoji: '🎵',
    dialogue: [
      'A brand new waltz from across the sea! Listen to how sweetly it fits the fountain.',
      'Wave anytime if you want a cheerful tune along the lane.',
    ],
  },
  {
    id: 'windmill',
    name: 'Oakridge Windmill',
    npcName: 'Bram',
    npcRole: 'Miller',
    parcelTitle: 'Canvas Sail Cord',
    parcelColor: '#c98a3b',
    accentColor: '#8db366',
    dir: latLonToDir(26, -104),
    radius: 2.7,
    npcOffsetRight: 2.8,
    npcOffsetForward: 2.3,
    greetingEmoji: '🌾',
    dialogue: [
      'Right on time! The afternoon gusts are picking up and the sails needed fresh cord.',
      'From up here you can watch the clouds curl all the way around our home.',
    ],
  },
  {
    id: 'lighthouse',
    name: 'Harbor Lighthouse',
    npcName: 'Captain Orlo',
    npcRole: 'Keeper',
    parcelTitle: 'Brass Lens Cloth',
    parcelColor: '#c84b44',
    accentColor: '#66b3b8',
    dir: latLonToDir(26, 78),
    radius: 2.4,
    npcOffsetRight: -2.8,
    npcOffsetForward: -1.6,
    greetingEmoji: '⚓',
    dialogue: [
      'Ahoy, courier! With this cloth the beacon will gleam gold across the whole bay tonight.',
      'Mind the tide on the wooden pier—the sailboat loves a gentle wave.',
    ],
  },
  {
    id: 'glasshouse',
    name: 'Glasshouse Meadow',
    npcName: 'Sora',
    npcRole: 'Botanist',
    parcelTitle: 'Bluebell Seed Packet',
    parcelColor: '#6e8c68',
    accentColor: '#b08bd1',
    dir: latLonToDir(22, 168),
    radius: 2.7,
    npcOffsetRight: 2.5,
    npcOffsetForward: 2.6,
    greetingEmoji: '🌷',
    dialogue: [
      'Bluebell seeds from the northern ridge! I kept a sunny bed ready just by the glass.',
      'Come back after sunset to see the lanterns glow through the leaves.',
    ],
  },
  {
    id: 'observatory',
    name: 'Starlight Ridge',
    npcName: 'Pippa',
    npcRole: 'Stargazer',
    parcelTitle: 'Star Chart Folio',
    parcelColor: '#4c5f8f',
    accentColor: '#f3ca6b',
    dir: latLonToDir(-34, -142),
    radius: 2.4,
    npcOffsetRight: 2.3,
    npcOffsetForward: 2.3,
    greetingEmoji: '✨',
    dialogue: [
      'The new constellation charts! Tonight is crystal clear for spotting comet tails.',
      'Thank you for carrying letters across every hill and shore of our tiny planet.',
    ],
  },
];

export const LANDMARKS: LandmarkDef[] = RAW_LANDMARKS.map((l) => {
  // Position each NPC facing outward toward the closest plaza path
  if (l.id === 'post_office') {
    return {
      ...l,
      npcDir: latLonToDir(79.5, 180),
    };
  }
  if (l.id === 'bakery') {
    return { ...l, npcDir: latLonToDir(59, -24) };
  }
  if (l.id === 'fountain') {
    return { ...l, npcDir: latLonToDir(48, 13) };
  }
  if (l.id === 'windmill') {
    return { ...l, npcDir: latLonToDir(33, -95) };
  }
  if (l.id === 'lighthouse') {
    return { ...l, npcDir: latLonToDir(32, 68) };
  }
  if (l.id === 'glasshouse') {
    return { ...l, npcDir: latLonToDir(31, 160) };
  }
  if (l.id === 'observatory') {
    return { ...l, npcDir: latLonToDir(-25, -138) };
  }
  return {
    ...l,
    npcDir: makeNpcDir(l.dir, l.npcOffsetRight, l.npcOffsetForward),
  };
});

export const DELIVERY_STOPS: LandmarkDef[] = LANDMARKS.filter((l) => !l.isHub);

export const BONUS_STAMPS: StampDef[] = [
  { id: 'stamp_plaza', name: 'Sunburst Stamp', dir: latLonToDir(59, 6), color: '#f0b64a' },
  { id: 'stamp_bridge', name: 'Windmill Stamp', dir: latLonToDir(44, -66), color: '#8ec06b' },
  { id: 'stamp_shore', name: 'Anchor Stamp', dir: latLonToDir(40, 56), color: '#4cb0b5' },
  { id: 'stamp_meadow', name: 'Petal Stamp', dir: latLonToDir(52, 138), color: '#c48fd1' },
  { id: 'stamp_ridge', name: 'Comet Stamp', dir: latLonToDir(-4, -124), color: '#e67c5c' },
  { id: 'stamp_south', name: 'Driftwood Stamp', dir: latLonToDir(-18, 152), color: '#f2ca52' },
];

export const PATH_SEGMENTS: PathSegment[] = [
  { a: latLonToDir(74, 0), b: latLonToDir(44, 0), width: 3.4 }, // Hero Coastal Avenue under overpass
  { a: latLonToDir(72, 0), b: latLonToDir(54, -30), width: 1.5 }, // Post Office -> Bakery
  { a: latLonToDir(72, 0), b: latLonToDir(44, 22), width: 1.5 }, // Post Office -> Fountain
  { a: latLonToDir(54, -30), b: latLonToDir(44, 22), width: 1.35 }, // Bakery -> Fountain
  { a: latLonToDir(54, -30), b: latLonToDir(28, -98), width: 1.35 }, // Bakery -> Windmill
  { a: latLonToDir(44, 22), b: latLonToDir(29, 72), width: 1.35 }, // Fountain -> Lighthouse
  { a: latLonToDir(72, 0), b: latLonToDir(30, 165), width: 1.3 }, // Post Office -> Glasshouse
  { a: latLonToDir(28, -98), b: latLonToDir(-28, -140), width: 1.3 }, // Windmill -> Observatory
  { a: latLonToDir(30, 165), b: latLonToDir(-28, -140), width: 1.25 }, // Glasshouse -> Observatory
];

/** Distance from point `p` (unit dir) to great-circle arc segment (a, b) in meters. */
export function distanceToArcSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const n = cross(a, b);
  const nLen = length(n);
  if (nLen < 1e-6) return surfaceDistance(p, a);
  const abDot = clamp(dot(a, b), -1, 1);
  const abAngle = Math.acos(abDot);
  const nUnit = scale(n, 1 / nLen);

  // Project p onto the great-circle plane
  const proj = projectOntoTangent(p, nUnit);
  if (lengthSq(proj) < 1e-6) {
    return Math.min(surfaceDistance(p, a), surfaceDistance(p, b));
  }
  const c = normalize(proj);
  const acAngle = angularDistance(a, c);
  const cbAngle = angularDistance(c, b);
  if (acAngle + cbAngle <= abAngle + 0.01) {
    return surfaceDistance(p, c);
  }
  return Math.min(surfaceDistance(p, a), surfaceDistance(p, b));
}

export function pathWeightAt(dir: Vec3): number {
  let w = 0;
  // Stone plaza apron around spawn/post office
  const plazaDist = surfaceDistance(dir, latLonToDir(74, 0));
  w = Math.max(w, 1 - smoothstep(4.2, 6.2, plazaDist));

  // Fountain cobblestone ring
  const fountainDist = surfaceDistance(dir, latLonToDir(42, 24));
  w = Math.max(w, 1 - smoothstep(3.4, 5.1, fountainDist));

  // Bakery stoop
  const bakeryDist = surfaceDistance(dir, latLonToDir(54, -36));
  w = Math.max(w, 1 - smoothstep(2.9, 4.4, bakeryDist));

  for (let i = 0; i < PATH_SEGMENTS.length; i++) {
    const seg = PATH_SEGMENTS[i];
    const d = distanceToArcSegment(dir, seg.a, seg.b);
    w = Math.max(w, 1 - smoothstep(seg.width * 0.55, seg.width * 1.15, d));
  }
  return clamp(w, 0, 1);
}

/** Deterministic smooth 3D trigonometric terrain height offset around PLANET_RADIUS. */
export function terrainElevationAt(dir: Vec3): number {
  const x = dir.x;
  const y = dir.y;
  const z = dir.z;

  // Base gentle rolling hills
  let h =
    Math.sin(x * 3.1 + z * 2.4) * 0.28 +
    Math.cos(y * 4.2 - x * 2.8) * 0.22 +
    Math.sin(z * 5.0 + y * 3.3) * 0.12;

  // Flatten the village crown plaza slightly for crisp architecture grounding
  const northFlat = 1 - smoothstep(0.18, 0.55, angularDistance(dir, latLonToDir(76, 0)));
  h = lerp(h, 0.22, northFlat * 0.85);

  // Raise Oakridge Windmill hill gently
  const windmillHill = 1 - smoothstep(0.18, 0.55, angularDistance(dir, latLonToDir(26, -104)));
  h += windmillHill * 0.85;

  // Raise Starlight Ridge observatory bluff
  const ridgeHill = 1 - smoothstep(0.18, 0.52, angularDistance(dir, latLonToDir(-34, -142)));
  h += ridgeHill * 0.72;

  // Raise Harbor Lighthouse cliff slightly above water
  const lhHill = 1 - smoothstep(0.12, 0.32, angularDistance(dir, latLonToDir(26, 78)));
  h = lerp(h, 0.75, lhHill * 0.9);

  // Carve Harbor Bay smoothly below WATER_RADIUS
  const bayAngle = angularDistance(dir, BAY_CENTER);
  const bayMask = 1 - smoothstep(BAY_RADIUS_ANGLE * 0.42, BAY_RADIUS_ANGLE, bayAngle);
  h -= bayMask * 1.48;

  // Carve smaller peaceful south lagoon
  const coveAngle = angularDistance(dir, COVE_CENTER);
  const coveMask = 1 - smoothstep(COVE_RADIUS_ANGLE * 0.38, COVE_RADIUS_ANGLE, coveAngle);
  h -= coveMask * 1.25;

  // Keep paths smoothly above water
  const pWeight = pathWeightAt(dir);
  if (pWeight > 0.05) {
    h = lerp(h, Math.max(h, 0.08), pWeight * 0.65);
  }

  return h;
}

/** Exact terrain sphere radius at unit direction `dir`. */
export function surfaceRadiusAt(dir: Vec3): number {
  return PLANET_RADIUS + terrainElevationAt(normalize(dir));
}

/** Returns true if a unit direction is submerged below the ocean surface. */
export function isWaterAt(dir: Vec3): boolean {
  return surfaceRadiusAt(dir) < WATER_RADIUS - 0.03;
}

/** 3D point sitting flush on the planet surface (with optional radial altitude offset). */
export function surfacePoint(dir: Vec3, altitude = 0): Vec3 {
  const n = normalize(dir);
  const r = surfaceRadiusAt(n) + altitude;
  return scale(n, r);
}

/** Builds static colliders for every landmark building. */
export function getLandmarkColliders(): CircleCollider[] {
  return LANDMARKS.map((l) => ({
    dir: l.dir,
    radius: l.radius,
  }));
}

/**
 * Resolves circle collisions on the curved planet and gently steers out of deep water.
 */
export function resolveSphereCollisions(
  dir: Vec3,
  colliders: CircleCollider[],
  entityRadius = PLAYER_COLLISION_RADIUS,
): Vec3 {
  let cur = normalize(dir);

  // Push out of solid buildings/props
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const d = surfaceDistance(cur, c.dir);
      const minD = c.radius + entityRadius;
      if (d < minD) {
        const pushVec = projectOntoTangent(sub(cur, c.dir), c.dir);
        const pushDir = lengthSq(pushVec) > 1e-6 ? normalize(pushVec) : { x: 0, y: 0, z: 1 };
        const angle = minD / PLANET_RADIUS;
        const axis = normalize(cross(c.dir, pushDir));
        cur = normalize(rotateAroundAxis(c.dir, axis, angle));
      }
    }
  }

  // Keep courier dry out of deep bay water (wading on shallow sandy shore is allowed!)
  const deepWaterThreshold = WATER_RADIUS - 0.24;
  if (surfaceRadiusAt(cur) < deepWaterThreshold) {
    // Push radially away from whichever basin center is closer
    const dBay = angularDistance(cur, BAY_CENTER);
    const dCove = angularDistance(cur, COVE_CENTER);
    const basinCenter = dBay < dCove ? BAY_CENTER : COVE_CENTER;
    const outDir = normalize(projectOntoTangent(sub(cur, basinCenter), basinCenter));
    const stepAngle = 0.015;
    const axis = normalize(cross(basinCenter, outDir));
    for (let k = 0; k < 12; k++) {
      if (surfaceRadiusAt(cur) >= deepWaterThreshold) break;
      cur = normalize(rotateAroundAxis(cur, axis, stepAngle));
    }
  }

  return cur;
}

/** Deterministic PRNG for consistent procedural placement across sessions/tests. */
export function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Returns true if a candidate spot is clear of water, paths, and landmarks. */
export function isClearForProp(dir: Vec3, minLandmarkClearance = 4.6, minPathDist = 0.22): boolean {
  if (surfaceRadiusAt(dir) < WATER_RADIUS + 0.14) return false;
  if (pathWeightAt(dir) > minPathDist) return false;
  if (surfaceDistance(dir, SPAWN_DIR) < 5.0) return false;
  for (let i = 0; i < LANDMARKS.length; i++) {
    const l = LANDMARKS[i];
    if (surfaceDistance(dir, l.dir) < l.radius + minLandmarkClearance) return false;
    if (surfaceDistance(dir, l.npcDir) < 3.4) return false;
  }
  return true;
}
