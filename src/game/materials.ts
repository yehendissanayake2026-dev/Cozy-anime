import * as THREE from 'three/webgpu';
import {
  color,
  cos,
  float,
  mix,
  normalLocal,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  step,
  time,
  uniform,
  vec3,
  vertexColor,
} from 'three/tsl';

export const INK_HEX = '#1c2328';

export function createWorldUniforms() {
  return {
    zenithColor: uniform(new THREE.Color('#47b9ad')),
    horizonColor: uniform(new THREE.Color('#9de8d8')),
    bottomColor: uniform(new THREE.Color('#7cc9bd')),
    cloudColor: uniform(new THREE.Color('#dcf8ef')),
    sunDir: uniform(new THREE.Vector3(0.45, 0.72, 0.52).normalize()),
    sunColor: uniform(new THREE.Color('#f4fffa')),
    waterShallow: uniform(new THREE.Color('#44c3d4')),
    waterDeep: uniform(new THREE.Color('#237f9c')),
    windowGlow: uniform(0.25),
    warmTint: uniform(new THREE.Color('#ffffff')),
  };
}

export type WorldUniforms = ReturnType<typeof createWorldUniforms>;

// Shared 3-band stepped anime/comic toon gradient map (RGBA for WebGPU + WebGL2 safety)
let _toonGradient: THREE.DataTexture | null = null;
export function getToonGradientMap(): THREE.DataTexture {
  if (_toonGradient) return _toonGradient;
  // 4 crisp stepped bands: deep shadow, cool mid-shadow, soft mid, lit highlight
  const bands = [108, 168, 224, 255];
  const data = new Uint8Array(bands.length * 4);
  for (let i = 0; i < bands.length; i++) {
    const v = bands[i];
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, bands.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  _toonGradient = tex;
  return tex;
}

/** Creates a crisp stepped cel-shaded toon material. */
export function createCelMaterial(
  hex: string,
  opts?: {
    map?: THREE.Texture;
    side?: THREE.Side;
    transparent?: boolean;
    opacity?: number;
  },
): THREE.MeshToonNodeMaterial {
  const params: Record<string, unknown> = {
    color: opts?.map ? '#ffffff' : hex,
    gradientMap: getToonGradientMap(),
    side: opts?.side ?? THREE.FrontSide,
    transparent: opts?.transparent ?? false,
    opacity: opts?.opacity ?? 1,
  };
  if (opts?.map) {
    params.map = opts.map;
  }
  const mat = new THREE.MeshToonNodeMaterial(params);
  return mat;
}

/** Creates a reusable inverted-hull ink outline material using TSL vertex extrusion. */
const _outlineMatCache = new Map<number, THREE.MeshBasicNodeMaterial>();
export function getInkOutlineMaterial(thickness = 0.045): THREE.MeshBasicNodeMaterial {
  const key = Math.round(thickness * 1000);
  const existing = _outlineMatCache.get(key);
  if (existing) return existing;

  const mat = new THREE.MeshBasicNodeMaterial({
    color: INK_HEX,
    side: THREE.BackSide,
  });
  mat.positionNode = positionLocal.add(normalLocal.mul(float(thickness)));
  _outlineMatCache.set(key, mat);
  return mat;
}

const _edgeLineMat = new THREE.LineBasicNodeMaterial({
  color: INK_HEX,
});

/** Attaches a crisp comic inverted-hull silhouette outline child onto a mesh. */
export function addInkOutline(mesh: THREE.Mesh, thickness = 0.04): THREE.Mesh {
  const outline = new THREE.Mesh(mesh.geometry, getInkOutlineMaterial(thickness));
  outline.castShadow = false;
  outline.receiveShadow = false;
  outline.renderOrder = -1;
  mesh.add(outline);
  return outline;
}

/** Attaches crisp hand-drawn crease-angle ink linework to architectural meshes. */
export function addInkEdges(mesh: THREE.Mesh, thresholdAngle = 22): THREE.LineSegments {
  const edges = new THREE.EdgesGeometry(mesh.geometry, thresholdAngle);
  const lines = new THREE.LineSegments(edges, _edgeLineMat);
  lines.renderOrder = 1;
  mesh.add(lines);
  return lines;
}

/** Creates a soft-edged comic contact shadow disc texture. */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(28, 35, 40, 0.34)';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.44, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Subtle concrete wall texture with hand-inked cracks, seams & faint brick patches. */
export function createConcreteWallTexture(baseHex = '#a6a8a0'): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle horizontal concrete pour seams
  ctx.strokeStyle = 'rgba(28, 35, 40, 0.25)';
  ctx.lineWidth = 2;
  for (let y = 64; y < size; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  // Hand-drawn comic stone/plaster patch rectangles
  ctx.strokeStyle = 'rgba(28, 35, 40, 0.55)';
  ctx.lineWidth = 2.2;
  const rects = [
    [32, 86, 26, 14],
    [68, 108, 18, 12],
    [164, 152, 24, 14],
    [192, 42, 20, 11],
  ];
  for (const [x, y, w, h] of rects) {
    ctx.strokeRect(x, y, w, h);
  }

  // Faint drip stain under top lip
  ctx.fillStyle = 'rgba(46, 58, 60, 0.14)';
  ctx.fillRect(0, 0, size, 12);
  ctx.fillRect(46, 12, 8, 22);
  ctx.fillRect(142, 12, 6, 18);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Draw stylized geometric fictional glyphs (matching reference screenshot's harbor signage). */
function drawFictionalGlyphs(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  count: number,
  size: number,
  colorHex: string,
  vertical = false,
): void {
  ctx.strokeStyle = colorHex;
  ctx.fillStyle = colorHex;
  ctx.lineCap = 'square';
  ctx.lineWidth = Math.max(2.5, size * 0.14);

  const patterns = [
    // Square + vertical stem + cap
    (ox: number, oy: number, s: number) => {
      ctx.strokeRect(ox + s * 0.15, oy + s * 0.18, s * 0.7, s * 0.34);
      ctx.beginPath();
      ctx.moveTo(ox + s * 0.5, oy + s * 0.52);
      ctx.lineTo(ox + s * 0.5, oy + s * 0.86);
      ctx.moveTo(ox + s * 0.14, oy + s * 0.84);
      ctx.lineTo(ox + s * 0.86, oy + s * 0.84);
      ctx.stroke();
    },
    // Crossbar + top bar
    (ox: number, oy: number, s: number) => {
      ctx.beginPath();
      ctx.moveTo(ox + s * 0.16, oy + s * 0.2);
      ctx.lineTo(ox + s * 0.84, oy + s * 0.2);
      ctx.moveTo(ox + s * 0.5, oy + s * 0.2);
      ctx.lineTo(ox + s * 0.5, oy + s * 0.82);
      ctx.moveTo(ox + s * 0.12, oy + s * 0.52);
      ctx.lineTo(ox + s * 0.88, oy + s * 0.52);
      ctx.moveTo(ox + s * 0.22, oy + s * 0.82);
      ctx.lineTo(ox + s * 0.78, oy + s * 0.82);
      ctx.stroke();
    },
    // Bracketed box
    (ox: number, oy: number, s: number) => {
      ctx.beginPath();
      ctx.moveTo(ox + s * 0.2, oy + s * 0.2);
      ctx.lineTo(ox + s * 0.82, oy + s * 0.2);
      ctx.lineTo(ox + s * 0.82, oy + s * 0.5);
      ctx.lineTo(ox + s * 0.2, oy + s * 0.5);
      ctx.lineTo(ox + s * 0.2, oy + s * 0.82);
      ctx.lineTo(ox + s * 0.82, oy + s * 0.82);
      ctx.stroke();
    },
    // Double bars + dot
    (ox: number, oy: number, s: number) => {
      ctx.strokeRect(ox + s * 0.18, oy + s * 0.18, s * 0.64, s * 0.64);
      ctx.fillRect(ox + s * 0.4, oy + s * 0.4, s * 0.2, s * 0.2);
    },
  ];

  for (let i = 0; i < count; i++) {
    const ox = vertical ? x : x + i * size * 1.18;
    const oy = vertical ? y + i * size * 1.18 : y;
    patterns[i % patterns.length](ox, oy, size);
  }
}

/** Red backpack texture with bold crisp white glyph mark. */
export function createBackpackGlyphTexture(bgHex = '#ba4438'): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle pocket flap line
  ctx.strokeStyle = 'rgba(28, 35, 40, 0.55)';
  ctx.lineWidth = 6;
  ctx.strokeRect(18, 18, size - 36, size - 36);

  drawFictionalGlyphs(ctx, 56, 62, 1, 144, '#f7f5ee');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Overpass steel plaque texture (seafoam-teal background + white glyphs + blue plate). */
export function createOverpassSignTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#50b494';
  ctx.fillRect(0, 0, w, h);

  // Subtle girder ribs
  ctx.fillStyle = 'rgba(28, 35, 40, 0.14)';
  ctx.fillRect(0, 0, w, 12);
  ctx.fillRect(0, h - 12, w, 12);

  drawFictionalGlyphs(ctx, 48, 34, 4, 58, '#f3f7f2');

  // Little blue route sign emblem
  ctx.fillStyle = '#2d7fb8';
  ctx.strokeStyle = '#1c2328';
  ctx.lineWidth = 5;
  ctx.fillRect(352, 26, 98, 76);
  ctx.strokeRect(352, 26, 98, 76);
  ctx.fillStyle = '#e7f4f8';
  ctx.fillRect(364, 42, 74, 16);
  ctx.fillRect(364, 68, 52, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Drydocked boat hull texture (off-white upper, vivid cyan lower stripe, bold black glyphs). */
export function createBoatHullTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#eeede5';
  ctx.fillRect(0, 0, w, h);

  // Vivid cyan hull waterline stripe
  ctx.fillStyle = '#32b0d2';
  ctx.fillRect(0, 148, w, 108);

  // Crisp ink waterline divider
  ctx.strokeStyle = INK_HEX;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(0, 148);
  ctx.lineTo(w, 148);
  ctx.stroke();

  drawFictionalGlyphs(ctx, 76, 42, 3, 78, INK_HEX);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Mustard-ochre sliding workshop door texture with wood panel ink lines & glyph. */
export function createWorkshopDoorTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 384;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#dba041';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = INK_HEX;
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  // Horizontal panel slats
  ctx.strokeStyle = 'rgba(28, 35, 40, 0.25)';
  ctx.lineWidth = 4;
  for (let y = 64; y < h; y += 64) {
    ctx.beginPath();
    ctx.moveTo(12, y);
    ctx.lineTo(w - 12, y);
    ctx.stroke();
  }

  drawFictionalGlyphs(ctx, 76, 92, 2, 92, '#f8f3e6', true);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Cream electrical utility box texture with vents & vertical black stencil. */
export function createUtilityBoxTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e1dfd3';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = INK_HEX;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, size - 16, size - 16);
  ctx.beginPath();
  ctx.moveTo(size / 2, 8);
  ctx.lineTo(size / 2, size - 8);
  ctx.stroke();

  // Vent louvers
  ctx.fillStyle = '#6f7978';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(28, 38 + i * 14, 72, 6);
  }
  drawFictionalGlyphs(ctx, 168, 48, 3, 42, INK_HEX, true);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Striped awning texture with bold comic ink outlines. */
export function createAwningTexture(stripeA: string, stripeB: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const stripeCount = 8;
  const w = canvas.width / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? stripeA : stripeB;
    ctx.fillRect(i * w, 0, w + 1, canvas.height);
    ctx.strokeStyle = INK_HEX;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(i * w, 0);
    ctx.lineTo(i * w, canvas.height);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(28, 35, 40, 0.2)';
  ctx.fillRect(0, canvas.height - 18, canvas.width, 18);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp comic speech-bubble emoji sprite texture with bold dark ink outline. */
export function createEmojiSpriteTexture(emoji: string, bg = '#f7f6f0'): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Hard offset ink shadow
  ctx.fillStyle = INK_HEX;
  ctx.beginPath();
  ctx.arc(size / 2 + 4, size / 2 + 3, 44, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = bg;
  ctx.strokeStyle = INK_HEX;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2 - 2, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.moveTo(size / 2 - 12, size / 2 + 35);
  ctx.lineTo(size / 2, size / 2 + 54);
  ctx.lineTo(size / 2 + 12, size / 2 + 35);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.font = '46px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, size / 2, size / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** TSL Mint-Teal Coastal Sky Dome with crisp diagonal cel-shaded cloud streaks! */
export function createSkyMaterial(u: WorldUniforms): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;
  mat.depthWrite = false;
  mat.fog = false;

  const dir = positionLocal.normalize();
  const upGrad = smoothstep(float(-0.12), float(0.62), dir.y);
  const lowerGrad = smoothstep(float(-0.7), float(0.08), dir.y);
  const baseSky = mix(
    mix(u.bottomColor, u.horizonColor, lowerGrad),
    u.zenithColor,
    upGrad,
  );

  // Crisp diagonal anime cloud ribbons sweeping across the mint-teal sky
  const diag = dir.x.mul(7.5).add(dir.z.mul(4.8)).sub(dir.y.mul(13.5));
  const drift = sin(diag.add(time.mul(0.05))).mul(0.5).add(0.5);
  const drift2 = cos(dir.x.mul(11.0).sub(dir.y.mul(16.0)).add(dir.z.mul(6.2))).mul(0.5).add(0.5);
  const bandRaw = drift.mul(0.68).add(drift2.mul(0.32));
  const cloudMask = step(float(0.69), bandRaw).mul(smoothstep(float(-0.04), float(0.16), dir.y));

  mat.colorNode = mix(baseSky, u.cloudColor, cloudMask.mul(0.82));
  return mat;
}

/** TSL Stepped Cel Terrain Material (cool slate-teal roads, muted coastal greens, ink edges). */
export function createTerrainMaterial(u: WorldUniforms): THREE.MeshToonNodeMaterial {
  const mat = new THREE.MeshToonNodeMaterial({
    vertexColors: true,
    gradientMap: getToonGradientMap(),
  });

  // Subtle cel posterized painterly variation
  const p = positionWorld.mul(0.38);
  const macro = sin(p.x.mul(1.8).add(p.z.mul(1.5)))
    .mul(cos(p.y.mul(1.6).sub(p.x.mul(0.9))))
    .mul(0.03)
    .add(0.99);

  mat.colorNode = vertexColor().mul(macro).mul(u.warmTint);
  return mat;
}

/** TSL Cel-Shaded Animated Coastal Water with crisp foam crest bands. */
export function createWaterMaterial(u: WorldUniforms): THREE.MeshToonNodeMaterial {
  const mat = new THREE.MeshToonNodeMaterial({
    gradientMap: getToonGradientMap(),
    transparent: true,
    opacity: 0.94,
  });

  const p = positionLocal.mul(0.55);
  const w1 = sin(p.x.mul(3.4).add(time.mul(1.3))).mul(cos(p.z.mul(2.9).sub(time.mul(1.0))));
  const wave = w1.mul(0.055);
  mat.positionNode = positionLocal.add(normalLocal.mul(wave));

  const band = sin(p.x.mul(4.8).add(p.z.mul(3.6)).sub(time.mul(1.5))).mul(0.5).add(0.5);
  const shallowBand = step(float(0.45), band);
  const foamBand = step(float(0.86), band);

  const waterCol = mix(u.waterDeep, u.waterShallow, shallowBand.mul(0.72));
  mat.colorNode = mix(waterCol, u.cloudColor, foamBand.mul(0.65));
  return mat;
}

/** TSL Swaying cel-shaded foliage. */
export function createFoliageMaterial(baseHex: string, swayAmp = 0.08): THREE.MeshToonNodeMaterial {
  const mat = createCelMaterial(baseHex);
  const phase = positionWorld.x.mul(0.6).add(positionWorld.z.mul(0.5));
  const sway = sin(time.mul(1.6).add(phase)).mul(swayAmp);
  const mask = positionLocal.y.clamp(0, 1.4);
  mat.positionNode = positionLocal.add(vec3(sway.mul(mask), float(0), sway.mul(0.35).mul(mask)));
  return mat;
}

/** Warm emissive window / lantern glass controlled by sunset progression. */
export function createWindowMaterial(u: WorldUniforms, tintHex = '#ffe29c'): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.color = new THREE.Color(tintHex);
  mat.roughness = 0.4;
  mat.emissiveNode = color(new THREE.Color(tintHex)).mul(u.windowGlow);
  return mat;
}

export interface DayPalette {
  zenith: THREE.Color;
  horizon: THREE.Color;
  bottom: THREE.Color;
  cloudColor: THREE.Color;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  keyColor: THREE.Color;
  keyIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  waterShallow: THREE.Color;
  waterDeep: THREE.Color;
  windowGlow: number;
  warmTint: THREE.Color;
  fogColor: THREE.Color;
}

// Default Morning matches the attached messenger.abeto.co screenshot!
const MORNING: DayPalette = {
  zenith: new THREE.Color('#47b9ad'),
  horizon: new THREE.Color('#9de8d8'),
  bottom: new THREE.Color('#7ec9be'),
  cloudColor: new THREE.Color('#dff8ef'),
  sunDir: new THREE.Vector3(0.45, 0.72, 0.52).normalize(),
  sunColor: new THREE.Color('#f7fff9'),
  keyColor: new THREE.Color('#fcf8ee'),
  keyIntensity: 2.35,
  hemiSky: new THREE.Color('#9be5d9'),
  hemiGround: new THREE.Color('#5a6e70'),
  hemiIntensity: 1.05,
  waterShallow: new THREE.Color('#3ebdd0'),
  waterDeep: new THREE.Color('#217694'),
  windowGlow: 0.25,
  warmTint: new THREE.Color('#ffffff'),
  fogColor: new THREE.Color('#95dfd1'),
};

const GOLDEN: DayPalette = {
  zenith: new THREE.Color('#48a3a8'),
  horizon: new THREE.Color('#e6dfd0'),
  bottom: new THREE.Color('#c7c5b4'),
  cloudColor: new THREE.Color('#faf1df'),
  sunDir: new THREE.Vector3(0.76, 0.46, 0.44).normalize(),
  sunColor: new THREE.Color('#ffe8bc'),
  keyColor: new THREE.Color('#ffe4b5'),
  keyIntensity: 2.55,
  hemiSky: new THREE.Color('#c9dfd6'),
  hemiGround: new THREE.Color('#5e625c'),
  hemiIntensity: 0.92,
  waterShallow: new THREE.Color('#4cb6bd'),
  waterDeep: new THREE.Color('#22637f'),
  windowGlow: 0.85,
  warmTint: new THREE.Color('#fff5e6'),
  fogColor: new THREE.Color('#d4dfd2'),
};

const SUNSET: DayPalette = {
  zenith: new THREE.Color('#2f5e74'),
  horizon: new THREE.Color('#e8a388'),
  bottom: new THREE.Color('#6a6c7c'),
  cloudColor: new THREE.Color('#fad2bf'),
  sunDir: new THREE.Vector3(0.86, 0.24, -0.28).normalize(),
  sunColor: new THREE.Color('#ffb57e'),
  keyColor: new THREE.Color('#ffb682'),
  keyIntensity: 2.25,
  hemiSky: new THREE.Color('#8eaab2'),
  hemiGround: new THREE.Color('#454a54'),
  hemiIntensity: 0.8,
  waterShallow: new THREE.Color('#4c8d9e'),
  waterDeep: new THREE.Color('#233f5e'),
  windowGlow: 2.4,
  warmTint: new THREE.Color('#ffeadb'),
  fogColor: new THREE.Color('#c99a8c'),
};

export function sampleDayPalette(t: number, out: DayPalette): void {
  const clamped = Math.max(0, Math.min(1, t));
  const a = clamped < 0.5 ? MORNING : GOLDEN;
  const b = clamped < 0.5 ? GOLDEN : SUNSET;
  const f = clamped < 0.5 ? clamped * 2 : (clamped - 0.5) * 2;
  const smooth = f * f * (3 - 2 * f);

  out.zenith.lerpColors(a.zenith, b.zenith, smooth);
  out.horizon.lerpColors(a.horizon, b.horizon, smooth);
  out.bottom.lerpColors(a.bottom, b.bottom, smooth);
  out.cloudColor.lerpColors(a.cloudColor, b.cloudColor, smooth);
  out.sunDir.lerpVectors(a.sunDir, b.sunDir, smooth).normalize();
  out.sunColor.lerpColors(a.sunColor, b.sunColor, smooth);
  out.keyColor.lerpColors(a.keyColor, b.keyColor, smooth);
  out.keyIntensity = THREE.MathUtils.lerp(a.keyIntensity, b.keyIntensity, smooth);
  out.hemiSky.lerpColors(a.hemiSky, b.hemiSky, smooth);
  out.hemiGround.lerpColors(a.hemiGround, b.hemiGround, smooth);
  out.hemiIntensity = THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, smooth);
  out.waterShallow.lerpColors(a.waterShallow, b.waterShallow, smooth);
  out.waterDeep.lerpColors(a.waterDeep, b.waterDeep, smooth);
  out.windowGlow = THREE.MathUtils.lerp(a.windowGlow, b.windowGlow, smooth);
  out.warmTint.lerpColors(a.warmTint, b.warmTint, smooth);
  out.fogColor.lerpColors(a.fogColor, b.fogColor, smooth);
}
