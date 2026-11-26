'use strict';
const assert = require('node:assert/strict');
const C = require('../training-core.js');
const S = require('../topic-stats.js');
const raw = C.questions([1, 2, 3, 4].map(id => ({ id: 'q' + id, text: 'Текст ' + id, answer: 'Ответ ' + id, authors: [{ id: id === 4 ? 'b' : 'a', name: 'Автор' }], package: { id: 'p' + id, name: 'Пакет', trueDl: id === 3 ? 7 : 5 } })));
const data = {
  taxonomy: [{ id: 'literature', label: 'Литература', trainingCount: 2 }, { id: 'cinema', label: 'Кино', trainingCount: 2 }],
  training: { q1: { tags: ['literature', 'cinema', 'literature', 'unknown'], status: 'tagged' }, q2: { tags: ['literature'], status: 'tagged' }, q3: { tags: ['cinema'], status: 'tagged' }, q4: { tags: [], status: 'unclassified' } }
};
const pool = C.withTopics(raw, data);
assert.equal(raw[0].topicTags, undefined, 'Enrichment must not mutate the source bank');
assert.deepEqual(pool[0].topicTags, ['literature', 'cinema']);
assert.equal(pool[0].topicLabels.literature, 'Литература');
assert.deepEqual(C.candidates(pool, { topic: 'literature', difficulty: 5, tolerance: .5 }).map(q => q.id), ['q1', 'q2']);
assert.deepEqual(C.candidates(pool, { topic: 'cinema', difficulty: 5, tolerance: .5 }).map(q => q.id), ['q1']);
assert.deepEqual(C.candidates(pool, { topic: 'cinema', difficulty: null }).map(q => q.id), ['q1', 'q3']);
assert.equal(C.candidates(pool, { topic: 'removed-topic', difficulty: null }).length, 0, 'Removed tags must fail closed');
assert.equal(C.candidates(pool, { topic: 'literature', author: 'b', difficulty: null }).length, 0);
assert.deepEqual(C.candidates(pool, { topic: 'cinema', questionIds: ['q2', 'q3'], difficulty: null }).map(q => q.id), ['q3'], 'Topic must intersect an exact remediation selection');
assert.deepEqual(C.candidates(pool, { topic: 'literature', registrationId: 'r', authors: ['a'], excludePackageIds: ['p1'], difficulty: null }).map(q => q.id), ['q2']);
assert.deepEqual(C.candidates(pool, { topic: 'literature', excludeSeen: true, difficulty: null }, ['q1']).map(q => q.id), ['q2']);
assert.equal(C.registrationConfig(null, { topic: 'literature' }).topic, 'literature');
function completed(id, topic, rate = 1) {
  const session = C.createSession(pool.slice(0, 3), { author: 'a', topic, format: 'kvrm', count: 3 }, id, () => .5);
  session.id = 's' + id;
  session.status = 'results'; session.completedAt = id + 1000;
  session.attempts.forEach(a => { a.status = 'answered'; a.grade = rate; a.gradeSource = 'self'; a.elapsed = 30; });
  return session;
}
const old = [1, 2, 3].map(id => completed(id, 'literature'));
const differentTopic = completed(4, 'cinema');
assert.equal(C.progress(old, differentTopic).comparison, null, 'Progress must not compare different selected topics');
assert.equal(C.progress(old, completed(4, 'literature')).comparison.count, 3);
const noTopic = [1, 2, 3].map(id => { const s = completed(id, 'all'); delete s.config.topic; return s; });
assert.equal(C.progress(noTopic, completed(4, 'all')).comparison.count, 3, 'Legacy unrestricted sessions remain comparable');
const snapshot = completed(9, 'literature');
assert.equal(C.validSession(snapshot), true);
assert.ok(snapshot.questions[0].topicLabels, 'Session carries labels for review and JSON export');
const changed = { ...data, training: { ...data.training, q1: { tags: [] } } };
const stats = S.summarizeTraining(changed, pool, C.summary(snapshot).rows);
assert.ok(stats.rows.find(r => r.id === 'literature').attempted >= 1, 'Saved session labels survive a changed source sidecar');
console.log('Training topics: strict intersections, unknown topic safety, snapshot persistence and scoped progress passed.');
