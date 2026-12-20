import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ATTACKER_LANES,
  BREACH_SKINS,
  BUG_SKINS,
  DIFFICULTY_PROFILES,
  attackerBurstLanes,
  attackerBurstSize,
  attackerSpawnY,
  attackerStackHp,
  canSpawnDuelBug,
  canvasPixelRatio,
  canvasPointFromClient,
  clampFrameDelta,
  createSkinLoadout,
  duelBuffAiContendChance,
  duelBuffAiReactionDelay,
  duelBuffAiShouldContend,
  duelBuffSpawnInterval,
  duelBuffSpawnPosition,
  duelRepChangeDetails,
  duelRepChange,
  duelUpgradeSpeed,
  mostUrgentBug,
  rankChangeLabel,
  resolveDuelClock,
  safetyAlertStarted,
  safetySirenShouldPlay,
  tutorialProgress
} from '../src/game-rules.js';

test('skin catalogs include all requested styles and HATS unlock thresholds', () => {
  assert.deepEqual(BUG_SKINS.map(({ id, cost }) => [id, cost]), [
    ['neon', 0], ['matrix', 50], ['ghost', 150], ['inferno', 300], ['void', 500]
  ]);
  assert.deepEqual(BREACH_SKINS.map(({ id, cost }) => [id, cost]), [
    ['pulse', 0], ['glitch', 100], ['emp', 200], ['binary', 350], ['overdrive', 500]
  ]);
});

test('skin loadout auto-unlocks from lifetime HATS without changing the rank balance', () => {
  const starter = createSkinLoadout({}, 49);
  assert.deepEqual(starter.unlockedBugSkins, ['neon']);
  assert.equal(starter.hatsEarned, 49);

  const earned = createSkinLoadout(starter, 500);
  assert.deepEqual(earned.unlockedBugSkins, ['neon', 'matrix', 'ghost', 'inferno', 'void']);
  assert.deepEqual(earned.unlockedBreachSkins, ['pulse', 'glitch', 'emp', 'binary', 'overdrive']);

  const equipped = createSkinLoadout({ ...earned, bugSkinId: 'void', breachSkinId: 'binary' }, 500);
  assert.equal(equipped.bugSkinId, 'void');
  assert.equal(equipped.breachSkinId, 'binary');
  const safe = createSkinLoadout({ ...starter, bugSkinId: 'void', breachSkinId: 'unknown' }, 49);
  assert.equal(safe.bugSkinId, 'neon');
  assert.equal(safe.breachSkinId, 'pulse');
});

test('AI tap cadence matches the selected difficulty', () => {
  assert.equal(DIFFICULTY_PROFILES.normal.tapsPerSecond, 1.8);
  assert.equal(DIFFICULTY_PROFILES.hard.tapsPerSecond, 3.2);
  assert.equal(DIFFICULTY_PROFILES.nightmare.tapsPerSecond, 4.8);
});

test('higher difficulties increase attacker pressure and falling speed', () => {
  assert.ok(DIFFICULTY_PROFILES.normal.spawnMin > DIFFICULTY_PROFILES.hard.spawnMin);
  assert.ok(DIFFICULTY_PROFILES.hard.spawnMin > DIFFICULTY_PROFILES.nightmare.spawnMin);
  assert.ok(DIFFICULTY_PROFILES.normal.stackChance < DIFFICULTY_PROFILES.hard.stackChance);
  assert.ok(DIFFICULTY_PROFILES.hard.stackChance < DIFFICULTY_PROFILES.nightmare.stackChance);
  assert.ok(DIFFICULTY_PROFILES.normal.pressureRamp < DIFFICULTY_PROFILES.nightmare.pressureRamp);
  assert.ok(DIFFICULTY_PROFILES.normal.lowerSpawnChance < DIFFICULTY_PROFILES.hard.lowerSpawnChance);
  assert.ok(DIFFICULTY_PROFILES.hard.lowerSpawnChance < DIFFICULTY_PROFILES.nightmare.lowerSpawnChance);
  assert.equal(DIFFICULTY_PROFILES.nightmare.burstMin, 2);
  assert.equal(DIFFICULTY_PROFILES.nightmare.burstMax, 3);
});

test('AI defender chooses the bug furthest down the arena first', () => {
  const urgent = { id: 'urgent', y: 430, r: 24 };
  const earlier = { id: 'earlier', y: 250, r: 16 };
  assert.equal(mostUrgentBug([earlier, urgent]), urgent);
  assert.equal(mostUrgentBug([]), null);
});

test('Hard and Nightmare place most bugs in the lower arena while staying above the Safety Line', () => {
  const lowerSpawn = () => [0, 0.99][callCount++];
  let callCount = 0;
  const hardY = attackerSpawnY(DIFFICULTY_PROFILES.hard, 1000, lowerSpawn);
  assert.ok(hardY >= 550);
  assert.ok(hardY <= 830 - 24);

  callCount = 0;
  const nightmareY = attackerSpawnY(DIFFICULTY_PROFILES.nightmare, 1000, lowerSpawn);
  assert.ok(nightmareY >= 550);
  assert.ok(nightmareY <= 830 - 24);

  const fallbackY = attackerSpawnY(DIFFICULTY_PROFILES.hard, 1000, () => 0.99);
  assert.ok(fallbackY < 550);
});

test('attacker bursts cover opposite sides and rotate through three lanes', () => {
  assert.equal(ATTACKER_LANES.length, 3);
  assert.deepEqual(attackerBurstLanes(0, 2), [0, 2]);
  assert.deepEqual(attackerBurstLanes(2, 3), [2, 0, 1]);
  assert.equal(attackerBurstSize(DIFFICULTY_PROFILES.nightmare, () => 0), 2);
  assert.equal(attackerBurstSize(DIFFICULTY_PROFILES.nightmare, () => 0.99), 3);
});

test('AI stacking pushes Hard and Nightmare bugs into their intended HP ranges', () => {
  assert.ok(attackerStackHp(1, DIFFICULTY_PROFILES.hard, () => 0) >= 3);
  assert.ok(attackerStackHp(1, DIFFICULTY_PROFILES.hard, () => 0.99) <= 5);
  assert.ok(attackerStackHp(1, DIFFICULTY_PROFILES.nightmare, () => 0) >= 5);
  assert.equal(attackerStackHp(8, DIFFICULTY_PROFILES.nightmare, () => 0), 8);
});

test('end screen labels only an actual tier change as a new rank', () => {
  assert.equal(rankChangeLabel(2, 2), 'CURRENT RANK');
  assert.equal(rankChangeLabel(2, 3), 'NEW RANK');
  assert.equal(rankChangeLabel(3, 2), 'NEW RANK');
});

test('safety alerts fire only on a new crossing into danger', () => {
  assert.equal(safetyAlertStarted(false, true), true);
  assert.equal(safetyAlertStarted(true, true), false);
  assert.equal(safetyAlertStarted(true, false), false);
  assert.equal(safetyAlertStarted(false, false), false);
});

test('canvas pointer mapping scales client coordinates into logical canvas space', () => {
  const rect = { left: 20, top: 40, width: 400, height: 300 };
  assert.deepEqual(canvasPointFromClient(220, 190, rect, 800, 600), { x: 400, y: 300 });
  assert.deepEqual(canvasPointFromClient(420, 340, rect, 400, 300), { x: 400, y: 300 });
});

test('touch rendering caps backing resolution while retaining desktop resolution', () => {
  assert.equal(canvasPixelRatio(3, true), 1.5);
  assert.equal(canvasPixelRatio(1, true), 1);
  assert.equal(canvasPixelRatio(3, false), 2);
});

test('frame delta stays bounded after a long frame or invalid timestamp', () => {
  assert.equal(clampFrameDelta(2), 0.035);
  assert.equal(clampFrameDelta(0.016), 0.016);
  assert.equal(clampFrameDelta(-1), 0);
  assert.equal(clampFrameDelta(Number.NaN), 0);
});

test('safety siren stays active only during audible gameplay danger', () => {
  assert.equal(safetySirenShouldPlay('playing', false, false, true), true);
  assert.equal(safetySirenShouldPlay('playing', true, false, true), false);
  assert.equal(safetySirenShouldPlay('playing', false, true, true), false);
  assert.equal(safetySirenShouldPlay('ended', false, false, true), false);
  assert.equal(safetySirenShouldPlay('playing', false, false, false), false);
});

test('Duel Blitz spawns are restricted to each team’s own half', () => {
  assert.equal(canSpawnDuelBug('blue', 501, 1000), true);
  assert.equal(canSpawnDuelBug('blue', 499, 1000), false);
  assert.equal(canSpawnDuelBug('red', 499, 1000), true);
  assert.equal(canSpawnDuelBug('red', 501, 1000), false);
});

test('tutorial progression advances only after each guided action', () => {
  assert.deepEqual(tutorialProgress(1, 'spawn'), { step: 2, upgraded: false, complete: false });
  assert.deepEqual(tutorialProgress(2, 'spawn'), { step: 2, upgraded: false, complete: false });
  assert.deepEqual(tutorialProgress(2, 'defend'), { step: 3, upgraded: false, complete: false });
  assert.deepEqual(tutorialProgress(3, 'safety-clear'), { step: 3, upgraded: false, complete: false });
  assert.deepEqual(tutorialProgress(3, 'safety-next'), { step: 4, upgraded: false, complete: false });
  assert.deepEqual(tutorialProgress(3, 'safety-intercept'), { step: 4, upgraded: false, complete: false });
  assert.deepEqual(tutorialProgress(4, 'upgrade'), { step: 4, upgraded: true, complete: false });
  assert.deepEqual(tutorialProgress(4, 'score', false), { step: 4, upgraded: false, complete: false });
  assert.deepEqual(tutorialProgress(4, 'score', true), { step: 4, upgraded: true, complete: true });
});

test('Duel Blitz upgrades apply a small cumulative speed increase', () => {
  assert.equal(duelUpgradeSpeed(100, 0), 100);
  assert.equal(duelUpgradeSpeed(100, 1), 104.5);
  assert.equal(duelUpgradeSpeed(100, 4), 118);
});

test('Duel Blitz shared buff orbs spawn on a randomized 10–14 second interval', () => {
  assert.equal(duelBuffSpawnInterval(() => 0), 10);
  assert.equal(duelBuffSpawnInterval(() => 1), 14);
  assert.ok(duelBuffSpawnInterval(() => 0.5) >= 10);
  assert.ok(duelBuffSpawnInterval(() => 0.5) <= 14);
});

test('Duel Blitz shared buff orbs spawn in a broad, mid-line-reachable arena position', () => {
  const position = duelBuffSpawnPosition(1000, 800, () => 1);
  assert.equal(position.x, 968);
  assert.equal(position.y, 428);

  const otherSide = duelBuffSpawnPosition(1000, 800, () => 0);
  assert.equal(otherSide.x, 32);
  assert.equal(otherSide.y, 372);
  assert.ok(Math.abs(position.y - 400) <= 28);
  assert.ok(Math.abs(otherSide.y - 400) <= 28);
});

test('Duel Blitz AI is more likely to contest a shared buff at higher difficulties', () => {
  assert.equal(duelBuffAiContendChance('normal'), 0.62);
  assert.equal(duelBuffAiContendChance('hard'), 0.82);
  assert.equal(duelBuffAiContendChance('nightmare'), 0.96);
  assert.equal(duelBuffAiShouldContend('normal', () => 0.61), true);
  assert.equal(duelBuffAiShouldContend('normal', () => 0.62), false);
  assert.equal(duelBuffAiShouldContend('nightmare', () => 0.95), true);
});

test('Duel Blitz regulation ties enter overtime and overtime ties can draw', () => {
  assert.equal(resolveDuelClock(4, 4, false), 'overtime');
  assert.equal(resolveDuelClock(5, 4, false), 'blue');
  assert.equal(resolveDuelClock(3, 4, false), 'red');
  assert.equal(resolveDuelClock(4, 4, true), 'draw');
  assert.equal(resolveDuelClock(4, 5, true), 'red');
});

test('Duel Blitz Rep uses softened margin scaling and difficulty multipliers', () => {
  assert.equal(duelRepChange('blue', 'blue', 7, 2, 'normal'), 23);
  assert.equal(duelRepChange('blue', 'blue', 7, 2, 'hard'), 29);
  assert.equal(duelRepChange('blue', 'blue', 7, 2, 'nightmare'), 35);
  assert.equal(duelRepChange('blue', 'blue', 12, 2, 'normal'), 28);
  assert.equal(duelRepChange('red', 'blue', 2, 7), -14);
  assert.equal(duelRepChange('draw', 'blue', 4, 4), 0);
});

test('Duel Blitz overtime wins use a one-bug clutch margin', () => {
  assert.equal(duelRepChange('blue', 'blue', 4, 4, 'normal', true), 11);
  assert.equal(duelRepChange('red', 'blue', 4, 4, 'normal', true), -6);
});

test('Duel Blitz Rep caps blowout rewards and losses and reports cap state', () => {
  assert.deepEqual(duelRepChangeDetails('blue', 'blue', 50, 0, 'nightmare'), {
    change: 45, margin: 50, capped: true, cap: 45
  });
  assert.deepEqual(duelRepChangeDetails('red', 'blue', 0, 20), {
    change: -25, margin: 20, capped: true, cap: 25
  });
  assert.deepEqual(duelRepChangeDetails('blue', 'blue', 7, 2, 'normal'), {
    change: 23, margin: 5, capped: false, cap: 45
  });
});

test('Duel Blitz non-overtime winners always use at least a one-bug margin', () => {
  assert.deepEqual(duelRepChangeDetails('blue', 'blue', 4, 4), {
    change: 11, margin: 1, capped: false, cap: 45
  });
});

test('Duel Blitz AI buff-orb pickup reaction gets faster with difficulty', () => {
  assert.equal(duelBuffAiReactionDelay('normal'), 0.42);
  assert.equal(duelBuffAiReactionDelay('hard'), 0.22);
  assert.equal(duelBuffAiReactionDelay('nightmare'), 0.08);
});