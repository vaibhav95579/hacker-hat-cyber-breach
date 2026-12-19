import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatPartyPeerError,
  mirrorPartyY,
  normalizePartyCode,
  PARTY_CONNECT_TIMEOUT_MS,
  partyPeerConnectOptions,
  partyPeerId,
  partyPeerOptions
} from '../src/party-rules.js';

test('party codes map to deterministic, normalized PeerJS host ids', () => {
  assert.equal(normalizePartyCode(' c94x '), 'C94X');
  assert.equal(partyPeerId('c94x'), 'hackerhat-C94X');
  assert.throws(() => partyPeerId('bad-code'), RangeError);
});

test('PeerJS uses secure signaling, public STUN/TURN relays, and JSON data connections', () => {
  const options = partyPeerOptions();
  assert.deepEqual(options, {
    host: '0.peerjs.com',
    port: 443,
    path: '/',
    secure: true,
    debug: 2,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:openrelay.metered.ca:80' },
        { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
        { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' }
      ]
    }
  });
  assert.deepEqual(partyPeerConnectOptions(), { reliable: true, serialization: 'json' });
  assert.equal(PARTY_CONNECT_TIMEOUT_MS, 15000);
});

test('PeerJS diagnostics preserve the exact error type and message', () => {
  assert.equal(formatPartyPeerError({ type: 'peer-unavailable', message: 'Could not connect to peer.' }), 'PeerJS error (peer-unavailable): Could not connect to peer.');
  assert.equal(formatPartyPeerError(new Error('Signaling failed')), 'PeerJS error (unknown): Signaling failed');
});

test('red party perspective mirrors arena coordinates while blue remains canonical', () => {
  assert.equal(mirrorPartyY(120, 800, 'blue'), 120);
  assert.equal(mirrorPartyY(120, 800, 'red'), 680);
  assert.equal(mirrorPartyY(mirrorPartyY(120, 800, 'red'), 800, 'red'), 120);
});