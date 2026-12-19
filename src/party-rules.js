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

export function mirrorPartyY(y, height, side) {
  return side === 'red' ? height - y : y;
}