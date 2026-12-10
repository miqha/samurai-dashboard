'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Stats = require('../topic-stats.js');
const UI = require('../topic-ui.js');
const data = { threshold: { denominator: 1000, minCount: 10, share: .01 }, candidates: Array(100).fill({}), taxonomy: [
  { id: 'cinema', label: 'Кино <script>', trainingCount: 200, trainingShare: .2 },
  { id: 'math', label: 'Математика', trainingCount: 40, trainingShare: .04 }
], played: { '1:1': { tags: ['cinema'], status: 'tagged', sourceUrl: 'javascript:alert(1)', evidence: [
  { tagId: 'cinema', field: 'answer', basis: 'answer_subject', excerpt: '<img onerror="bad">' },
  { tagId: 'cinema', field: 'text', basis: 'question_clue', excerpt: 'кадр из фильма' },
  { tagId: 'cinema', field: 'comment', basis: 'answer_explanation', excerpt: 'в финале фильма' }
] },
  '1:2': { tags: ['math'], status: 'tagged', sourceUrl: 'https://gotquestions.online/question/123?secret=x' },
  '1:3': { tags: [], status: 'unclassified', reason: 'insufficient_evidence' },
  '1:4': { tags: [], status: 'unclassified', reason: 'below_catalog_threshold' },
  '1:5': { tags: [], status: 'unavailable', reason: 'no_exact_text_mapping' },
  '1:6': { tags: [], status: 'unavailable', reason: 'exact_source_text_unavailable' } } };
const games = [{ id: 1, name: '<iframe>', mask: '101010', totalQuestions: 6, fieldCounts: [100, 30, 30, 30, 30, 30], fieldSuccesses: [50, 24, 15, 15, 15, 15], included: true }];
const stats = Stats.summarizePlayed(data, games);
const view = { minQuestions: 0, sort: 'count', search: '', detailId: 'cinema', showAll: false, trainMessage: '' };
const markup = UI.markup(stats, data, view);
assert.doesNotMatch(markup, /NaN|Infinity|undefined|<script>|<iframe>|<img|javascript:/);
assert.match(markup, /&lt;script&gt;/); assert.match(markup, /&lt;iframe&gt;/); assert.match(markup, /&lt;img/);
assert.match(markup, /1% · от 10 из 1.?000 вопросов/);
assert.match(markup, /Сначала правила назначают теги\. Затем считаем частоты по этим тегам/);
assert.match(markup, /Сопоставленный текст есть, тега нет — 2/);
assert.match(markup, /Вводные, источники и случайные упоминания сами по себе тегов не дают/);
assert.match(markup, /Ответ · предмет ответа/);
assert.match(markup, /Вопрос · ключевая подсказка/);
assert.match(markup, /Комментарий · объяснение ответа/);
assert.match(UI.playedTopicDescription(data.played['1:3']), /уверенно определить/);
assert.match(UI.playedTopicDescription(data.played['1:4'], undefined, data.threshold), /порог тренировочной базы \(1% · от 10/);
assert.match(UI.playedTopicDescription(data.played['1:4']), /порог тренировочной базы$/);
assert.match(UI.markup(stats, { ...data, threshold: { denominator: 1000, minCount: 20, share: .02 } }, view), /2% · от 20 из 1.?000 вопросов/);
assert.match(UI.playedTopicDescription(data.played['1:5']), /точное совпадение/);
assert.match(UI.playedTopicDescription(data.played['1:6']), /сопоставленного вопроса недоступен/);
assert.equal(UI.playedTopicDescription(data.played['1:1'], new Map([['cinema', 'Кино']])), 'Кино');
assert.match(markup, /Категории пересекаются/); assert.match(markup, /а не отдельный перфоманс B/);
assert.match(markup, /data-sort-value=/); assert.match(markup, /data-topic-train="cinema"/);
assert.doesNotMatch(UI.sourceTable(stats.questions, 'math'), /secret=x|javascript:/);
assert.match(UI.sourceTable(stats.questions, 'math'), /https:\/\/gotquestions.online\/question\/123/);
assert.equal(UI.visibleRows(stats, { ...view, minQuestions: 10 }).length, 0);
assert.equal(UI.visibleRows(stats, { ...view, search: 'КИНО' })[0].id, 'cinema');
assert.equal(UI.visibleRows(stats, { ...view, sort: 'worse' })[0].id, 'math');
const chart = UI.chartOptions(stats, view, { base: () => ({ tooltip: {} }) });
assert.equal(chart.options.xAxis.min, 0); assert.equal(chart.options.xAxis.max, 100);
assert.deepEqual(chart.options.series[2].data[0], [100, 0]);
assert.match(chart.options.tooltip.formatter({ dataIndex: 0 }), /1\/1/);
assert.doesNotMatch(chart.options.tooltip.formatter({ dataIndex: 0 }), /<script>/);
const line = chart.options.series[0].renderItem({}, { value: index => [50, 2, 75][index], coord: value => value.map(n => n * 2) });
assert.deepEqual(line.shape, { x1: 100, y1: 4, x2: 150, y2: 4 });
assert.doesNotMatch(UI.markup(Stats.summarizePlayed(data, []), data, view), /NaN|Infinity|undefined/);

class Mount {
  set innerHTML(html) {
    this.html = html; this.nodes = [];
    for (const match of html.matchAll(/<(?:button|select|input|div|p|article)\b([^>]*)>/g)) {
      const attrs = Object.fromEntries([...match[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(attr => [attr[1], attr[2] || '']));
      const node = { attrs, dataset: {}, textContent: '', disabled: Object.hasOwn(attrs, 'disabled'), scrollIntoView() {} };
      for (const [key, value] of Object.entries(attrs)) if (key.startsWith('data-')) node.dataset[key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
      this.nodes.push(node);
    }
  }
  querySelector(selector) { return this.nodes.find(node => node.attrs.id === selector.slice(1)) || null; }
  querySelectorAll(selector) { if (selector === 'table') return []; const attr = selector.slice(1, -1); return this.nodes.filter(node => Object.hasOwn(node.attrs, attr)); }
}
const mount = new Mount(), charts = [], train = [], navigation = [];
const runtime = { SamuraiTopicStats: Stats, SAMURAI_APP: { go: route => navigation.push(route) }, document: { querySelector: selector => selector === '#questionTopics' ? mount : mount.querySelector(selector) }, URL };
runtime.window = runtime; vm.createContext(runtime);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../topic-ui.js'), 'utf8'), runtime, { filename: 'topic-ui.js' });
runtime.SamuraiTopicView.state.minQuestions = 0;
let trainResult = { accepted: false, reason: 'active_session' };
const context = { data, selected: games, chart: (...args) => charts.push(args), onTrain: id => { train.push(id); return trainResult; } };
runtime.SamuraiTopicView.render(context);
assert.equal(charts[0][0], 'questionTopicsChart');
mount.querySelectorAll('[data-topic-id]')[0].onclick();
assert.match(mount.html, /data-topic-train="cinema"/);
mount.querySelector('#topicTrain').onclick(); assert.deepEqual(train, ['cinema']);
assert.match(mount.querySelector('#topicTrainMessage').textContent, /завершите текущую тренировку/);
assert.deepEqual(navigation, [], 'Rejected result objects cannot trigger navigation');
trainResult = { accepted: false, reason: 'unavailable_topic' };
mount.querySelector('#topicTrain').onclick();
assert.match(mount.querySelector('#topicTrainMessage').textContent, /тема сейчас недоступна/);
assert.deepEqual(navigation, []);
trainResult = { accepted: true };
mount.querySelector('#topicTrain').onclick();
assert.deepEqual(navigation, ['training'], 'Accepted object opens the prepared training tab');
const explicitNavigation = [];
runtime.SamuraiTopicView.render({ ...context, onNavigate: route => explicitNavigation.push(route) });
mount.querySelector('#topicTrain').onclick();
assert.deepEqual(explicitNavigation, ['training']);
assert.deepEqual(navigation, ['training'], 'Injected navigation takes precedence over global app');
mount.querySelector('#topicsMinQuestions').onchange({ target: { value: '30' } });
assert.match(mount.html, /Под этот фильтр тегов не нашлось/);
assert.match(mount.querySelector('#questionTopicsChart').innerHTML, /Недостаточно/);
mount.querySelector('#topicsMinQuestions').onchange({ target: { value: '0' } });
charts[charts.length - 1][2]({ dataIndex: 1 });
assert.match(mount.html, /data-topic-train="math"/);
mount.querySelector('#topicsSearch').onchange({ target: { value: 'Кино' } });
assert.equal(runtime.SamuraiTopicView.state.search, 'Кино');
assert.ok(mount.querySelectorAll('[data-topic-id]').length === 1);
console.log('Topic UI tests passed');
