export const DIFFICULTY_PROFILES = Object.freeze({
  normal: Object.freeze({
    tapsPerSecond: 1.8,
    spawnMin: 1.05,
    spawnMax: 1.5,
    stackChance: 0.3,
    fallSpeedScale: 1,
    pressureRamp: 0.32,
    cursorSpeed: 10,
    lowerSpawnChance: 0.35,
    spawnYMin: 0.2,
    spawnYMax: 0.52,
    fallbackSpawnYMin: 0.08,
    fallbackSpawnYMax: 0.42,
    burstMin: 1,
    burstMax: 1,
    burstDelay: 0.12,
    stackHpMin: 2,
    stackHpMax: 3
  }),
  hard: Object.freeze({
    tapsPerSecond: 3.2,
    spawnMin: 0.7,
    spawnMax: 0.98,
    stackChance: 0.62,
    fallSpeedScale: 1.07,
    pressureRamp: 0.48,
    cursorSpeed: 15,
    lowerSpawnChance: 0.88,
    spawnYMin: 0.55,
    spawnYMax: 0.82,
    fallbackSpawnYMin: 0.12,
    fallbackSpawnYMax: 0.52,
    burstMin: 1,
    burstMax: 2,
    burstDelay: 0.11,
    stackHpMin: 3,
    stackHpMax: 5
  }),
  nightmare: Object.freeze({
    tapsPerSecond: 4.8,
    spawnMin: 0.46,
    spawnMax: 0.68,
    stackChance: 0.82,
    fallSpeedScale: 1.14,
    pressureRamp: 0.66,
    cursorSpeed: 22,
    lowerSpawnChance: 0.98,
    spawnYMin: 0.55,
    spawnYMax: 0.82,
    fallbackSpawnYMin: 0.12,
    fallbackSpawnYMax: 0.52,
    burstMin: 2,
    burstMax: 3,
    burstDelay: 0.08,
    stackHpMin: 5,
    stackHpMax: 8
  })
});

export const ATTACKER_LANES = Object.freeze([0.14, 0.5, 0.86]);

export const BUG_SKINS = Object.freeze([
  Object.freeze({
    id: 'neon', name: 'Default Neon', cost: 0, accent: '#00aeef',
    palette: Object.freeze({
      blue: Object.freeze({ outline: '#00aeef', bright: '#83f1ff', core: '#075170', trail: '#00aeef' }),
      red: Object.freeze({ outline: '#ff2e4d', bright: '#ff95a4', core: '#8c2539', trail: '#ff2e4d' })
    })
  }),
  Object.freeze({
    id: 'matrix', name: 'Matrix Green', cost: 50, accent: '#42f58d',
    palette: Object.freeze({
      blue: Object.freeze({ outline: '#25d979', bright: '#b0ffc7', core: '#07582e', trail: '#28e984' }),
      red: Object.freeze({ outline: '#42f58d', bright: '#d2ffdc', core: '#0a6337', trail: '#42f58d' })
    })
  }),
  Object.freeze({
    id: 'ghost', name: 'Ghost Silver', cost: 150, accent: '#c9d9e8',
    palette: Object.freeze({
      blue: Object.freeze({ outline: '#9fdcff', bright: '#f1fbff', core: '#526b7c', trail: '#8bdcff' }),
      red: Object.freeze({ outline: '#d2dbe5', bright: '#ffffff', core: '#626d79', trail: '#cbd8e5' })
    })
  }),
  Object.freeze({
    id: 'inferno', name: 'Inferno Red', cost: 300, accent: '#ff6248',
    palette: Object.freeze({
      blue: Object.freeze({ outline: '#ff6248', bright: '#ffd08a', core: '#9e211c', trail: '#ff8b38' }),
      red: Object.freeze({ outline: '#ff3d38', bright: '#ffe1a3', core: '#a51b26', trail: '#ff5b43' })
    })
  }),
  Object.freeze({
    id: 'void', name: 'Void Black-Hat', cost: 500, accent: '#c24cff',
    palette: Object.freeze({
      blue: Object.freeze({ outline: '#c24cff', bright: '#f3bdff', core: '#11101a', trail: '#b252ff' }),
      red: Object.freeze({ outline: '#ff3e67', bright: '#ffb2da', core: '#100d15', trail: '#e73c83' })
    })
  })
]);

export const BREACH_SKINS = Object.freeze([
  Object.freeze({ id: 'pulse', name: 'Default Pulse', cost: 0, accent: '#65e2ff', effect: 'pulse' }),
  Object.freeze({ id: 'glitch', name: 'Glitch Shatter', cost: 100, accent: '#ff5d83', effect: 'glitch' }),
  Object.freeze({ id: 'emp', name: 'EMP Ring', cost: 200, accent: '#78f0ff', effect: 'emp' }),
  Object.freeze({ id: 'binary', name: 'Binary Sparks', cost: 350, accent: '#42f58d', effect: 'binary' }),
  Object.freeze({ id: 'overdrive', name: 'Overdrive Beam', cost: 500, accent: '#c24cff', effect: 'overdrive' })
]);

export function createSkinLoadout(saved = {}, earnedHats = 0) {
  const validIds = (skins, values) => {
    const known = new Set(skins.map(skin => skin.id));
    return Array.isArray(values) ? values.filter(id => known.has(id)) : [];
  };
  const safeEarned = value => Number.isFinite(value) && value >= 0 ? value : 0;
  const hatsEarned = Math.max(safeEarned(earnedHats), safeEarned(saved?.hatsEarned));
  const unlockedBugSkins = new Set(['neon', ...validIds(BUG_SKINS, saved?.unlockedBugSkins)]);
  const unlockedBreachSkins = new Set(['pulse', ...validIds(BREACH_SKINS, saved?.unlockedBreachSkins)]);
  for (const skin of BUG_SKINS) if (skin.cost <= hatsEarned) unlockedBugSkins.add(skin.id);
  for (const skin of BREACH_SKINS) if (skin.cost <= hatsEarned) unlockedBreachSkins.add(skin.id);
  const bugSkinId = unlockedBugSkins.has(saved?.bugSkinId) ? saved.bugSkinId : 'neon';
  const breachSkinId = unlockedBreachSkins.has(saved?.breachSkinId) ? saved.breachSkinId : 'pulse';
  return {
    hatsEarned,
    unlockedBugSkins: [...unlockedBugSkins],
    unlockedBreachSkins: [...unlockedBreachSkins],
    bugSkinId,
    breachSkinId
  };
}

export function mostUrgentBug(bugs) {
  return bugs.reduce((mostUrgent, bug) => {
    if (!mostUrgent || bug.y + bug.r > mostUrgent.y + mostUrgent.r) return bug;
    return mostUrgent;
  }, null);
}

export function attackerSpawnY(profile, height, random = Math.random) {
  const useLowerSpawn = random() < profile.lowerSpawnChance;
  const min = useLowerSpawn ? profile.spawnYMin : profile.fallbackSpawnYMin;
  const max = useLowerSpawn ? profile.spawnYMax : profile.fallbackSpawnYMax;
  const y = height * (min + random() * (max - min));
  return Math.max(12, Math.min(height * 0.83 - 24, y));
}

export function attackerBurstSize(profile, random = Math.random) {
  return profile.burstMin + Math.floor(random() * (profile.burstMax - profile.burstMin + 1));
}

export function attackerBurstLanes(startSide, size) {
  const firstSide = startSide === 2 ? 2 : 0;
  const oppositeSide = firstSide === 0 ? 2 : 0;
  return [firstSide, oppositeSide, 1].slice(0, size);
}

export function attackerStackHp(currentHp, profile, random = Math.random) {
  if (currentHp >= profile.stackHpMax) return currentHp;
  const targetHp = profile.stackHpMin + Math.floor(random() * (profile.stackHpMax - profile.stackHpMin + 1));
  return Math.min(profile.stackHpMax, Math.max(currentHp + 1, targetHp));
}

export function rankChangeLabel(previousRank, currentRank) {
  return previousRank === currentRank ? 'CURRENT RANK' : 'NEW RANK';
}

export function safetyAlertStarted(previousDanger, nextDanger) {
  return !previousDanger && nextDanger;
}

export function canvasPointFromClient(clientX, clientY, rect, logicalWidth = rect.width, logicalHeight = rect.height) {
  if (!rect.width || !rect.height) return { x: 0, y: 0 };
  return {
    x: (clientX - rect.left) * (logicalWidth / rect.width),
    y: (clientY - rect.top) * (logicalHeight / rect.height)
  };
}

export function canvasPixelRatio(devicePixelRatio, coarsePointer) {
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(ratio, coarsePointer ? 1.5 : 2);
}

export function clampFrameDelta(deltaSeconds, maximum = 0.035) {
  return Number.isFinite(deltaSeconds) ? Math.min(maximum, Math.max(0, deltaSeconds)) : 0;
}

export function safetySirenShouldPlay(currentPhase, muted, hidden, danger) {
  return currentPhase === 'playing' && !muted && !hidden && danger;
}

export function canSpawnDuelBug(team, y, height) {
  return team === 'blue' ? y > height / 2 : y < height / 2;
}

export function tutorialProgress(step, action, upgraded = false) {
  if (step === 1 && action === 'spawn') return { step: 2, upgraded: false, complete: false };
  if (step === 2 && action === 'defend') return { step: 3, upgraded: false, complete: false };
  if (step === 3 && (action === 'safety-next' || action === 'safety-intercept')) return { step: 4, upgraded: false, complete: false };
  if (step === 4 && action === 'upgrade') return { step: 4, upgraded: true, complete: false };
  if (step === 4 && action === 'score' && upgraded) return { step: 4, upgraded: true, complete: true };
  return { step, upgraded, complete: false };
}

export function duelUpgradeSpeed(baseSpeed, upgrades) {
  return baseSpeed * (1 + Math.max(0, upgrades) * 0.045);
}

export function duelBuffSpawnInterval(random = Math.random) {
  return 10 + random() * 4;
}

export function duelBuffSpawnPosition(width, height, random = Math.random) {
  const margin = Math.min(32, width * 0.08);
  const spread = Math.min(56, height * 0.08);
  return {
    x: margin + random() * Math.max(0, width - margin * 2),
    y: height / 2 + (random() - 0.5) * spread
  };
}

export function duelBuffAiContendChance(difficulty) {
  return { normal: 0.62, hard: 0.82, nightmare: 0.96 }[difficulty] || 0.62;
}

export function duelBuffAiShouldContend(difficulty, random = Math.random) {
  return random() < duelBuffAiContendChance(difficulty);
}

export function resolveDuelClock(blueScore, redScore, overtime = false) {
  if (blueScore === redScore) return overtime ? 'draw' : 'overtime';
  return blueScore > redScore ? 'blue' : 'red';
}

export function duelRepChangeDetails(winner, playerTeam, playerScore, rivalScore, difficulty = 'normal', overtimeClutch = false) {
  if (winner === 'draw') return { change: 0, margin: 0, capped: false, cap: null };

  const margin = Math.max(1, overtimeClutch ? 1 : Math.abs(playerScore - rivalScore));
  if (winner === playerTeam) {
    const multiplier = { normal: 1, hard: 1.25, nightmare: 1.5 }[difficulty] || 1;
    const base = 8 + Math.min(margin, 5) * 3 + Math.max(0, margin - 5);
    const uncappedGain = Math.round(base * multiplier);
    return { change: Math.min(45, uncappedGain), margin, capped: uncappedGain > 45, cap: 45 };
  }

  const uncappedLoss = 4 + Math.min(margin, 5) * 2 + Math.max(0, margin - 5);
  return { change: -Math.min(25, uncappedLoss), margin, capped: uncappedLoss > 25, cap: 25 };
}

export function duelRepChange(winner, playerTeam, playerScore, rivalScore, difficulty = 'normal', overtimeClutch = false) {
  return duelRepChangeDetails(winner, playerTeam, playerScore, rivalScore, difficulty, overtimeClutch).change;
}

export function duelBuffAiReactionDelay(difficulty) {
  return { normal: 0.42, hard: 0.22, nightmare: 0.08 }[difficulty] || 0.42;
}