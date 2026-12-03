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
assert.equal(Y.build([null, { date: '2026-02-01' }], null).team.summary.games, 0);
assert.equal(Y.build([game(99, [p1], '11', .5, { resultsAvailable: undefined })], null).team.summary.games, 0);
assert.equal(Y.build([game(99, [p1], '11', .5, { score: null })], null).team.summary.games, 0);
assert.equal(Y.build([game(99, [p1], '11', .5, { date: '2026-02-31T12:00:00Z' })], null).team.summary.games, 0);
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

// Independent golden reconciliation starts at the cached official API rows,
// not dashboard.json aggregates or any SamuraiStats helper. It deliberately
// reconstructs publication, roster membership and each opponent answer ratio.
const rawRoot = path.join(__dirname, '../data/raw');
const readRaw = filename => JSON.parse(fs.readFileSync(path.join(rawRoot, filename), 'utf8')).data;
const officialNumber = value => typeof value === 'number' && Number.isFinite(value);
const average = values => values.length ? values.reduce((n, v) => n + v, 0) / values.length : null;
const middle = values => {
  const sorted = values.slice().sort((a, b) => a - b), n = sorted.length;
  return n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.ceil((n - 1) / 2)]) / 2 : null;
};
const sameIds = (actual, expected, message) => assert.deepEqual(actual.map(String).sort(), expected.map(String).sort(), message);
const maybeClose = (actual, expected) => expected === null ? assert.equal(actual, null) : close(actual, expected);
const allowedTags = new Set(topicSnapshot.taxonomy.map(tag => tag.id));
const golden = [];
for (const id of [...new Set(readRaw('tournaments.json').map(t => t.idtournament))]) {
  const metadata = readRaw(id + '-meta.json'), results = readRaw(id + '-results.json');
  const own = results.find(r => r.teamId === 100321), day = String(metadata.dateStart || '').slice(0, 10);
  if (!day.startsWith('2026-') || day > dashboard.cutoff || !own || own.resultsAvailable !== true || !officialNumber(own.score)) continue;
  const planned = Array.isArray(metadata.questionQty) ? metadata.questionQty : Object.keys(metadata.questionQty || {}).sort((a, b) => Number(a) - Number(b)).map(key => metadata.questionQty[key]);
  const total = planned.filter(officialNumber).reduce((a, b) => a + b, 0) || String(own.mask || '').length;
  const canceled = new Set((metadata.canceledQuestions || []).map(q => Number(typeof q === 'object' && q ? q.questionNumber ?? q.number : q)).filter(q => Number.isInteger(q) && q > 0));
  const published = results.filter(r => r.resultsAvailable === true && officialNumber(r.score));
  const other = published.filter(r => r.teamId !== 100321), members = own.players || [];
  const ids = [...new Set(members.filter(p => p && p.id != null).map(p => String(p.id)))];
  const known = members.length > 0 && members.every(p => p && p.id != null);
  const b = officialNumber(own.rating?.b) && own.rating.b >= 0 ? own.rating.b : null;
  const questions = [];
  let round = 1, end = planned[0] || total;
  const snapshot = dashboard.tournaments.find(t => t.id === id);
  assert.ok(snapshot && snapshot.included, 'Every raw published year game is in the snapshot');
  assert.equal(snapshot.date, metadata.dateStart); assert.equal(snapshot.totalQuestions, total);
  assert.equal(snapshot.mask, own.mask); assert.equal(snapshot.score, own.score);
  sameIds(snapshot.players.map(p => p.id), ids, 'Dashboard roster comes from our teamMembers, not team/field counts');
  assert.equal(snapshot.rating?.b ?? null, b);
  assert.equal(snapshot.fieldSize, published.length); assert.equal(snapshot.registeredTeams, results.length);
  for (let index = 0; index < total; index++) {
    while (index + 1 > end && round < planned.length) { end += planned[round]; round++; }
    const observed = other.map(r => typeof r.mask === 'string' ? r.mask[index] : null).filter(mark => mark === '0' || mark === '1');
    const successes = observed.filter(mark => mark === '1').length, field = observed.length ? successes / observed.length : null;
    assert.equal(snapshot.fieldCounts[index], observed.length); assert.equal(snapshot.fieldSuccesses[index], successes);
    if (canceled.has(index + 1) || field === null) assert.equal(snapshot.fieldRates[index], null);
    else close(snapshot.fieldRates[index], Math.round(field * 1e6) / 1e6, 1e-6);
    if (canceled.has(index + 1)) continue;
    const mark = String(own.mask || '')[index];
    if (mark !== '0' && mark !== '1') continue;
    const annotation = topicSnapshot.played[id + ':' + (index + 1)];
    const matched = annotation && annotation.status !== 'unavailable' && !annotation.cancelled && !annotation.canceled && (annotation.tournamentId == null || String(annotation.tournamentId) === String(id)) && (annotation.number == null || annotation.number === index + 1);
    const tags = matched ? [...new Set((annotation.tags || []).filter(tag => allowedTags.has(tag)))] : [];
    questions.push({ id, number: index + 1, result: Number(mark), field, count: observed.length, tags, matched: !!matched, ids, knownRoster: known, round });
  }
  golden.push({ id, name: metadata.name, date: metadata.dateStart, score: own.score, b, ids, size: known ? ids.length : null,
    type: metadata.type?.id, total, month: Number(day.slice(5, 7)), quarter: Math.ceil(Number(day.slice(5, 7)) / 3), questions });
}
golden.sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
sameIds(real.team.timeline.map(t => t.id), golden.map(t => t.id), 'Year scope equals published official API results');
function reconcileGroup(group, games, label) {
  const values = games.map(g => g.b).filter(officialNumber), qs = games.flatMap(g => g.questions);
  assert.equal(group.games, games.length, label + ': game count');
  assert.equal(group.performanceGames, values.length, label + ': B count');
  maybeClose(group.avgPerformance, average(values)); maybeClose(group.medianPerformance, middle(values));
  assert.equal(group.knownAnswers, qs.length, label + ': known 0/1 denominator');
  assert.equal(group.takes, qs.reduce((sum, q) => sum + q.result, 0), label + ': takes');
  maybeClose(group.takeRate, qs.length ? qs.reduce((sum, q) => sum + q.result, 0) / qs.length : null);
  if (group.tournamentIds) sameIds(group.tournamentIds, games.map(g => g.id), label + ': source IDs');
}
function reconcileQuestions(actual, qs, label) {
  const takes = qs.reduce((sum, q) => sum + q.result, 0), expected = qs.reduce((sum, q) => sum + q.field, 0);
  assert.equal(actual.questions, qs.length, label + ': question count');
  assert.equal(actual.takes, takes); assert.equal(actual.games, new Set(qs.map(q => q.id)).size);
  maybeClose(actual.takeRate, qs.length ? takes / qs.length : null);
  maybeClose(actual.fieldTakeRate, qs.length ? expected / qs.length : null);
  maybeClose(actual.delta, qs.length ? (takes - expected) / qs.length : null);
  sameIds(actual.tournamentIds, [...new Set(qs.map(q => q.id))], label + ': question source IDs');
}
function reconcileBands(bands, qs) {
  assert.equal(bands.length, 5);
  const reliable = qs.filter(q => q.count >= 30 && q.field !== null);
  const edges = [.2, .4, .6, .8, 1];
  bands.forEach((band, i) => reconcileQuestions(band, reliable.filter(q => q.field <= edges[i] && (i === 0 || q.field > edges[i - 1])), 'difficulty band ' + i));
  assert.equal(bands.reduce((sum, band) => sum + band.questions, 0), reliable.length);
}
reconcileGroup(real.team.summary, golden, 'team');
assert.equal(real.team.summary.officialScore, golden.reduce((sum, g) => sum + g.score, 0));
close(real.team.best.performance, Math.max(...golden.map(g => g.b).filter(officialNumber)));
real.team.months.forEach(m => reconcileGroup(m, golden.filter(g => g.month === m.month), 'team month ' + m.month));
real.team.quarters.forEach(q => reconcileGroup(q, golden.filter(g => g.quarter === q.quarter), 'team quarter ' + q.quarter));
real.team.rosterSizes.forEach(r => reconcileGroup(r, golden.filter(g => g.size === r.size), 'team roster size ' + r.size));
reconcileBands(real.team.difficultyBands, golden.flatMap(g => g.questions));
const goldPlayerIds = [...new Set(golden.flatMap(g => g.ids))];
sameIds(real.allPlayers.map(p => p.id), goldPlayerIds);
sameIds(real.players.map(p => p.id), goldPlayerIds.filter(id => golden.filter(g => g.ids.includes(id)).length >= 10));
const eligibleWithoutTopics = Y.build(dashboard.tournaments, null).players;
for (const player of real.allPlayers) {
  const games = golden.filter(g => g.ids.includes(player.id)), qs = games.flatMap(g => g.questions);
  reconcileGroup(player.summary, games, 'player ' + player.id);
  sameIds(player.timeline.map(t => t.id), games.map(g => g.id));
  for (const t of player.timeline) {
    const raw = games.find(g => g.id === t.id); assert.equal(t.rosterSize, raw.size); assert.equal(t.performance, raw.b);
  }
  player.months.forEach(m => reconcileGroup(m, games.filter(g => g.month === m.month), 'player month'));
  player.splits.quarters.forEach(q => reconcileGroup(q, games.filter(g => g.quarter === q.quarter), 'player quarter'));
  player.splits.rosterSizes.forEach(r => reconcileGroup(r, games.filter(g => g.size === r.size), 'player roster size'));
  assert.equal(player.splits.rosterSizes.reduce((sum, r) => sum + r.games, 0), games.length);
  const mates = [...new Set(games.flatMap(g => g.ids).filter(id => id !== player.id))];
  sameIds(player.teammates.map(p => p.id), mates);
  player.teammates.forEach(mate => reconcileGroup(mate, games.filter(g => g.ids.includes(mate.id)), 'teammate ' + mate.id));
  assert.equal(player.diversity.teammates, mates.length);
  assert.equal(player.diversity.lineups, new Set(games.filter(g => g.size !== null).map(g => g.ids.slice().sort().join('|'))).size);
  reconcileBands(player.difficultyBands, qs);
  const reliable = qs.filter(q => q.count >= 30 && q.field !== null);
  reconcileQuestions(player.rarity.rareTakes, reliable.filter(q => q.result === 1 && q.field <= .2), 'rare takes');
  reconcileQuestions(player.rarity.popularMisses, reliable.filter(q => q.result === 0 && q.field >= .6), 'popular misses');
  const allQuestions = golden.flatMap(g => g.questions);
  for (const theme of player.topics) {
    const selected = allQuestions.filter(q => q.tags.includes(theme.id) && q.field !== null && q.count >= 30);
    const present = selected.filter(q => q.ids.includes(player.id)), absent = selected.filter(q => q.knownRoster && !q.ids.includes(player.id));
    reconcileQuestions(theme.with, present, 'topic with ' + theme.id);
    reconcileQuestions(theme.without, absent, 'topic without ' + theme.id);
    maybeClose(theme.effect, present.length && absent.length ? average(present.map(q => q.result - q.field)) - average(absent.map(q => q.result - q.field)) : null);
    assert.equal(theme.eligible, present.length >= 10 && absent.length >= 10 && new Set(present.map(q => q.id)).size >= 3 && new Set(absent.map(q => q.id)).size >= 3);
    if (theme.uncertainty.available) {
      const deleteOneVariance = rows => {
        const ids = [...new Set(rows.map(q => q.id))], leaveOut = ids.map(id => average(rows.filter(q => q.id !== id).map(q => q.result - q.field)));
        return (ids.length - 1) / ids.length * leaveOut.reduce((sum, value) => sum + (value - average(leaveOut)) ** 2, 0);
      };
      close(theme.uncertainty.standardError, Math.sqrt(deleteOneVariance(present) + deleteOneVariance(absent)));
      assert.equal(theme.uncertainty.includesZero, theme.uncertainty.low <= 0 && theme.uncertainty.high >= 0);
    }
  }
  if (player.eligible) {
    assert.equal(player.role.id, eligibleWithoutTopics.find(p => p.id === player.id).role.id, 'Roles do not depend on uncertain themes');
    if (player.role.id === 'small-roster') assert.equal(player.role.value, games.filter(g => g.size === 2 || g.size === 3).length);
    if (player.role.id === 'ronin') assert.equal(player.role.value, games.filter(g => g.size === 1).length);
  }
}
for (const pair of real.team.pairs) {
  const ids = pair.players.map(p => p.id), games = golden.filter(g => ids.every(id => g.ids.includes(id)));
  reconcileGroup(pair, games, 'pair ' + pair.id);
}
const marchenko = real.players.find(p => p.id === '328264');
const rawMarchenko = golden.filter(g => g.ids.includes('328264'));
assert.equal(marchenko.splits.rosterSizes.find(r => r.size === 2)?.games || 0, rawMarchenko.filter(g => g.size === 2).length);
sameIds(marchenko.splits.rosterSizes.find(r => r.size === 3)?.tournamentIds || [], rawMarchenko.filter(g => g.size === 3).map(g => g.id));
// Exact threshold boundaries belong to only one difficulty band; below-30
// fields cannot enter this distribution or any source drilldown.
const boundaries = game(70, [p1], '1010101', .5, { fieldRates: [0, .2, .4, .6, .8, 1, .2], fieldCounts: [30, 30, 30, 30, 30, 30, 29] });
const boundaryReview = Y.build([boundaries], topicsFor([boundaries]));
assert.deepEqual(boundaryReview.team.difficultyBands.map(b => b.questions), [2, 1, 1, 1, 1]);
assert.ok(boundaryReview.team.difficultyBands.every(b => b.tournamentIds.length === 1 && b.tournamentIds[0] === 70));
const paddedRounds = [1, 2, 3].map(id => game(id, [p1], '10101010', .5, { questionQty: [4, 4, 0] }));
const paddedBalance = Y.build(paddedRounds, null).allPlayers[0].splits.rounds;
assert.equal(paddedBalance.eligible, true, 'An empty padding entry is not an extra final tour');
assert.equal(paddedBalance.opening.questions, 12);
assert.equal(paddedBalance.final.questions, 12);
sameIds(paddedBalance.opening.tournamentIds, paddedBalance.final.tournamentIds);
function finiteTree(value) {
  if (typeof value === 'number') assert.ok(Number.isFinite(value));
  else if (value && typeof value === 'object') Object.values(value).forEach(finiteTree);
}
finiteTree(real); finiteTree(empty);
console.log(`year review: focused and independent raw API reconciliation passed; ${real.team.summary.games} games, ${real.players.length} eligible players, ${real.team.coverage.comparableQuestions} comparable classified questions; Marchenko roster sizes ${marchenko.splits.rosterSizes.map(r => r.size + ':' + r.games).join(', ')}`);
