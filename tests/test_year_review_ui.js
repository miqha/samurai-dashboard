'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const review = require('../year-review-core.js');
const history = require('../data/dashboard.json');
const topics = require('../data/topic-tags.json');
const repo = path.resolve(__dirname, '..');
const elements = new Map(), charts = new Map();
const element = id => {
  if (!elements.has(id)) {
    const properties = new Map();
    const style = {getPropertyValue: name => properties.get(name), setProperty: (name, value) => properties.set(name, value)};
    elements.set(id, {id, dataset: {}, style, innerHTML: '', textContent: '', value: '', focus() {}, scrollIntoView() {}});
  }
  return elements.get(id);
};
const window = {SamuraiYearReview: review, SAMURAI_DATA: history, SAMURAI_TOPICS: topics, addEventListener() {}, echarts: {
  init(node) {
    const chart = {dispose() { charts.delete(node.id); }, resize() {}, setOption(option) { this.option = option; }, on(name, callback) { this[name] = callback; }};
    charts.set(node.id, chart);
    return chart;
  }
}};
const context = vm.createContext({window, document: {getElementById: element}});
for (const name of ['year-review-role-art.js', 'year-review-graphics.js', 'year-review-ui.js']) vm.runInContext(fs.readFileSync(path.join(repo, name), 'utf8'), context, {filename: name});
window.SamuraiYearReviewView.render();

const data = review.build(history.tournaments, topics);
const player = data.players.find(person => person.name.includes('Марченко'));
assert.ok(player, 'The regression profile is present in the public snapshot');
const choose = id => element('yearReviewPlayer').onchange({target: {value: id}});
const archiveIds = () => [...element('yearArchiveRows').innerHTML.matchAll(/data-tournament="([^"]+)"/g)].map(match => String(match[1])).sort();
const ids = games => games.map(game => String(game.id)).sort();
const evenRoster = player.timeline.filter(game => game.rosterSize === 3);
choose(player.id);
assert.deepEqual(archiveIds(), ids(player.timeline));
assert.ok(evenRoster.length > 0);
const roleArt = element('yearReviewRoot').style.getPropertyValue('--year-role-atlas');
assert.ok(roleArt.startsWith('url("data:image/jpeg;base64,'));
const role = element('yearReviewContent').innerHTML.match(/<article class="year-role"[^>]*>.*?<\/article>/s)[0];
assert.match(role, /class="year-role-art"/);
assert.doesNotMatch(role, /year-graphic|Это опубликованный список участников/);
const roleSlice = role.match(/class="year-role-link" data-year-slice="(\d+)"/);
assert.ok(roleSlice);
element('yearReviewContent').onclick({target: {closest() { return {dataset: {yearSlice: roleSlice[1]}}; }}});
assert.deepEqual(archiveIds(), player.role.tournamentIds.map(String).sort());
element('yearClearSlice').onclick();
const label = `3 игрока, ${evenRoster.length === 2 ? '2 игры' : new Intl.NumberFormat('ru-RU').format(evenRoster.length) + ' игр'}. Показать турниры`;
const button = [...element('yearReviewContent').innerHTML.matchAll(/class="year-chart-key" data-year-slice="(\d+)" aria-label="([^"]+)"/g)].find(match => match[2].startsWith('3 игрока,'));
assert.ok(button);
if (evenRoster.length === 2) assert.equal(button[2], label);
element('yearReviewContent').onclick({target: {closest() { return {dataset: {yearSlice: button[1]}}; }}});
assert.deepEqual(archiveIds(), ids(evenRoster));
assert.match(element('yearArchiveCount').textContent, /3 игрока/);
assert.ok(evenRoster.every(game => game.players.every(person => element('yearArchiveRows').innerHTML.includes(person.name))));
const donut = charts.get('yearDonutChart');
const sector = donut.option.series[0].data.findIndex(row => row.name === '3 игрока');
assert.equal(donut.option.series[0].data[sector].value, evenRoster.length);
assert.match(donut.option.tooltip.formatter({name: '3 игрока', value: evenRoster.length, percent: 100}), new RegExp(`${evenRoster.length} из ${player.games}`));
element('yearClearSlice').onclick();
assert.deepEqual(archiveIds(), ids(player.timeline));
donut.click({dataIndex: sector});
assert.deepEqual(archiveIds(), ids(evenRoster));

const month = Number(evenRoster[0].date.slice(5, 7));
element('yearReviewMonth').onchange({target: {value: month}});
assert.deepEqual(archiveIds(), ids(evenRoster.filter(game => Number(game.date.slice(5, 7)) === month)));
const topicsChart = charts.get('yearTopicsChart');
assert.ok(topicsChart);
const topicName = topicsChart.option.yAxis.data[0];
const topic = player.topics.find(row => row.label === topicName);
topicsChart.click({seriesIndex: 1, dataIndex: 0});
assert.deepEqual(archiveIds(), topic.without.tournamentIds.map(String).sort());
assert.match(element('yearArchiveCount').textContent, /без игрока/);
assert.ok(element('yearReviewContent').innerHTML.includes('year-graphic--comparison'));
assert.ok(charts.has('yearDifficultyChart') && charts.has('yearPerformanceChart') && charts.has('yearPartnersChart'));
choose('');
assert.deepEqual(archiveIds(), ids(data.team.timeline), 'Switching profiles clears all drilldowns');
console.log('year review UI: roster counts, exact archive drilldowns, fixed tooltip denominator, month filtering, and infographic charts verified');
