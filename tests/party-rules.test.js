import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatPartyConnectionDiagnostics,
  formatPartyPeerError,
  mirrorPartyY,
  normalizePartyCode,
  partyMotionDelta,
  partyMotionPosition,
  partyPeerMotionConnectOptions,
  partyPeerMotionDataChannelOptions,
  PARTY_MOTION_CHANNEL_LABEL,
  PARTY_MOTION_SCALE,
  partyDuelActionResult,
  PARTY_CONNECT_TIMEOUT_MS,
  PARTY_SNAPSHOT_INTERVAL_MS,
  partyPeerConnectOptions,
  partyPeerId,
  partyPeerOptions,
  reconcilePartyPosition
} from '../src/party-rules.js';

test('party codes map to deterministic, normalized PeerJS host ids', () => {
  assert.equal(normalizePartyCode(' c94x '), 'C94X');
  assert.equal(partyPeerId('c94x'), 'hackerhat-C94X');
  assert.throws(() => partyPeerId('bad-code'), RangeError);
});

test('PeerJS uses secure signaling, Metered STUN/TURN relays, and JSON data connections', () => {
  const options = partyPeerOptions();
  assert.deepEqual(options, {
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
  });
  assert.deepEqual(partyPeerConnectOptions(), { reliable: true, serialization: 'json' });
  assert.deepEqual(partyPeerMotionConnectOptions(), {
    label: PARTY_MOTION_CHANNEL_LABEL,
    reliable: false,
    serialization: 'json'
  });
  assert.deepEqual(partyPeerMotionDataChannelOptions({ ordered: false }), {
    ordered: false,
    maxRetransmits: 0
  });
  assert.equal(PARTY_CONNECT_TIMEOUT_MS, 15000);
  assert.equal(PARTY_SNAPSHOT_INTERVAL_MS, 90);
});

test('party position reconciliation blends corrections instead of snapping', () => {
  assert.equal(reconcilePartyPosition(100, 120, .25), 105);
  assert.equal(reconcilePartyPosition(100, 120, 1), 120);
  assert.equal(reconcilePartyPosition(100, 120, 0), 100);
});

test('Joiner position reconciliation ignores small backward jitter', () => {
  assert.equal(reconcilePartyPosition(500, 503, .35, -1, 4), 500);
  assert.ok(reconcilePartyPosition(500, 520, .35, -1, 4) < 503);
  assert.equal(reconcilePartyPosition(500, 480, .35, -1, 4), 493);
});

test('motion updates contain only changed quantized coordinates', () => {
  const previous = new Map();
  const initial = partyMotionDelta([{ id: 'b1', x: 50, y: 25 }, { id: 'b2', x: 75, y: 80 }], 100, 100, previous);
  assert.deepEqual(initial, [['b1', PARTY_MOTION_SCALE / 2, PARTY_MOTION_SCALE / 4], ['b2', 3072, 3277]]);
  assert.deepEqual(partyMotionDelta([{ id: 'b1', x: 50, y: 25 }, { id: 'b2', x: 75, y: 80 }], 100, 100, previous), []);
  const delta = partyMotionDelta([{ id: 'b1', x: 51, y: 25 }], 100, 100, previous);
  assert.deepEqual(delta, [['b1', 2089, 1024]]);
  assert.equal(previous.has('b2'), false);
  const decoded = partyMotionPosition(delta[0], 100, 100);
  assert.equal(decoded.id, 'b1');
  assert.ok(Math.abs(decoded.x - 51) <= 100 / PARTY_MOTION_SCALE);
  assert.equal(decoded.y, 25);
});

test('party rejects actions safely before duel state is initialized', () => {
  assert.deepEqual(partyDuelActionResult({ accepted: false, kind: 'not-playing' }, 'a1', null, null, null), {
    type: 'duel-action-result',
    actionId: 'a1',
    accepted: false,
    kind: 'not-playing',
    bugId: null,
    bugPresent: false,
    bug: null
  });
});

test('PeerJS diagnostics preserve the exact error type and message', () => {
  assert.equal(formatPartyPeerError({ type: 'peer-unavailable', message: 'Could not connect to peer.' }), 'PeerJS error (peer-unavailable): Could not connect to peer.');
  assert.equal(formatPartyPeerError(new Error('Signaling failed')), 'PeerJS error (unknown): Signaling failed');
});

test('connection diagnostics include PeerJS error and WebRTC transport states', () => {
  assert.equal(formatPartyConnectionDiagnostics(
    { type: 'network', message: 'ICE negotiation failed.' },
    { ice: 'checking', connection: 'connecting', data: 'connecting' }
  ), 'PeerJS network: ICE negotiation failed. · ICE checking · PC connecting · DC connecting');
  assert.equal(formatPartyConnectionDiagnostics(null, {}), 'PeerJS no error · ICE n/a · PC n/a · DC n/a');
});

test('red party perspective mirrors arena coordinates while blue remains canonical', () => {
  assert.equal(mirrorPartyY(120, 800, 'blue'), 120);
  assert.equal(mirrorPartyY(120, 800, 'red'), 680);
  assert.equal(mirrorPartyY(mirrorPartyY(120, 800, 'red'), 800, 'red'), 120);
});