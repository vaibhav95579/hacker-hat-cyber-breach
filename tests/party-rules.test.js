import assert from 'node:assert/strict';
import test from 'node:test';
import { formatPartyPeerError, mirrorPartyY, normalizePartyCode, partyPeerId } from '../src/party-rules.js';

test('party codes map to deterministic, normalized PeerJS host ids', () => {
  assert.equal(normalizePartyCode(' c94x '), 'C94X');
  assert.equal(partyPeerId('c94x'), 'hackerhat-C94X');
  assert.throws(() => partyPeerId('bad-code'), RangeError);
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