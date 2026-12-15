'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const S = require('../squad-core.js');
const C = require('../training-core.js');

// Use the browser snapshot when built; a fresh checkout has no generated data.
const snapshot = path.join(__dirname, '..', 'training-data.js');
function loadBank() {
  if (fs.existsSync(snapshot)) {
    const live = { window: {} };
    vm.runInNewContext(fs.readFileSync(snapshot, 'utf8'), live);
    return C.questions(live.window.SAMURAI_TRAINING_DATA);
  }
  return C.questions(Array.from({ length: 37 }, (_, i) => ({
    id: 'gq-pack-23-question-' + (i + 1), package: { id: 23 },
    text: 'Текст вопроса ' + i, answer: 'Верный ответ ' + i
  })));
}
const bank = loadBank().filter(q => /^gq-pack-\d+-question-\d+$/.test(q.id) && q.answer.trim().length > 4);
assert.ok(bank.length >= 37);
const deck = [bank[11], bank[0], bank[36]];
const code = S.codeFor(deck, 'abc123');
const index = new Map(bank.map(q => [q.id, q]));
const invite = S.resolve('https://miqha.github.io/samurai-dashboard/#squad/' + code, index);
assert.equal(invite.code, code);
assert.deepEqual(invite.deck, deck);
assert.match(code, /^[a-z0-9.-]+$/);
const session = C.orderedSession(invite.deck, {count: deck.length}, 1000, () => .5);
assert.ok(C.validSession(session));
assert.deepEqual(session.questions.map(q => q.id), deck.map(q => q.id));
assert.equal(session.status, 'reading');
assert.equal(session.clock, null);
const updated = new Map([...deck].reverse().map(q => [q.id, {...q, topicTags: ['updated']}]));
assert.deepEqual(S.resolve(code, updated).deck.map(q => q.id), deck.map(q => q.id));
const first = deck[0];
for (const change of [{answer: first.answer + '!'}, {text: first.text + '!'}, {media: [{url: 'changed.png'}]}]) {
  updated.set(first.id, {...first, ...change});
  assert.throws(() => S.resolve(code, updated), /изменились/);
}
updated.delete(first.id);
assert.throws(() => S.resolve(code, updated), /недоступна/);
const parts = code.split('.');
assert.throws(() => S.resolve([...parts.slice(0, 3), ...parts.slice(3).reverse()].join('.'), index));
assert.throws(() => S.resolve(code + '.' + parts.at(-1), index));
assert.throws(() => S.resolve('sx2' + code.slice(3), index));
assert.throws(() => S.resolve('sx1.abc123', index));
assert.throws(() => S.codeFor([...deck, first], 'abc123'));
assert.throws(() => S.codeFor(bank.slice(0, 37), 'abc123'));
assert.equal(S.resolve(S.codeFor(bank.slice(0, 36), 'abc123'), index).deck.length, 36);

// Exchange only judged results. A skipped question must not count as a
// confidence prediction even if the player selected a level before skipping.
const read = record => S.validate(JSON.parse(JSON.stringify(record)), code, deck.length);
assert.throws(() => read(S.pack(code, 'Пётр', session.attempts)));
const result = S.pack(code, '  Пётр  Иванов ', [
  {answer: 'Первая версия', grade: 1, confidence: 80, elapsed: 33},
  {answer: 'Вторая версия', grade: 0, confidence: 25},
  {answer: '', grade: 0, confidence: 100}
]);
assert.equal(result.name, 'Пётр Иванов');
assert.equal(result.answers[2].confidence, null);
assert.deepEqual(read({...result, questions: deck, answers: result.answers.map(a => ({...a, extra: true}))}), result);
for (const patch of [
  {format: 'other'}, {code: S.codeFor(deck, 'another')}, {name: ' '}, {name: 'а'.repeat(65)},
  {name: 'а\nб'}, {answers: result.answers.slice(1)}, {answers: null}
]) assert.throws(() => read({...result, ...patch}));
for (const patch of [
  {grade: null}, {grade: '1'}, {grade: 2}, {confidence: 75}, {answer: ' '},
  {answer: '', grade: 0, confidence: 25}, {answer: 'я'.repeat(2001)}
]) assert.throws(() => read({...result, answers: [{...result.answers[0], ...patch}, ...result.answers.slice(1)]}));
const seats = [read(result)];
assert.throws(() => S.addPlayer(seats, read({...result, name: 'ПЕТР  иванов'})));
const full = ['Б', 'В', 'Г', 'Д', 'Е'].reduce((all, name) => S.addPlayer(all, read({...result, name})), seats);
assert.equal(seats.length, 1);
assert.equal(full.length, 6);
assert.throws(() => S.addPlayer(full, read({...result, name: 'Ж'})));

// All pairs cover five questions. Б + В gain two over their stronger member,
// while the pairs with А gain one. Question 6 is missed in both topics.
const questions = [['art', 'art'], ['art', 'math'], [], ['math'], [], ['art', 'math'], []]
  .map(topicTags => ({topicTags, topicLabels: {art: 'Искусство', math: 'Математика'}}));
const player = (name, grades, levels = []) => S.pack(code, name, grades.map((grade, i) => ({
  answer: grade || levels[i] ? 'Версия' : '', grade, confidence: levels[i]
})));
const players = [
  player('А', [1, 1, 1, 0, 0, 0, 1], [80, 80, 100, 80]),
  player('Б', [0, 1, 1, 1, 0, 0, 0]),
  player('В', [0, 0, 1, 0, 1, 0, 1])
];
const summary = S.summarize(questions, players);
assert.deepEqual(summary.hits, [[0], [0, 1], [0, 1, 2], [1], [2], [], [0, 2]]);
assert.deepEqual(summary.missed, [5]);
assert.deepEqual(summary.distribution, [1, 3, 2, 1]);
assert.equal(summary.potential, 6);
assert.deepEqual(summary.people.map(p => [p.correct, p.unique]), [[4, 1], [3, 1], [3, 1]]);
assert.deepEqual(summary.people[0].confidence.filter(c => c.n), [
  {level: 80, n: 3, correct: 2}, {level: 100, n: 1, correct: 1}
]);
assert.deepEqual(summary.pairs[0], {a: 1, b: 2, onlyA: 2, onlyB: 2, both: 1, total: 5, gain: 2});
assert.equal(summary.pairs.length, 3);
assert.deepEqual(summary.pairs.find(p => p.a === 0 && p.b === 1),
  {a: 0, b: 1, onlyA: 2, onlyB: 1, both: 2, total: 5, gain: 1});
assert.deepEqual(summary.topics, [
  {id: 'art', label: 'Искусство', total: 3, missed: 1, byPlayer: [2, 1, 0]},
  {id: 'math', label: 'Математика', total: 3, missed: 1, byPlayer: [1, 2, 0]}
]);
const solo = S.summarize(questions, players.slice(0, 1));
assert.equal(solo.people[0].unique, 0);
assert.deepEqual(solo.pairs, []);
console.log('Squad: invitations, results and team statistics OK; bank:', bank.length);
