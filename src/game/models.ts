import * as THREE from 'three/webgpu';
import {
  BAY_CENTER,
  BONUS_STAMPS,
  LANDMARKS,
  LandmarkDef,
  PLANET_RADIUS,
  SPAWN_DIR,
  SPAWN_FACING,
  Vec3,
  WATER_RADIUS,
  add,
  buildTangentBasis,
  isClearForProp,
  latLonToDir,
  mulberry32,
  normalize,
  pathWeightAt,
  projectOntoTangent,
  scale,
  smoothstep,
  stepOnSphere,
  sub,
  surfaceDistance,
  surfacePoint,
  surfaceRadiusAt,
  terrainElevationAt,
} from './planet';
import { COURIER_OUTFITS, CourierOutfit } from './state';
import {
  INK_HEX,
  WorldUniforms,
  addInkEdges,
  addInkOutline,
  createAwningTexture,
  createBackpackGlyphTexture,
  createBoatHullTexture,
  createCelMaterial,
  createConcreteWallTexture,
  createContactShadowTexture,
  createEmojiSpriteTexture,
  createFoliageMaterial,
  createOverpassSignTexture,
  createTerrainMaterial,
  createUtilityBoxTexture,
  createWaterMaterial,
  createWindowMaterial,
  createWorkshopDoorTexture,
} from './materials';

export interface AnimatedNpc {
  def: LandmarkDef;
  group: THREE.Group;
  bodyGroup: THREE.Group;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  markerGroup: THREE.Group;
  envelopeMesh: THREE.Mesh;
  waveSprite: THREE.Sprite;
  waveTimer: number;
  basePhase: number;
  bounceVelocity: number;
  bounceY: number;
}

export interface CourierRig {
  root: THREE.Group;
  visual: THREE.Group;
  body: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  scarfTail: THREE.Object3D;
  shadowDisc: THREE.Mesh;
  waveSprite: THREE.Sprite;
  setOutfit: (outfit: CourierOutfit) => void;
}

export interface StampVisual {
  id: string;
  dir: Vec3;
  group: THREE.Group;
  collected: boolean;
  phase: number;
}

export interface CloudItem {
  group: THREE.Group;
  axis: THREE.Vector3;
  speed: number;
  baseRadius: number;
  bobPhase: number;
}

export interface WorldHandles {
  planetGroup: THREE.Group;
  terrainMesh: THREE.Mesh;
  waterMesh: THREE.Mesh;
  windmillBlades: THREE.Group | null;
  lighthouseBeam: THREE.Group | null;
  sailboat: THREE.Group | null;
  boatBasePos: THREE.Vector3;
  boatUp: THREE.Vector3;
  smokePuffs: { mesh: THREE.Mesh; age: number; origin: THREE.Vector3; up: THREE.Vector3 }[];
  npcs: Map<string, AnimatedNpc>;
  stamps: StampVisual[];
  clouds: CloudItem[];
  shadowTex: THREE.CanvasTexture;
  windowMat: THREE.MeshStandardNodeMaterial;
  dispose: () => void;
}

/** Orients an Object3D so its local +Y aligns with radial up and +Z faces `forwardDir`. */
export function placeOnSphere(
  obj: THREE.Object3D,
  dir: Vec3,
  forwardDir?: Vec3,
  altitude = 0,
): void {
  const n = normalize(dir);
  const pos = surfacePoint(n, altitude);
  obj.position.set(pos.x, pos.y, pos.z);

  const basis = buildTangentBasis(n, forwardDir);
  const up = new THREE.Vector3(basis.up.x, basis.up.y, basis.up.z);
  const fwd = new THREE.Vector3(basis.north.x, basis.north.y, basis.north.z);
  const right = new THREE.Vector3().crossVectors(up, fwd).normalize();
  fwd.crossVectors(right, up).normalize();

  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, fwd));
}

function createContactShadow(shadowTex: THREE.CanvasTexture, radius: number, opacity = 0.72): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicNodeMaterial({
    map: shadowTex,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.04;
  mesh.renderOrder = 2;
  return mesh;
}

/** Builds the curved planet terrain painted in muted coastal greens, cool slate asphalt roads & crisp ink curbs. */
function buildTerrainMesh(uniforms: WorldUniforms): THREE.Mesh {
  const geo = new THREE.SphereGeometry(1, 96, 64);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);

  const cDeep = new THREE.Color('#276c7d');
  const cShore = new THREE.Color('#b8c3b8'); // weathered seawall gravel
  const cGrassA = new THREE.Color('#669b78'); // muted coastal sage-green
  const cGrassB = new THREE.Color('#7aad7f');
  const cHill = new THREE.Color('#8ab57c');
  const cRoad = new THREE.Color('#6a8990'); // slate-blue asphalt lane from screenshot!
  const cCurb = new THREE.Color('#b8bcb2'); // pale concrete sidewalk border
  const cInkEdge = new THREE.Color('#38474c');
  const tmpColor = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const dir = normalize({ x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i) });
    const elev = terrainElevationAt(dir);
    const r = PLANET_RADIUS + elev;
    pos.setXYZ(i, dir.x * r, dir.y * r, dir.z * r);

    const waterRel = r - WATER_RADIUS;
    if (waterRel < -0.14) {
      tmpColor.copy(cDeep);
    } else if (waterRel < 0.1) {
      tmpColor.lerpColors(cDeep, cShore, smoothstep(-0.14, 0.1, waterRel));
    } else {
      const grassMix = smoothstep(0.1, 0.25, waterRel);
      const slopeTint = 0.5 + 0.5 * Math.sin(dir.x * 4.5 - dir.z * 3.8 + dir.y * 2.5);
      tmpColor.lerpColors(cGrassA, cGrassB, slopeTint);
      tmpColor.lerp(cHill, smoothstep(0.4, 1.0, elev) * 0.45);
      tmpColor.lerpColors(cShore, tmpColor, grassMix);
    }

    // Crisp slate-blue coastal road with pale concrete curb trim
    const pw = pathWeightAt(dir);
    if (pw > 0.08) {
      if (pw < 0.22) {
        tmpColor.lerp(cInkEdge, 0.65);
      } else if (pw < 0.42) {
        tmpColor.lerp(cCurb, smoothstep(0.22, 0.36, pw) * 0.92);
      } else {
        tmpColor.lerp(cRoad, smoothstep(0.42, 0.62, pw) * 0.95);
      }
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, createTerrainMaterial(uniforms));
  mesh.receiveShadow = true;
  mesh.name = 'planet_terrain';
  return mesh;
}

/** Builds a clean comic-outlined concrete box helper. */
function makeInkedBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  edgeThreshold = 20,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  addInkEdges(mesh, edgeThreshold);
  return mesh;
}

/**
 * Builds the iconic coastal street vignette straight ahead of spawn (matching the screenshot!):
 *  - Towering seafoam-teal steel pedestrian overpass arching over the road
 *  - Left side: Concrete retaining wall, exterior stairs, steel handrails, cream utility box, AC unit, power pole
 *  - Right side: Dockside concrete workshop, mustard sliding door, lifebuoy, crates, huge drydocked cyan boat!
 */
function buildHeroAlleyCorridor(
  parent: THREE.Group,
  concreteTex: THREE.CanvasTexture,
  utilityTex: THREE.CanvasTexture,
  doorTex: THREE.CanvasTexture,
  boatTex: THREE.CanvasTexture,
  overpassSignTex: THREE.CanvasTexture,
  windowMat: THREE.MeshStandardNodeMaterial,
): void {
  const concreteMat = createCelMaterial('#a8aba2', { map: concreteTex });
  const concreteLightMat = createCelMaterial('#c5c7bd');
  const darkMetalMat = createCelMaterial('#425156');
  const steelTealMat = createCelMaterial('#50b494');
  const steelTealDarkMat = createCelMaterial('#3e8f77');
  const oliveCrateMat = createCelMaterial('#6e8268');
  const plumCrateMat = createCelMaterial('#594e5e');
  const buoyOrangeMat = createCelMaterial('#d95f38');
  const buoyWhiteMat = createCelMaterial('#f3f1e8');
  const railMat = createCelMaterial('#6e7c82');
  const wireMat = new THREE.LineBasicNodeMaterial({ color: INK_HEX });

  // Build exact meter-spaced offsets from SPAWN_DIR facing SPAWN_FACING (south).
  // rightVec = cross(north, up) points RIGHT on screen when looking down the lane!
  const spawnBasis = buildTangentBasis(SPAWN_DIR, SPAWN_FACING);
  const placeOffset = (rightM: number, forwardM: number) => {
    const delta = add(scale(spawnBasis.east, rightM), scale(spawnBasis.north, forwardM));
    return stepOnSphere(SPAWN_DIR, spawnBasis.north, delta);
  };

  // ----- 1. Iconic Seafoam-Teal Pedestrian Overpass spanning the open road -----
  const bridgePt = placeOffset(0, 10.6);
  const bridge = new THREE.Group();

  // Overhead box girder well clear of camera sightline
  const span = makeInkedBox(14.8, 1.35, 2.2, steelTealMat);
  span.position.set(0, 5.2, 0);
  bridge.add(span);

  // Overpass plaque facing the approaching courier (-Z local)
  const signPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(5.2, 1.2),
    createCelMaterial('#ffffff', { map: overpassSignTex }),
  );
  signPlane.position.set(0, 5.2, -1.12);
  signPlane.rotation.y = Math.PI;
  bridge.add(signPlane);

  const signBack = new THREE.Mesh(
    new THREE.PlaneGeometry(5.2, 1.2),
    createCelMaterial('#ffffff', { map: overpassSignTex }),
  );
  signBack.position.set(0, 5.2, 1.12);
  bridge.add(signBack);

  // Under-ribs for crisp steel bridge silhouette
  for (let rx = -5.6; rx <= 5.6; rx += 2.24) {
    const rib = makeInkedBox(0.24, 0.34, 2.38, steelTealDarkMat);
    rib.position.set(rx, 4.4, 0);
    bridge.add(rib);
  }

  // Top deck guardrails
  const railTopF = makeInkedBox(14.8, 0.14, 0.12, darkMetalMat);
  railTopF.position.set(0, 6.26, -1.04);
  const railTopB = railTopF.clone();
  railTopB.position.z = 1.04;
  bridge.add(railTopF, railTopB);

  // Wide-set support columns keeping the entire asphalt lane open!
  for (const sx of [-6.0, 6.0]) {
    const col = makeInkedBox(0.72, 5.6, 0.82, steelTealDarkMat);
    col.position.set(sx, 2.6, 0);
    bridge.add(col);
  }

  // Diagonal stair ramp descending on the RIGHT side (-X in local coords)
  const stairGroup = new THREE.Group();
  stairGroup.position.set(-9.1, 3.1, 0);
  stairGroup.rotation.z = 0.56;
  const stairBeam = makeInkedBox(7.2, 0.58, 1.9, steelTealMat);
  stairGroup.add(stairBeam);
  for (let s = -3.0; s <= 3.0; s += 0.5) {
    const step = makeInkedBox(0.38, 0.14, 1.72, darkMetalMat);
    step.position.set(s, 0.36, 0);
    stairGroup.add(step);
  }
  bridge.add(stairGroup);

  placeOnSphere(bridge, bridgePt.dir, bridgePt.facing, -0.08);
  parent.add(bridge);

  // ----- 2. Right Side: Dockside Workshop Shed (clear apron, door, lifebuoy, crates) -----
  const shedPt = placeOffset(6.5, 6.2);
  const shedBasis = buildTangentBasis(shedPt.dir, shedPt.facing);
  // Face the workshop front wall mostly back toward the approaching courier, angled slightly into the street
  const shedFace = normalize(add(scale(shedBasis.north, -0.9), scale(shedBasis.east, -0.44)));
  const shed = new THREE.Group();

  // Raised concrete dock apron
  const dock = makeInkedBox(6.2, 0.36, 7.2, concreteLightMat);
  dock.position.set(0, 0.18, 0.9);
  shed.add(dock);

  // Main shed body pushed cleanly behind apron front
  const shedWall = makeInkedBox(5.2, 4.4, 4.4, concreteMat);
  shedWall.position.set(-0.1, 2.56, -0.6);
  shed.add(shedWall);

  // Slanted seafoam roof overhang
  const shedRoof = makeInkedBox(5.7, 0.3, 5.0, steelTealDarkMat);
  shedRoof.position.set(-0.1, 4.92, -0.6);
  shedRoof.rotation.z = -0.07;
  shed.add(shedRoof);

  // Horizontal barred vent window (+Z faces toward courier!)
  const ventFrame = makeInkedBox(1.85, 0.68, 0.16, darkMetalMat);
  ventFrame.position.set(-0.2, 3.82, 1.62);
  shed.add(ventFrame);
  for (let bx = -0.66; bx <= 0.66; bx += 0.33) {
    const bar = makeInkedBox(0.08, 0.6, 0.18, concreteLightMat);
    bar.position.set(-0.2 + bx, 3.82, 1.65);
    shed.add(bar);
  }

  // Mustard-ochre sliding workshop door + overhead steel rail
  const door = new THREE.Mesh(
    new THREE.BoxGeometry(1.65, 2.4, 0.14),
    createCelMaterial('#ffffff', { map: doorTex }),
  );
  door.position.set(0.35, 1.56, 1.64);
  addInkEdges(door, 25);
  shed.add(door);

  const doorRail = makeInkedBox(2.9, 0.13, 0.16, darkMetalMat);
  doorRail.position.set(0.05, 2.86, 1.7);
  shed.add(doorRail);

  // Orange-and-white lifebuoy ring hung cleanly to the left of the door (+X local)
  const buoyGroup = new THREE.Group();
  buoyGroup.position.set(1.55, 2.25, 1.72);
  const buoy = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.12, 10, 18), buoyWhiteMat);
  addInkOutline(buoy, 0.036);
  buoyGroup.add(buoy);
  for (let k = 0; k < 4; k++) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.13, 8, 6, 0.65), buoyOrangeMat);
    band.rotation.z = (k * Math.PI) / 2 - 0.32;
    buoyGroup.add(band);
  }
  shed.add(buoyGroup);

  // Blue gooseneck wall lamp above lifebuoy
  const lampCone = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.26, 8), createCelMaterial('#3a90ad'));
  lampCone.position.set(1.55, 3.05, 1.88);
  addInkOutline(lampCone, 0.032);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), windowMat);
  bulb.position.set(1.55, 2.9, 1.88);
  shed.add(lampCone, bulb);

  // Neat dockside olive/plum crates on front apron
  const crate1 = makeInkedBox(1.15, 0.5, 1.35, oliveCrateMat);
  crate1.position.set(0.6, 0.61, 2.95);
  const crate2 = makeInkedBox(0.85, 0.4, 0.78, plumCrateMat);
  crate2.position.set(-0.55, 0.56, 3.1);
  shed.add(crate1, crate2);

  placeOnSphere(shed, shedPt.dir, shedFace, -0.05);
  parent.add(shed);

  // ----- 3. Sleek Drydocked White-and-Cyan Boat Hull on the far right foreground -----
  const boatPt = placeOffset(5.4, 1.9);
  const boatBasis = buildTangentBasis(boatPt.dir, boatPt.facing);
  const boatFace = normalize(add(scale(boatBasis.north, -0.58), scale(boatBasis.east, -0.82)));
  const boatGroup = new THREE.Group();

  // Tapered boat hull built with LatheGeometry rotated horizontally along Z
  const hullProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.01, -2.5),
    new THREE.Vector2(0.55, -2.1),
    new THREE.Vector2(1.08, -1.2),
    new THREE.Vector2(1.25, 0.1),
    new THREE.Vector2(1.16, 1.4),
    new THREE.Vector2(0.95, 2.15),
    new THREE.Vector2(0.01, 2.2),
  ];
  const hullGeo = new THREE.LatheGeometry(hullProfile, 14);
  hullGeo.rotateX(Math.PI / 2);
  hullGeo.scale(1.0, 0.88, 1.0);
  const hull = new THREE.Mesh(hullGeo, createCelMaterial('#ffffff', { map: boatTex }));
  hull.position.set(0, 1.32, 0);
  addInkOutline(hull, 0.048);
  addInkEdges(hull, 32);
  boatGroup.add(hull);

  // Crisp boat wooden cradle blocks
  const chock1 = makeInkedBox(1.8, 0.52, 0.34, darkMetalMat);
  chock1.position.set(0, 0.26, -0.95);
  const chock2 = chock1.clone();
  chock2.position.z = 0.85;
  boatGroup.add(chock1, chock2);

  placeOnSphere(boatGroup, boatPt.dir, boatFace, -0.05);
  parent.add(boatGroup);

  // ----- 4. Left Side: Concrete Building, Exterior Stairs, Handrails, Utility Box & AC -----
  const leftPt = placeOffset(-6.3, 5.2);
  const leftBasis = buildTangentBasis(leftPt.dir, leftPt.facing);
  // Orient wall so its interior edge (+X local is left) faces smoothly across the open street
  const leftFace = leftBasis.north;
  const leftBlock = new THREE.Group();

  // Lower concrete retaining wall set cleanly left of the road
  const wallL = makeInkedBox(3.4, 3.2, 6.8, concreteMat);
  wallL.position.set(1.2, 1.6, 0.4);
  leftBlock.add(wallL);

  // Second-story apartment setback block
  const apt = makeInkedBox(3.2, 2.6, 4.4, concreteLightMat);
  apt.position.set(1.4, 4.5, -0.4);
  leftBlock.add(apt);

  const aptWin = makeInkedBox(0.14, 0.72, 2.1, darkMetalMat);
  aptWin.position.set(-0.22, 4.65, -0.35);
  leftBlock.add(aptWin);

  // Exterior concrete staircase stepping up along the left street edge (-X local faces road!)
  for (let i = 0; i < 8; i++) {
    const step = makeInkedBox(1.35, 0.32, 0.58, concreteLightMat);
    step.position.set(-1.15, 0.16 + i * 0.3, -1.5 + i * 0.54);
    leftBlock.add(step);
  }

  // Steel pipe handrail posts + sloping rail along stairs
  for (let i = 0; i < 4; i++) {
    const post = makeInkedBox(0.09, 1.08, 0.09, railMat);
    post.position.set(-1.82, 0.52 + i * 0.62, -1.1 + i * 1.05);
    leftBlock.add(post);
  }
  const handrail = makeInkedBox(0.09, 0.09, 3.9, railMat);
  handrail.position.set(-1.82, 2.02, 0.35);
  handrail.rotation.x = -0.54;
  leftBlock.add(handrail);

  // Cream electrical utility cabinet with stencil text facing the street
  const uBox = new THREE.Mesh(
    new THREE.BoxGeometry(1.05, 1.72, 1.45),
    createCelMaterial('#ffffff', { map: utilityTex }),
  );
  uBox.position.set(-1.35, 0.86, 3.35);
  addInkEdges(uBox, 20);
  leftBlock.add(uBox);

  // AC condenser box beside utility cabinet
  const ac = makeInkedBox(0.58, 0.68, 0.86, concreteLightMat);
  ac.position.set(-1.15, 0.68, 4.5);
  leftBlock.add(ac);

  placeOnSphere(leftBlock, leftPt.dir, leftFace, -0.05);
  parent.add(leftBlock);

  // ----- 5. Tall Utility Power Pole & Sagging Wire framed under the Overpass -----
  const polePt = placeOffset(-3.2, 8.6);
  const pole = new THREE.Group();
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 7.6, 8), darkMetalMat);
  mast.position.y = 3.8;
  addInkOutline(mast, 0.028);
  pole.add(mast);

  const crossBar = makeInkedBox(1.85, 0.14, 0.14, darkMetalMat);
  crossBar.position.set(0, 6.85, 0);
  const transformer = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.85, 10), createCelMaterial('#5d6b70'));
  transformer.position.set(-0.42, 5.55, 0);
  addInkOutline(transformer, 0.032);
  pole.add(crossBar, transformer);

  const curve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(0, 6.8, 0),
    new THREE.Vector3(-4.2, 5.55, 0.9),
    new THREE.Vector3(-8.4, 5.95, 1.8),
  );
  const wireGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(16));
  pole.add(new THREE.Line(wireGeo, wireMat));

  placeOnSphere(pole, polePt.dir, polePt.facing, -0.05);
  parent.add(pole);
}

/** Builds a charming ink-outlined street lamp. */
function buildLampPost(windowMat: THREE.MeshStandardNodeMaterial): THREE.Group {
  const g = new THREE.Group();
  const ironMat = createCelMaterial('#3a484f');
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 2.5, 8), ironMat);
  pole.position.y = 1.25;
  addInkOutline(pole, 0.025);
  g.add(pole);

  const arm = makeInkedBox(0.55, 0.08, 0.08, ironMat);
  arm.position.set(0.24, 2.45, 0);
  g.add(arm);

  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.22), windowMat);
  lamp.position.set(0.48, 2.34, 0);
  addInkEdges(lamp, 25);
  g.add(lamp);
  return g;
}

/** Builds a cel-shaded, heavy-ink-outlined character (courier or townsfolk). */
function buildCharacterGroup(opts: {
  jacketColor: string;
  pantsColor: string;
  bootsColor: string;
  hairColor: string;
  skinColor?: string;
  backpackColor?: string;
  hasHeadphones?: boolean;
  hatStyle?: 'none' | 'baker' | 'beret' | 'straw' | 'captain' | 'sunhat' | 'hood' | 'courier';
  hatColor?: string;
}): {
  root: THREE.Group;
  body: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  scarfTail: THREE.Object3D;
  materials?: {
    jacket: THREE.MeshToonNodeMaterial;
    pants: THREE.MeshToonNodeMaterial;
    boots: THREE.MeshToonNodeMaterial;
    backpackMesh?: THREE.Mesh;
  };
} {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const jacketMat = createCelMaterial(opts.jacketColor);
  const pantsMat = createCelMaterial(opts.pantsColor);
  const bootsMat = createCelMaterial(opts.bootsColor);
  const skinMat = createCelMaterial(opts.skinColor ?? '#f2cfb2');
  const hairMat = createCelMaterial(opts.hairColor);
  const eyeMat = new THREE.MeshBasicNodeMaterial({ color: INK_HEX });

  // Baggy trousers & chunky yellow boots pivoted at hip
  const legGeo = new THREE.CylinderGeometry(0.145, 0.115, 0.44, 10);
  const bootGeo = new THREE.BoxGeometry(0.23, 0.18, 0.34);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.16, 0.48, 0);
  const lLeg = new THREE.Mesh(legGeo, pantsMat);
  lLeg.position.y = -0.19;
  addInkOutline(lLeg, 0.035);
  const lBoot = new THREE.Mesh(bootGeo, bootsMat);
  lBoot.position.set(0, -0.39, 0.05);
  addInkOutline(lBoot, 0.032);
  addInkEdges(lBoot, 25);
  leftLeg.add(lLeg, lBoot);
  body.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.16, 0.48, 0);
  const rLeg = new THREE.Mesh(legGeo, pantsMat);
  rLeg.position.y = -0.19;
  addInkOutline(rLeg, 0.035);
  const rBoot = new THREE.Mesh(bootGeo, bootsMat);
  rBoot.position.set(0, -0.39, 0.05);
  addInkOutline(rBoot, 0.032);
  addInkEdges(rBoot, 25);
  rightLeg.add(rLeg, rBoot);
  body.add(rightLeg);

  // Oversized hooded jacket torso
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.39, 0.72, 12), jacketMat);
  torso.position.y = 0.82;
  torso.castShadow = true;
  addInkOutline(torso, 0.042);
  body.add(torso);

  // Hood collar rim
  const hood = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.09, 8, 14), jacketMat);
  hood.rotation.x = Math.PI / 2;
  hood.position.set(0, 1.15, -0.04);
  addInkOutline(hood, 0.032);
  body.add(hood);

  // Arms pivoted at shoulders
  const armGeo = new THREE.CapsuleGeometry(0.105, 0.28, 5, 8);
  const handGeo = new THREE.SphereGeometry(0.088, 8, 8);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.4, 1.0, 0);
  const lArm = new THREE.Mesh(armGeo, jacketMat);
  lArm.position.y = -0.18;
  addInkOutline(lArm, 0.035);
  const lHand = new THREE.Mesh(handGeo, skinMat);
  lHand.position.y = -0.37;
  addInkOutline(lHand, 0.028);
  leftArm.add(lArm, lHand);
  body.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.4, 1.0, 0);
  const rArm = new THREE.Mesh(armGeo, jacketMat);
  rArm.position.y = -0.18;
  addInkOutline(rArm, 0.035);
  const rHand = new THREE.Mesh(handGeo, skinMat);
  rHand.position.y = -0.37;
  addInkOutline(rHand, 0.028);
  rightArm.add(rArm, rHand);
  body.add(rightArm);

  // Boxy red backpack with bold fictional white glyph (Courier centerpiece!)
  let backpackMesh: THREE.Mesh | undefined;
  if (opts.backpackColor) {
    const bpTex = createBackpackGlyphTexture(opts.backpackColor);
    const bpMat = createCelMaterial('#ffffff', { map: bpTex });
    const bp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.56, 0.26), bpMat);
    bp.position.set(0, 0.88, -0.36);
    addInkOutline(bp, 0.032);
    addInkEdges(bp, 22);
    body.add(bp);
    backpackMesh = bp;
  }

  // Head + Hair bob
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.31, 14, 12), skinMat);
  head.position.y = 1.44;
  addInkOutline(head, 0.038);
  body.add(head);

  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.335, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
    hairMat,
  );
  hair.position.set(0, 1.46, -0.02);
  hair.rotation.x = -0.18;
  addInkOutline(hair, 0.036);
  body.add(hair);

  // Back hair bob drape so rear view looks straight out of the screenshot!
  const backHair = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.34, 0.26), hairMat);
  backHair.position.set(0, 1.38, -0.2);
  addInkOutline(backHair, 0.03);
  body.add(backHair);

  // Eyes facing +Z
  const eyeGeo = new THREE.SphereGeometry(0.035, 8, 8);
  const lEye = new THREE.Mesh(eyeGeo, eyeMat);
  lEye.position.set(-0.095, 1.44, 0.285);
  const rEye = new THREE.Mesh(eyeGeo, eyeMat);
  rEye.position.set(0.095, 1.44, 0.285);
  body.add(lEye, rEye);

  // White Over-Ear Headphones (signature look!)
  if (opts.hasHeadphones) {
    const phoneMat = createCelMaterial('#f4f3ec');
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.035, 6, 16, Math.PI), phoneMat);
    band.position.y = 1.48;
    addInkOutline(band, 0.02);
    const cupL = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.1, 10), phoneMat);
    cupL.rotation.z = Math.PI / 2;
    cupL.position.set(-0.34, 1.44, 0);
    addInkOutline(cupL, 0.022);
    const cupR = cupL.clone();
    cupR.position.x = 0.34;
    body.add(band, cupL, cupR);
  }

  // Optional hats for quirky coastal villagers
  if (opts.hatStyle && opts.hatStyle !== 'none') {
    const hMat = createCelMaterial(opts.hatColor ?? '#f3f1e8');
    if (opts.hatStyle === 'baker') {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), hMat);
      puff.scale.set(1.05, 0.72, 1.05);
      puff.position.y = 1.82;
      addInkOutline(puff, 0.034);
      body.add(puff);
    } else if (opts.hatStyle === 'captain' || opts.hatStyle === 'courier') {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.31, 0.18, 12), hMat);
      cap.position.y = 1.72;
      addInkOutline(cap, 0.032);
      const brim = makeInkedBox(0.36, 0.04, 0.24, createCelMaterial('#283238'));
      brim.position.set(0, 1.63, 0.2);
      body.add(cap, brim);
    } else if (opts.hatStyle === 'beret') {
      const beret = new THREE.Mesh(new THREE.SphereGeometry(0.31, 10, 8), hMat);
      beret.scale.set(1.12, 0.42, 1.05);
      beret.position.set(-0.04, 1.72, -0.02);
      beret.rotation.z = 0.22;
      addInkOutline(beret, 0.03);
      body.add(beret);
    } else if (opts.hatStyle === 'straw' || opts.hatStyle === 'sunhat') {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.56, 0.05, 14), hMat);
      brim.position.y = 1.66;
      addInkOutline(brim, 0.03);
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.29, 0.24, 10), hMat);
      crown.position.y = 1.78;
      addInkOutline(crown, 0.028);
      body.add(brim, crown);
    } else if (opts.hatStyle === 'hood') {
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.56, 10), hMat);
      cap.position.set(0, 1.88, -0.05);
      addInkOutline(cap, 0.032);
      body.add(cap);
    }
  }

  return {
    root,
    body,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    scarfTail: new THREE.Group(),
    materials: { jacket: jacketMat, pants: pantsMat, boots: bootsMat, backpackMesh },
  };
}

export function buildCourierRig(shadowTex: THREE.CanvasTexture): CourierRig {
  const root = new THREE.Group();
  const visual = new THREE.Group();
  root.add(visual);

  const initial = COURIER_OUTFITS[0];
  const built = buildCharacterGroup({
    jacketColor: initial.jacketColor,
    pantsColor: initial.pantsColor,
    bootsColor: initial.bootsColor,
    hairColor: '#2c2633',
    backpackColor: initial.backpackColor,
    hasHeadphones: true,
    hatStyle: 'none',
  });
  visual.add(built.root);
  root.add(createContactShadow(shadowTex, 0.68, 0.8));

  const waveSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: createEmojiSpriteTexture('😊'),
      transparent: true,
      depthWrite: false,
    }),
  );
  waveSprite.position.set(0, 2.55, 0);
  waveSprite.scale.set(0.95, 0.95, 1);
  waveSprite.visible = false;
  root.add(waveSprite);

  const setOutfit = (outfit: CourierOutfit) => {
    if (!built.materials) return;
    built.materials.jacket.color.set(outfit.jacketColor);
    built.materials.pants.color.set(outfit.pantsColor);
    built.materials.boots.color.set(outfit.bootsColor);
    if (built.materials.backpackMesh) {
      const mat = built.materials.backpackMesh.material as THREE.MeshToonNodeMaterial;
      const oldMap = mat.map;
      mat.map = createBackpackGlyphTexture(outfit.backpackColor);
      mat.needsUpdate = true;
      oldMap?.dispose();
    }
  };

  return {
    root,
    visual,
    body: built.body,
    leftLeg: built.leftLeg,
    rightLeg: built.rightLeg,
    leftArm: built.leftArm,
    rightArm: built.rightArm,
    scarfTail: built.scarfTail,
    shadowDisc: root.children[1] as THREE.Mesh,
    waveSprite,
    setOutfit,
  };
}

/** Builds each landmark restyled in cel-shaded concrete, teal steel, and crisp ink lines. */
function buildLandmarkBuilding(
  def: LandmarkDef,
  windowMat: THREE.MeshStandardNodeMaterial,
  concreteTex: THREE.CanvasTexture,
  shadowTex: THREE.CanvasTexture,
  doorTex: THREE.CanvasTexture,
): {
  group: THREE.Group;
  windmillBlades?: THREE.Group;
  lighthouseBeam?: THREE.Group;
  chimneyOrigin?: THREE.Vector3;
} {
  const g = new THREE.Group();
  const concreteMat = createCelMaterial('#a8aba2', { map: concreteTex });
  const lightMat = createCelMaterial('#e4e2d8');
  const tealMat = createCelMaterial('#50b494');
  const roofOrangeMat = createCelMaterial('#d96844');
  const metalMat = createCelMaterial('#425156');
  const mustardMat = createCelMaterial('#dba041');

  g.add(createContactShadow(shadowTex, def.radius * 1.15, 0.55));

  if (def.id === 'post_office') {
    const plinth = makeInkedBox(4.4, 0.4, 3.6, concreteMat);
    plinth.position.y = 0.2;
    const body = makeInkedBox(4.1, 2.7, 3.3, lightMat);
    body.position.y = 1.75;
    const roof = makeInkedBox(4.6, 0.42, 3.9, tealMat);
    roof.position.y = 3.25;
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.8, 0.14), createCelMaterial('#ffffff', { map: doorTex }));
    door.position.set(0, 1.3, 1.68);
    addInkEdges(door, 25);
    const awning = new THREE.Mesh(
      new THREE.BoxGeometry(2.8, 0.12, 1.0),
      createCelMaterial('#ffffff', { map: createAwningTexture('#df6b3c', '#f4f3ec') }),
    );
    awning.position.set(0, 2.28, 2.02);
    awning.rotation.x = 0.28;
    addInkEdges(awning, 25);
    g.add(plinth, body, roof, door, awning);
    return { group: g };
  }

  if (def.id === 'bakery') {
    const body = makeInkedBox(3.5, 2.7, 2.9, lightMat);
    body.position.y = 1.35;
    const roof = makeInkedBox(3.9, 0.36, 3.3, roofOrangeMat);
    roof.position.y = 2.86;
    const chimney = makeInkedBox(0.62, 1.5, 0.62, concreteMat);
    chimney.position.set(-1.1, 3.6, -0.5);
    const awning = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.12, 1.15),
      createCelMaterial('#ffffff', { map: createAwningTexture('#df6b3c', '#f7f5ed') }),
    );
    awning.position.set(0, 1.96, 1.9);
    awning.rotation.x = 0.32;
    addInkEdges(awning, 25);
    const win = makeInkedBox(1.4, 0.9, 0.14, windowMat);
    win.position.set(0.6, 1.35, 1.46);
    const door = makeInkedBox(0.85, 1.42, 0.14, mustardMat);
    door.position.set(-0.72, 0.72, 1.46);
    g.add(body, roof, chimney, awning, win, door);
    return { group: g, chimneyOrigin: new THREE.Vector3(-1.1, 4.45, -0.5) };
  }

  if (def.id === 'fountain') {
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.3, 0.62, 8), concreteMat);
    basin.position.y = 0.31;
    addInkEdges(basin, 22);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 0.5, 8), createCelMaterial('#3ebdd0'));
    water.position.y = 0.36;
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.45, 1.55, 8), lightMat);
    spout.position.y = 0.95;
    addInkOutline(spout, 0.04);
    const lamp1 = buildLampPost(windowMat);
    lamp1.position.set(-2.6, 0, 1.4);
    const lamp2 = buildLampPost(windowMat);
    lamp2.position.set(2.6, 0, 1.4);
    g.add(basin, water, spout, lamp1, lamp2);
    return { group: g };
  }

  if (def.id === 'windmill') {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 2.35, 1.7, 10), concreteMat);
    base.position.y = 0.85;
    addInkOutline(base, 0.05);
    addInkEdges(base, 25);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.82, 4.9, 10), lightMat);
    tower.position.y = 4.1;
    addInkOutline(tower, 0.05);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.65, 1.8, 10), tealMat);
    cap.position.y = 7.4;
    addInkOutline(cap, 0.048);

    const windmillBlades = new THREE.Group();
    windmillBlades.position.set(0, 5.8, 1.52);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.55, 10), metalMat);
    hub.rotation.x = Math.PI / 2;
    windmillBlades.add(hub);
    for (let i = 0; i < 4; i++) {
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI) / 2;
      const spar = makeInkedBox(0.14, 3.8, 0.12, metalMat);
      spar.position.y = 1.9;
      const sail = makeInkedBox(0.95, 2.75, 0.05, lightMat);
      sail.position.set(0.45, 2.3, 0.06);
      arm.add(spar, sail);
      windmillBlades.add(arm);
    }
    g.add(base, tower, cap, windmillBlades);
    return { group: g, windmillBlades };
  }

  if (def.id === 'lighthouse') {
    const redMat = createCelMaterial('#d95f38');
    const segs = [
      { r1: 1.55, r2: 1.38, h: 1.45, y: 0.72, m: lightMat },
      { r1: 1.38, r2: 1.22, h: 1.35, y: 2.12, m: redMat },
      { r1: 1.22, r2: 1.06, h: 1.35, y: 3.47, m: lightMat },
      { r1: 1.06, r2: 0.92, h: 1.25, y: 4.77, m: redMat },
    ];
    for (const s of segs) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(s.r2, s.r1, s.h, 12), s.m);
      m.position.y = s.y;
      addInkOutline(m, 0.05);
      g.add(m);
    }
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 1.2, 0.28, 12), metalMat);
    deck.position.y = 5.5;
    addInkEdges(deck, 25);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 1.05, 10), windowMat);
    glass.position.y = 6.15;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.06, 0.95, 10), redMat);
    cap.position.y = 7.15;
    addInkOutline(cap, 0.045);

    const lighthouseBeam = new THREE.Group();
    lighthouseBeam.position.y = 6.15;
    const beamGeo = new THREE.ConeGeometry(1.7, 9.0, 10, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0, 4.7);
    const beamMat = new THREE.MeshBasicNodeMaterial({
      color: '#ffe9a8',
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const bA = new THREE.Mesh(beamGeo, beamMat);
    const bB = bA.clone();
    bB.rotation.y = Math.PI;
    lighthouseBeam.add(bA, bB);
    g.add(deck, glass, cap, lighthouseBeam);
    return { group: g, lighthouseBeam };
  }

  if (def.id === 'glasshouse') {
    const base = makeInkedBox(3.7, 0.85, 2.8, concreteMat);
    base.position.y = 0.42;
    const glass = makeInkedBox(
      3.45,
      1.8,
      2.55,
      createCelMaterial('#b5ebe4', { transparent: true, opacity: 0.6 }),
    );
    glass.position.y = 1.72;
    const roof = makeInkedBox(3.65, 0.28, 2.75, tealMat);
    roof.position.y = 2.72;
    g.add(base, glass, roof);
    return { group: g };
  }

  // Observatory
  const deck = makeInkedBox(4.2, 0.45, 4.2, concreteMat);
  deck.position.y = 0.22;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.68, 2.15, 12), lightMat);
  body.position.y = 1.5;
  addInkOutline(body, 0.05);
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1.56, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    tealMat,
  );
  dome.position.y = 2.55;
  addInkOutline(dome, 0.05);
  const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 1.9, 10), mustardMat);
  scope.position.set(0.3, 3.65, 0.85);
  scope.rotation.x = 0.72;
  addInkOutline(scope, 0.032);
  g.add(deck, body, dome, scope);
  return { group: g };
}

/** Builds a bobbing ink-outlined harbor boat out on the turquoise bay. */
function buildHarborBoat(boatTex: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  const hullGeo = new THREE.BoxGeometry(1.3, 0.62, 2.65);
  const hull = new THREE.Mesh(hullGeo, createCelMaterial('#ffffff', { map: boatTex }));
  hull.position.y = 0.28;
  addInkEdges(hull, 20);
  const cabin = makeInkedBox(0.95, 0.65, 1.05, createCelMaterial('#f3f1e8'));
  cabin.position.set(0, 0.86, -0.3);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.3, 6), createCelMaterial('#425156'));
  mast.position.set(0, 1.72, 0.45);
  addInkOutline(mast, 0.02);
  g.add(hull, cabin, mast);
  return g;
}

function buildClouds(count: number): CloudItem[] {
  const clouds: CloudItem[] = [];
  const rand = mulberry32(8831);
  const mat = createCelMaterial('#dcf8ef');
  const geo = new THREE.BoxGeometry(1, 0.45, 0.85);

  for (let i = 0; i < count; i++) {
    const group = new THREE.Group();
    const n = 2 + Math.floor(rand() * 2);
    for (let p = 0; p < n; p++) {
      const m = new THREE.Mesh(geo, mat);
      const s = 1.15 + rand() * 1.15;
      m.scale.set(s * 1.65, s * 0.55, s * 0.9);
      m.position.set((p - (n - 1) / 2) * 1.7, (rand() - 0.5) * 0.3, (rand() - 0.5) * 0.5);
      addInkOutline(m, 0.032);
      group.add(m);
    }
    const baseRadius = PLANET_RADIUS + 10.5 + rand() * 4.5;
    const d = latLonToDir(rand() * 130 - 65, rand() * 360 - 180);
    group.position.set(d.x * baseRadius, d.y * baseRadius, d.z * baseRadius);
    group.lookAt(0, 0, 0);
    group.rotateX(Math.PI / 2);
    clouds.push({
      group,
      axis: new THREE.Vector3(rand() - 0.5, 0.7 + rand() * 0.5, rand() - 0.5).normalize(),
      speed: 0.015 + rand() * 0.02,
      baseRadius,
      bobPhase: rand() * Math.PI * 2,
    });
  }
  return clouds;
}

function buildFloraInstanced(parent: THREE.Group): void {
  const rand = mulberry32(2026);
  const trunkMat = createCelMaterial('#594c42');
  const leafMat = createFoliageMaterial('#589b6e', 0.07);
  const pineMat = createFoliageMaterial('#3f7f67', 0.05);
  const rockMat = createCelMaterial('#8b938e');

  const treeDirs: Vec3[] = [];
  const pineDirs: Vec3[] = [];
  const rockDirs: Vec3[] = [];

  for (let i = 0; i < 600 && treeDirs.length < 38; i++) {
    const dir = latLonToDir(Math.asin(rand() * 2 - 1) * (180 / Math.PI), rand() * 360 - 180);
    if (!isClearForProp(dir, 4.4, 0.22)) continue;
    // Keep hero alley corridor clear!
    if (surfaceDistance(dir, latLonToDir(58, 0)) < 11.5) continue;
    if (treeDirs.some((d) => surfaceDistance(d, dir) < 2.8)) continue;
    treeDirs.push(dir);
  }
  for (let i = 0; i < 500 && pineDirs.length < 28; i++) {
    const dir = latLonToDir(Math.asin(rand() * 2 - 1) * (180 / Math.PI), rand() * 360 - 180);
    if (!isClearForProp(dir, 4.4, 0.22)) continue;
    if (surfaceDistance(dir, latLonToDir(58, 0)) < 11.5) continue;
    if (pineDirs.some((d) => surfaceDistance(d, dir) < 2.6)) continue;
    pineDirs.push(dir);
  }
  for (let i = 0; i < 360 && rockDirs.length < 24; i++) {
    const dir = latLonToDir(Math.asin(rand() * 2 - 1) * (180 / Math.PI), rand() * 360 - 180);
    if (surfaceRadiusAt(dir) < WATER_RADIUS - 0.1) continue;
    if (pathWeightAt(dir) > 0.2) continue;
    if (surfaceDistance(dir, latLonToDir(58, 0)) < 10.5) continue;
    rockDirs.push(dir);
  }

  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const targetN = new THREE.Vector3();
  const placeMatrix = (dir: Vec3, scaleVal: number, alt = 0): THREE.Matrix4 => {
    const p = surfacePoint(dir, alt);
    dummy.position.set(p.x, p.y, p.z);
    targetN.set(dir.x, dir.y, dir.z);
    dummy.quaternion.setFromUnitVectors(up, targetN);
    dummy.rotateY(rand() * Math.PI * 2);
    dummy.scale.setScalar(scaleVal);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  };

  const tTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.2, 1.3, 6), trunkMat, treeDirs.length);
  const tCrowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.95, 1), leafMat, treeDirs.length);
  treeDirs.forEach((dir, i) => {
    const s = 0.85 + rand() * 0.4;
    tTrunks.setMatrixAt(i, placeMatrix(dir, s, 0.56 * s));
    tCrowns.setMatrixAt(i, placeMatrix(dir, s, 1.62 * s));
  });
  tTrunks.instanceMatrix.needsUpdate = true;
  tCrowns.instanceMatrix.needsUpdate = true;
  tTrunks.computeBoundingSphere();
  tCrowns.computeBoundingSphere();
  parent.add(tTrunks, tCrowns);

  const pTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.15, 0.95, 6), trunkMat, pineDirs.length);
  const pCones = new THREE.InstancedMesh(new THREE.ConeGeometry(0.9, 2.0, 6), pineMat, pineDirs.length);
  pineDirs.forEach((dir, i) => {
    const s = 0.85 + rand() * 0.45;
    pTrunks.setMatrixAt(i, placeMatrix(dir, s, 0.42 * s));
    pCones.setMatrixAt(i, placeMatrix(dir, s, 1.5 * s));
  });
  pTrunks.instanceMatrix.needsUpdate = true;
  pCones.instanceMatrix.needsUpdate = true;
  pTrunks.computeBoundingSphere();
  pCones.computeBoundingSphere();
  parent.add(pTrunks, pCones);

  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.46, 0), rockMat, rockDirs.length);
  rockDirs.forEach((dir, i) => {
    const s = 0.65 + rand() * 0.8;
    rocks.setMatrixAt(i, placeMatrix(dir, s, 0.14 * s));
  });
  rocks.instanceMatrix.needsUpdate = true;
  rocks.computeBoundingSphere();
  parent.add(rocks);
}

/** Builds the complete cel-shaded ink-outlined coastal harbor planet world. */
export function buildPlanetWorld(scene: THREE.Scene, uniforms: WorldUniforms): WorldHandles {
  const planetGroup = new THREE.Group();
  scene.add(planetGroup);

  const shadowTex = createContactShadowTexture();
  const concreteTex = createConcreteWallTexture();
  const utilityTex = createUtilityBoxTexture();
  const doorTex = createWorkshopDoorTexture();
  const boatTex = createBoatHullTexture();
  const overpassSignTex = createOverpassSignTexture();
  const windowMat = createWindowMaterial(uniforms);

  const terrainMesh = buildTerrainMesh(uniforms);
  planetGroup.add(terrainMesh);

  const waterMesh = new THREE.Mesh(
    new THREE.SphereGeometry(WATER_RADIUS, 72, 48),
    createWaterMaterial(uniforms),
  );
  waterMesh.name = 'planet_ocean';
  planetGroup.add(waterMesh);

  // Build the iconic hero coastal street alley (overpass, boat, stairs, workshop, poles)!
  buildHeroAlleyCorridor(
    planetGroup,
    concreteTex,
    utilityTex,
    doorTex,
    boatTex,
    overpassSignTex,
    windowMat,
  );

  buildFloraInstanced(planetGroup);

  // Landmarks & NPCs
  let windmillBlades: THREE.Group | null = null;
  let lighthouseBeam: THREE.Group | null = null;
  const smokePuffs: { mesh: THREE.Mesh; age: number; origin: THREE.Vector3; up: THREE.Vector3 }[] = [];
  const npcs = new Map<string, AnimatedNpc>();

  const envMarkerMat = createCelMaterial('#f7f6f0');
  const envSealMat = createCelMaterial('#df6b3c');

  const npcStyles: Record<string, { jacket: string; pants: string; boots: string; hair: string; hatStyle: 'none' | 'baker' | 'beret' | 'straw' | 'captain' | 'sunhat' | 'hood' | 'courier'; hatColor: string }> = {
    post_office: { jacket: '#50b494', pants: '#232c30', boots: '#dba041', hair: '#3b3230', hatStyle: 'courier', hatColor: '#37586c' },
    bakery: { jacket: '#e8e4d8', pants: '#4d4138', boots: '#ba4438', hair: '#4a382e', hatStyle: 'baker', hatColor: '#f7f5ee' },
    fountain: { jacket: '#4c8ea3', pants: '#22282d', boots: '#d89d35', hair: '#2e2932', hatStyle: 'beret', hatColor: '#ba4438' },
    windmill: { jacket: '#7d9968', pants: '#342f2a', boots: '#6e4e35', hair: '#4e3c30', hatStyle: 'straw', hatColor: '#e2c47d' },
    lighthouse: { jacket: '#31495e', pants: '#1f262b', boots: '#d95f38', hair: '#575a5e', hatStyle: 'captain', hatColor: '#f4f2ea' },
    glasshouse: { jacket: '#6fa07d', pants: '#313a36', boots: '#dba041', hair: '#3c2e28', hatStyle: 'sunhat', hatColor: '#e8d2a0' },
    observatory: { jacket: '#4c5f8f', pants: '#1f242e', boots: '#dba041', hair: '#2a2634', hatStyle: 'hood', hatColor: '#3a4c78' },
  };

  for (const def of LANDMARKS) {
    const built = buildLandmarkBuilding(def, windowMat, concreteTex, shadowTex, doorTex);
    const fwd = projectOntoTangent(sub(def.npcDir, def.dir), def.dir);
    placeOnSphere(built.group, def.dir, fwd, -0.06);
    planetGroup.add(built.group);

    if (built.windmillBlades) windmillBlades = built.windmillBlades;
    if (built.lighthouseBeam) lighthouseBeam = built.lighthouseBeam;

    if (built.chimneyOrigin) {
      built.group.updateMatrixWorld(true);
      const worldOrigin = built.chimneyOrigin.clone().applyMatrix4(built.group.matrixWorld);
      const up = new THREE.Vector3(def.dir.x, def.dir.y, def.dir.z).normalize();
      const puffGeo = new THREE.SphereGeometry(0.28, 7, 6);
      const puffMat = createCelMaterial('#e8f2ee', { transparent: true, opacity: 0.8 });
      for (let k = 0; k < 4; k++) {
        const mesh = new THREE.Mesh(puffGeo, puffMat);
        mesh.position.copy(worldOrigin);
        addInkOutline(mesh, 0.03);
        planetGroup.add(mesh);
        smokePuffs.push({ mesh, age: k * 1.0, origin: worldOrigin.clone(), up });
      }
    }

    const style = npcStyles[def.id] ?? npcStyles.bakery;
    const npcGroup = new THREE.Group();
    const char = buildCharacterGroup({
      jacketColor: style.jacket,
      pantsColor: style.pants,
      bootsColor: style.boots,
      hairColor: style.hair,
      hatStyle: style.hatStyle,
      hatColor: style.hatColor,
    });
    npcGroup.add(char.root);
    npcGroup.add(createContactShadow(shadowTex, 0.64, 0.72));

    // Comic envelope floating marker
    const markerGroup = new THREE.Group();
    markerGroup.position.y = 2.65;
    const env = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, 0.1), envMarkerMat);
    addInkEdges(env, 20);
    const seal = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.12, 8), envSealMat);
    seal.rotation.x = Math.PI / 2;
    env.add(seal);
    markerGroup.add(env);
    markerGroup.visible = !def.isHub;
    npcGroup.add(markerGroup);

    const waveSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: createEmojiSpriteTexture(def.greetingEmoji),
        transparent: true,
        depthWrite: false,
      }),
    );
    waveSprite.position.set(0, 2.72, 0);
    waveSprite.scale.set(0.95, 0.95, 1);
    waveSprite.visible = false;
    npcGroup.add(waveSprite);

    const npcFwd = normalize(sub(def.npcDir, def.dir));
    placeOnSphere(npcGroup, def.npcDir, npcFwd, 0);
    planetGroup.add(npcGroup);

    npcs.set(def.id, {
      def,
      group: npcGroup,
      bodyGroup: char.body,
      leftArm: char.leftArm,
      rightArm: char.rightArm,
      markerGroup,
      envelopeMesh: env,
      waveSprite,
      waveTimer: 0,
      basePhase: Math.random() * Math.PI * 2,
      bounceVelocity: 0,
      bounceY: 0,
    });
  }

  // Harbor Bay Boat
  const sailboat = buildHarborBoat(boatTex);
  const boatDir = latLonToDir(-2, 86);
  const boatUp = new THREE.Vector3(boatDir.x, boatDir.y, boatDir.z).normalize();
  const boatBasePos = boatUp.clone().multiplyScalar(WATER_RADIUS - 0.06);
  sailboat.position.copy(boatBasePos);
  const boatBasis = buildTangentBasis(boatDir, sub(BAY_CENTER, boatDir));
  sailboat.quaternion.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      new THREE.Vector3(boatBasis.east.x, boatBasis.east.y, boatBasis.east.z),
      boatUp,
      new THREE.Vector3(boatBasis.north.x, boatBasis.north.y, boatBasis.north.z),
    ),
  );
  planetGroup.add(sailboat);

  // Bonus collectible postage stamps with crisp ink borders
  const stamps: StampVisual[] = [];
  BONUS_STAMPS.forEach((s, idx) => {
    const sg = new THREE.Group();
    const outer = makeInkedBox(0.64, 0.64, 0.12, createCelMaterial('#f7f6f0'));
    const inner = makeInkedBox(0.46, 0.46, 0.14, createCelMaterial(s.color));
    sg.add(outer, inner);
    placeOnSphere(sg, s.dir, undefined, 1.05);
    planetGroup.add(sg);
    stamps.push({ id: s.id, dir: s.dir, group: sg, collected: false, phase: idx * 1.1 });
  });

  // Extra street lamps along outer avenue edges (clear of center sightline)
  for (const ld of [latLonToDir(73, -24), latLonToDir(62, 26), latLonToDir(47, -18)]) {
    const lp = buildLampPost(windowMat);
    placeOnSphere(lp, ld, undefined, -0.02);
    planetGroup.add(lp);
  }

  const clouds = buildClouds(12);
  for (const c of clouds) scene.add(c.group);

  return {
    planetGroup,
    terrainMesh,
    waterMesh,
    windmillBlades,
    lighthouseBeam,
    sailboat,
    boatBasePos,
    boatUp,
    smokePuffs,
    npcs,
    stamps,
    clouds,
    shadowTex,
    windowMat,
    dispose: () => {
      shadowTex.dispose();
      concreteTex.dispose();
      utilityTex.dispose();
      doorTex.dispose();
      boatTex.dispose();
      overpassSignTex.dispose();
      scene.remove(planetGroup);
      for (const c of clouds) scene.remove(c.group);
    },
  };
}
