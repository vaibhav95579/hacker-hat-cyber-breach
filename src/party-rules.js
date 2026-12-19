export const PARTY_CONNECT_TIMEOUT_MS = 15000;
export const PARTY_SNAPSHOT_INTERVAL_MS = 90;

export function reconcilePartyPosition(current, target, amount) {
  const progress = Math.max(0, Math.min(1, amount));
  return current + (target - current) * progress;
}

export function partyDuelActionResult(result, actionId, bugId, bug, duel) {
  const response = {
    type: 'duel-action-result',
    actionId,
    accepted: Boolean(result?.accepted),
    kind: result?.kind ?? 'not-playing',
    bugId: bugId ?? null,
    bugPresent: Boolean(bug),
    bug: bug ?? null
  };
  if (duel?.buffs?.blue && duel?.buffs?.red) {
    response.buffs = { blue: { ...duel.buffs.blue }, red: { ...duel.buffs.red } };
  }
  return response;
}

export function partyPeerOptions() {
  return {
    host: '0.peerjs.com',
    port: 443,
    path: '/',
    secure: true,
    debug: 2,
    config: {
      iceServers: [
        { urls: 'stun:stun.relay.metered.ca:80' },
        { urls: 'turn:global.relay.metered.ca:80', username: 'bf9291151e9336c68b9ec442', credential: 'iBYsukmWHdt2f35Q' },
        { urls: 'turn:global.relay.metered.ca:80?transport=tcp', username: 'bf9291151e9336c68b9ec442', credential: 'iBYsukmWHdt2f35Q' },
        { urls: 'turn:global.relay.metered.ca:443', username: 'bf9291151e9336c68b9ec442', credential: 'iBYsukmWHdt2f35Q' },
        { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: 'bf9291151e9336c68b9ec442', credential: 'iBYsukmWHdt2f35Q' }
      ]
    }
  };
}

export function partyPeerConnectOptions() {
  return { reliable: true, serialization: 'json' };
}

export function normalizePartyCode(code) {
  const roomCode = String(code).trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(roomCode)) throw new RangeError('Room codes must contain four letters or numbers.');
  return roomCode;
}

export function partyPeerId(code) {
  return `hackerhat-${normalizePartyCode(code)}`;
}

export function formatPartyPeerError(error) {
  const type = error?.type ?? 'unknown';
  const message = error?.message ?? String(error ?? 'No additional details provided.');
  return `PeerJS error (${type}): ${message}`;
}

export function formatPartyConnectionDiagnostics(error, states = {}) {
  const peer = error
    ? `PeerJS ${error.type ?? 'unknown'}: ${String(error.message ?? 'No message').replace(/\s+/g, ' ').slice(0, 120)}`
    : 'PeerJS no error';
  const state = value => String(value || 'n/a');
  return `${peer} · ICE ${state(states.ice)} · PC ${state(states.connection)} · DC ${state(states.data)}`;
}

export function mirrorPartyY(y, height, side) {
  return side === 'red' ? height - y : y;
}