'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('../analytics.js');
const Y = require('../year-review-core.js');
const close = (actual, expected, tolerance = 1e-10) => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
const p1 = { id: 1, name: 'Игрок А' }, p2 = { id: 2, name: 'Игрок Б' };
function game(id, players, mask, rate = .5, extra = {}) {
  return { id, name: 'Турнир ' + id, date: `2026-${String(1 + Math.floor(id / 10)).padStart(2, '0')}-03T12:00:00Z`, included: true, resultsAvailable: true,
    players, mask, questionQty: [mask.length], totalQuestions: mask.length, canceledQuestions: [],
    fieldRates: Array(mask.length).fill(rate), fieldCounts: Array(mask.length).fill(30),
    score: [...mask].filter(v => v === '1').length, position: 2, fieldSize: 31,
    rating: { b: id * 100, inRating: true }, type: 8, typeName: 'Асинхрон', ...extra };
}
function topicsFor(games) {
  return { taxonomy: [{ id: 'history', label: 'История', parent: null }, { id: 'empty', label: 'Пустая тема' }],
    played: Object.fromEntries(games.flatMap(t => Array.from({ length: t.totalQuestions }, (_, i) => [`${t.id}:${i + 1}`, { tags: ['history', 'history', 'unknown-tag'], status: 'tagged', tournamentId: t.id, number: i + 1 }]))) };
}
const fixture = [
  game(1, [p1], '10', .2, { rating: { b: 0, inRating: false } }),
  game(2, [p1], '1100', .4, { rating: { b: 100 } }),
  game(3, [p1, p2], '11110000', .6, { rating: { b: 900 } }),
  game(4, [p2], '1100'), game(5, [p2], '1100'), game(6, [p2], '1100')
];
const topics = topicsFor(fixture), before = JSON.stringify(fixture), sourceBefore = JSON.stringify(topics);
let review = Y.build(fixture, topics), profile = review.allPlayers.find(p => p.id === '1');
const comparison = profile.topics.find(t => t.id === 'history');

// The estimand is the difference of question-weighted residual means; it is
// neither a difference of raw answer rates nor a mean of tournament means.
close(comparison.with.takeRate, .5);
close(comparison.with.fieldTakeRate, 6.8 / 14);
close(comparison.with.delta, .5 - 6.8 / 14);
close(comparison.without.delta, 0);
close(comparison.effect, .5 - 6.8 / 14);
assert.equal(comparison.with.questions, 14);
assert.equal(comparison.with.games, 3);
assert.equal(comparison.without.questions, 12);
assert.equal(comparison.eligible, true);
assert.equal(comparison.uncertainty.method, 'tournament-cluster-jackknife');
assert.equal(comparison.uncertainty.df, 2);
assert.ok(comparison.uncertainty.low < comparison.effect && comparison.uncertainty.high > comparison.effect);
assert.equal(comparison.signal, 'uncertain');
assert.equal(profile.coverage.classifiedQuestions, 14); // Duplicate tags count once.
assert.equal(profile.topics.length, 2); // Unknown taxonomy IDs are not new categories.
assert.equal(profile.topics[1].effect, null);
assert.equal(profile.topics[1].eligible, false);
assert.equal(profile.topics[1].uncertainty.low, null);
assert.equal(JSON.stringify(fixture), before);
assert.equal(JSON.stringify(topics), sourceBefore);

// The official B accessor remains the only performance definition. Zero B and
// inRating=false are valid; raw team scores never substitute for missing B.
close(profile.avgPerformance, 1000 / 3);
assert.equal(profile.best.id, 3);
assert.equal(profile.best.performance, 900);
assert.equal(profile.summary.performanceGames, 3);
assert.equal(profile.distributions.performance.bins.reduce((n, b) => n + b.count, 0), 3);
assert.equal(review.players.length, 0); // Default eligibility is ten published games.
assert.equal(Y.build(fixture, topics, { minPlayerGames: 2 }).thresholds.minPlayerGames, 10);
assert.equal(profile.months.length, 12);
assert.equal(profile.months.reduce((n, m) => n + m.games, 0), profile.games);
assert.equal(profile.months[11].games, 0);
assert.equal(profile.months[11].avgPerformance, null);

// Empty/partial/untrusted rosters cannot establish absence. Known presence in
// a partial roster is still valid, but unresolved IDs never establish presence.
const unknownGames = [game(7, [], '1111'), game(8, null, '1111'), game(9, [p2, { name: 'Неизвестный' }], '1111'), game(10, [p2], '1111', .5, { rosterComplete: false }),
  game(11, [{ id: 1, name: 'Неоднозначный', tentative: true }, p2], '1111')];
const combined = [...fixture, ...unknownGames];
review = Y.build(combined, topicsFor(combined));
profile = review.allPlayers.find(p => p.id === '1');
const withUnknown = profile.topics.find(t => t.id === 'history');
assert.equal(withUnknown.with.questions, 14);
assert.equal(withUnknown.without.questions, 12);
assert.equal(withUnknown.excludedUnknownRosterQuestions, 20);
assert.equal(profile.coverage.unknownRosterGames, 5);
assert.equal(profile.coverage.withoutKnownRosterGames, 3);
assert.equal(review.allPlayers.find(p => p.id === '2').games, 7);

// Unknown and cancelled team marks are excluded. Fewer than 30 opponent marks,
// invalid successes and explicitly unavailable/mismatched mappings are excluded.
const messy = game(12, [p1], '1X?01111', .5, { canceledQuestions: [4], fieldCounts: [29, 30, 30, 30, 30, 30, 30, 30],
  fieldSuccesses: [15, 15, 15, 15, 31, 15, 15, 15] });
const messyTopics = topicsFor([messy]);
messyTopics.played['12:6'].status = 'unavailable';
messyTopics.played['12:7'].number = 99;
messyTopics.played['12:8'].tags = [];
const messyReview = Y.build([messy], messyTopics);
assert.equal(messyReview.team.summary.knownAnswers, 5);
assert.equal(messyReview.team.coverage.totalQuestions, 7);
assert.equal(messyReview.team.coverage.classifiedQuestions, 2);
assert.equal(messyReview.team.topics[0].questions, 0);
assert.equal(Y.build([messy], messyTopics, { minFieldCount: 2 }).thresholds.minFieldCount, 30);

// Exact source successes/counts take priority over rounded rates. An invalid
// exact value cannot be repaired with the rounded alternative.
const exact = game(13, [p1], '1111', .2, { fieldCounts: [30, 30, 30, 30], fieldSuccesses: [10, 10, 10, 10] });
close(Y.build([exact], topicsFor([exact])).team.topics[0].fieldTakeRate, 1 / 3);

// Enough questions in only two games is insufficient even when n is large.
const tooFew = [game(14, [p1], '1'.repeat(20)), game(15, [p1], '0'.repeat(20)), ...fixture.slice(3)];
const insufficient = Y.build(tooFew, topicsFor(tooFew)).allPlayers.find(p => p.id === '1').topics[0];
assert.equal(insufficient.eligible, false);
assert.equal(insufficient.uncertainty.available, false);
assert.ok(insufficient.reason.includes('3'));

// A constant observed residual must not create a spurious zero-width certainty.
const constant = [1, 2, 3].map(id => game(id, [p1], '1111')).concat([4, 5, 6].map(id => game(id, [p2], '0000')));
const degenerate = Y.build(constant, topicsFor(constant)).allPlayers.find(p => p.id === '1').topics[0];
assert.equal(degenerate.eligible, true);
close(degenerate.effect, 1);
assert.equal(degenerate.uncertainty.low, null);
assert.equal(degenerate.uncertainty.reason, 'no_observed_cluster_variation');
assert.equal(degenerate.signal, 'uncertain');

// Annual boundaries, publication flags, duplicate IDs, missing B and ten-game
// eligibility are independent of topic coverage and of the number of questions.
const extra = Array.from({ length: 7 }, (_, i) => game(20 + i, [p1, p2], '10', .5, { rating: i === 0 ? null : { b: 1000 + i } }));
const eligibleFixture = [...fixture, ...extra, game(40, [p1], '11', .5, { date: '2025-12-31T12:00:00Z' }), game(41, [p1], '11', .5, { included: false }), game(42, [p1], '11', .5, { resultsAvailable: false }), extra[0]];
review = Y.build(eligibleFixture, topics);
profile = review.players.find(p => p.id === '1');
assert.ok(profile);
assert.equal(profile.games, 10);
assert.equal(profile.performanceGames, 9);
assert.equal(profile.best.performance, 1006);
assert.equal(profile.splits.change.eligible, false); // Nine B values cannot form two windows.
assert.equal(profile.splits.rosterSizes.reduce((n, r) => n + r.games, 0), profile.games);
assert.equal(profile.teammates[0].games, 8);
assert.equal(profile.diversity.teammates, 1);
assert.equal(profile.diversity.lineups, 2);
assert.ok(profile.role.evidence && profile.facts.length >= 5);
assert.equal(review.team.summary.games, 13);
assert.deepEqual(profile.timeline.map(t => t.performance).filter(v => typeof v === 'number').sort((a, b) => a - b), [0, 100, 900, 1001, 1002, 1003, 1004, 1005, 1006]);

// Samurai descriptions require their stated roster evidence. Neither an empty
// roster nor known presence in an incomplete roster turns someone into a ronin.
const solo = Array.from({ length: 10 }, (_, i) => game(i + 1, [p1], '10101010'));
assert.equal(Y.build(solo, null).players[0].role.id, 'ronin');
const incomplete = solo.map(t => ({ ...t, players: [p1, {}] }));
assert.notEqual(Y.build(incomplete, null).players[0].role.id, 'ronin');
assert.notEqual(Y.build(incomplete, null).players[0].role.id, 'small-roster');
const small = solo.map(t => ({ ...t, players: [p1, p2] }));
const smallAward = Y.build(small, null).players.find(p => p.role.id === 'small-roster');
assert.ok(smallAward);
assert.equal(smallAward.role.value, 10);
const oneSmall = small.map((t, i) => i ? ({ ...t, players: [p1, p2, { id: 3, name: 'В' }, { id: 4, name: 'Г' }] }) : t);
assert.equal(Y.build(oneSmall, null).players.some(p => p.role.id === 'small-roster'), false);
const progression = Y.build(solo, null).players[0].splits.change;
assert.equal(progression.eligible, true);
assert.equal(progression.previousIds.some(id => progression.recentIds.includes(id)), false);
assert.equal(progression.previous.performanceGames, 5);
assert.equal(progression.recent.performanceGames, 5);

// Sparse input stays renderable; browser export uses the same pure computation.
const empty = Y.build([], null);
assert.equal(empty.team.summary.games, 0);
assert.equal(empty.team.best, null);
assert.equal(empty.team.months.length, 12);
assert.equal(empty.players.length, 0);
assert.equal(Y.build([null, { date: '2026-02-01' }], null).team.summary.games, 1);
const browser = { SamuraiStats: A }; browser.window = browser;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../year-review-core.js'), 'utf8'), browser);
assert.equal(browser.SamuraiYearReview.build(fixture, topics).team.summary.games, fixture.length);

// Snapshot sanity protects scope/rollups and exact WITH–WITHOUT definitions.
const dashboard = require('../data/dashboard.json'), topicSnapshot = require('../data/topic-tags.json');
const real = Y.build(dashboard.tournaments, topicSnapshot), canonical = A.filter(dashboard.tournaments, { year: '2026' });
assert.equal(real.team.summary.games, canonical.length);
close(real.team.summary.avgPerformance, A.summarize(canonical).avgPerformance);
assert.equal(real.team.best.performance, Math.max(...canonical.map(A.performance).filter(v => typeof v === 'number')));
assert.equal(real.team.months.reduce((n, m) => n + m.games, 0), canonical.length);
assert.ok(real.players.every(p => p.games >= 10));
assert.equal(new Set(real.players.map(p => p.role.id)).size, real.players.length);
for (const p of real.players) for (const t of p.topics) {
  if (t.eligible) assert.ok(t.with.questions >= 10 && t.without.questions >= 10 && t.with.games >= 3 && t.without.games >= 3);
  if (t.effect !== null) close(t.effect, t.with.delta - t.without.delta);
  if (t.signal === 'positive') assert.ok(t.eligible && t.effect >= .05 && t.uncertainty.low > 0);
  if (t.signal === 'negative') assert.ok(t.eligible && t.effect <= -.05 && t.uncertainty.high < 0);
}
for (const p of real.players) {
  if (p.role.id === 'ronin') assert.ok(p.timeline.some(t => t.rosterSize === 1));
  if (p.role.id === 'small-roster') assert.ok(p.timeline.filter(t => t.rosterSize === 2 || t.rosterSize === 3).length >= 2);
  const run = p.splits.relativeRuns.best;
  if (run) { assert.equal(run.ids.length, 5); assert.ok(run.games >= 3 && run.questions >= 30); close(run.delta, run.takeRate - run.fieldTakeRate); }
  if (p.splits.rounds.eligible) assert.equal(p.splits.rounds.opening.games, p.splits.rounds.final.games);
  if (p.splits.quarterChange.eligible) assert.ok(p.splits.quarterChange.previous.performanceGames >= 3 && p.splits.quarterChange.recent.performanceGames >= 3);
}
function finiteTree(value) {
  if (typeof value === 'number') assert.ok(Number.isFinite(value));
  else if (value && typeof value === 'object') Object.values(value).forEach(finiteTree);
}
finiteTree(real); finiteTree(empty);
console.log(`year review: all checks passed; snapshot ${real.team.summary.games} games, ${real.players.length} eligible players, ${real.team.coverage.comparableQuestions} comparable classified questions`);
