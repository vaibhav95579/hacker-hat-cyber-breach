import Peer from 'peerjs';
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
  duelBuffAiShouldContend,
  duelBuffAiReactionDelay,
  duelBuffSpawnInterval,
  duelBuffSpawnPosition,
  duelRepChangeDetails,
  duelUpgradeSpeed,
  mostUrgentBug,
  rankChangeLabel,
  resolveDuelClock,
  safetyAlertStarted,
  safetySirenShouldPlay,
  tutorialProgress
} from './game-rules.js';
import {
  formatPartyConnectionDiagnostics,
  mirrorPartyY,
  normalizePartyCode,
  partyMotionDelta,
  partyMotionPosition,
  PARTY_CONNECT_TIMEOUT_MS,
  PARTY_MOTION_CHANNEL_LABEL,
  PARTY_SNAPSHOT_INTERVAL_MS,
  partyDuelActionResult,
  partyPeerConnectOptions,
  partyPeerId,
  partyPeerMotionConnectOptions,
  partyPeerMotionDataChannelOptions,
  partyPeerOptions,
  reconcilePartyPosition
} from './party-rules.js';

const $ = selector => document.querySelector(selector);
const canvas = $('#gameCanvas');
const ctx = canvas.getContext('2d');
const coarsePointerQuery = window.matchMedia?.('(pointer: coarse)');
const bugSkinsById = new Map(BUG_SKINS.map(skin => [skin.id, skin]));
const breachSkinsById = new Map(BREACH_SKINS.map(skin => [skin.id, skin]));
const arena = $('#arenaFrame');
const gameLayout = $('.game-layout');
const menuOverlay = $('#menuOverlay');
const roundOverlay = $('#roundOverlay');
const roundCard = $('#roundCard');
const ranksDialog = $('#ranksDialog');
const tutorialDialog = $('#tutorialDialog');
const partyDialog = $('#partyDialog');
const rankDrawer = $('#rankDrawer');
const rankDrawerBackdrop = $('#rankDrawerBackdrop');
const rankDrawerToggle = $('#rankDrawerToggle');
const tutorialGuide = $('#tutorialGuide');
const tutorialNext = $('#tutorialNext');
const tutorialCompleteActions = $('#tutorialCompleteActions');

const rankData = [
  { name: 'Green Hat', title: 'BEGINNER / NOOB', min: 0, max: 99, color: '#41e6a1', glow: '#41e6a1', danger: 'LOW', desc: 'Every legend starts somewhere. Learn the ropes and keep your system clean.' },
  { name: 'White Hat', title: 'ETHICAL DEFENDER', min: 100, max: 249, color: '#f4f8ff', glow: '#dcecff', danger: 'GUARDIAN', desc: 'A principled defender who protects systems and patches every weakness.' },
  { name: 'Blue Hat', title: 'SECURITY PRO', min: 250, max: 499, color: '#00aeef', glow: '#00aeef', danger: 'ELEVATED', desc: 'A practiced security pro with sharp instincts and a cool head under fire.' },
  { name: 'Grey Hat', title: 'GREY AREA', min: 500, max: 799, color: '#aeb8c2', glow: '#c4ccd4', danger: 'UNPREDICTABLE', desc: 'A clever wildcard. Their methods are mysterious; their results are not.' },
  { name: 'Red Hat', title: 'CYBER VIGILANTE', min: 800, max: 1199, color: '#ff2e4d', glow: '#ff2e4d', danger: 'CRITICAL', desc: 'A relentless vigilante who turns every exploit into a warning shot.' },
  { name: 'Black Hat', title: 'CYBER LEGEND', min: 1200, max: Infinity, color: '#111923', glow: '#ff2e4d', edge: '#00aeef', danger: 'MAXIMUM', desc: 'An infamous legend on the edge of the network, rimmed with danger.' }
];

const rivals = [
  { name: 'NullPointer', rep: 1840 }, { name: 'packet_ghost', rep: 1065 },
  { name: 'hex_maven', rep: 638 }, { name: 'BlueScreen', rep: 342 }, { name: 'patchwork', rep: 188 }
];

function readNumber(key, fallback = 0) {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  } catch { return fallback; }
}

function readSkinProgress() {
  try { return JSON.parse(localStorage.getItem('hh-cyber-skins') || 'null'); }
  catch { return null; }
}

function persistSkinLoadout() {
  try { localStorage.setItem('hh-cyber-skins', JSON.stringify(skinLoadout)); }
  catch { /* Skins remain equipped for this session when storage is unavailable. */ }
}

function equippedSkinSnapshot() {
  return { bugSkinId: skinLoadout.bugSkinId, breachSkinId: skinLoadout.breachSkinId };
}

function normalizeRemoteLoadout(snapshot) {
  if (!snapshot) return null;
  return {
    bugSkinId: BUG_SKINS.some(skin => skin.id === snapshot.bugSkinId) ? snapshot.bugSkinId : 'neon',
    breachSkinId: BREACH_SKINS.some(skin => skin.id === snapshot.breachSkinId) ? snapshot.breachSkinId : 'pulse'
  };
}

function normalizeTeamSkinMap(skins) {
  const blue = normalizeRemoteLoadout(skins?.blue);
  const red = normalizeRemoteLoadout(skins?.red);
  return blue && red ? { blue, red } : null;
}

function teamLoadoutMap() {
  const own = equippedSkinSnapshot();
  const rival = duelParty ? normalizeRemoteLoadout(room.remoteLoadout) || { bugSkinId: 'neon', breachSkinId: 'pulse' } : { bugSkinId: 'neon', breachSkinId: 'pulse' };
  return duelSide === 'blue' ? { blue: own, red: rival } : { blue: rival, red: own };
}

let rep = readNumber('hh-cyber-rep');
let highScore = readNumber('hh-cyber-highscore');
let skinLoadout = createSkinLoadout(readSkinProgress(), rep);
let difficulty = 'normal';
try {
  const savedDifficulty = localStorage.getItem('hh-cyber-difficulty');
  if (DIFFICULTY_PROFILES[savedDifficulty]) difficulty = savedDifficulty;
} catch { /* Difficulty remains Normal when storage is unavailable. */ }
let muted = false;
let audioContext;
let sirenOscillator;
let sirenGain;
let sirenLfo;
let sirenLfoGain;
let sirenResumePending = false;
let canvasResizeObserver;
let mode = 'duel';
let role = 'attacker';
let duelSide = 'blue';
let duelDuration = 60;
let duel = null;
let duelParty = false;
let duelMotionTimer = 0;
let duelMotionSequence = 0;
let lastDuelMotionSequence = 0;
const duelMotionPositions = new Map();
let duelClockTimer = 0;
let duelAiTimer = 0;
let duelAiTapTimer = 0;
let duelAiLane = 0;
let duelBuffSpawnTimer = 0;
let duelAiPointer = { x: 0, y: 0, vx: 0, vy: 0, visible: false, tap: 0 };
let buffOrbs = [];
let duelMidlineFlash = 0;
let duelBreachFlash = { team: '', life: 0 };
let duelSafety = { blue: false, red: false };
let duelLastAction = { blue: 0, red: 0 };
let duelActionSequence = 0;
let pendingDuelActions = new Map();
let phase = 'menu';
let tutorialMode = false;
let tutorialStep = 0;
let tutorialUpgradeDone = false;
let tutorialPlayerBugId = null;
let tutorialSafetyTimer = 0;
let tutorialSafetyCrossed = false;
let tutorialSafetyAlertDone = false;
let bugs = [];
let particles = [];
let breachEffects = [];
let floaters = [];
let rings = [];
let score = 0;
let poolLeft = 20;
let spawned = 0;
let nextBugId = 0;
let nextBuffOrbId = 0;
let lastFrame = 0;
let elapsed = 0;
let introTimer = 0;
let aiSpawnTimer = 0;
let aiThinkTimer = 0;
let aiTarget = null;
let shake = 0;
let safetyActive = false;
let pointer = { x: 0, y: 0, vx: 0, vy: 0, visible: false, tap: 0 };
let tapRipple = { x: 0, y: 0, life: 0, maxLife: .32 };
let canvasWidth = 0;
let canvasHeight = 0;
let room = {
  code: '', channel: null, role: 'attacker', matchMode: 'duel', duelDuration: 60,
  connected: false, isHost: false, id: '', peer: '', peerReady: false, rttMs: 100, helloTimer: null,
  peerClient: null, connection: null, motionConnection: null, motionConnecting: false,
  transport: 'broadcast', peerRetryTimer: null, connectTimeout: null, peerError: null, pingTimer: null,
  pingSequence: 0, pendingPings: new Map(),
  peerStates: { ice: 'n/a', connection: 'n/a', data: 'n/a' },
  remoteLoadout: { bugSkinId: 'neon', breachSkinId: 'pulse' }
};
let aiLane = 0;
let aiBurstSide = 0;
let aiBurstLanes = [];
let aiBurstRemaining = 0;
let aiBurstTimer = 0;
let partyStateTimer = 0;
let toastTimer;

const DUEL_BUFFS = {
  emp: { label: 'EMP FREEZE', activeLabel: 'EMP ACTIVE', icon: '✳', short: 'EMP', duration: 3, color: '#78f0ff' },
  overclock: { label: '2X OVERCLOCK', activeLabel: '2× DAMAGE', icon: '2×', short: '2X', duration: 5, color: '#ffc34d' },
  shield: { label: 'FIREWALL SHIELD', activeLabel: 'SHIELD ON', icon: '⬡', short: 'SHIELD', duration: 0, color: '#8cff67' },
  turbo: { label: 'TURBO SURGE', activeLabel: 'TURBO', icon: '↯', short: 'TURBO', duration: 4, color: '#ff62bd' }
};

function isDuelMode() { return mode === 'duel'; }

function viewY(y) {
  return duelParty ? mirrorPartyY(y, canvasHeight, duelSide) : y;
}

function createDuelState(duration = 60) {
  return {
    duration,
    remaining: duration,
    overtime: false,
    overtimeRemaining: 10,
    scoreBlue: 0,
    scoreRed: 0,
    buffs: {
      blue: { emp: 0, overclock: 0, shield: 0, turbo: 0 },
      red: { emp: 0, overclock: 0, shield: 0, turbo: 0 }
    }
  };
}

function renderDuelHud() {
  if (!duel) return;
  $('#duelBlueScore').textContent = String(duel.scoreBlue);
  $('#duelRedScore').textContent = String(duel.scoreRed);
  $('.blue-team small').textContent = duelSide === 'blue' ? 'PLAYER // BLUE' : 'RIVAL // BLUE';
  $('.red-team small').textContent = duelSide === 'red' ? 'PLAYER // RED' : 'RIVAL // RED';
  const timer = duel.overtime ? duel.overtimeRemaining : duel.remaining;
  $('#duelTimer').textContent = tutorialMode ? String(tutorialStep).padStart(2, '0') : String(Math.max(0, Math.ceil(timer))).padStart(2, '0');
  $('#duelClockLabel').textContent = tutorialMode ? 'GUIDED' : duel.overtime ? 'OVERTIME' : 'SECONDS';
  $('.duel-clock').classList.toggle('overtime', duel.overtime);
  for (const team of ['blue', 'red']) {
    const badges = Object.entries(DUEL_BUFFS).filter(([key]) => duel.buffs[team][key] > 0);
    $(`#duel${team === 'blue' ? 'Blue' : 'Red'}Buffs`).innerHTML = badges.map(([key, buff]) => {
      const remaining = duel.buffs[team][key];
      const charge = key === 'shield';
      const value = charge ? `${remaining} ${remaining === 1 ? 'CHARGE' : 'CHARGES'}` : `${remaining.toFixed(1)}s`;
      const progress = charge ? Math.min(100, remaining * 50) : Math.max(0, Math.min(100, remaining / buff.duration * 100));
      return `<span class="duel-buff buff-${key}" title="${buff.label}" style="--buff-color:${buff.color}"><b class="duel-buff-icon">${buff.icon}</b><span class="duel-buff-copy"><strong>${buff.activeLabel}</strong><small>${value}</small><span class="duel-buff-bar"><span style="width:${progress}%"></span></span></span></span>`;
    }).join('');
  }
}

function difficultyProfile() { return DIFFICULTY_PROFILES[difficulty]; }

function setDifficulty(value) {
  if (!DIFFICULTY_PROFILES[value]) return;
  difficulty = value;
  try { localStorage.setItem('hh-cyber-difficulty', difficulty); } catch { /* Difficulty remains active for this session. */ }
  document.querySelectorAll('[data-difficulty]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.difficulty === difficulty));
  });
}

function rankFor(points = rep) {
  for (let i = rankData.length - 1; i >= 0; i--) if (points >= rankData[i].min) return i;
  return 0;
}

function hatSvg(index, extraClass = '') {
  const rank = rankData[index];
  const edge = rank.edge || 'transparent';
  const split = index === 3 ? '<path d="M32 9C20 9 14 16 12 28h20Z" fill="#4d5864"/><path d="M32 9C43 9 51 16 53 28H32Z" fill="#d4dae0"/>' : '';
  return `<svg class="hat-svg ${extraClass}" viewBox="0 0 64 48" aria-hidden="true" style="--hat-color:${rank.color};--hat-glow:${rank.glow};--hat-edge:${edge}"><path class="hat-crown" d="M10 28C11 14 19 7 32 7s21 7 22 21H10Z"/>${split}<path class="hat-brim" d="M5 31h54c-2 7-11 11-27 11S7 38 5 31Z"/><path class="hat-glow-stroke" d="M11 29h42M7 32c6 5 14 7 25 7s19-2 25-7"/></svg>`;
}

function renderSkinCards(skins, category, unlockedIds, equippedId) {
  return skins.map(skin => {
    const unlocked = unlockedIds.includes(skin.id);
    const equipped = equippedId === skin.id;
    const action = !unlocked ? `EARN ${skin.cost} HATS` : equipped ? 'EQUIPPED' : 'EQUIP';
    return `<article class="skin-card ${equipped ? 'is-equipped' : ''}" style="--skin-accent:${skin.accent}"><strong class="skin-card-name">${skin.name}</strong><button class="skin-card-action" type="button" data-skin-category="${category}" data-skin-id="${skin.id}" ${!unlocked || equipped ? 'disabled' : ''} aria-pressed="${equipped}">${action}</button></article>`;
  }).join('');
}

function renderSkinLoadout() {
  $('#skinBalance').textContent = `HATS ${rep} · LIFETIME ${skinLoadout.hatsEarned}`;
  $('#bugSkinOptions').innerHTML = renderSkinCards(BUG_SKINS, 'bug', skinLoadout.unlockedBugSkins, skinLoadout.bugSkinId);
  $('#breachSkinOptions').innerHTML = renderSkinCards(BREACH_SKINS, 'breach', skinLoadout.unlockedBreachSkins, skinLoadout.breachSkinId);
}

function updateProfile() {
  const rankIndex = rankFor();
  const rank = rankData[rankIndex];
  const next = rankData[rankIndex + 1];
  const previous = rank.min;
  const progress = next ? Math.max(0, Math.min(100, (rep - previous) / (next.min - previous) * 100)) : 100;
  $('#hudHat').innerHTML = hatSvg(rankIndex);
  $('#hudRank').textContent = rank.name;
  $('#hudTitle').textContent = rank.title;
  $('#repValue').innerHTML = `${rep} <small>HATS</small>`;
  $('#rankProgress').style.width = `${progress}%`;
  $('#rankProgressLabel').textContent = next ? `${rep} / ${next.min} HATS` : `${rep} HATS · MAX RANK`;
  $('#highScore').textContent = String(highScore).padStart(6, '0');
  renderRanks();
  renderSkinLoadout();
}

function setRankDrawerOpen(open, restoreFocus = false) {
  const isOpen = Boolean(open);
  rankDrawer.classList.toggle('is-open', isOpen);
  rankDrawer.setAttribute('aria-hidden', String(!isOpen));
  rankDrawer.inert = !isOpen;
  rankDrawerBackdrop.classList.toggle('is-open', isOpen);
  rankDrawerBackdrop.setAttribute('aria-hidden', String(!isOpen));
  rankDrawerToggle.setAttribute('aria-expanded', String(isOpen));
  rankDrawerToggle.setAttribute('aria-label', isOpen ? 'Close dashboard' : 'Open dashboard');
  rankDrawerToggle.title = isOpen ? 'Close dashboard' : 'Open dashboard';
  document.body.classList.toggle('rank-drawer-open', isOpen);
  if (isOpen) $('#rankDrawerClose').focus();
  else if (restoreFocus) rankDrawerToggle.focus();
}

function renderRanks() {
  const current = rankFor();
  $('#rankList').innerHTML = rankData.map((rank, index) => `<article class="rank-item ${index === current ? 'current' : ''}"><span class="rank-icon">${hatSvg(index)}</span><div><strong>${rank.name} <small>· ${rank.min.toLocaleString()}+ HATS</small></strong><small>${rank.title} · DANGER ${rank.danger}<br>${rank.desc}</small></div></article>`).join('');
  $('#leaderboardRows').innerHTML = rivals.map((rival, index) => `<div class="leader-row"><span>${hatSvg(rankFor(rival.rep))}</span><strong>${String(index + 1).padStart(2, '0')} &nbsp;${rival.name}</strong><small>${rival.rep.toLocaleString()} HATS</small></div>`).join('');
}

function saveProgress() {
  try {
    localStorage.setItem('hh-cyber-rep', String(rep));
    localStorage.setItem('hh-cyber-highscore', String(highScore));
  } catch { /* Storage can be unavailable in private browsing. */ }
  persistSkinLoadout();
  updateProfile();
}

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('visible'), 2300);
}

function audio() {
  if (muted) return null;
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
    return audioContext;
  } catch { return null; }
}

function tone(frequency, duration = .12, type = 'sine', volume = .045, endFrequency = frequency) {
  const ac = audio();
  if (!ac) return;
  const oscillator = ac.createOscillator();
  const gain = ac.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, ac.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, endFrequency), ac.currentTime + duration);
  gain.gain.setValueAtTime(volume, ac.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, ac.currentTime + duration);
  oscillator.connect(gain).connect(ac.destination);
  oscillator.start();
  oscillator.stop(ac.currentTime + duration + .02);
}

function sound(name) {
  if (muted) return;
  if (name === 'boot') { tone(140, .22, 'sawtooth', .035, 680); setTimeout(() => tone(310, .14, 'square', .018, 130), 90); }
  if (name === 'tap') tone(210, .08, 'triangle', .05, 78);
  if (name === 'upgrade') { tone(480, .16, 'sine', .035, 720); setTimeout(() => tone(690, .17, 'sine', .03, 1050), 90); }
  if (name === 'buff') { [520, 780, 1040].forEach((frequency, index) => setTimeout(() => tone(frequency, .2, 'sine', .04, frequency * 1.08), index * 75)); }
  if (name === 'alarm') { tone(730, .22, 'sawtooth', .035, 430); setTimeout(() => tone(510, .24, 'sawtooth', .03, 790), 100); }
  if (name === 'rank') { [440, 554, 659, 880].forEach((n, i) => setTimeout(() => tone(n, .24, 'sine', .05, n * 1.02), i * 120)); }
  if (name === 'crash') { tone(170, .7, 'sawtooth', .075, 36); setTimeout(() => tone(72, .5, 'square', .035, 32), 180); }
}

function startSiren() {
  if (!safetySirenShouldPlay(phase, muted, document.hidden, currentSafetyDanger()) || sirenOscillator) return;
  const ac = audio();
  if (!ac) return;
  if (ac.state === 'suspended') {
    if (sirenResumePending) return;
    sirenResumePending = true;
    ac.resume().then(() => {
      sirenResumePending = false;
      syncSiren();
    }).catch(() => { sirenResumePending = false; });
    return;
  }
  const oscillator = ac.createOscillator();
  const gain = ac.createGain();
  const lfo = ac.createOscillator();
  const lfoGain = ac.createGain();
  sirenOscillator = oscillator;
  sirenGain = gain;
  sirenLfo = lfo;
  sirenLfoGain = lfoGain;
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(650, ac.currentTime);
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(1.35, ac.currentTime);
  lfoGain.gain.setValueAtTime(150, ac.currentTime);
  gain.gain.setValueAtTime(.018, ac.currentTime);
  lfo.connect(lfoGain).connect(oscillator.frequency);
  oscillator.connect(gain).connect(ac.destination);
  oscillator.onended = () => {
    if (sirenOscillator !== oscillator) return;
    sirenOscillator = null;
    sirenGain = null;
    sirenLfo = null;
    sirenLfoGain = null;
    oscillator.disconnect();
    gain.disconnect();
    lfo.disconnect();
    lfoGain.disconnect();
  };
  oscillator.start(ac.currentTime);
  lfo.start(ac.currentTime);
}

function stopSiren() {
  const oscillator = sirenOscillator;
  const gain = sirenGain;
  const lfo = sirenLfo;
  const lfoGain = sirenLfoGain;
  sirenOscillator = null;
  sirenGain = null;
  sirenLfo = null;
  sirenLfoGain = null;
  if (oscillator) {
    oscillator.onended = null;
    try { oscillator.stop(); } catch { /* Already stopped. */ }
    oscillator.disconnect();
  }
  if (lfo) {
    try { lfo.stop(); } catch { /* Already stopped. */ }
    lfo.disconnect();
  }
  gain?.disconnect();
  lfoGain?.disconnect();
}

function currentSafetyDanger() {
  if (tutorialMode && tutorialStep === 3 && tutorialSafetyAlertDone) return false;
  return isDuelMode() ? duelSafety.blue || duelSafety.red : safetyActive;
}

function syncSiren() {
  if (safetySirenShouldPlay(phase, muted, document.hidden, currentSafetyDanger())) startSiren();
  else stopSiren();
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const ratio = canvasPixelRatio(window.devicePixelRatio || 1, Boolean(coarsePointerQuery?.matches));
  const backingWidth = Math.round(rect.width * ratio);
  const backingHeight = Math.round(rect.height * ratio);
  if (canvas.width !== backingWidth) canvas.width = backingWidth;
  if (canvas.height !== backingHeight) canvas.height = backingHeight;
  canvasWidth = rect.width;
  canvasHeight = rect.height;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function safetyY() { return canvasHeight * .83; }

function updateHud() {
  const playerDuelScore = duel && duelSide === 'red' ? duel.scoreRed : duel?.scoreBlue;
  $('#scoreValue').textContent = String(isDuelMode() && duel ? playerDuelScore : score).padStart(4, '0');
  $('#poolValue').textContent = isDuelMode() ? '∞' : String(poolLeft).padStart(2, '0');
  $('#sidePoolValue').textContent = String(poolLeft).padStart(2, '0');
  $('#activeValue').textContent = String(bugs.length).padStart(2, '0');
  const danger = isDuelMode() ? duelSafety.blue || duelSafety.red : safetyActive;
  $('#coreStatus').innerHTML = danger ? '<i></i> BREACH ALERT' : '<i></i> SECURE';
  $('#coreStatus').classList.toggle('safe-status', !danger);
  $('#coreStatus').style.color = danger ? 'var(--red)' : '';
  $('#threatText').textContent = danger ? 'BREACH DETECTED' : phase === 'playing' ? 'ACTIVE THREAT' : 'UNDETECTED';
  $('#arenaHint').textContent = tutorialMode ? `TUTORIAL STEP ${tutorialStep} / 4 · NO TIMER · NO LOSSES` : phase !== 'playing' ? 'READY FOR DUEL BLITZ' : isDuelMode()
    ? 'SPAWN ON YOUR HALF · TAP ENEMY BUGS · STACK YOUR OWN'
    : role === 'attacker' ? 'TAP EMPTY SPACE TO DEPLOY · TAP A BUG TO STACK' : 'TAP BUGS TO SQUASH · DEFEND THE CORE';
  gameLayout.classList.toggle('duel-active', isDuelMode());
  arena.classList.toggle('duel-mode', isDuelMode());
  $('#duelHud').classList.toggle('hidden', !isDuelMode() || phase === 'menu');
  if (isDuelMode()) renderDuelHud();
}

function setModeInfo() {
  if (isDuelMode()) {
    $('#modeLabel').textContent = tutorialMode ? 'DUEL BLITZ // INTERACTIVE TUTORIAL' : duelParty ? 'DUEL BLITZ // PARTY LINK' : `DUEL BLITZ // VS ${difficulty.toUpperCase()} AI`;
    $('#missionTitle').innerHTML = 'Attack and<br /><span>defend.</span>';
    $('#missionDescription').textContent = 'Spawn on your half, protect your core, and push bugs through the rival’s defenses.';
    $('#objectiveText').textContent = tutorialMode ? 'Learn the core mechanics' : 'Win on Breach Points';
    $('#modeTip').textContent = tutorialMode ? 'Follow each prompt. Tutorial runs are unranked and do not affect HATS, rank, or leaderboard stats.' : 'Spawn behind the mid-line. Tap enemy bugs to damage them; click your bugs to stack HP and speed.';
    return;
  }
  const partyMode = mode === 'party';
  const attacker = role === 'attacker';
  $('#modeLabel').textContent = partyMode ? `PARTY LINK // ${attacker ? 'ATTACKER' : 'DEFENDER'}` : `${mode.toUpperCase()} MODE // VS AI RIVAL`;
  $('#missionTitle').innerHTML = attacker ? 'Breach the<br /><span>perimeter.</span>' : 'Secure the<br /><span>core.</span>';
  $('#missionDescription').textContent = attacker ? 'Stack your bugs and slip past the AI cursor. Push one through the dead end.' : 'Hunt every bug before the core is compromised. You can still fight back in the safety zone.';
  $('#objectiveText').textContent = attacker ? 'Push one bug past the edge' : 'Clear all 20 bugs';
  $('#modeTip').textContent = attacker
    ? 'Click empty space above the line to spawn (20 pool). Click existing bugs to stack HP without spending pool.'
    : 'Tap bugs to squash them before they cross the Safety Line.';
}

function openIntro() {
  phase = 'intro';
  introTimer = 2.5;
  roundOverlay.classList.remove('hidden');
  $('#roundEyebrow').textContent = isDuelMode() ? 'DUEL LINK // READY IN 00:02.5' : 'INCOMING TRANSMISSION // 00:02.5';
  $('#roundTitle').textContent = isDuelMode() ? 'DUEL BLITZ INITIALIZING' : 'WARNING: CYBER ATTACK DETECTED!';
  $('#roundMessage').textContent = isDuelMode() ? 'Both sides are live. Attack the rival core and defend your own.' : 'Bugs are entering the system. Clear all bugs to secure the core.';
  $('#roundResult').classList.add('hidden');
  $('#roundResult').classList.remove('duel-result');
  $('#roundActions').classList.add('hidden');
  roundCard.className = 'round-card alert';
  sound('boot');
  updateHud();
}

function startGame(selectedMode, isParty = false, remoteStart = false, isTutorial = false) {
  stopSiren();
  setRankDrawerOpen(false);
  mode = 'duel';
  role = 'attacker';
  tutorialMode = isTutorial;
  tutorialStep = tutorialMode ? 1 : 0;
  tutorialUpgradeDone = false;
  tutorialPlayerBugId = null;
  tutorialSafetyTimer = 0;
  tutorialSafetyCrossed = false;
  tutorialSafetyAlertDone = false;
  duelParty = isParty;
  duelSide = duelParty && !room.isHost ? 'red' : 'blue';
  duelDuration = tutorialMode ? 0 : duelParty ? room.duelDuration : Number(document.querySelector('[data-duel-duration][aria-pressed="true"]')?.dataset.duelDuration) || 60;
  duel = createDuelState(duelDuration);
  duel.skins = teamLoadoutMap();
  phase = tutorialMode ? 'playing' : 'intro';
  bugs = [];
  buffOrbs = [];
  particles = [];
  breachEffects = [];
  floaters = [];
  rings = [];
  tapRipple.life = 0;
  score = 0;
  poolLeft = 20;
  spawned = 0;
  elapsed = 0;
  aiSpawnTimer = 999;
  aiThinkTimer = 1 / difficultyProfile().tapsPerSecond;
  aiTarget = null;
  aiLane = 0;
  aiBurstSide = 0;
  aiBurstLanes = [];
  aiBurstRemaining = 0;
  aiBurstTimer = 0;
  partyStateTimer = 0;
  duelMotionTimer = 0;
  duelMotionPositions.clear();
  duelClockTimer = 0;
  duelActionSequence = 0;
  pendingDuelActions.clear();
  duelAiTimer = .45;
  duelAiTapTimer = 1 / difficultyProfile().tapsPerSecond;
  duelAiLane = 0;
  duelBuffSpawnTimer = duelBuffSpawnInterval();
  duelAiPointer = { x: canvasWidth * .5, y: canvasHeight * .12, vx: 0, vy: 0, visible: false, tap: 0 };
  duelMidlineFlash = 0;
  duelBreachFlash = { team: '', life: 0 };
  duelSafety = { blue: false, red: false };
  duelLastAction = tutorialMode ? { blue: -Infinity, red: -Infinity } : { blue: 0, red: 0 };
  safetyActive = false;
  pointer.visible = false;
  pointer.vx = 0;
  pointer.vy = 0;
  arena.classList.remove('safety-active');
  $('#breachBadge').classList.remove('visible');
  tutorialGuide.classList.add('hidden');
  tutorialCompleteActions.classList.add('hidden');
  menuOverlay.classList.add('hidden');
  setModeInfo();
  if (tutorialMode) {
    roundOverlay.classList.add('hidden');
    $('#roundActions').classList.add('hidden');
    showTutorialStep();
    updateHud();
  } else {
    openIntro();
  }
  if (duelParty && !remoteStart && room.connected) {
    sendParty({ type: 'start', difficulty, matchMode: 'duel', duelDuration, skins: duel.skins });
  }
  if (isParty && partyDialog.open) partyDialog.close();
}

function showMenu() {
  setRankDrawerOpen(false);
  tutorialMode = false;
  tutorialStep = 0;
  tutorialUpgradeDone = false;
  tutorialPlayerBugId = null;
  tutorialSafetyTimer = 0;
  tutorialSafetyCrossed = false;
  tutorialSafetyAlertDone = false;
  phase = 'menu';
  mode = 'duel';
  role = 'attacker';
  duelParty = false;
  duel = null;
  bugs = [];
  buffOrbs = [];
  particles = [];
  breachEffects = [];
  floaters = [];
  rings = [];
  score = 0;
  poolLeft = 20;
  spawned = 0;
  elapsed = 0;
  aiTarget = null;
  pointer.visible = false;
  duelAiPointer.visible = false;
  safetyActive = false;
  duelSafety = { blue: false, red: false };
  partyStateTimer = 0;
  $('#retryButton').classList.remove('hidden');
  $('#homeButton').textContent = 'HOME';
  menuOverlay.classList.remove('hidden');
  roundOverlay.classList.add('hidden');
  arena.classList.remove('safety-active');
  arena.classList.remove('duel-blue-danger', 'duel-red-danger');
  $('#breachBadge').classList.remove('visible');
  tutorialGuide.classList.add('hidden');
  tutorialCompleteActions.classList.add('hidden');
  $('#modeLabel').textContent = 'AWAITING DEPLOYMENT';
  $('#missionTitle').innerHTML = 'Attack and<br /><span>defend.</span>';
  $('#missionDescription').textContent = 'Spawn on your half, protect your core, and push bugs through the rival’s defenses.';
  $('#objectiveText').textContent = 'Win on Breach Points';
  $('#threatText').textContent = 'UNDETECTED';
  stopSiren();
  updateHud();
}

function showTutorialStep() {
  const titles = {
    1: 'Step 1 — Spawn / Attack',
    2: 'Step 2 — Defend / Intercept',
    3: 'Step 3 — Safety Line & Siren',
    4: 'Step 4 — Upgrade / Score'
  };
  const messages = {
    1: 'Tap or click the BLUE side below the dashed Mid-Line to deploy a bug toward the rival core.',
    2: 'A slow RED rival bug is advancing. Tap it to destroy it before it crosses your blue Safety Line.',
    3: tutorialSafetyCrossed
      ? `DANGER: Enemy crossed your Safety Line! The siren alerts you to defend now.${tutorialSafetyAlertDone ? ' Tap the warning bug to intercept it, or press Next when you\u2019re ready.' : ' Watch the blue line pulse while the alert sounds.'}`
      : 'Watch the red bug approach your blue Safety Line. Crossing it triggers a warning siren, not an instant loss here.',
    4: tutorialUpgradeDone
      ? 'Your bug is marching to the Rival Core. Each breach scores +1; the higher Breach Score wins the duel.'
      : 'Tap your BLUE bug to stack +1 HP and a little speed. Then watch it push through to score a Breach Point.'
  };
  $('#tutorialStepLabel').textContent = `STEP ${tutorialStep} / 4`;
  $('#tutorialStepTitle').textContent = titles[tutorialStep] || 'Tutorial';
  $('#tutorialStepMessage').textContent = messages[tutorialStep] || '';
  tutorialGuide.classList.toggle('safety-alert', tutorialMode && tutorialStep === 3 && tutorialSafetyCrossed);
  tutorialNext.classList.toggle('hidden', tutorialStep !== 3 || !tutorialSafetyAlertDone);
  tutorialGuide.classList.remove('hidden');
  renderDuelHud();
}

function beginTutorialStep(step) {
  tutorialStep = step;
  tutorialUpgradeDone = false;
  tutorialSafetyTimer = 0;
  tutorialSafetyCrossed = false;
  tutorialSafetyAlertDone = false;
  if (step === 2) {
    const rivalBug = createDuelBug('red', canvasWidth * .5, canvasHeight * .14, 1, 'tutorial-intercept');
    rivalBug.baseSpeed = 34;
    rivalBug.speed = 34;
    rivalBug.vx = 0;
  } else if (step === 3) {
    const warningBug = createDuelBug('red', canvasWidth * .5, canvasHeight * .54, 1, 'tutorial-safety-demo');
    warningBug.baseSpeed = Math.max(30, canvasHeight * .095);
    warningBug.speed = warningBug.baseSpeed;
    warningBug.vx = 0;
  } else if (step === 4) {
    bugs = bugs.filter(bug => bug.team === 'blue' && bug.id === tutorialPlayerBugId);
    let playerBug = bugs[0];
    if (!playerBug) {
      playerBug = createDuelBug('blue', canvasWidth * .5, canvasHeight * .72, 1, 'tutorial-score-bug');
      tutorialPlayerBugId = playerBug.id;
    }
    playerBug.x = canvasWidth * .5;
    playerBug.y = canvasHeight * .72;
    playerBug.hp = 1;
    playerBug.r = bugRadius(1);
    playerBug.upgrades = 0;
    playerBug.baseSpeed = 56;
    playerBug.speed = playerBug.baseSpeed;
    playerBug.vx = 0;
  }
  updateDuelSafety();
  showTutorialStep();
  updateHud();
}

function advanceTutorial(action) {
  if (tutorialMode && tutorialStep === 3 && (action === 'safety-next' || action === 'safety-intercept') && !tutorialSafetyAlertDone) return;
  const progress = tutorialProgress(tutorialStep, action, tutorialUpgradeDone);
  const previousStep = tutorialStep;
  tutorialStep = progress.step;
  tutorialUpgradeDone = progress.upgraded;
  if (progress.complete) {
    completeTutorial();
  } else if (tutorialStep !== previousStep) {
    beginTutorialStep(tutorialStep);
  } else {
    showTutorialStep();
  }
}

function completeTutorial() {
  if (!tutorialMode || phase === 'ended') return;
  phase = 'ended';
  stopSiren();
  tutorialGuide.classList.add('hidden');
  tutorialNext.classList.add('hidden');
  duelSafety = { blue: false, red: false };
  arena.classList.remove('duel-blue-danger', 'duel-red-danger');
  $('#roundEyebrow').textContent = 'FIELD GUIDE // COMPLETE';
  $('#roundTitle').textContent = 'TUTORIAL COMPLETE!';
  $('#roundMessage').textContent = 'Ready for a live duel: match wins earn HATS to climb the ranks in your Dashboard. Tutorial play stays unranked.';
  $('#roundResult').innerHTML = `TUTORIAL BREACH SCORE &nbsp; <b>${duel.scoreBlue} — ${duel.scoreRed}</b><br>Tutorial practice does not award HATS or change your rank or leaderboard stats.`;
  $('#roundResult').classList.remove('hidden');
  $('#roundActions').classList.add('hidden');
  tutorialCompleteActions.classList.remove('hidden');
  roundCard.className = 'round-card won';
  roundOverlay.classList.remove('hidden');
  updateHud();
}

function startTutorial() {
  if (room.code) closePartyChannel(true);
  startGame('duel', false, false, true);
}

function addFloater(x, y, text, color = '#d9f7ff') {
  const maximum = coarsePointerQuery?.matches ? 18 : 48;
  if (floaters.length >= maximum) floaters.shift();
  floaters.push({ x, y, text, color, life: .9, maxLife: .9 });
}

function burst(x, y, color, amount = 14) {
  const maximum = coarsePointerQuery?.matches ? 100 : 260;
  const count = Math.min(amount, Math.max(0, maximum - particles.length));
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 35 + Math.random() * 145;
    particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: .35 + Math.random() * .55, maxLife: .9, size: 1 + Math.random() * 3, color });
  }
}

function addRing(ring) {
  const maximum = coarsePointerQuery?.matches ? 18 : 44;
  if (rings.length >= maximum) rings.shift();
  rings.push(ring);
}

function bugRadius(hp) { return 16 + Math.min(17, Math.max(0, hp - 1)) * 1.05; }

function createBug(x, y, hp = 1, id) {
  if (phase !== 'playing' && phase !== 'intro') return null;
  const profile = difficultyProfile();
  const bug = { id: id || `b${Date.now().toString(36)}-${++nextBugId}`, x, y, hp, r: bugRadius(hp), vx: (Math.random() - .5) * 10, speed: (22 + Math.random() * 18 + Math.min(hp, 12) * 1.4) * profile.fallSpeedScale, pulse: Math.random() * 6, upgrade: 0, hit: 0, born: elapsed };
  bugs.push(bug);
  return bug;
}

function spawnBug(x, y, hp = 1, id, fromRemote = false) {
  const bug = createBug(x, y, hp, id);
  if (!bug) return;
  spawned++;
  poolLeft = Math.max(0, 20 - spawned);
  if (!fromRemote && mode === 'party' && role === 'attacker') sendParty({ type: 'spawn', bug: { id: bug.id, x: bug.x / canvasWidth, y: bug.y / canvasHeight, hp } });
  addFloater(x, y - 22, 'INJECTED', '#5bcaf0');
  burst(x, y, '#00aeef', 7);
  updateHud();
}

function upgradeBug(bug, fromRemote = false) {
  bug.hp++;
  bug.r = bugRadius(bug.hp);
  bug.upgrade = .42;
  score += 2;
  addFloater(bug.x, bug.y - bug.r - 5, `+${bug.hp} HP`, '#69d9ff');
  addRing({ x: bug.x, y: bug.y, radius: bug.r, life: .42, color: '#00aeef' });
  burst(bug.x, bug.y, '#00aeef', 8);
  sound('upgrade');
  if (!fromRemote && mode === 'party' && role === 'attacker') sendParty({ type: 'upgrade', id: bug.id, hp: bug.hp });
  updateHud();
}

function damageBug(bug, fromRemote = false) {
  if (!bug || bug.hp <= 0) return;
  bug.hp--;
  bug.r = bugRadius(Math.max(1, bug.hp));
  bug.hit = .18;
  sound('tap');
  shake = Math.max(shake, 2.5);
  if (bug.hp <= 0) {
    const index = bugs.findIndex(item => item.id === bug.id);
    if (index >= 0) bugs.splice(index, 1);
    score += 10;
    addFloater(bug.x, bug.y, '+10', '#6ce5ae');
    burst(bug.x, bug.y, '#ff637a', 18);
  } else {
    addFloater(bug.x, bug.y - 7, `-${1}`, '#ffd0d7');
    burst(bug.x, bug.y, '#ff526e', 5);
  }
  if (!fromRemote && mode === 'party' && role === 'defender') sendParty({ type: 'hit', id: bug.id, hp: Math.max(0, bug.hp) });
  updateHud();
  maybeDefenderWin();
}

function hitById(id, hp) {
  const bug = bugs.find(item => item.id === id);
  if (!bug) return;
  bug.hp = hp;
  bug.r = bugRadius(Math.max(1, hp));
  if (hp <= 0) {
    bugs = bugs.filter(item => item.id !== id);
    score += 10;
    burst(bug.x, bug.y, '#ff526e', 14);
  }
  updateHud();
  maybeDefenderWin();
}

function findBugAt(x, y) {
  for (let i = bugs.length - 1; i >= 0; i--) {
    const bug = bugs[i];
    if (Math.hypot(x - bug.x, y - bug.y) <= bug.r + 10) return bug;
  }
  return null;
}

function duelCanUpgrade(bug, team) {
  return team === 'blue' ? bug.y - bug.r > canvasHeight * .16 : bug.y + bug.r < canvasHeight * .84;
}

function createDuelBug(team, x, y, hp = 1, id) {
  const baseSpeed = (50 + Math.random() * 12 + Math.min(hp, 10) * 1.2) * difficultyProfile().fallSpeedScale;
  const bug = {
    id: id || `d${Date.now().toString(36)}-${++nextBugId}`, team, x, y, hp, r: bugRadius(hp),
    vx: (Math.random() - .5) * 15, baseSpeed, upgrades: 0, speed: baseSpeed,
    pulse: Math.random() * 6, upgrade: 0, hit: 0, born: elapsed
  };
  bugs.push(bug);
  return bug;
}

function spawnDuelBug(team, x, y, id, actionId = null) {
  const half = canvasHeight / 2;
  const spawnY = team === 'blue'
    ? Math.max(half + 18, Math.min(canvasHeight - 42, y))
    : Math.max(42, Math.min(half - 18, y));
  const bug = createDuelBug(team, Math.max(20, Math.min(canvasWidth - 20, x)), spawnY, 1, id);
  addFloater(bug.x, bug.y - 20, 'DEPLOYED', team === 'blue' ? '#67ddff' : '#ff8091');
  burst(bug.x, bug.y, team === 'blue' ? '#00aeef' : '#ff2e4d', 8);
  if (duelParty && room.isHost) broadcastDuelEvent({ type: 'duel-bug-spawn', bug: serializeDuelBug(bug), actionId });
  return bug;
}

function serializeDuelBug(bug) {
  return {
    id: bug.id, team: bug.team, x: bug.x / canvasWidth, y: bug.y / canvasHeight, hp: bug.hp,
    speed: bug.speed, baseSpeed: bug.baseSpeed, upgrades: bug.upgrades, vx: bug.vx
  };
}

function spawnBreachEffect(team, x, y) {
  if (breachEffects.length >= (coarsePointerQuery?.matches ? 4 : 8)) breachEffects.shift();
  const loadout = duel?.skins?.[team] || (team === duelSide ? equippedSkinSnapshot() : { breachSkinId: 'pulse' });
  const skin = breachSkinsById.get(loadout.breachSkinId) || breachSkinsById.get('pulse');
  const duration = skin.effect === 'overdrive' ? .34 : .68;
  const effect = {
    kind: skin.effect, x, y, life: duration, maxLife: duration,
    color: team === 'blue' ? '#69eaff' : '#ff7288'
  };
  if (effect.kind === 'glitch') {
    effect.shards = Array.from({ length: 6 }, () => ({
      x: (Math.random() - .5) * 18, y: (Math.random() - .5) * 14,
      vx: (Math.random() - .5) * 100, vy: -25 - Math.random() * 70,
      size: 2 + Math.random() * 3
    }));
  } else if (effect.kind === 'binary') {
    effect.bits = Array.from({ length: 5 }, (_, index) => ({
      x: (index - 2) * 8 + (Math.random() - .5) * 4,
      y: Math.random() * 8,
      vy: -28 - Math.random() * 34,
      value: Math.random() < .5 ? '0' : '1'
    }));
  }
  breachEffects.push(effect);
}

function showDuelBuffPickup(team, key, x, y) {
  const buff = DUEL_BUFFS[key];
  if (!buff || !duel) return;
  const claimant = team === duelSide ? 'PLAYER GRABBED' : 'RIVAL STOLE';
  const ringColor = buff.color;
  addFloater(x, y, `${claimant} ${buff.short}!`, ringColor);
  addRing({ x, y, radius: 24, life: .65, color: ringColor });
  burst(x, y, ringColor, 18);
  sound('buff');
}

function activateDuelBuff(team, key, x, y) {
  const buff = DUEL_BUFFS[key];
  if (!buff || !duel) return;
  if (key === 'shield') duel.buffs[team].shield++;
  else duel.buffs[team][key] = buff.duration;
  showDuelBuffPickup(team, key, x, y);
  updateHud();
}

function spawnDuelBuffOrb() {
  if (!duel || buffOrbs.length) return null;
  const options = Object.keys(DUEL_BUFFS);
  const key = options[Math.floor(Math.random() * options.length)];
  const position = duelBuffSpawnPosition(canvasWidth, canvasHeight);
  const orb = {
    id: `o${Date.now().toString(36)}-${++nextBuffOrbId}`,
    key,
    x: position.x,
    y: position.y,
    radius: 22,
    life: 5.5,
    maxLife: 5.5,
    pulse: Math.random() * Math.PI * 2,
    aiReadyIn: duelParty ? 0 : duelBuffAiReactionDelay(difficulty),
    aiWillContend: !duelParty && duelBuffAiShouldContend(difficulty)
  };
  buffOrbs.push(orb);
  addFloater(orb.x, orb.y - 31, `CONTESTED BUFF // ${DUEL_BUFFS[key].short}`, '#ffe59a');
  addRing({ x: orb.x, y: orb.y, radius: 28, life: .65, color: '#f6d675' });
  burst(orb.x, orb.y, '#f6d675', 12);
  if (duelParty && room.isHost) broadcastDuelEvent({ type: 'duel-buff-orb-spawn', orb: serializeDuelOrb(orb) });
  return orb;
}

function findBuffOrbAt(x, y) {
  for (let i = buffOrbs.length - 1; i >= 0; i--) {
    const orb = buffOrbs[i];
    if (Math.hypot(x - orb.x, y - orb.y) <= orb.radius + 9) return orb;
  }
  return null;
}

function collectDuelBuffOrb(orb, team, actionId = null) {
  const index = buffOrbs.findIndex(item => item.id === orb.id);
  if (index < 0) return false;
  buffOrbs.splice(index, 1);
  activateDuelBuff(team, orb.key, orb.x, orb.y);
  if (duelParty && room.isHost) {
    broadcastDuelEvent({
      type: 'duel-buff-claimed', orbId: orb.id, key: orb.key, team, actionId,
      x: orb.x / canvasWidth, y: orb.y / canvasHeight, value: duel.buffs[team][orb.key]
    });
  }
  return true;
}

function serializeDuelOrb(orb) {
  return {
    id: orb.id, key: orb.key,
    x: orb.x / canvasWidth, y: orb.y / canvasHeight,
    life: orb.life, maxLife: orb.maxLife
  };
}

function serializeDuelBuffs() {
  return { blue: { ...duel.buffs.blue }, red: { ...duel.buffs.red } };
}

function broadcastDuelEvent(message) {
  if (duelParty && room.isHost) sendParty(message);
}

function broadcastDuelMotion() {
  if (!duelParty || !room.isHost || !duel) return;
  const positions = partyMotionDelta(bugs, canvasWidth, canvasHeight, duelMotionPositions);
  if (positions.length) sendParty({ type: 'duel-motion', sequence: ++duelMotionSequence, positions });
  duelMotionTimer = PARTY_SNAPSHOT_INTERVAL_MS / 1000;
}

function upgradeDuelBug(bug, team, actionId = null) {
  if (bug.team !== team || !duelCanUpgrade(bug, team)) return false;
  bug.hp++;
  bug.upgrades++;
  bug.speed = duelUpgradeSpeed(bug.baseSpeed, bug.upgrades);
  bug.r = bugRadius(bug.hp);
  bug.upgrade = .48;
  addFloater(bug.x, bug.y - bug.r - 5, `+${bug.hp} HP · SPEED`, team === 'blue' ? '#73e6ff' : '#ff8797');
  addRing({ x: bug.x, y: bug.y, radius: bug.r, life: .48, color: team === 'blue' ? '#00aeef' : '#ff2e4d' });
  burst(bug.x, bug.y, team === 'blue' ? '#00aeef' : '#ff2e4d', 8);
  sound('upgrade');
  if (tutorialMode && tutorialStep === 4 && team === 'blue') advanceTutorial('upgrade');
  if (duelParty && room.isHost) broadcastDuelEvent({ type: 'duel-bug-update', bug: serializeDuelBug(bug), actionId });
  return true;
}

function damageDuelBug(bug, team, actionId = null) {
  if (!bug || bug.team === team || bug.hp <= 0) return false;
  const overclockActive = duel.buffs[team].overclock > 0;
  const damage = overclockActive ? 2 : 1;
  bug.hp = Math.max(0, bug.hp - damage);
  bug.r = bugRadius(Math.max(1, bug.hp));
  bug.hit = .2;
  sound('tap');
  shake = Math.max(shake, 2.2);
  if (overclockActive) addRing({ x: bug.x, y: bug.y, radius: bug.r + 5, life: .32, color: '#ffc34d' });
  if (!bug.hp) {
    bugs = bugs.filter(item => item.id !== bug.id);
    addFloater(bug.x, bug.y, 'SQUASHED', team === 'blue' ? '#7ceaff' : '#ff91a0');
    burst(bug.x, bug.y, bug.team === 'blue' ? '#00aeef' : '#ff2e4d', 16);
    if (overclockActive) burst(bug.x, bug.y, '#ffc34d', 14);
  } else {
    addFloater(bug.x, bug.y - 8, `-${damage}`, overclockActive ? '#ffd16e' : '#fff0f3');
    burst(bug.x, bug.y, overclockActive ? '#ffc34d' : bug.team === 'blue' ? '#00aeef' : '#ff526e', overclockActive ? 14 : 6);
  }
  if (duelParty && room.isHost) {
    broadcastDuelEvent({
      type: 'duel-bug-hit', id: bug.id, hp: bug.hp, removed: bug.hp === 0, team,
      x: bug.x / canvasWidth, y: bug.y / canvasHeight, bug: serializeDuelBug(bug), actionId
    });
  }
  updateHud();
  if (tutorialMode && tutorialStep === 2 && bug.team === 'red' && bug.hp === 0) advanceTutorial('defend');
  if (tutorialMode && tutorialStep === 3 && bug.id === 'tutorial-safety-demo' && bug.hp === 0) advanceTutorial('safety-intercept');
  return true;
}

function applyDuelAction(team, x, y, actionId = null, target = {}) {
  if (phase !== 'playing' || !duel) return { accepted: false };
  const orb = target.orbId ? buffOrbs.find(item => item.id === target.orbId) : findBuffOrbAt(x, y);
  if (orb) {
    const accepted = collectDuelBuffOrb(orb, team, actionId);
    return { accepted, kind: 'orb', orbId: orb.id };
  }
  if (target.orbId) return { accepted: false, kind: 'stale-orb', orbId: target.orbId };
  const now = performance.now();
  if (now - duelLastAction[team] < 120) return { accepted: false, kind: 'cooldown' };
  duelLastAction[team] = now;
  const bug = target.bugId ? bugs.find(item => item.id === target.bugId) : findBugAt(x, y);
  if (target.bugId && !bug) return { accepted: false, kind: 'stale-bug', bugId: target.bugId };
  if (bug) {
    if (bug.team === team) {
      const accepted = upgradeDuelBug(bug, team, actionId);
      return { accepted, kind: 'upgrade', bugId: bug.id };
    }
    const accepted = damageDuelBug(bug, team, actionId);
    return { accepted, kind: 'hit', bugId: bug.id };
  }
  if (!canSpawnDuelBug(team, y, canvasHeight)) {
    duelMidlineFlash = .42;
    arena.classList.remove('duel-midline-alert');
    void arena.offsetWidth;
    arena.classList.add('duel-midline-alert');
    return { accepted: false, kind: 'midline' };
  }
  const bugId = actionId ? `p-${actionId}` : undefined;
  const spawnedBug = spawnDuelBug(team, x, y, bugId, actionId);
  updateHud();
  return { accepted: true, kind: 'spawn', bugId: spawnedBug.id };
}

function sendDuelAction(x, y) {
  const worldY = duelParty ? mirrorPartyY(y, canvasHeight, duelSide) : y;
  if (duelParty && !room.isHost) {
    const orb = findBuffOrbAt(x, worldY);
    if (orb?.claimPending) return;
    const bug = orb ? null : findBugAt(x, worldY);
    const actionId = `${room.id}-${++duelActionSequence}`;
    const pending = predictDuelAction(x, worldY, actionId, orb, bug);
    const sentAt = performance.now();
    if (pending) pendingDuelActions.set(actionId, { ...pending, sentAt });
    sendParty({
      type: 'duel-action', actionId, x: x / canvasWidth, y: worldY / canvasHeight,
      sentAt, orbId: orb?.id, bugId: bug?.id
    });
    return;
  }
  applyDuelAction(duelSide, x, worldY);
}

function predictDuelAction(x, y, actionId, orb = null, bug = null) {
  if (orb) {
    const previousBuff = duel.buffs[duelSide][orb.key];
    orb.claimPending = true;
    activateDuelBuff(duelSide, orb.key, x, y);
    return { kind: 'orb', orbId: orb.id, key: orb.key, previousBuff };
  }
  if (bug?.team === duelSide) {
    if (!duelCanUpgrade(bug, duelSide)) return null;
    const previousBug = { ...bug };
    if (!upgradeDuelBug(bug, duelSide)) return null;
    return { kind: 'upgrade', bugId: bug.id, previousBug };
  }
  if (bug) {
    const previousBug = { ...bug };
    if (!damageDuelBug(bug, duelSide)) return null;
    return { kind: 'hit', bugId: bug.id, previousBug };
  }
  if (!canSpawnDuelBug(duelSide, y, canvasHeight)) return null;
  const spawnedBug = spawnDuelBug(duelSide, x, y, `p-${actionId}`, actionId);
  return { kind: 'spawn', bugId: spawnedBug.id };
}

function handleDuelActionResult(message) {
  const pending = pendingDuelActions.get(message.actionId);
  if (!pending) return;
  pendingDuelActions.delete(message.actionId);
  if (Number.isFinite(pending.sentAt)) {
    const sample = Math.max(0, performance.now() - pending.sentAt);
    recordPartyRtt(sample);
  }
  if (!message.accepted) {
    if (pending.kind === 'spawn') bugs = bugs.filter(bug => bug.id !== pending.bugId);
    if (pending.kind === 'orb') {
      const orb = buffOrbs.find(item => item.id === pending.orbId);
      if (orb) orb.claimPending = false;
    }
    if (pending.previousBug) {
      bugs = bugs.filter(bug => bug.id !== pending.bugId);
      if (message.bug) applyDuelBugRecord(message.bug, false);
      else if (message.bugPresent !== false && (pending.kind === 'hit' || pending.kind === 'upgrade')) {
        bugs.push(pending.previousBug);
      }
    }
  }
  if (message.buffs) duel.buffs = message.buffs;
  if (message.bugId && message.bug) applyDuelBugRecord(message.bug, false);
  updateHud();
}

function finishDuel(winner, reason, broadcastResult = true, finalScores = null) {
  if (tutorialMode) {
    completeTutorial();
    return;
  }
  if (phase === 'ended' || !duel) return;
  if (finalScores) {
    duel.scoreBlue = finalScores.scoreBlue;
    duel.scoreRed = finalScores.scoreRed;
  }
  phase = 'ended';
  stopSiren();
  const won = winner === duelSide;
  const playerScore = duelSide === 'blue' ? duel.scoreBlue : duel.scoreRed;
  const rivalScore = duelSide === 'blue' ? duel.scoreRed : duel.scoreBlue;
  const margin = reason === 'sudden-death' ? 1 : Math.abs(playerScore - rivalScore);
  const rewardDifficulty = duelParty ? 'normal' : difficulty;
  const rewardDetails = duelRepChangeDetails(winner, duelSide, playerScore, rivalScore, rewardDifficulty, reason === 'sudden-death');
  const calculatedReward = rewardDetails.change;
  const previousRank = rankFor(rep);
  const previousRep = rep;
  rep = Math.max(0, rep + calculatedReward);
  const reward = rep - previousRep;
  if (reward > 0) skinLoadout = createSkinLoadout(skinLoadout, skinLoadout.hatsEarned + reward);
  const currentRank = rankFor(rep);
  highScore = Math.max(highScore, playerScore);
  saveProgress();
  if (currentRank > previousRank) sound('rank');
  else if (!won && winner !== 'draw') sound('crash');
  const marginLine = winner === 'draw' ? '0 BUG MARGIN' : `${won ? '+' : '-'}${margin} BUG MARGIN`;
  const repCap = rewardDetails.cap === null ? '' : `MAX ${rewardDetails.change >= 0 ? '+' : '-'}${rewardDetails.cap}`;
  const repNote = rewardDetails.cap === null ? '' : `(${rewardDetails.capped ? 'CAPPED · ' : ''}${repCap}${reward !== calculatedReward ? ' · FLOOR 0' : ''})`;
  $('#roundEyebrow').textContent = reason === 'sudden-death' ? 'SUDDEN DEATH COMPLETE' : 'DUEL BLITZ COMPLETE';
  $('#roundTitle').textContent = winner === 'draw' ? 'STALEMATE' : won ? 'BREACH WON' : 'DEFEATED';
  $('#roundMessage').textContent = winner === 'draw' ? 'Equal breach points.' : won ? 'You outscored the rival.' : 'Rival took the lead.';
  const changedRank = currentRank !== previousRank;
  const rankClass = changedRank ? ' rank-result-changed' : '';
  $('#roundResult').innerHTML = `<div class="result-score"><span>FINAL BREACH SCORE</span><strong><b>${playerScore}</b><i>—</i><b>${rivalScore}</b></strong></div><div class="result-stats"><div class="result-stat"><span>MARGIN</span><strong>${marginLine}</strong></div><div class="result-stat"><span>HATS</span><strong>${reward > 0 ? '+' : ''}${reward} HATS</strong><small>${repNote}</small></div><div class="result-stat rank-result${rankClass}"><span>${rankChangeLabel(previousRank, currentRank)}</span><strong>${rankData[currentRank].name.toUpperCase()}</strong></div></div>`;
  $('#roundResult').classList.add('duel-result');
  $('#roundResult').classList.remove('hidden');
  $('#roundActions').classList.remove('hidden');
  roundCard.className = `round-card ${won ? 'won' : winner === 'draw' ? 'draw' : 'alert'}`;
  roundOverlay.classList.remove('hidden');
  if (!won) shake = 12;
  if (broadcastResult && duelParty && room.isHost) sendParty({ type: 'duel-result', winner, reason, scoreBlue: duel.scoreBlue, scoreRed: duel.scoreRed });
  updateHud();
}

function scoreDuelBreach(team, bug) {
  if (tutorialMode) {
    if (tutorialStep === 4 && team === 'blue') {
      duel.scoreBlue++;
      bugs = bugs.filter(item => item.id !== bug.id);
      addFloater(canvasWidth / 2, 35, '+1 BREACH POINT', '#65e2ff');
      burst(canvasWidth / 2, 35, '#00aeef', 18);
      spawnBreachEffect(team, bug.x, 35);
      sound('alarm');
      updateHud();
      advanceTutorial('score');
    }
    return;
  }
  const target = team === 'blue' ? 'red' : 'blue';
  const coreY = target === 'blue' ? canvasHeight - 18 : 18;
  if (duel.buffs[target].shield > 0) {
    duel.buffs[target].shield--;
    addFloater(bug.x, coreY, 'FIREWALL BLOCK', target === 'blue' ? '#74e7ff' : '#ff9cab');
    burst(bug.x, coreY, target === 'blue' ? '#00aeef' : '#ff2e4d', 14);
    sound('tap');
    bugs = bugs.filter(item => item.id !== bug.id);
    broadcastDuelEvent({
      type: 'duel-score', scoreBlue: duel.scoreBlue, scoreRed: duel.scoreRed,
      remaining: duel.remaining, overtime: duel.overtime, overtimeRemaining: duel.overtimeRemaining,
      buffs: { blue: { ...duel.buffs.blue }, red: { ...duel.buffs.red } }, team, bugId: bug.id, x: bug.x / canvasWidth, blocked: true
    });
    updateHud();
    return;
  }
  if (team === 'blue') duel.scoreBlue++;
  else duel.scoreRed++;
  duelBreachFlash = { team, life: .32 };
  addFloater(bug.x, coreY, '+1 BREACH POINT', team === 'blue' ? '#65e2ff' : '#ff8093');
  burst(bug.x, coreY, team === 'blue' ? '#00aeef' : '#ff2e4d', 18);
  spawnBreachEffect(team, bug.x, coreY);
  sound('alarm');
  bugs = bugs.filter(item => item.id !== bug.id);
  shake = Math.max(shake, 7);
  broadcastDuelEvent({
    type: 'duel-score', scoreBlue: duel.scoreBlue, scoreRed: duel.scoreRed,
    remaining: duel.remaining, overtime: duel.overtime, overtimeRemaining: duel.overtimeRemaining,
    buffs: { blue: { ...duel.buffs.blue }, red: { ...duel.buffs.red } }, team, bugId: bug.id,
    x: bug.x / canvasWidth, flash: { ...duelBreachFlash }
  });
  updateHud();
  if (duel.overtime) finishDuel(team, 'sudden-death');
}

function updateDuelSafety() {
  const blueDanger = bugs.some(bug => bug.team === 'red' && bug.y + bug.r >= canvasHeight * .84);
  const redDanger = bugs.some(bug => bug.team === 'blue' && bug.y - bug.r <= canvasHeight * .16);
  const newCrossing = safetyAlertStarted(duelSafety.blue, blueDanger) || safetyAlertStarted(duelSafety.red, redDanger);
  if (newCrossing) {
    shake = Math.max(shake, 3);
    startSiren();
  }
  duelSafety = { blue: blueDanger, red: redDanger };
  arena.classList.toggle('duel-blue-danger', blueDanger);
  arena.classList.toggle('duel-red-danger', redDanger);
  syncSiren();
}

function handleArenaTap(x, y, isTouch = false) {
  if (phase !== 'playing') return;
  if (isTouch) tapRipple = { x, y, life: .32, maxLife: .32 };
  else if (role === 'attacker' || isDuelMode()) pointer = { ...pointer, x, y, visible: true, tap: .2 };
  if (tutorialMode) {
    if (tutorialStep === 1) {
      const result = applyDuelAction('blue', x, y);
      if (result.accepted && result.kind === 'spawn') {
        tutorialPlayerBugId = result.bugId;
        advanceTutorial('spawn');
      }
    } else {
      const bug = findBugAt(x, y);
      if (tutorialStep === 2 && bug?.team === 'red') damageDuelBug(bug, 'blue');
      if (tutorialStep === 3 && tutorialSafetyAlertDone && bug?.id === 'tutorial-safety-demo') damageDuelBug(bug, 'blue');
      if (tutorialStep === 4 && bug?.team === 'blue') upgradeDuelBug(bug, 'blue');
    }
    return;
  }
  if (isDuelMode()) {
    sendDuelAction(x, y);
    return;
  }
  const bug = findBugAt(x, y);
  if (role === 'attacker') {
    if (bug) {
      if (bug.y + bug.r < safetyY()) upgradeBug(bug);
      return;
    }
    if (y >= safetyY() || poolLeft <= 0) return;
    spawnBug(x, y);
    return;
  }
  if (bug) damageBug(bug);
}

function maybeDefenderWin() {
  if (phase !== 'playing' || role !== 'defender') return;
  if (spawned >= 20 && bugs.length === 0) finishRound(true, 'defended');
}

function finishRound(won, outcome, broadcastResult = true) {
  if (phase === 'ended') return;
  phase = 'ended';
  stopSiren();
  const reward = won ? 25 + Math.floor(Math.random() * 11) : -(10 + Math.floor(Math.random() * 6));
  const previousRank = rankFor(rep);
  rep = Math.max(0, rep + reward);
  const currentRank = rankFor(rep);
  highScore = Math.max(highScore, score);
  saveProgress();
  if (currentRank > previousRank) sound('rank');
  else if (!won) sound('crash');

  const isDefended = outcome === 'defended';
  const title = isDefended
    ? 'ATTACK DEFENDED — SYSTEM SECURED!'
    : won ? 'BREACH SUCCESSFUL — CORE OVERRUN!' : 'SYSTEM CRASHED — SYSTEM SUCCESSFULLY HACKED';
  $('#roundEyebrow').textContent = won ? 'PROTOCOL COMPLETE' : 'CONNECTION LOST';
  $('#roundTitle').textContent = title;
  $('#roundMessage').textContent = isDefended
    ? (won ? 'All 20 attacker bugs were cleared. The core is safe—for now.' : 'The Defender cleared every bug. Your breach was stopped.')
    : won ? 'Your bugs made it through. The AI defender was overwhelmed.' : 'A bug crossed the Dead End. The attacker got through the defenses.';
  const changedRank = currentRank !== previousRank;
  const rankClass = changedRank ? ' rank-result-changed' : '';
  $('#roundResult').innerHTML = `FINAL SCORE &nbsp; <b>${String(score).padStart(4, '0')}</b><br>HATS CHANGE &nbsp; <strong>${reward > 0 ? '+' : ''}${reward} HATS</strong><br><span class="rank-result${rankClass}">${rankChangeLabel(previousRank, currentRank)} &nbsp; <strong>${rankData[currentRank].name.toUpperCase()}</strong></span>`;
  $('#roundResult').classList.remove('hidden');
  $('#roundActions').classList.remove('hidden');
  roundCard.className = `round-card ${won ? 'won' : 'alert'}`;
  roundOverlay.classList.remove('hidden');
  if (!won) shake = 16;
  if (broadcastResult && mode === 'party' && room.channel) {
    sendParty({ type: 'result', winnerRole: won ? role : role === 'attacker' ? 'defender' : 'attacker', outcome });
  }
  updateHud();
}

function spawnAiAttackerBug(lane, profile) {
  const laneCenter = ATTACKER_LANES[lane];
  const x = Math.max(20, Math.min(canvasWidth - 20, canvasWidth * (laneCenter + (Math.random() - .5) * .06)));
  spawnBug(x, attackerSpawnY(profile, canvasHeight));
}

function deployAiBurstBug(profile) {
  if (!aiBurstRemaining || poolLeft <= 0) {
    aiBurstLanes = [];
    aiBurstRemaining = 0;
    return;
  }
  spawnAiAttackerBug(aiBurstLanes.shift(), profile);
  aiBurstRemaining = aiBurstLanes.length;
  if (aiBurstRemaining) {
    aiBurstTimer = profile.burstDelay;
  } else {
    aiSpawnTimer = profile.spawnMin + Math.random() * (profile.spawnMax - profile.spawnMin);
  }
}

function processAi(dt) {
  if (mode === 'party' && room.channel) return;
  const profile = difficultyProfile();
  if (role === 'defender') {
    if (aiBurstRemaining > 0) {
      aiBurstTimer -= dt;
      if (aiBurstTimer <= 0) deployAiBurstBug(profile);
      return;
    }
    if (poolLeft <= 0) return;
    aiSpawnTimer -= dt;
    if (aiSpawnTimer <= 0) {
      const stackable = bugs.filter(bug => bug.y + bug.r < safetyY() && bug.hp < profile.stackHpMax);
      const target = mostUrgentBug(stackable);
      if (target && Math.random() < profile.stackChance) {
        const previousHp = target.hp;
        target.hp = attackerStackHp(target.hp, profile);
        const addedHp = target.hp - previousHp;
        target.r = bugRadius(target.hp);
        target.upgrade = .45;
        addFloater(target.x, target.y - target.r - 5, `+${addedHp} HP`, '#ff8294');
        addRing({ x: target.x, y: target.y, radius: target.r, life: .42, color: '#ff2e4d' });
        burst(target.x, target.y, '#ff2e4d', 8);
        sound('upgrade');
      }
      const burstSize = Math.min(poolLeft, attackerBurstSize(profile));
      if (burstSize === 1) {
        aiBurstLanes = [aiLane];
        aiLane = (aiLane + 1) % ATTACKER_LANES.length;
      } else {
        aiBurstLanes = attackerBurstLanes(aiBurstSide, burstSize);
        aiBurstSide = aiBurstSide === 0 ? 2 : 0;
        aiLane = (aiLane + burstSize) % ATTACKER_LANES.length;
      }
      aiBurstRemaining = burstSize;
      deployAiBurstBug(profile);
    }
    return;
  }

  aiThinkTimer -= dt;
  aiTarget = mostUrgentBug(bugs);
  pointer.visible = Boolean(aiTarget);
  if (aiTarget) {
    const oldX = pointer.x;
    const oldY = pointer.y;
    pointer.x += (aiTarget.x - pointer.x) * Math.min(1, dt * profile.cursorSpeed);
    pointer.y += (aiTarget.y - pointer.y) * Math.min(1, dt * profile.cursorSpeed);
    pointer.vx = dt ? (pointer.x - oldX) / dt : 0;
    pointer.vy = dt ? (pointer.y - oldY) / dt : 0;
    if (Math.hypot(aiTarget.x - pointer.x, aiTarget.y - pointer.y) <= Math.max(12, aiTarget.r * .45) && aiThinkTimer <= 0) {
      damageBug(aiTarget);
      pointer.tap = .2;
      aiThinkTimer = 1 / profile.tapsPerSecond;
    }
  } else {
    pointer.vx = 0;
    pointer.vy = 0;
  }
}

function processDuelAi(dt) {
  const profile = difficultyProfile();
  const orbTarget = buffOrbs.find(orb => orb.aiWillContend && orb.aiReadyIn <= 0 && !orb.claimPending);
  const targets = bugs.filter(bug => bug.team === 'blue').sort((a, b) => a.y - b.y);
  const target = targets[0];
  const pointerTarget = orbTarget || target;
  duelAiPointer.visible = Boolean(pointerTarget);
  if (pointerTarget) {
    const oldX = duelAiPointer.x;
    const oldY = duelAiPointer.y;
    duelAiPointer.x += (pointerTarget.x - duelAiPointer.x) * Math.min(1, dt * profile.cursorSpeed);
    duelAiPointer.y += (pointerTarget.y - duelAiPointer.y) * Math.min(1, dt * profile.cursorSpeed);
    duelAiPointer.vx = dt ? (duelAiPointer.x - oldX) / dt : 0;
    duelAiPointer.vy = dt ? (duelAiPointer.y - oldY) / dt : 0;
    duelAiTapTimer -= dt;
    const pointerDistance = Math.hypot(pointerTarget.x - duelAiPointer.x, pointerTarget.y - duelAiPointer.y);
    if (orbTarget && pointerDistance <= orbTarget.radius + 5 && duelAiTapTimer <= 0) {
      collectDuelBuffOrb(orbTarget, 'red');
      duelAiPointer.tap = .2;
      duelAiTapTimer = Math.max(.12, 1 / profile.tapsPerSecond);
      duelLastAction.red = performance.now();
    } else if (!orbTarget && target) {
      const urgent = target.y <= canvasHeight * .42;
      if (urgent && pointerDistance <= Math.max(12, target.r * .45) && duelAiTapTimer <= 0) {
        damageDuelBug(target, 'red');
        duelAiPointer.tap = .2;
        duelAiTapTimer = 1 / profile.tapsPerSecond;
        duelLastAction.red = performance.now();
      }
    }
  } else {
    duelAiPointer.vx = 0;
    duelAiPointer.vy = 0;
    duelAiTapTimer = Math.min(duelAiTapTimer, .15);
  }

  duelAiTimer -= dt;
  if (duelAiTimer > 0) return;
  const stackChance = difficulty === 'normal' ? .22 : difficulty === 'hard' ? .42 : .6;
  const stackable = bugs.filter(bug => bug.team === 'red' && duelCanUpgrade(bug, 'red') && bug.hp < (difficulty === 'nightmare' ? 7 : difficulty === 'hard' ? 5 : 3));
  if (stackable.length && Math.random() < stackChance) {
    const targetBug = stackable.reduce((urgent, bug) => !urgent || bug.y > urgent.y ? bug : urgent, null);
    upgradeDuelBug(targetBug, 'red');
  } else {
    const lanes = [.16, .5, .84];
    const lane = lanes[duelAiLane++ % lanes.length];
    spawnDuelBug('red', canvasWidth * (lane + (Math.random() - .5) * .08), 45 + Math.random() * Math.min(canvasHeight * .25, 115));
  }
  const intervals = { normal: [.86, 1.18], hard: [.58, .82], nightmare: [.38, .56] }[difficulty];
  duelAiTimer = intervals[0] + Math.random() * (intervals[1] - intervals[0]);
}

function hasPendingBugAction(bugId) {
  for (const action of pendingDuelActions.values()) {
    if (action.bugId === bugId) return true;
  }
  return false;
}

function reconcileDuelBugPosition(bug, x, y, isNew = false) {
  const latency = Math.min(.18, Math.max(.02, room.rttMs / 2000));
  const enemy = bug.team === 'blue' ? 'red' : 'blue';
  const empScale = duel.buffs[enemy].emp > 0 ? .4 : 1;
  const turboScale = duel.buffs[bug.team].turbo > 0 ? 1.25 : 1;
  const direction = bug.team === 'blue' ? -1 : 1;
  const targetX = x + bug.vx * latency;
  const targetY = y + direction * bug.speed * empScale * turboScale * latency;
  if (isNew) {
    bug.x = targetX;
    bug.y = targetY;
  } else {
    bug.x = reconcilePartyPosition(bug.x, targetX, .35, 0, 1.5);
    bug.y = reconcilePartyPosition(bug.y, targetY, .35, direction, Math.max(3, bug.speed * latency * .2));
  }
}

function applyDuelBugRecord(snapshot, smooth = true) {
  if (!snapshot || !duel) return null;
  let bug = bugs.find(item => item.id === snapshot.id);
  const isNew = !bug;
  const x = snapshot.x * canvasWidth;
  const y = snapshot.y * canvasHeight;
  if (isNew) bug = createDuelBug(snapshot.team, x, y, snapshot.hp, snapshot.id);
  if (!bug) return null;
  bug.team = snapshot.team;
  bug.speed = snapshot.speed;
  bug.baseSpeed = snapshot.baseSpeed ?? bug.baseSpeed;
  bug.upgrades = snapshot.upgrades;
  bug.vx = snapshot.vx;
  if (smooth) reconcileDuelBugPosition(bug, x, y, isNew);
  else {
    bug.x = x;
    bug.y = y;
  }
  if (!hasPendingBugAction(snapshot.id) || isNew) bug.hp = snapshot.hp;
  bug.r = bugRadius(bug.hp);
  return bug;
}

function applyDuelMotion(message) {
  if (!duel || !Array.isArray(message.positions) || !Number.isFinite(message.sequence)) return;
  if (message.sequence <= lastDuelMotionSequence) return;
  lastDuelMotionSequence = message.sequence;
  for (const position of message.positions) {
    const snapshot = partyMotionPosition(position, canvasWidth, canvasHeight);
    const bug = snapshot && bugs.find(item => item.id === snapshot.id);
    if (bug) reconcileDuelBugPosition(bug, snapshot.x, snapshot.y);
  }
}

function applyDuelEvent(message) {
  if (!duel) return;
  if (message.type === 'duel-bug-spawn' || message.type === 'duel-bug-update') {
    const predicted = message.actionId && pendingDuelActions.has(message.actionId);
    applyDuelBugRecord(message.bug);
    if (!predicted && message.bug) {
      const x = message.bug.x * canvasWidth;
      const y = message.bug.y * canvasHeight;
      const teamColor = message.bug.team === 'red' ? '#ff2e4d' : '#00aeef';
      addFloater(x, y - 20, message.type === 'duel-bug-spawn' ? 'DEPLOYED' : `+${message.bug.hp} HP`, teamColor);
      burst(x, y, teamColor, message.type === 'duel-bug-spawn' ? 8 : 6);
      sound(message.type === 'duel-bug-update' ? 'upgrade' : 'tap');
    }
  } else if (message.type === 'duel-bug-hit') {
    const predicted = message.actionId && pendingDuelActions.has(message.actionId);
    if (message.removed) bugs = bugs.filter(bug => bug.id !== message.id);
    else applyDuelBugRecord(message.bug, false);
    if (!predicted) {
      addFloater(message.x * canvasWidth, message.y * canvasHeight, message.removed ? 'SQUASHED' : 'HIT', message.team === 'red' ? '#ff91a0' : '#7ceaff');
      burst(message.x * canvasWidth, message.y * canvasHeight, message.team === 'red' ? '#ff2e4d' : '#00aeef', 10);
      sound('tap');
      shake = Math.max(shake, 2.2);
    }
  } else if (message.type === 'duel-buff-orb-spawn') {
    const existing = buffOrbs.find(item => item.id === message.orb.id);
    const orb = existing || { ...message.orb, pulse: Math.random() * 6, claimPending: false };
    Object.assign(orb, message.orb, {
      x: message.orb.x * canvasWidth, y: message.orb.y * canvasHeight, radius: 22,
      pulse: orb.pulse || 0, claimPending: orb.claimPending || false
    });
    if (!existing) buffOrbs.push(orb);
    addFloater(orb.x, orb.y - 31, `CONTESTED BUFF // ${DUEL_BUFFS[orb.key].short}`, '#ffe59a');
    addRing({ x: orb.x, y: orb.y, radius: 28, life: .65, color: '#f6d675' });
    burst(orb.x, orb.y, '#f6d675', 12);
  } else if (message.type === 'duel-buff-claimed') {
    buffOrbs = buffOrbs.filter(orb => orb.id !== message.orbId);
    if (message.team && message.key && duel.buffs[message.team]) {
      duel.buffs[message.team][message.key] = message.value;
      if (!message.actionId || !pendingDuelActions.has(message.actionId)) {
        showDuelBuffPickup(message.team, message.key, message.x * canvasWidth, message.y * canvasHeight);
      }
    }
  } else if (message.type === 'duel-score') {
    if (message.bugId) bugs = bugs.filter(bug => bug.id !== message.bugId);
    duel.scoreBlue = message.scoreBlue;
    duel.scoreRed = message.scoreRed;
    duel.remaining = message.remaining;
    duel.overtime = message.overtime;
    duel.overtimeRemaining = message.overtimeRemaining;
    if (message.buffs) duel.buffs = { blue: { ...message.buffs.blue }, red: { ...message.buffs.red } };
    if (message.flash) duelBreachFlash = { ...message.flash };
    const y = message.team === 'blue' ? 45 : canvasHeight - 45;
    addFloater(canvasWidth / 2, y, message.blocked ? 'FIREWALL BLOCK' : '+1 BREACH POINT', message.team === 'blue' ? '#65e2ff' : '#ff8093');
    if (!message.blocked && message.team) spawnBreachEffect(message.team, (message.x ?? .5) * canvasWidth, message.team === 'blue' ? 18 : canvasHeight - 18);
    sound(message.blocked ? 'tap' : 'alarm');
  } else if (message.type === 'duel-clock') {
    duel.remaining = message.remaining;
    duel.overtime = message.overtime;
    duel.overtimeRemaining = message.overtimeRemaining;
    duel.scoreBlue = message.scoreBlue;
    duel.scoreRed = message.scoreRed;
    if (message.buffs) duel.buffs = { blue: { ...message.buffs.blue }, red: { ...message.buffs.red } };
  }
  renderDuelHud();
  updateHud();
}

function updateTutorialDuel(dt) {
  for (const bug of [...bugs]) {
    bug.pulse += dt * 4;
    bug.upgrade = Math.max(0, bug.upgrade - dt);
    bug.hit = Math.max(0, bug.hit - dt);
    if (tutorialStep === 2 && bug.team === 'red') {
      bug.y += bug.speed * dt;
      if (bug.y + bug.r >= canvasHeight * .84) {
        bug.y = canvasHeight * .84 - bug.r - 3;
        bug.speed = 0;
      }
    } else if (tutorialStep === 3 && bug.team === 'red' && !tutorialSafetyCrossed) {
      bug.y += bug.speed * dt;
      if (bug.y + bug.r >= canvasHeight * .84) {
        bug.y = canvasHeight * .84 - bug.r + 2;
        tutorialSafetyCrossed = true;
        tutorialSafetyTimer = 2.8;
        addFloater(bug.x, bug.y, 'SAFETY LINE CROSSED', '#ff7184');
        showTutorialStep();
      }
    } else if (bug.team === 'blue' && tutorialStep < 4) {
      bug.y = Math.max(canvasHeight * .54, bug.y - bug.speed * dt);
    } else if (tutorialStep === 4 && bug.team === 'blue' && tutorialUpgradeDone) {
      bug.y -= bug.speed * dt;
      if (bug.y - bug.r <= 18) {
        scoreDuelBreach('blue', bug);
        if (phase !== 'playing') break;
      }
    }
    bug.x += bug.vx * dt;
    bug.x = Math.max(bug.r + 5, Math.min(canvasWidth - bug.r - 5, bug.x));
  }

  if (tutorialStep === 3 && tutorialSafetyCrossed && tutorialSafetyTimer > 0) {
    tutorialSafetyTimer = Math.max(0, tutorialSafetyTimer - dt);
    if (tutorialSafetyTimer === 0) {
      tutorialSafetyAlertDone = true;
      addFloater(canvasWidth / 2, canvasHeight * .78, 'SIREN ALERT COMPLETE', '#70e4b2');
      showTutorialStep();
    }
  }
  updateDuelSafety();
  duelMidlineFlash = Math.max(0, duelMidlineFlash - dt);
  duelBreachFlash.life = Math.max(0, duelBreachFlash.life - dt);
  renderDuelHud();
}

function updateDuelGame(dt) {
  if (tutorialMode) {
    updateTutorialDuel(dt);
    return;
  }
  const predictingGuest = duelParty && !room.isHost;
  if (duel.overtime) {
    duel.overtimeRemaining = Math.max(0, duel.overtimeRemaining - dt);
    if (!predictingGuest && duel.overtimeRemaining <= 0) {
      finishDuel(resolveDuelClock(duel.scoreBlue, duel.scoreRed, true), 'timeout');
      return;
    }
  } else {
    duel.remaining = Math.max(0, duel.remaining - dt);
    if (!predictingGuest && duel.remaining <= 0) {
      const result = resolveDuelClock(duel.scoreBlue, duel.scoreRed);
      if (result === 'overtime') {
        duel.overtime = true;
        duel.overtimeRemaining = 10;
        sound('upgrade');
        addFloater(canvasWidth / 2, canvasHeight / 2, 'SUDDEN DEATH // 10 SECONDS', '#ffe4a0');
        broadcastDuelEvent({
          type: 'duel-clock', remaining: duel.remaining, overtime: true,
          overtimeRemaining: duel.overtimeRemaining, scoreBlue: duel.scoreBlue, scoreRed: duel.scoreRed, buffs: serializeDuelBuffs()
        });
      } else {
        finishDuel(result, 'timeout');
        return;
      }
    }
  }
  for (const team of ['blue', 'red']) {
    for (const key of ['emp', 'overclock', 'turbo']) duel.buffs[team][key] = Math.max(0, duel.buffs[team][key] - dt);
  }
  if (!predictingGuest) duelBuffSpawnTimer -= dt;
  for (const orb of buffOrbs) {
    orb.life -= dt;
    orb.aiReadyIn = Math.max(0, orb.aiReadyIn - dt);
    orb.pulse += dt * 5;
  }
  buffOrbs = buffOrbs.filter(orb => orb.life > 0);
  if (!predictingGuest && !buffOrbs.length && duelBuffSpawnTimer <= 0) {
    spawnDuelBuffOrb();
    duelBuffSpawnTimer = duelBuffSpawnInterval();
  }
  if (!duelParty) processDuelAi(dt);
  for (const bug of [...bugs]) {
    bug.pulse += dt * 4;
    bug.upgrade = Math.max(0, bug.upgrade - dt);
    bug.hit = Math.max(0, bug.hit - dt);
    const enemy = bug.team === 'blue' ? 'red' : 'blue';
    const empScale = duel.buffs[enemy].emp > 0 ? .4 : 1;
    const turboScale = duel.buffs[bug.team].turbo > 0 ? 1.25 : 1;
    const direction = bug.team === 'blue' ? -1 : 1;
    bug.y += direction * bug.speed * empScale * turboScale * dt;
    bug.x += bug.vx * dt;
    bug.x = Math.max(bug.r + 5, Math.min(canvasWidth - bug.r - 5, bug.x));
    const scored = bug.team === 'blue' ? bug.y - bug.r <= 18 : bug.y + bug.r >= canvasHeight - 18;
    if (scored && !predictingGuest) {
      scoreDuelBreach(bug.team, bug);
      if (phase !== 'playing') break;
    }
  }
  updateDuelSafety();
  duelMidlineFlash = Math.max(0, duelMidlineFlash - dt);
  duelBreachFlash.life = Math.max(0, duelBreachFlash.life - dt);
  renderDuelHud();
  if (duelParty && room.isHost) {
    duelMotionTimer -= dt;
    if (duelMotionTimer <= 0) broadcastDuelMotion();
    duelClockTimer -= dt;
    if (duelClockTimer <= 0) {
      sendParty({
        type: 'duel-clock', remaining: duel.remaining, overtime: duel.overtime,
        overtimeRemaining: duel.overtimeRemaining, scoreBlue: duel.scoreBlue, scoreRed: duel.scoreRed,
        buffs: serializeDuelBuffs()
      });
      duelClockTimer = 1;
    }
  }
}

function updateGame(dt) {
  if (phase === 'intro') {
    introTimer -= dt;
    $('#roundEyebrow').textContent = isDuelMode()
      ? `DUEL LINK // READY IN 00:0${Math.max(0, introTimer).toFixed(1)}`
      : `INCOMING TRANSMISSION // 00:0${Math.max(0, introTimer).toFixed(1)}`;
    if (introTimer <= 0) {
      phase = 'playing';
      roundOverlay.classList.add('hidden');
      if (mode === 'party' && role === 'defender') $('#arenaHint').textContent = 'WAITING FOR ATTACKER INPUT';
      updateHud();
    }
  } else if (phase === 'playing') {
    if (isDuelMode()) {
      updateDuelGame(dt);
    } else {
      elapsed += dt;
      processAi(dt);
      for (const bug of bugs) {
        bug.pulse += dt * 4;
        const remoteDefender = mode === 'party' && room.channel && role === 'defender';
        if (!remoteDefender) {
          bug.speed += difficultyProfile().pressureRamp * dt;
          bug.y += bug.speed * dt;
          bug.x += bug.vx * dt;
          bug.x = Math.max(bug.r + 5, Math.min(canvasWidth - bug.r - 5, bug.x));
        }
        bug.upgrade = Math.max(0, bug.upgrade - dt);
        bug.hit = Math.max(0, bug.hit - dt);
        if (!remoteDefender && bug.y - bug.r > canvasHeight) {
          if (role === 'defender') finishRound(false, 'breach');
          else finishRound(true, 'breached');
          break;
        }
      }
      if (phase === 'playing' && mode === 'party' && room.channel && role === 'attacker') {
        partyStateTimer -= dt;
        if (partyStateTimer <= 0) {
          sendParty({
            type: 'state',
            bugs: bugs.map(bug => ({ id: bug.id, x: bug.x / canvasWidth, y: bug.y / canvasHeight, hp: bug.hp })),
            spawned,
            poolLeft
          });
          partyStateTimer = .08;
        }
      }
      const unsafe = bugs.some(bug => bug.y + bug.r >= safetyY());
      if (unsafe !== safetyActive) {
        const newCrossing = safetyAlertStarted(safetyActive, unsafe);
        safetyActive = unsafe;
        arena.classList.toggle('safety-active', safetyActive);
        $('#breachBadge').classList.toggle('visible', safetyActive);
        if (newCrossing) startSiren();
        updateHud();
      }
      syncSiren();
      if (role === 'defender') maybeDefenderWin();
    }
  }
  for (const particle of particles) {
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vx *= Math.pow(.06, dt);
    particle.vy *= Math.pow(.06, dt);
    particle.life -= dt;
  }
  particles = particles.filter(p => p.life > 0);
  for (const floater of floaters) { floater.y -= 24 * dt; floater.life -= dt; }
  floaters = floaters.filter(f => f.life > 0);
  for (const ring of rings) { ring.radius += 58 * dt; ring.life -= dt; }
  rings = rings.filter(r => r.life > 0);
  for (const effect of breachEffects) {
    effect.life -= dt;
    if (effect.shards) for (const shard of effect.shards) {
      shard.x += shard.vx * dt;
      shard.y += shard.vy * dt;
      shard.vy += 42 * dt;
    }
    if (effect.bits) for (const bit of effect.bits) {
      bit.y += bit.vy * dt;
      bit.vy *= Math.pow(.35, dt);
    }
  }
  breachEffects = breachEffects.filter(effect => effect.life > 0);
  pointer.tap = Math.max(0, pointer.tap - dt);
  duelAiPointer.tap = Math.max(0, duelAiPointer.tap - dt);
  tapRipple.life = Math.max(0, tapRipple.life - dt);
  shake = Math.max(0, shake - dt * 27);
}

function drawBackground(time) {
  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  ctx.save();
  ctx.strokeStyle = '#7b9ab00c';
  ctx.lineWidth = 1;
  const grid = 40;
  for (let x = (time * .008) % grid; x < canvasWidth; x += grid) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvasHeight); ctx.stroke();
  }
  for (let y = 0; y < canvasHeight; y += grid) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvasWidth, y); ctx.stroke();
  }
  ctx.globalAlpha = .14;
  ctx.fillStyle = '#00aeef';
  for (let i = 0; i < 13; i++) {
    const x = (i * 91 + time * (.012 + i % 3 * .004)) % canvasWidth;
    const y = (i * 73 + 26) % Math.max(40, canvasHeight * .74);
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

function drawSafetyLine(time) {
  const y = safetyY();
  const danger = safetyActive && phase === 'playing';
  const color = danger ? '#ff2e4d' : '#00aeef';
  const pulse = .38 + Math.sin(time / 160) * .12;
  ctx.save();
  ctx.fillStyle = danger ? '#ff2e4d10' : '#00aeef0a';
  ctx.fillRect(0, y, canvasWidth, canvasHeight - y);
  const enableGlow = !coarsePointerQuery?.matches && bugs.length < 24;
  if (enableGlow) { ctx.shadowColor = color; ctx.shadowBlur = danger ? 19 : 13; }
  ctx.strokeStyle = color;
  ctx.globalAlpha = pulse + (danger ? .3 : 0);
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvasWidth, y); ctx.stroke();
  ctx.globalAlpha = .3;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, y - 5); ctx.lineTo(canvasWidth, y - 5); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = .95;
  ctx.fillStyle = color;
  ctx.font = '700 9px "JetBrains Mono", monospace';
  ctx.fillText('SAFETY LINE // DO NOT CROSS', 12, y - 11);
  ctx.fillText('DEAD END', 12, canvasHeight - 13);
  ctx.restore();
}

function drawDuelArena(time) {
  const mid = canvasHeight / 2;
  const redOnBottom = duelParty && duelSide === 'red';
  const redSafety = canvasHeight * (redOnBottom ? .84 : .16);
  const blueSafety = canvasHeight * (redOnBottom ? .16 : .84);
  const pulse = .38 + Math.sin(time / 155) * .14;
  const enableGlow = !coarsePointerQuery?.matches && bugs.length < 24;
  ctx.save();
  ctx.fillStyle = redOnBottom ? '#00aeef08' : '#ff2e4d08';
  ctx.fillRect(0, 0, canvasWidth, mid);
  ctx.fillStyle = redOnBottom ? '#ff2e4d08' : '#00aeef08';
  ctx.fillRect(0, mid, canvasWidth, canvasHeight - mid);
  if (tutorialMode && tutorialStep === 1) {
    ctx.fillStyle = `rgba(0, 174, 239, ${.06 + (Math.sin(time / 180) + 1) * .035})`;
    ctx.fillRect(0, mid + 2, canvasWidth, canvasHeight - mid - 2);
  }

  ctx.setLineDash([8, 8]);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = duelMidlineFlash > 0 ? '#ff8192' : '#d8e9f099';
  if (enableGlow) {
    ctx.shadowColor = duelMidlineFlash > 0 ? '#ff2e4d' : '#00aeef';
    ctx.shadowBlur = duelMidlineFlash > 0 ? 20 : 8;
  }
  ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(canvasWidth, mid); ctx.stroke();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;
  ctx.textAlign = 'center'; ctx.font = '700 9px "JetBrains Mono", monospace';
  ctx.fillStyle = '#e0edf5dd'; ctx.fillText('MID-LINE // SPAWN BEHIND YOUR SIDE', canvasWidth / 2, mid - 8);

  const drawLine = (y, color, label, active, shielded = false) => {
    ctx.save();
    const tutorialPulse = tutorialMode && tutorialStep === 3 && tutorialSafetyCrossed && color === '#00aeef';
    if (shielded) color = '#8cff67';
    if (enableGlow) { ctx.shadowColor = color; ctx.shadowBlur = shielded ? 28 : tutorialPulse ? 27 : active ? 23 : 12; }
    ctx.globalAlpha = shielded ? .96 : tutorialPulse ? .72 + (Math.sin(time / 130) + 1) * .14 : active ? .95 : pulse;
    ctx.strokeStyle = color; ctx.lineWidth = shielded ? 3.5 : tutorialPulse ? 3 + (Math.sin(time / 130) + 1) * .65 : active ? 3 : 2;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(canvasWidth, y); ctx.stroke();
    ctx.globalAlpha = .26; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, y + (y < mid ? 4 : -4)); ctx.lineTo(canvasWidth, y + (y < mid ? 4 : -4)); ctx.stroke();
    ctx.shadowBlur = 0; ctx.globalAlpha = .96; ctx.textAlign = 'left';
    ctx.fillStyle = color; ctx.font = '700 9px "JetBrains Mono", monospace';
    const labelY = y < mid ? y - 8 : y > canvasHeight * .9 ? y - 8 : y + 15;
    ctx.fillText(label, 12, labelY);
    ctx.restore();
  };
  drawLine(redSafety, '#ff2e4d', `${redOnBottom ? 'PLAYER' : 'RIVAL'} SAFETY LINE`, duelSafety.red);
  drawLine(blueSafety, '#00aeef', `${redOnBottom ? 'RIVAL' : 'PLAYER'} SAFETY LINE`, duelSafety.blue);
  const redShield = duel?.buffs.red.shield || 0;
  const blueShield = duel?.buffs.blue.shield || 0;
  drawLine(redOnBottom ? canvasHeight - 18 : 18, '#ff657a', `${redOnBottom ? 'PLAYER' : 'RIVAL'} CORE${redShield ? ` // SHIELD ${redShield}` : ''}`, duelSafety.red, redShield > 0);
  drawLine(redOnBottom ? 18 : canvasHeight - 18, '#42cfff', `${redOnBottom ? 'RIVAL' : 'PLAYER'} CORE${blueShield ? ` // SHIELD ${blueShield}` : ''}`, duelSafety.blue, blueShield > 0);
  if (duelBreachFlash.life > 0) {
    ctx.globalAlpha = duelBreachFlash.life / .32 * .18;
    ctx.fillStyle = duelBreachFlash.team === 'blue' ? '#00aeef' : '#ff2e4d';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  }
  ctx.restore();
}

function drawBug(bug, time, drawY = bug.y) {
  const hpPower = Math.min(1, Math.max(0, (bug.hp - 1) / 10));
  const radius = bug.r + Math.sin(bug.pulse) * 1.1;
  const teamKey = bug.team === 'blue' ? 'blue' : 'red';
  const skinId = duel?.skins?.[teamKey]?.bugSkinId || (teamKey === duelSide ? skinLoadout.bugSkinId : 'neon');
  const skin = bugSkinsById.get(skinId) || bugSkinsById.get('neon');
  const palette = skin.palette[teamKey];
  const teamColor = palette.outline;
  const brightColor = palette.bright;
  const glow = bug.hit > 0 ? '#fff1f4' : hpPower > .68 ? brightColor : teamColor;
  const enableGlow = !coarsePointerQuery?.matches && bugs.length < 24;
  const empSlowed = Boolean(isDuelMode() && duel && bug.team && duel.buffs[bug.team === 'blue' ? 'red' : 'blue'].emp > 0);
  const turboActive = Boolean(isDuelMode() && duel && bug.team && duel.buffs[bug.team].turbo > 0);
  ctx.save();
  ctx.translate(bug.x, drawY);
  if (empSlowed) {
    ctx.save();
    ctx.globalAlpha = .68 + Math.sin(time / 95) * .16;
    ctx.strokeStyle = '#9cf7ff'; ctx.lineWidth = 1.5;
    if (enableGlow) { ctx.shadowColor = '#6defff'; ctx.shadowBlur = 14; }
    ctx.beginPath(); ctx.arc(0, 0, radius + 5, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      const angle = time / 600 + i * Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(Math.cos(angle) * (radius + 7), Math.sin(angle) * (radius + 7));
      ctx.lineTo(Math.cos(angle) * (radius + 11), Math.sin(angle) * (radius + 11)); ctx.stroke();
    }
    ctx.restore();
  }
  if (bug.team) {
    ctx.save();
    const direction = bug.team === 'blue' ? 1 : -1;
    const trailLength = 14 + (bug.upgrades || 0) * 3 + (turboActive ? 18 : 0);
    ctx.globalAlpha = turboActive ? .72 : .25 + Math.min(.35, (bug.upgrades || 0) * .07);
    ctx.strokeStyle = turboActive ? '#ff62bd' : palette.trail; ctx.lineWidth = (turboActive ? 3 : 2) + Math.min(3, (bug.upgrades || 0) * .4);
    if (enableGlow) { ctx.shadowColor = turboActive ? '#ff8b38' : teamColor; ctx.shadowBlur = turboActive ? 17 : 12; }
    ctx.beginPath(); ctx.moveTo(-radius * .35, direction * radius * .4); ctx.lineTo(-radius * .35, direction * (radius + trailLength));
    ctx.moveTo(radius * .35, direction * radius * .4); ctx.lineTo(radius * .35, direction * (radius + trailLength)); ctx.stroke();
    if (turboActive) {
      const streakOffset = (time / 65) % 12;
      ctx.strokeStyle = '#ffbd55'; ctx.lineWidth = 1; ctx.globalAlpha = .88;
      for (let i = 0; i < 3; i++) {
        const streakY = direction * (radius + 4 + i * 7 + streakOffset);
        ctx.beginPath(); ctx.moveTo(-radius * .8, streakY); ctx.lineTo(radius * .8, streakY + direction * 4); ctx.stroke();
      }
    }
    ctx.restore();
  }
  if (enableGlow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 14 + hpPower * 17 + (bug.upgrade > 0 ? 9 : 0);
  }
  ctx.lineCap = 'round';
  ctx.strokeStyle = bug.hit > 0 ? '#fff' : hpPower > .68 ? brightColor : (bug.team ? teamColor : '#ff526d');
  ctx.lineWidth = 2;
  for (let side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const yy = (i - 1) * radius * .55;
      const leg = Math.sin(time / 75 + i * 1.8 + side) * 4;
      ctx.beginPath(); ctx.moveTo(side * radius * .58, yy); ctx.lineTo(side * radius * .98 + leg, yy - 5); ctx.lineTo(side * radius * 1.28 + leg, yy + (i - 1) * 7); ctx.stroke();
    }
  }
  ctx.beginPath(); ctx.moveTo(-5, -radius * .6); ctx.quadraticCurveTo(-15, -radius - 9, -10, -radius - 14); ctx.moveTo(5, -radius * .6); ctx.quadraticCurveTo(15, -radius - 9, 10, -radius - 14); ctx.stroke();
  ctx.fillStyle = bug.hit > 0 ? '#dffaff' : palette.core;
  ctx.beginPath(); ctx.ellipse(0, 0, radius * 1.04, radius * .83, 0, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = .24;
  ctx.fillStyle = brightColor;
  ctx.beginPath(); ctx.ellipse(-radius * .22, -radius * .28, radius * .48, radius * .22, -.2, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = glow;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  if (enableGlow) ctx.shadowBlur = 7;
  ctx.fillStyle = '#fff4f4';
  ctx.beginPath(); ctx.arc(-radius * .36, -radius * .18, Math.max(1.7, radius * .1), 0, Math.PI * 2); ctx.arc(radius * .36, -radius * .18, Math.max(1.7, radius * .1), 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  if (bug.hp > 1) {
    ctx.fillStyle = '#170e17cc';
    ctx.beginPath(); ctx.roundRect(-radius * .38, -radius * .12, radius * .76, radius * .58, 4); ctx.fill();
  }
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.max(12, Math.min(21, radius * .78))}px "JetBrains Mono", monospace`;
  if (enableGlow) { ctx.shadowColor = '#fff'; ctx.shadowBlur = 4; }
  ctx.fillText(String(bug.hp), 0, bug.hp > 1 ? radius * .18 : radius * .19);
  ctx.restore();
}

function drawBuffOrb(orb, drawY = orb.y) {
  const buff = DUEL_BUFFS[orb.key];
  if (!buff) return;
  const color = '#f6d675';
  const bright = '#fff2bd';
  const radius = orb.radius + Math.sin(orb.pulse) * 2;
  const progress = Math.max(0, Math.min(1, orb.life / orb.maxLife));
  ctx.save();
  ctx.translate(orb.x, drawY);
  ctx.globalAlpha = (orb.claimPending ? .32 : .45 + progress * .55);
  if (!coarsePointerQuery?.matches && bugs.length < 24) { ctx.shadowColor = color; ctx.shadowBlur = 18; }
  ctx.fillStyle = '#392f1b';
  ctx.strokeStyle = bright;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = .9;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, 0, radius + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
  ctx.stroke();
  ctx.strokeStyle = '#00aeef';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, radius + 9, Math.PI * .72, Math.PI * 1.28);
  ctx.stroke();
  ctx.strokeStyle = '#ff2e4d';
  ctx.beginPath();
  ctx.arc(0, 0, radius + 9, -Math.PI * .28, Math.PI * .28);
  ctx.stroke();
  ctx.fillStyle = '#f2fbff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${buff.short.length > 4 ? 7 : 9}px "JetBrains Mono", monospace`;
  ctx.fillText(buff.short, 0, 0);
  ctx.restore();
}

function drawCursor(cursor, cursorColor, cursorGlow, alpha = .9) {
  if (!cursor.visible) return;
  const x = cursor.x, y = cursor.y;
  const rush = Math.min(1, Math.hypot(cursor.vx, cursor.vy) / 1400);
  if (rush > .04) {
    ctx.save();
    ctx.globalAlpha = rush * .42;
    ctx.strokeStyle = cursorColor;
    ctx.lineWidth = 2;
    if (!coarsePointerQuery?.matches) { ctx.shadowColor = cursorGlow; ctx.shadowBlur = 12; }
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - cursor.vx * .022, y - cursor.vy * .022);
    ctx.stroke();
    ctx.restore();
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = cursorColor;
  ctx.fillStyle = cursorColor;
  if (!coarsePointerQuery?.matches) { ctx.shadowColor = cursorGlow; ctx.shadowBlur = 13; }
  ctx.beginPath(); ctx.arc(0, 0, 8 + cursor.tap * 42, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-5, -15); ctx.lineTo(1, 3); ctx.lineTo(5, -3); ctx.lineTo(10, 7); ctx.lineTo(13, 5); ctx.lineTo(8, -5); ctx.lineTo(16, -5); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#15232c'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}

function drawBreachEffects() {
  for (const effect of breachEffects) {
    const progress = 1 - effect.life / effect.maxLife;
    const alpha = Math.max(0, effect.life / effect.maxLife);
    const screenY = viewY(effect.y);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (effect.kind === 'pulse' || effect.kind === 'emp') {
      ctx.strokeStyle = effect.kind === 'emp' ? '#78f0ff' : effect.color;
      ctx.lineWidth = effect.kind === 'emp' ? 2.5 : 2;
      ctx.beginPath();
      ctx.arc(effect.x, screenY, 10 + progress * (effect.kind === 'emp' ? 62 : 46), 0, Math.PI * 2);
      ctx.stroke();
      if (effect.kind === 'emp') {
        ctx.globalAlpha = alpha * .62;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(effect.x, screenY, 7 + progress * 43, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (effect.kind === 'glitch') {
      for (let index = 0; index < effect.shards.length; index++) {
        const shard = effect.shards[index];
        ctx.fillStyle = index % 2 ? '#ff5d83' : '#9af7ff';
        ctx.fillRect(effect.x + shard.x, screenY + shard.y, shard.size, shard.size);
      }
    } else if (effect.kind === 'binary') {
      ctx.fillStyle = '#42f58d';
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      for (const bit of effect.bits) ctx.fillText(bit.value, effect.x + bit.x, viewY(effect.y + bit.y));
    } else if (effect.kind === 'overdrive') {
      ctx.fillStyle = '#c24cff';
      ctx.fillRect(effect.x - 7, 0, 14, canvasHeight);
      ctx.globalAlpha = alpha * .28;
      ctx.fillStyle = '#ff4f8d';
      ctx.fillRect(effect.x - 17, 0, 34, canvasHeight);
    }
    ctx.restore();
  }
}

function drawPointer() {
  if (phase !== 'playing') return;
  if (isDuelMode()) {
    if (!coarsePointerQuery?.matches) drawCursor(pointer, '#8eeaff', '#00aeef', .92);
    drawCursor(duelAiPointer, '#ff9cab', '#ff2e4d', .88);
  } else if (role === 'defender' || !coarsePointerQuery?.matches) {
    drawCursor(pointer, '#b9f1ff', '#00aeef', role === 'attacker' ? .75 : .9);
  }
  if (tapRipple.life <= 0) return;
  const progress = 1 - tapRipple.life / tapRipple.maxLife;
  ctx.save();
  ctx.globalAlpha = Math.max(0, tapRipple.life / tapRipple.maxLife) * .75;
  ctx.strokeStyle = '#b9f1ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(tapRipple.x, isDuelMode() ? viewY(tapRipple.y) : tapRipple.y, 7 + progress * 24, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function render(time) {
  if (!canvasWidth || !canvasHeight) resizeCanvas();
  const duelMode = isDuelMode();
  const enableGlow = !coarsePointerQuery?.matches && bugs.length < 24 && particles.length < 100;
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - .5) * shake, (Math.random() - .5) * shake);
  drawBackground(time);
  if (isDuelMode()) drawDuelArena(time);
  else drawSafetyLine(time);
  for (const ring of rings) {
    ctx.save(); ctx.globalAlpha = ring.life / .42; ctx.strokeStyle = ring.color; ctx.lineWidth = 2;
    if (enableGlow) { ctx.shadowColor = ring.color; ctx.shadowBlur = 12; }
    ctx.beginPath(); ctx.arc(ring.x, duelMode ? viewY(ring.y) : ring.y, ring.radius, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  for (const bug of bugs) drawBug(bug, time, duelMode ? viewY(bug.y) : bug.y);
  if (duelMode) drawBreachEffects();
  for (const orb of buffOrbs) drawBuffOrb(orb, duelMode ? viewY(orb.y) : orb.y);
  for (const particle of particles) {
    ctx.save(); ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife); ctx.fillStyle = particle.color;
    if (enableGlow) { ctx.shadowColor = particle.color; ctx.shadowBlur = 8; }
    ctx.beginPath(); ctx.arc(particle.x, duelMode ? viewY(particle.y) : particle.y, particle.size, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  for (const floater of floaters) {
    ctx.save(); ctx.globalAlpha = Math.max(0, floater.life / floater.maxLife); ctx.fillStyle = floater.color; ctx.textAlign = 'center'; ctx.font = '10px "JetBrains Mono", monospace';
    if (enableGlow) { ctx.shadowColor = floater.color; ctx.shadowBlur = 8; }
    ctx.fillText(floater.text, floater.x, duelMode ? viewY(floater.y) : floater.y); ctx.restore();
  }
  drawPointer();
  ctx.restore();
}

function frame(time) {
  const dt = clampFrameDelta((time - lastFrame) / 1000 || 0);
  lastFrame = time;
  updateGame(dt);
  render(time);
  requestAnimationFrame(frame);
}

function sendParty(message) {
  const packet = { ...message, sender: room.id };
  const isMotion = ['duel-motion', 'party-ping', 'party-pong'].includes(message.type);
  const connection = isMotion ? room.motionConnection : room.connection;
  if (room.transport === 'peer' && connection?.open) {
    try { connection.send(packet); return; }
    catch {
      if (isMotion) room.motionConnection = null;
      else room.transport = 'broadcast';
    }
  }
  if (isMotion && room.transport === 'peer' && room.connection?.open) {
    try { room.connection.send(packet); return; } catch { /* Use BroadcastChannel if the peer link is also unavailable. */ }
  }
  if (room.channel) {
    try { room.channel.postMessage(packet); return; } catch { /* The local fallback may have closed. */ }
  }
  if (isMotion && room.connection?.open) {
    try { room.connection.send(packet); return; } catch { /* Use the reliable link only if the motion link is unavailable. */ }
  }
  if (room.connection?.open) {
    try { room.connection.send(packet); } catch { /* The rival may have disconnected. */ }
  }
}

function showPartyDisconnected() {
  if (!duelParty || phase === 'menu' || phase === 'ended') {
    $('#partyStatus').textContent = 'Rival disconnected. Create or join a room to reconnect.';
    $('#joinStatus').textContent = 'Rival disconnected. Check the code and try again.';
    return;
  }
  room.connected = false;
  clearInterval(room.pingTimer);
  room.pingTimer = null;
  phase = 'ended';
  stopSiren();
  $('#roundEyebrow').textContent = 'PARTY LINK LOST';
  $('#roundTitle').textContent = 'RIVAL DISCONNECTED';
  $('#roundMessage').textContent = 'The other player left the match. Return to the menu to create or join another room.';
  $('#roundResult').classList.add('hidden');
  $('#roundActions').classList.remove('hidden');
  $('#retryButton').classList.add('hidden');
  $('#homeButton').textContent = 'HOME';
  roundCard.className = 'round-card alert';
  roundOverlay.classList.remove('hidden');
}

function recordPartyRtt(sample, log = false) {
  if (!Number.isFinite(sample) || sample < 0) return;
  room.rttMs = room.rttMs * .7 + sample * .3;
  const ping = Math.round(room.rttMs);
  $('#partyPingValue').textContent = String(ping);
  if (log) console.debug(`[Party] round-trip ping: ${ping} ms`);
}

function sendPartyPing() {
  if (!room.connected || !room.peer) return;
  const now = performance.now();
  for (const [id, sentAt] of room.pendingPings) if (now - sentAt > 10000) room.pendingPings.delete(id);
  const pingId = `${room.id}-${++room.pingSequence}`;
  room.pendingPings.set(pingId, now);
  sendParty({ type: 'party-ping', pingId });
}

function startPartyPing() {
  clearInterval(room.pingTimer);
  room.pendingPings.clear();
  sendPartyPing();
  room.pingTimer = setInterval(sendPartyPing, 2000);
}

function receiveParty(message, transport = 'broadcast') {
  if (!message || message.sender === room.id) return;
  if (transport === 'peer') room.transport = 'peer';
  if (message.type === 'host-ack' && !room.isHost) {
    clearJoinConnectTimeout();
    room.duelDuration = [60, 90].includes(message.timerDuration) ? message.timerDuration : room.duelDuration;
    room.remoteLoadout = normalizeRemoteLoadout(message.loadout) || room.remoteLoadout;
    $('#joinStatus').textContent = 'Host reached. Syncing room settings...';
    $('#joinStatus').style.color = '#53dca8';
  } else if (message.type === 'hello' && room.isHost) {
    if (transport === 'broadcast' && room.transport === 'peer') return;
    if (room.connected && room.peer !== message.sender && transport !== 'peer') return;
    if (transport === 'peer') room.transport = 'peer';
    else if (!room.connection?.open) room.transport = 'broadcast';
    room.remoteLoadout = normalizeRemoteLoadout(message.loadout) || room.remoteLoadout;
    room.connected = true;
    room.peerError = null;
    room.peer = message.sender;
    clearInterval(room.helloTimer);
    $('#partyStatus').textContent = 'Rival connected as Red. Ready to start Duel Blitz.';
    $('#partyStart').classList.remove('hidden');
    $('#partyAiStart').classList.add('hidden');
    sendParty({ type: 'welcome', duelDuration: room.duelDuration, difficulty, loadout: equippedSkinSnapshot() });
    startPartyPing();
  } else if (message.type === 'welcome' && !room.isHost) {
    room.remoteLoadout = normalizeRemoteLoadout(message.loadout) || room.remoteLoadout;
    room.connected = true;
    room.peerError = null;
    room.peer = message.sender;
    room.role = 'defender';
    room.matchMode = 'duel';
    room.duelDuration = [60, 90].includes(message.duelDuration) ? message.duelDuration : 60;
    if (transport === 'peer' || !room.connection?.open) room.transport = transport;
    if (DIFFICULTY_PROFILES[message.difficulty]) setDifficulty(message.difficulty);
    clearInterval(room.helloTimer);
    clearInterval(room.peerRetryTimer);
    clearJoinConnectTimeout();
    $('#joinStatus').textContent = 'Connected as Red. Waiting for the host to start Duel Blitz.';
    $('#joinStatus').style.color = '#53dca8';
    toast('Party link established');
    startPartyPing();
  } else if (message.type === 'party-ping' && room.peer === message.sender) {
    sendParty({ type: 'party-pong', pingId: message.pingId });
  } else if (message.type === 'party-pong' && room.peer === message.sender) {
    const sentAt = room.pendingPings.get(message.pingId);
    if (Number.isFinite(sentAt)) {
      room.pendingPings.delete(message.pingId);
      recordPartyRtt(performance.now() - sentAt, true);
    }
  } else if (message.type === 'start' && !room.isHost && room.peer === message.sender) {
    if (DIFFICULTY_PROFILES[message.difficulty]) setDifficulty(message.difficulty);
    room.matchMode = 'duel';
    room.duelDuration = [60, 90].includes(message.duelDuration) ? message.duelDuration : room.duelDuration;
    if (phase !== 'playing' && phase !== 'intro') {
      startGame('duel', true, true);
      const synchronizedSkins = normalizeTeamSkinMap(message.skins);
      if (duel && synchronizedSkins) duel.skins = synchronizedSkins;
    }
  } else if (message.type === 'leave' && room.peer === message.sender) {
    showPartyDisconnected();
  } else if (message.type === 'duel-action' && room.isHost && room.peer === message.sender && isDuelMode()) {
    const result = duel && phase === 'playing'
      ? applyDuelAction('red', message.x * canvasWidth, message.y * canvasHeight, message.actionId, {
        bugId: message.bugId, orbId: message.orbId
      })
      : { accepted: false, kind: 'not-playing' };
    const bugId = result.bugId || message.bugId || null;
    const bug = bugId ? bugs.find(item => item.id === bugId) : null;
    sendParty(partyDuelActionResult(result, message.actionId, bugId, bug ? serializeDuelBug(bug) : null, duel));
  } else if (message.type === 'duel-action-result' && !room.isHost && room.peer === message.sender && isDuelMode()) {
    handleDuelActionResult(message);
  } else if (['duel-bug-spawn', 'duel-bug-update', 'duel-bug-hit', 'duel-buff-orb-spawn', 'duel-buff-claimed', 'duel-score', 'duel-clock'].includes(message.type) && !room.isHost && room.peer === message.sender && isDuelMode()) {
    applyDuelEvent(message);
  } else if (message.type === 'duel-motion' && !room.isHost && room.peer === message.sender && isDuelMode()) {
    applyDuelMotion(message);
  } else if (message.type === 'duel-result' && !room.isHost && room.peer === message.sender && isDuelMode()) {
    finishDuel(message.winner, message.reason, false, { scoreBlue: message.scoreBlue, scoreRed: message.scoreRed });
  } else if (message.type === 'duel-restart-request' && room.isHost && room.peer === message.sender && isDuelMode() && phase === 'ended') {
    startGame('duel', true);
  }
}

function clearJoinConnectTimeout() {
  clearTimeout(room.connectTimeout);
  room.connectTimeout = null;
}

function attachPartyConnection(connection) {
  if (connection.label === PARTY_MOTION_CHANNEL_LABEL) {
    attachPartyMotionConnection(connection);
    return;
  }
  if (room.isHost && room.connection && room.connection !== connection) {
    connection.close();
    return;
  }
  room.connection = connection;
  room.peerStates = {
    ice: connection.peerConnection?.iceConnectionState || 'new',
    connection: connection.peerConnection?.connectionState || 'new',
    data: connection.dataChannel?.readyState || 'connecting'
  };
  connection.on('iceStateChanged', iceState => {
    if (room.connection !== connection) return;
    room.peerStates.ice = iceState || room.peerStates.ice;
    partyConnectionStates(connection);
  });
  connection.on('open', () => {
    if (room.connection !== connection) return;
    partyConnectionStates(connection);
    room.transport = 'peer';
    if (room.isHost) {
      sendParty({ type: 'host-ack', timerDuration: room.duelDuration, loadout: equippedSkinSnapshot() });
    } else {
      clearJoinConnectTimeout();
      sendParty({ type: 'hello', loadout: equippedSkinSnapshot() });
      connectPartyMotion();
    }
  });
  connection.on('data', message => receiveParty(message, 'peer'));
  connection.on('close', () => {
    if (room.connection !== connection) return;
    partyConnectionStates(connection);
    room.connection = null;
    if (room.motionConnection) room.motionConnection.close();
    room.motionConnection = null;
    if (room.connected) showPartyDisconnected();
  });
  connection.on('error', error => {
    const diagnostic = logPartyPeerError(error, 'PeerJS data connection error');
    const status = room.isHost ? $('#partyStatus') : $('#joinStatus');
    status.textContent = `${formatPartyConnectionDiagnostics(diagnostic, partyConnectionStates(connection))} · Same-device fallback remains available.`;
    status.style.color = '#ff8797';
    if (room.connection === connection && !room.connected) room.connection = null;
  });
}

function attachPartyMotionConnection(connection) {
  if (room.motionConnection && room.motionConnection !== connection) {
    connection.close();
    return;
  }
  room.motionConnection = connection;
  room.motionConnecting = true;
  connection.on('open', () => {
    if (room.motionConnection !== connection) return;
    room.motionConnecting = false;
  });
  connection.on('data', message => receiveParty(message, 'peer'));
  connection.on('close', () => {
    if (room.motionConnection !== connection) return;
    room.motionConnection = null;
    room.motionConnecting = false;
  });
  connection.on('error', error => {
    logPartyPeerError(error, 'PeerJS motion connection error');
    if (room.motionConnection === connection) room.motionConnection = null;
    room.motionConnecting = false;
  });
  if (connection.open) room.motionConnecting = false;
}

function openBroadcastChannel() {
  if (!('BroadcastChannel' in window)) return;
  try {
    room.channel = new BroadcastChannel(`hh-cyber-party-${room.code}`);
    room.channel.onmessage = event => receiveParty(event.data, 'broadcast');
  } catch { room.channel = null; }
}

function connectToHostPeer() {
  if (room.isHost || !room.peerClient || !room.peerReady || room.connection || room.connected) return;
  try {
    attachPartyConnection(room.peerClient.connect(partyPeerId(room.code), partyPeerConnectOptions()));
  } catch (error) {
    room.connection = null;
    const diagnostic = logPartyPeerError(error, 'PeerJS connect initialization error');
    $('#joinStatus').textContent = `${formatPartyConnectionDiagnostics(diagnostic, partyConnectionStates())} · Checking for a same-device fallback...`;
    $('#joinStatus').style.color = '#ff8797';
  }
}

function connectPartyMotion() {
  if (room.isHost || !room.peerClient || !room.peerReady || !room.connection?.open || room.motionConnection || room.motionConnecting) return;
  room.motionConnecting = true;
  try {
    const peerPrototype = window.RTCPeerConnection?.prototype;
    const createDataChannel = peerPrototype?.createDataChannel;
    let connection;
    if (peerPrototype && createDataChannel) {
      // PeerJS's reliable:false only disables ordering; set zero retransmits for ephemeral motion and ping data.
      peerPrototype.createDataChannel = function (label, options) {
        const channelOptions = label === PARTY_MOTION_CHANNEL_LABEL
          ? partyPeerMotionDataChannelOptions(options)
          : options;
        return createDataChannel.call(this, label, channelOptions);
      };
      try {
        connection = room.peerClient.connect(partyPeerId(room.code), partyPeerMotionConnectOptions());
      } finally {
        peerPrototype.createDataChannel = createDataChannel;
      }
    } else {
      connection = room.peerClient.connect(partyPeerId(room.code), partyPeerMotionConnectOptions());
    }
    attachPartyMotionConnection(connection);
  } catch (error) {
    room.motionConnecting = false;
    console.warn('[Party] Could not initialize the motion channel; using the reliable connection for movement.', error);
  }
}

function logPartyPeerError(error, source) {
  const diagnostic = {
    type: error?.type ?? 'unknown',
    message: error?.message ?? String(error ?? 'No additional details provided.')
  };
  room.peerError = diagnostic;
  console.error(`[Party] ${source}`, diagnostic);
  return diagnostic;
}

function partyConnectionStates(connection = room.connection) {
  const peerConnection = connection?.peerConnection;
  const dataChannel = connection?.dataChannel;
  if (peerConnection?.iceConnectionState) room.peerStates.ice = peerConnection.iceConnectionState;
  if (peerConnection?.connectionState) room.peerStates.connection = peerConnection.connectionState;
  if (dataChannel?.readyState) room.peerStates.data = dataChannel.readyState;
  else if (connection) room.peerStates.data = connection.open ? 'open' : 'connecting';
  return { ...room.peerStates };
}

function startHostPeer() {
  try {
    const peer = new Peer(partyPeerId(room.code), partyPeerOptions());
    room.peerClient = peer;
    peer.on('open', id => {
      if (room.peerClient !== peer) return;
      const state = room.connected ? 'Rival connected.' : 'Waiting for rival to join...';
      $('#partyStatus').textContent = `Ready (ID: ${id}). ${state}`;
      $('#partyStatus').style.color = '';
    });
    peer.on('connection', attachPartyConnection);
    peer.on('error', error => {
      if (room.peerClient !== peer) return;
      const diagnostic = logPartyPeerError(error, 'Host PeerJS error');
      $('#partyStatus').textContent = `${formatPartyConnectionDiagnostics(diagnostic, partyConnectionStates())} · Same-device fallback remains available.`;
      $('#partyStatus').style.color = '#ff8797';
    });
  } catch (error) {
    room.peerClient = null;
    const diagnostic = logPartyPeerError(error, 'Host PeerJS initialization error');
    $('#partyStatus').textContent = `${formatPartyConnectionDiagnostics(diagnostic, partyConnectionStates())} · Same-device fallback remains available.`;
    $('#partyStatus').style.color = '#ff8797';
  }
}

function startJoinPeer() {
  try {
    const peer = new Peer(undefined, partyPeerOptions());
    room.peerClient = peer;
    peer.on('open', id => {
      if (room.peerClient !== peer) return;
      room.id = id;
      room.peerReady = true;
      connectToHostPeer();
    });
    peer.on('error', error => {
      if (room.peerClient !== peer) return;
      const diagnostic = logPartyPeerError(error, 'Joiner PeerJS error');
      $('#joinStatus').textContent = `${formatPartyConnectionDiagnostics(diagnostic, partyConnectionStates())} · Checking for a same-device fallback...`;
      $('#joinStatus').style.color = '#ff8797';
      if (!room.connected && error.type === 'peer-unavailable' && room.connection) {
        room.connection.close();
        room.connection = null;
      }
    });
  } catch (error) {
    room.peerClient = null;
    const diagnostic = logPartyPeerError(error, 'Joiner PeerJS initialization error');
    $('#joinStatus').textContent = `${formatPartyConnectionDiagnostics(diagnostic, partyConnectionStates())} · Checking for a same-device fallback...`;
    $('#joinStatus').style.color = '#ff8797';
  }
}

function closePartyChannel(notify = false) {
  if (notify && room.connected) sendParty({ type: 'leave' });
  room.connected = false;
  clearInterval(room.helloTimer);
  clearInterval(room.peerRetryTimer);
  clearInterval(room.pingTimer);
  clearTimeout(room.connectTimeout);
  if (room.channel) room.channel.close();
  if (room.motionConnection) room.motionConnection.close();
  if (room.connection) room.connection.close();
  if (room.peerClient) room.peerClient.destroy();
  room.channel = null;
  room.connection = null;
  room.motionConnection = null;
  room.motionConnecting = false;
  room.peerClient = null;
  room.isHost = false;
  room.peerReady = false;
  room.peer = '';
  room.id = '';
  room.transport = 'broadcast';
  room.pingTimer = null;
  room.pendingPings.clear();
  room.rttMs = 100;
  $('#partyPingValue').textContent = '--';
  room.code = '';
  room.peerError = null;
  room.peerStates = { ice: 'n/a', connection: 'n/a', data: 'n/a' };
  room.remoteLoadout = { bugSkinId: 'neon', breachSkinId: 'pulse' };
}

function resetPartyModalView() {
  $('#partyChoiceGrid').classList.remove('hidden');
  $('#partyRoom').classList.add('hidden');
  $('#joinForm').classList.add('hidden');
  $('#partyStart').classList.add('hidden');
  $('#partyAiStart').classList.remove('hidden');
  $('#roomCode').textContent = '----';
  $('#partyStatus').textContent = 'Waiting for rival to join...';
  $('#partyStatus').style.color = '';
  $('#joinStatus').textContent = 'Enter the four-character code shown by the host.';
  $('#joinStatus').style.color = '';
  $('#joinCode').value = '';
}

function leavePartySetup() {
  closePartyChannel(true);
  resetPartyModalView();
}

function createRoom() {
  closePartyChannel();
  room.matchMode = 'duel';
  room.duelDuration = Number(document.querySelector('[data-duel-duration][aria-pressed="true"]')?.dataset.duelDuration) || 60;
  room.code = normalizePartyCode(Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join(''));
  room.role = 'attacker';
  room.isHost = true;
  room.id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  room.peer = '';
  room.transport = 'broadcast';
  openBroadcastChannel();
  $('#roomCode').textContent = room.code;
  $('#partyStatus').textContent = 'Connecting to signaling server...';
  $('#partyStatus').style.color = '';
  $('#partyChoiceGrid').classList.add('hidden');
  $('#partyRoom').classList.remove('hidden');
  $('#joinForm').classList.add('hidden');
  $('#partyStart').classList.add('hidden');
  $('#partyAiStart').classList.remove('hidden');
  startHostPeer();
}

function joinRoom(code) {
  closePartyChannel();
  room.code = normalizePartyCode(code);
  room.isHost = false;
  room.role = 'defender';
  room.matchMode = 'duel';
  room.id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  room.peer = '';
  room.transport = 'broadcast';
  openBroadcastChannel();
  $('#partyChoiceGrid').classList.add('hidden');
  $('#joinForm').classList.remove('hidden');
  $('#partyRoom').classList.add('hidden');
  $('#joinStatus').textContent = 'Connecting to room...';
  $('#joinStatus').style.color = '';
  startJoinPeer();
  room.helloTimer = setInterval(() => {
    if (!room.connected) sendParty({ type: 'hello', loadout: equippedSkinSnapshot() });
    else clearInterval(room.helloTimer);
  }, 400);
  room.peerRetryTimer = setInterval(connectToHostPeer, 900);
  room.connectTimeout = setTimeout(() => {
    room.connectTimeout = null;
    if (room.connected) return;
    clearInterval(room.helloTimer);
    clearInterval(room.peerRetryTimer);
    const previousError = room.peerError;
    const timeoutError = { type: 'connection-timeout', message: 'No host responded within 15 seconds.' };
    console.error('[Party] Join connection timeout', timeoutError);
    const message = formatPartyConnectionDiagnostics(previousError ?? timeoutError, partyConnectionStates());
    $('#joinStatus').textContent = `${message} · 15s connect window elapsed · Local fallback ${room.channel ? 'listening' : 'unavailable'}.`;
    $('#joinStatus').style.color = '#ff8797';
  }, PARTY_CONNECT_TIMEOUT_MS);
}

function showRanks() {
  setRankDrawerOpen(false);
  renderRanks();
  ranksDialog.showModal();
}
function showParty() {
  const activeHostRoom = Boolean(room.code && room.isHost);
  const activeJoinRoom = Boolean(room.code && !room.isHost);
  $('#partyChoiceGrid').classList.toggle('hidden', activeHostRoom || activeJoinRoom);
  $('#partyRoom').classList.toggle('hidden', !activeHostRoom);
  $('#joinForm').classList.toggle('hidden', !activeJoinRoom);
  $('#partyStart').classList.toggle('hidden', !room.connected);
  $('#partyAiStart').classList.toggle('hidden', activeHostRoom && room.connected);
  if (activeHostRoom) $('#roomCode').textContent = room.code;
  partyDialog.showModal();
}

document.querySelectorAll('[data-difficulty]').forEach(button => button.addEventListener('click', () => setDifficulty(button.dataset.difficulty)));
document.querySelectorAll('[data-duel-duration]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-duel-duration]').forEach(option => option.setAttribute('aria-pressed', String(option === button)));
}));
$('#startDuel').addEventListener('click', () => {
  if (room.code) closePartyChannel(true);
  startGame('duel');
});
$('#menuTutorial').addEventListener('click', startTutorial);
$('#playInteractiveTutorial').addEventListener('click', () => {
  if (tutorialDialog.open) tutorialDialog.close();
  startTutorial();
});
$('#tutorialExit').addEventListener('click', showMenu);
$('#tutorialNext').addEventListener('click', () => advanceTutorial('safety-next'));
$('#tutorialPlayAi').addEventListener('click', () => startGame('duel'));
$('#tutorialParty').addEventListener('click', () => {
  showMenu();
  showParty();
});
$('#tutorialHome').addEventListener('click', showMenu);
$('#rankDetails').addEventListener('click', showRanks);
for (const container of [$('#bugSkinOptions'), $('#breachSkinOptions')]) {
  container.addEventListener('click', event => {
    const button = event.target.closest('[data-skin-category][data-skin-id]');
    if (!button || button.disabled) return;
    if (button.dataset.skinCategory === 'bug') skinLoadout.bugSkinId = button.dataset.skinId;
    else skinLoadout.breachSkinId = button.dataset.skinId;
    skinLoadout = createSkinLoadout(skinLoadout, skinLoadout.hatsEarned);
    persistSkinLoadout();
    renderSkinLoadout();
    if (duelParty && !room.isHost && room.connected) sendParty({ type: 'hello', loadout: equippedSkinSnapshot() });
    toast('Loadout equipped for your next match');
  });
}
rankDrawerToggle.addEventListener('click', () => setRankDrawerOpen(!rankDrawer.classList.contains('is-open')));
$('#rankDrawerClose').addEventListener('click', () => setRankDrawerOpen(false, true));
rankDrawerBackdrop.addEventListener('click', () => setRankDrawerOpen(false, true));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && rankDrawer.classList.contains('is-open')) {
    event.preventDefault();
    setRankDrawerOpen(false, true);
  }
});
$('#partyOpen').addEventListener('click', showParty);
$('#menuPartyOpen').addEventListener('click', showParty);
$('#helpOpen').addEventListener('click', () => {
  setRankDrawerOpen(false);
  if (!tutorialDialog.open) tutorialDialog.showModal();
});
$('#createParty').addEventListener('click', createRoom);
$('#joinParty').addEventListener('click', () => {
  $('#partyChoiceGrid').classList.add('hidden');
  $('#joinForm').classList.remove('hidden');
  $('#partyRoom').classList.add('hidden');
  $('#joinCode').focus();
});
document.querySelectorAll('[data-party-back]').forEach(button => button.addEventListener('click', leavePartySetup));
$('#joinForm').addEventListener('submit', event => {
  event.preventDefault();
  let code;
  try { code = normalizePartyCode($('#joinCode').value); }
  catch { $('#joinStatus').textContent = 'Room codes must be four letters or numbers.'; return; }
  joinRoom(code);
});
$('#partyStart').addEventListener('click', () => startGame('duel', true));
$('#partyAiStart').addEventListener('click', () => {
  if (room.code) closePartyChannel();
  if (partyDialog.open) partyDialog.close();
  startGame('duel');
});
$('#copyCode').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(room.code); toast('Room code copied'); }
  catch { $('#roomCode').focus?.(); toast(`Room code: ${room.code}`); }
});
$('#retryButton').addEventListener('click', () => {
  if (duelParty && !room.isHost) { sendParty({ type: 'duel-restart-request' }); return; }
  startGame('duel', duelParty);
});
$('#homeButton').addEventListener('click', () => {
  if (room.code) closePartyChannel(true);
  showMenu();
});
function toggleSound() {
  muted = !muted;
  $('#soundLabel').textContent = muted ? 'SOUND OFF' : 'SOUND ON';
  $('#soundIcon').textContent = muted ? '♪̸' : '♫';
  $('#muteToggle').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  if (muted) stopSiren();
  if (!muted) {
    sound('tap');
    syncSiren();
  }
}
$('#muteToggle').addEventListener('click', toggleSound);

document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => $(`#${button.dataset.close}`).close()));
tutorialDialog.addEventListener('close', () => {
  try { localStorage.setItem('hacker_hat_seen_tutorial', '1'); } catch { /* Tutorial dismissal lasts for this visit. */ }
});
partyDialog.addEventListener('close', () => {
  if (duelParty && phase !== 'menu') return;
  closePartyChannel(true);
  resetPartyModalView();
});
for (const dialog of [tutorialDialog, ranksDialog, partyDialog]) dialog.addEventListener('click', event => {
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch' || coarsePointerQuery?.matches) {
    if (role === 'attacker' || isDuelMode()) pointer.visible = false;
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const point = canvasPointFromClient(event.clientX, event.clientY, rect, canvasWidth, canvasHeight);
  pointer.x = point.x;
  pointer.y = point.y;
  pointer.visible = phase === 'playing' && role === 'attacker';
});
canvas.addEventListener('pointerleave', () => { if (role === 'attacker' || isDuelMode()) pointer.visible = false; });
canvas.addEventListener('pointerdown', event => {
  event.preventDefault();
  const isTouch = event.pointerType === 'touch' || Boolean(coarsePointerQuery?.matches);
  if (isTouch && (role === 'attacker' || isDuelMode())) pointer.visible = false;
  const rect = canvas.getBoundingClientRect();
  const point = canvasPointFromClient(event.clientX, event.clientY, rect, canvasWidth, canvasHeight);
  handleArenaTap(point.x, point.y, isTouch);
}, { passive: false });
window.addEventListener('resize', resizeCanvas);
window.addEventListener('orientationchange', resizeCanvas);
if ('ResizeObserver' in window) {
  canvasResizeObserver = new ResizeObserver(resizeCanvas);
  canvasResizeObserver.observe(canvas);
}
window.addEventListener('pagehide', stopSiren);
window.addEventListener('pageshow', syncSiren);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopSiren();
  else syncSiren();
});
window.addEventListener('beforeunload', () => {
  stopSiren();
  closePartyChannel(true);
});

setDifficulty(difficulty);
updateProfile();
updateHud();
resizeCanvas();
requestAnimationFrame(frame);
try {
  if (localStorage.getItem('hacker_hat_seen_tutorial') !== '1') tutorialDialog.showModal();
} catch { tutorialDialog.showModal(); }