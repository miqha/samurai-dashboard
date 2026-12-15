'use strict';
const assert = require('node:assert/strict');
const {standings,duel} = require('../rivals.js');

const games = [], protocols = {tournaments:{}};
for (const [i,gap] of [-1,-2,-1,1,1,0,1].entries()) {
  const id = i+1, mask = '1100';
  const date = '2026-03-0'+id;
  games.push({id,date,dateEnd:date,score:2,totalQuestions:4,mask,fieldRates:[0,.5,.75,.9]});
  protocols.tournaments[id] = [
    {id:100321,score:2,mask},
    {id:7,name:i?'Новые ёжики':'Старое название',score:2-gap,mask:({'-1':'0111','-2':'1111','1':'0100','0':'1100'})[gap]},
    {id:8,name:'Сильные',score:4,mask:'1111'},
    {id:9,name:'Нет результата',score:null}
  ];
}
const selected = [...games].reverse();
selected.push(games[0],{id:99,included:false},{id:100,score:2});
const data = standings(selected,protocols);
assert.equal(data.covered,7);
assert.equal(data.teams.length,2);
assert.equal(data.derby.id,7);
assert.equal(data.derby.name,'Новые ёжики');
assert.match(data.derby.search,/старое название/);
assert.match(data.derby.search,/ежики/);
assert.deepEqual([data.derby.wins,data.derby.ties,data.derby.losses],[3,1,3]);
const detail = duel(data.derby);
assert.equal(detail.mostWins,2);
assert.equal(detail.mostLosses,3);
assert.equal(detail.wins,1,'A tie breaks a streak');
assert.equal(detail.narrow.gap,-1);
assert.equal(detail.narrow.costly.n,4);
assert.equal(detail.upset.match.t.id,4);
assert.equal(detail.upset.games,3);
assert.equal(detail.tagged,0);
assert.equal(detail.total,28);
assert.equal(standings(games.slice(0,2),protocols).derby,null);

// Overlapping windows must not count as known past losses.
games[0].dateEnd = '2026-03-09';
assert.notEqual(duel(data.derby).upset?.match.t.id,4);

const t = {id:1,mask:'101?110',canceledQuestions:[3],score:3,totalQuestions:7,date:'2026-03-01'};
const records = {tournaments:{1:[
  {id:100321,mask:t.mask,score:3},{id:1,name:'Команда',score:3,mask:'0111?10'}
]}};
const tags = {taxonomy:[{id:'a',label:'А'},{id:'b',label:'Б'}],played:{
  '1:1':{tags:['a','a','deleted','b']}, '1:2':{tags:['a']}, '1:3':{tags:['b']}, '1:4':{tags:['b']}
}};
const result = duel(standings([t],records).teams[0],tags);
assert.equal(result.total,6);
assert.equal(result.tagged,2);
assert.deepEqual(result.questions.map(q=>q.n),[1,2,6,7]);
assert.deepEqual(result.outcomes,{'00':1,'11':1,'01':1,'10':1});
assert.deepEqual(result.themes.map(g=>[g.id,g.n,g.ours,g.theirs,g.gap]),[['a',2,1,1,0],['b',1,1,0,1]]);
records.tournaments[1][1].mask = '';
const noMask = standings([t],records);
assert.equal(noMask.teams[0].ties,1,'Scores survive missing masks');
assert.equal(duel(noMask.teams[0],tags).questions.length,0);
records.tournaments[1][0].score++;
assert.equal(standings([t],records).covered,0,'Exclude inconsistent protocols');
console.log('Rivals: head-to-head scores, aliases, streaks, previous windows, coverage and tags OK');
