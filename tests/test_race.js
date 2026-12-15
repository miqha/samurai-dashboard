'use strict';
const assert = require('node:assert/strict');
const {price, replay} = require('../race.js');

const game = {
  score:2, fieldSize:5, questionQty:[2,3], canceledQuestions:[2],
  scoreDistribution:[{score:3,count:2},{score:2,count:2},{score:1,count:1}]
};
const teams = [
  {id:100321, mask:'0X110', score:2},
  {id:2, mask:'1X011', score:3},
  {id:3, mask:'1X001', score:2},
  {id:4, mask:'0X111', score:3},
  {id:5, mask:'0X001', score:1}
];
const race = replay(game,teams);
assert.equal(race.error,undefined);
assert.deepEqual(race.steps.map(x=>[x.score,x.first,x.last]),
  [[0,1,5],[0,3,5],[0,3,5],[1,1,4],[2,1,3],[2,3,4]]);
assert.equal(race.rise.delta,2);
assert.equal(race.fall.delta,1.5);
assert.deepEqual(race.moves,[{q:3,passed:1,caught:2},{q:4,passed:1,caught:0}]);
assert.equal(race.path(2).at(-1).first,1);
assert.deepEqual(price(game).options,[
  {score:2, first:3, last:4},
  {score:3, first:1, last:3},
  {score:4, first:1, last:1}
], 'No impossible +3 when only two valid questions were missed');
assert.deepEqual(price(game).goals.map(g=>g.extra),[0,1,1]);
assert.equal(price({...game,fieldSize:6}),null);
assert.ok(replay(game,teams.slice(1)).error);
assert.ok(replay(game,[...teams.slice(1),teams[1]]).error);

// Unknown positions may be derived only if every possible mask gives the
// same sequence. In particular a missing answer does not imply a miss.
function withMask(mask) {
  return replay(game,[{...teams[0],mask},...teams.slice(1)]);
}
assert.deepEqual(withMask('0X??0').steps,race.steps);
assert.deepEqual(withMask('?X11?').steps,race.steps);
assert.ok(withMask('?X?10').error);
assert.ok(withMask('0X000').error);
assert.ok(withMask('').error);
assert.ok(withMask('0X11').error);
console.log('Race: ties, thresholds, changes of place, canceled and ambiguous answers OK');
