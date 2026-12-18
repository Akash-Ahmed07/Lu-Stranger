import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StrangerMatcher,
  normalizeTopic,
  sanitizeMessageText,
} from './matcher.ts';

test('normalizes topics and sanitizes messages safely', () => {
  assert.equal(normalizeTopic('  CSE!!  Batch_60  '), 'cse batch60');
  assert.equal(normalizeTopic('a'.repeat(50)).length, 24);
  assert.equal(sanitizeMessageText('  hello\u0000 world \n'), 'hello world');
  assert.equal(sanitizeMessageText('x'.repeat(1500)).length, 1000);
});

test('pairs two users in matching queue and never pairs user with self', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('u1');
  matcher.registerClient('u2');

  const first = matcher.joinQueue('u1', 'campus', '', 1000);
  assert.equal(first.status, 'waiting');

  // Re-joining same user should not match with self
  const retrySelf = matcher.joinQueue('u1', 'campus', '', 1001);
  assert.equal(retrySelf.status, 'waiting');
  assert.equal(matcher.getStats().waitingCount, 1);

  const second = matcher.joinQueue('u2', 'campus', '', 1002);
  assert.equal(second.status, 'matched');
  if (second.status === 'matched') {
    assert.equal(second.partnerId, 'u1');
    assert.equal(matcher.getStats().waitingCount, 0);
    assert.equal(matcher.getStats().activeRooms, 1);
  }
});

test('prioritizes matching topic and allows open match compatibility', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('u1');
  matcher.registerClient('u2');
  matcher.registerClient('u3');

  matcher.joinQueue('u1', 'campus', 'cricket', 1000);
  matcher.joinQueue('u2', 'open', '', 1001);
  // u3 with campus+cricket must match u1 instead of waiting u2
  const res = matcher.joinQueue('u3', 'campus', 'cricket', 1002);
  assert.equal(res.status, 'matched');
  if (res.status === 'matched') {
    assert.equal(res.partnerId, 'u1');
    assert.equal(res.room.topic, 'cricket');
  }
});

test('progressive fallback pairs waiting users across scopes/topics after 3 seconds', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('u1');
  matcher.registerClient('u2');

  const r1 = matcher.joinQueue('u1', 'campus', 'cse', 1000);
  const r2 = matcher.joinQueue('u2', 'open', 'music', 1500);
  assert.equal(r1.status, 'waiting');
  assert.equal(r2.status, 'waiting');

  // Before 3 seconds elapsed, fallback does not force cross-topic match
  assert.equal(matcher.matchWaitingFallback(3500).length, 0);

  // At >= 3 seconds, progressive fallback pairs both waiting users seamlessly
  const pairs = matcher.matchWaitingFallback(4100);
  assert.equal(pairs.length, 1);
  assert.equal(matcher.getStats().waitingCount, 0);
  assert.equal(matcher.getStats().activeRooms, 1);
});

test('zero history: purges room and messages completely once both participants leave', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('u1');
  matcher.registerClient('u2');
  const joined = matcher.joinQueue('u1', 'open', '', 1000);
  assert.equal(joined.status, 'waiting');
  const matched = matcher.joinQueue('u2', 'open', '', 1005);
  assert.equal(matched.status, 'matched');
  if (matched.status !== 'matched') return;

  const roomId = matched.room.roomId;
  const sent = matcher.sendMessage('u1', 'Secret temp chat message', 1010);
  assert.equal(sent.ok, true);
  assert.equal(matcher.getRoomById(roomId)?.messages.length, 1);

  matcher.leaveRoom('u1', 1020);
  assert.equal(matcher.getStats().activeRooms, 0);
  matcher.leaveRoom('u2', 1030);

  assert.equal(matcher.getRoomById(roomId), undefined);
});

test('safety report preserves transcript only for reported room and enforces rate limits', () => {
  const matcher = new StrangerMatcher();
  matcher.registerClient('u1');
  matcher.registerClient('u2');
  matcher.joinQueue('u1', 'campus', '', 1000);
  matcher.joinQueue('u2', 'campus', '', 1001);

  for (let i = 0; i < 12; i++) {
    const res = matcher.sendMessage('u2', `msg ${i}`, 2000 + i);
    assert.equal(res.ok, true);
  }
  const throttled = matcher.sendMessage('u2', 'msg 13', 2020);
  assert.equal(throttled.ok, false);

  const report = matcher.reportCurrentRoom('u1', 'Harassment', 'Abusive messages', 3000);
  assert.equal(report.ok, true);
  if (report.ok) {
    assert.equal(report.report.transcript.length, 12);
    assert.equal(matcher.getReportsCount(), 1);
  }
});

test('absorbs high-concurrency burst of 2000 users in O(1) without leaking rooms', () => {
  const matcher = new StrangerMatcher();
  const baseTime = 10_000;

  for (let i = 0; i < 2000; i++) {
    const id = `load_${i}`;
    matcher.registerClient(id);
    const scope = i % 2 === 0 ? 'campus' : 'open';
    const topic = i % 5 === 0 ? 'cse' : '';
    matcher.joinQueue(id, scope, topic, baseTime + i);
  }

  const statsMid = matcher.getStats();
  assert.equal(statsMid.onlineCount, 2000);
  assert.ok(statsMid.activeRooms >= 995);

  for (let i = 0; i < 2000; i++) {
    matcher.unregisterClient(`load_${i}`, baseTime + 5000 + i);
  }

  const statsEnd = matcher.getStats();
  assert.equal(statsEnd.onlineCount, 0);
  assert.equal(statsEnd.waitingCount, 0);
  assert.equal(statsEnd.activeRooms, 0);
});
