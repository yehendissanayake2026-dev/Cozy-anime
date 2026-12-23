import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BAY_CENTER,
  BONUS_STAMPS,
  DELIVERY_STOPS,
  LANDMARKS,
  PLANET_RADIUS,
  SPAWN_DIR,
  SPAWN_FACING,
  WATER_RADIUS,
  bearingToTarget,
  getLandmarkColliders,
  isWaterAt,
  latLonToDir,
  length,
  resolveSphereCollisions,
  stepOnSphere,
  surfaceDistance,
  surfaceRadiusAt,
} from './planet';
import {
  COURIER_OUTFITS,
  TOTAL_DELIVERIES,
  collectStamp,
  createInitialGameState,
  cycleOutfitIndex,
  deliverParcel,
  formatClock,
  getDayProgress,
  getNextPendingStop,
} from './state';

test('latLonToDir returns unit vectors and north pole maps to +Y', () => {
  const north = latLonToDir(90, 0);
  assert.ok(Math.abs(north.y - 1) < 1e-6);
  assert.ok(Math.abs(length(north) - 1) < 1e-6);

  const eq = latLonToDir(0, 90);
  assert.ok(Math.abs(eq.x - 1) < 1e-6);
  assert.ok(Math.abs(eq.y) < 1e-6);
  assert.ok(Math.abs(length(eq) - 1) < 1e-6);
});

test('bay center is submerged while spawn and all landmarks stay above water', () => {
  assert.equal(isWaterAt(BAY_CENTER), true, 'Harbor bay center should be underwater');
  assert.ok(surfaceRadiusAt(SPAWN_DIR) > WATER_RADIUS + 0.08, 'Spawn must be on dry land');

  for (const lm of LANDMARKS) {
    assert.ok(
      surfaceRadiusAt(lm.dir) > WATER_RADIUS + 0.05,
      `Landmark ${lm.id} should sit above water`,
    );
    assert.ok(
      surfaceRadiusAt(lm.npcDir) > WATER_RADIUS + 0.02,
      `NPC for ${lm.id} should stand above water`,
    );
  }
});

test('stepOnSphere preserves unit length and parallel-transports facing cleanly', () => {
  let dir = SPAWN_DIR;
  let facing = SPAWN_FACING;
  for (let i = 0; i < 60; i++) {
    const next = stepOnSphere(dir, facing, { x: facing.x * 0.5, y: facing.y * 0.5, z: facing.z * 0.5 });
    dir = next.dir;
    facing = next.facing;
    assert.ok(Math.abs(length(dir) - 1) < 1e-5);
    assert.ok(Math.abs(length(facing) - 1) < 1e-5);
    assert.ok(Number.isFinite(dir.x) && Number.isFinite(dir.y) && Number.isFinite(dir.z));
  }
  const moved = surfaceDistance(SPAWN_DIR, dir);
  assert.ok(moved > 5, `Expected courier to travel around sphere, got ${moved}m`);
});

test('resolveSphereCollisions pushes player outside landmark footprints', () => {
  const colliders = getLandmarkColliders();
  const bakery = DELIVERY_STOPS.find((s) => s.id === 'bakery')!;
  const resolved = resolveSphereCollisions(bakery.dir, colliders, 0.65);
  const dist = surfaceDistance(resolved, bakery.dir);
  assert.ok(dist >= bakery.radius + 0.64, `Expected clearance >= ${bakery.radius + 0.65}, got ${dist}`);
});

test('bearingToTarget returns ~0 ahead and opposite signs for left/right', () => {
  const up = latLonToDir(90, 0);
  const fwd = { x: 0, y: 0, z: 1 };
  const ahead = latLonToDir(60, 0);
  const right = latLonToDir(60, -45);
  const left = latLonToDir(60, 45);

  assert.ok(Math.abs(bearingToTarget(up, fwd, ahead)) < 0.05);
  assert.ok(bearingToTarget(up, fwd, right) > 0.4);
  assert.ok(bearingToTarget(up, fwd, left) < -0.4);
});

test('deliverParcel tracks unique deliveries, day progression, and victory', () => {
  let state = createInitialGameState(true);
  assert.equal(state.mode, 'playing');
  assert.equal(getDayProgress(state), 0);
  assert.equal(getNextPendingStop(state)?.id, DELIVERY_STOPS[0].id);

  // Double-delivery guard
  const first = deliverParcel(state, DELIVERY_STOPS[0].id);
  assert.equal(first.deliveredNow, true);
  assert.equal(first.justWon, false);
  state = first.state;

  const dup = deliverParcel(state, DELIVERY_STOPS[0].id);
  assert.equal(dup.deliveredNow, false);
  assert.equal(dup.state.deliveredIds.length, 1);

  // Complete remaining stops
  for (let i = 1; i < TOTAL_DELIVERIES; i++) {
    const res = deliverParcel(state, DELIVERY_STOPS[i].id);
    assert.equal(res.deliveredNow, true);
    state = res.state;
    if (i === TOTAL_DELIVERIES - 1) {
      assert.equal(res.justWon, true);
    } else {
      assert.equal(res.justWon, false);
    }
  }

  assert.equal(getNextPendingStop(state), null);
  assert.equal(getDayProgress(state), 1);
  assert.ok(PLANET_RADIUS > 0);
});

test('collectStamp prevents duplicates and formatClock formats mm:ss', () => {
  let state = createInitialGameState(true);
  const res = collectStamp(state, BONUS_STAMPS[0].id);
  assert.equal(res.collectedNow, true);
  state = res.state;
  const dup = collectStamp(state, BONUS_STAMPS[0].id);
  assert.equal(dup.collectedNow, false);
  assert.equal(state.collectedStampIds.length, 1);
  assert.equal(formatClock(125.7), '2:05');
});

test('cycleOutfitIndex wraps cleanly across available courier outfits', () => {
  const n = COURIER_OUTFITS.length;
  assert.ok(n >= 3);
  assert.equal(cycleOutfitIndex(0), 1);
  assert.equal(cycleOutfitIndex(n - 1), 0);
});
