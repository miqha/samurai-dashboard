'use strict';
const assert = require('node:assert/strict');
const Stats = require('../topic-stats.js');
const data = { taxonomy: [
  { id: 'literature', label: 'Литература', trainingCount: 200, trainingShare: .2 },
  { id: 'cinema', label: 'Кино', trainingCount: 100, trainingShare: .1 },
  { id: 'math', label: 'Математика', trainingCount: 40, trainingShare: .04 }
], played: {
  '1:1': { tags: ['literature', 'cinema', 'cinema', 'discarded'], status: 'tagged' },
  '1:2': { tags: ['literature'], status: 'tagged' },
  '1:3': { tags: ['cinema'], status: 'tagged' },
  '1:4': { tags: ['cinema'], status: 'tagged' },
  '1:5': { tags: ['math'], status: 'tagged' },
  '1:6': { tags: [], status: 'unclassified' },
  '1:7': { tags: [], status: 'unavailable' }
}, training: {
  a: { tags: ['literature', 'cinema'], status: 'tagged' },
  b: { tags: ['literature'], status: 'tagged' },
  c: { tags: ['math'], status: 'tagged' },
  d: { tags: [], status: 'unclassified' }
} };
const game = { id: 1, name: 'Турнир', included: true, mask: '101?001', totalQuestions: 7, canceledQuestions: [3],
  fieldCounts: [10, 10, 10, 10, 0, 100, 1], fieldSuccesses: [2, 8, 6, 5, 0, 0, 1] };
const before = JSON.stringify({ data, game });
const s = Stats.summarizePlayed(data, [game, game, { ...game, id: 2, included: false }]);
assert.equal(s.coverage.games, 1, 'Duplicate selected tournaments do not duplicate questions');
assert.equal(s.coverage.totalQuestions, 6, 'Canceled question excluded');
assert.equal(s.coverage.knownQuestions, 5, 'Unknown team answer excluded');
assert.equal(s.coverage.taggedQuestions, 3);
assert.equal(s.coverage.unclassifiedQuestions, 1);
assert.equal(s.coverage.unavailableQuestions, 1);
assert.equal(s.coverage.missingOpponentData, 1);
assert.equal(s.coverage.comparableQuestions, 2, 'Known team answers with no field are excluded from both rates');
const literature = s.rows.find(row => row.id === 'literature');
assert.equal(literature.questions, 2); assert.equal(literature.takes, 1);
assert.equal(literature.teamRate, .5); assert.equal(literature.fieldRate, .5);
assert.equal(literature.difference, 0); assert.equal(literature.games, 1);
assert.equal(s.rows.find(row => row.id === 'cinema').questions, 1, 'Overlapping topics retained once each');
assert.equal(s.rows.find(row => row.id === 'math').teamRate, null, 'Empty group has no fabricated zero rate');
assert.equal(s.questions[0].tags.length, 2, 'Unknown and duplicate tag IDs excluded');
assert.equal(JSON.stringify({ data, game }), before, 'Saved snapshots remain immutable');
assert.equal(Stats.summarizePlayed(data, [{ ...game, id: 999 }]).coverage.unavailableQuestions, 5, 'Missing text stays unavailable, not unclassified or neutral');
assert.equal(Stats.summarizePlayed(data, [{ ...game, included: false }]).coverage.games, 0);
const weight = Stats.summarizePlayed(data, [{ ...game, mask: '10', totalQuestions: 2, canceledQuestions: [], fieldCounts: [1, 1000], fieldSuccesses: [1, 0] }]).rows[0];
assert.equal(weight.fieldRate, .5, 'Field gives every question equal weight, not every opponent response');
const invalid = Stats.summarizePlayed(data, [{ ...game, mask: '10', totalQuestions: 2, canceledQuestions: [], fieldCounts: [10, 10], fieldSuccesses: [20, NaN], fieldRates: [.1, .2] }]);
assert.equal(invalid.coverage.comparableQuestions, 0, 'Invalid authoritative field counts cannot fall back to apparently valid rounded rates');
const fallback = Stats.summarizePlayed(data, [{ ...game, mask: '10', totalQuestions: 2, canceledQuestions: [], fieldCounts: [10, 10], fieldSuccesses: undefined, fieldRates: [.1, .3] }]);
assert.equal(fallback.rows[0].fieldRate, .2, 'Valid rate-only archives remain usable');

const bank = [{ id: 'a' }, { id: 'b' }, { id: 'c', topicTags: [] }, { id: 'd' }, { id: 'a' }];
const sessions = [{ id: 'S1', questions: [{ id: 'a', topicTags: ['math'] }, { id: 'b' }, { id: 'd' }], attempts: [
  { status: 'answered', grade: 1, elapsed: 42 }, { status: 'answered', grade: null, elapsed: 60 }, { status: 'unplayed', grade: null, elapsed: null }
] }, { id: 'S1', questions: [{ id: 'a' }], attempts: [{ status: 'answered', grade: 0 }] },
{ id: 'S2', questions: [{ id: 'a', topicTags: ['math'] }, { id: 'd' }], attempts: [{ status: 'empty', grade: 0, elapsed: 70 }, { status: 'answered', grade: 1, elapsed: 30 }] }];
const practice = Stats.summarizeTraining(data, bank, sessions);
assert.equal(practice.coverage.poolQuestions, 4);
assert.equal(practice.coverage.taggedQuestions, 2, 'Explicit empty snapshot tags stay empty');
assert.equal(practice.coverage.attempted, 4, 'Duplicate sessions excluded; unplayed questions excluded');
assert.equal(practice.coverage.judged, 3); assert.equal(practice.coverage.pending, 1);
assert.equal(practice.coverage.unclassifiedAttempts, 1);
const math = practice.rows.find(row => row.id === 'math');
assert.equal(math.attempted, 2, 'Session snapshot labels win over current live labels');
assert.equal(math.poolCount, 0); assert.equal(math.bankCount, 40);
assert.equal(math.judged, 2); assert.equal(math.correct, 1); assert.equal(math.rate, .5);
assert.equal(math.uniqueQuestions, 1, 'Repeated practice attempts and distinct questions are separate metrics');
assert.equal(math.sessions, 2); assert.equal(math.meanElapsed, 56);
assert.ok(math.interval[0] < .5 && math.interval[1] > .5);
const pending = practice.rows.find(row => row.id === 'literature');
assert.equal(pending.attempted, 1); assert.equal(pending.judged, 0); assert.equal(pending.rate, null); assert.equal(pending.interval, null);
const flat = Stats.summarizeTraining(data, { questions: bank }, [{ id: 'a', grade: 1, status: 'answered' }, { id: 'a', grade: 0, status: 'answered' }]);
assert.equal(flat.rows[0].judged, 2, 'Flat scored rows can represent repeated attempts at the same question');
assert.equal(flat.rows[0].rate, .5);
const corrected = Stats.summarizeTraining(data, [
  { id: 1, topicTags: ['literature'] }, { id: '1', topicTags: ['cinema', 'math', 'math', 'unknown'] },
  { id: 2, topicTags: ['cinema'] }, { id: '2', topicTags: [] }, null
]);
assert.equal(corrected.coverage.poolQuestions, 2);
assert.equal(corrected.coverage.taggedQuestions, 1);
assert.deepEqual(corrected.rows.map(r => r.poolCount), [0, 1, 1], 'The latest duplicate replaces all prior tags and counts once per known topic');
assert.equal(Stats.wilson(0, 0), null); assert.equal(Stats.wilson(2, 1), null);
assert.ok(Stats.wilson(0, 10)[0] >= 0 && Stats.wilson(10, 10)[1] <= 1);
assert.deepEqual(Stats.summarizeTraining(null, [], []).rows, []);
console.log('Topic statistics tests passed');
