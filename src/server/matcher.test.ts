import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StrangerMatcher,
  normalizeTopic,
  sanitizeMessageText,
  sanitizeRoomCode,
} from './matcher';

test('normalizes topics and sanitizes messages safely', () => {
  assert.equal(normalizeTopic('  CSE!! 101  '), 'cse 101');
  assert.equal(sanitizeMessageText('  Hello\u0000 world  '), 'Hello world');
  assert.equal(sanitizeMessageText('   '), '');
  assert.equal(sanitizeRoomCode('ab-12 cd!'), 'AB12CD');
});

test('pairs two users in matching queue and never pairs user with self', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('c1');
  matcher.registerClient('c2');

  const r1 = matcher.joinQueue('c1', 'campus', '');
  assert.equal(r1.status, 'waiting');
  assert.equal(matcher.getStats().waitingCount, 1);

  // Re-joining queue from same client replaces entry instead of self-matching
  const r1Again = matcher.joinQueue('c1', 'campus', '');
  assert.equal(r1Again.status, 'waiting');
  assert.equal(matcher.getStats().waitingCount, 1);

  const r2 = matcher.joinQueue('c2', 'campus', '');
  assert.equal(r2.status, 'matched');
  if (r2.status === 'matched') {
    assert.equal(r2.partnerId, 'c1');
    assert.equal(matcher.getStats().waitingCount, 0);
    assert.equal(matcher.getStats().activeRooms, 1);
  }
});

test('prioritizes matching topic and respects campus vs open scopes', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('c1');
  matcher.registerClient('c2');
  matcher.registerClient('c3');

  // c1 wants open scope, c2 wants campus scope -> should not pair across scopes
  matcher.joinQueue('c1', 'open', 'music');
  const c2Join = matcher.joinQueue('c2', 'campus', 'music');
  assert.equal(c2Join.status, 'waiting');

  // c3 wants campus + music -> pairs with c2
  const c3Join = matcher.joinQueue('c3', 'campus', 'Music!');
  assert.equal(c3Join.status, 'matched');
  if (c3Join.status === 'matched') {
    assert.equal(c3Join.partnerId, 'c2');
    assert.equal(c3Join.room.topic, 'music');
  }
});

test('zero history: purges room and messages completely once both participants leave', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('c1');
  matcher.registerClient('c2');

  matcher.joinQueue('c1', 'campus');
  const match = matcher.joinQueue('c2', 'campus');
  assert.equal(match.status, 'matched');
  const roomId = match.status === 'matched' ? match.room.roomId : '';

  const sent = matcher.sendMessage('c1', 'Hey from Leading University!');
  assert.equal(sent.ok, true);
  assert.equal(matcher.getRoomById(roomId)?.messages.length, 1);

  // c1 leaves -> c2 gets notified, room still exists briefly for c2 to report if needed
  const leave1 = matcher.leaveRoom('c1');
  assert.equal(leave1.partnerId, 'c2');
  assert.equal(matcher.getStats().activeRooms, 0);

  // c2 also leaves -> room and messages are completely purged from memory
  matcher.leaveRoom('c2');
  assert.equal(matcher.getRoomById(roomId), undefined);
  assert.equal(matcher.getReportsCount(), 0);
});

test('private room invites pair exact friends, prevent self-join, and expire cleanly', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('host');
  matcher.registerClient('friend');

  const created = matcher.createPrivateInvite('host', 1_000);
  assert.ok('code' in created);
  const code = 'code' in created ? created.code : '';
  assert.equal(code.length, 6);

  const selfJoin = matcher.joinPrivateInvite('host', code, 1_001);
  assert.equal(selfJoin.status, 'error');

  const friendJoin = matcher.joinPrivateInvite('friend', code.toLowerCase(), 1_002);
  assert.equal(friendJoin.status, 'matched');
  if (friendJoin.status === 'matched') {
    assert.equal(friendJoin.partnerId, 'host');
    assert.equal(friendJoin.room.mode, 'private');
  }

  // Code is consumed once matched
  matcher.registerClient('third');
  const reused = matcher.joinPrivateInvite('third', code, 1_003);
  assert.equal(reused.status, 'error');

  // Stale invite expiration
  matcher.registerClient('host2');
  const stale = matcher.createPrivateInvite('host2', 10_000);
  assert.ok('code' in stale);
  const purged = matcher.pruneExpiredClosedRooms(10_000 + 31 * 60_000);
  assert.equal(purged, 1);
  const staleJoin = matcher.joinPrivateInvite('third', 'code' in stale ? stale.code : '', 10_000 + 31 * 60_000);
  assert.equal(staleJoin.status, 'error');
});

test('safety report preserves transcript only for reported room and enforces rate limits', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('c1');
  matcher.registerClient('c2');

  matcher.joinQueue('c1', 'campus', '', 10_000);
  matcher.joinQueue('c2', 'campus', '', 10_000);

  const now = 10_000;
  for (let i = 0; i < 12; i++) {
    const res = matcher.sendMessage('c1', `msg ${i}`, now + i);
    assert.equal(res.ok, true);
  }
  const throttled = matcher.sendMessage('c1', 'msg 13', now + 13);
  assert.equal(throttled.ok, false);

  const reported = matcher.reportCurrentRoom('c2', 'Spam or scam', 'Sending repeated spam', now + 100);
  assert.equal(reported.ok, true);
  if (reported.ok) {
    assert.equal(reported.report.transcript.length, 12);
    assert.equal(matcher.getReportsCount(), 1);
  }

  // Queue join flood protection
  matcher.registerClient('flooder');
  for (let i = 0; i < 10; i++) {
    const res = matcher.joinQueue('flooder', 'campus', '', 20_000 + i);
    assert.equal(res.status, 'waiting');
  }
  const blocked = matcher.joinQueue('flooder', 'campus', '', 20_020);
  assert.equal(blocked.status, 'error');
});

test('absorbs high-concurrency burst of 2000 users in O(1) without leaking rooms', () => {
  const matcher = new StrangerMatcher();
  const totalUsers = 2000;
  const start = performance.now();

  for (let i = 0; i < totalUsers; i++) {
    const id = `u_${i}`;
    matcher.registerClient(id);
    matcher.joinQueue(id, i % 2 === 0 ? 'campus' : 'open', i % 5 === 0 ? 'cse' : '', 100_000 + i);
  }

  const statsAfterJoin = matcher.getStats();
  assert.equal(statsAfterJoin.onlineCount, totalUsers);
  assert.ok(statsAfterJoin.activeRooms >= 990);

  for (let i = 0; i < totalUsers; i++) {
    matcher.sendMessage(`u_${i}`, 'Hello!', 200_000 + i);
  }

  for (let i = 0; i < totalUsers; i++) {
    matcher.unregisterClient(`u_${i}`, 300_000 + i);
  }

  const elapsedMs = performance.now() - start;
  const finalStats = matcher.getStats();
  assert.equal(finalStats.onlineCount, 0);
  assert.equal(finalStats.waitingCount, 0);
  assert.equal(finalStats.activeRooms, 0);
  assert.ok(elapsedMs < 500, `Expected 2000-user cycle under 500ms, took ${elapsedMs.toFixed(1)}ms`);
});
