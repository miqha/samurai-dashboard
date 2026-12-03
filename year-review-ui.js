/* The 2026 review is independent of the dashboard's historical filters. */
(() => {
  'use strict';
  const YEAR = 2026;
  const MIN_GAMES = 10;
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const integer = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 0});
  const decimal = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 1});
  const plurals = new Intl.PluralRules('ru');
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const count = value => finite(value) ? integer.format(value) : '—';
  const number = value => finite(value) ? decimal.format(value) : '—';
  const percent = value => finite(value) ? number(value * 100) + '%' : '—';
  const signed = value => finite(value) ? (value > 0 ? '+' : '') + number(value) : '—';
  const points = value => finite(value) ? signed(value * 100) + ' п. п.' : '—';
  const date = value => /^\d{4}-\d{2}-\d{2}/.test(value ?? '') ? value.slice(0, 10).split('-').reverse().join('.') : '—';
  const gameCount = (value, forms = ['игра', 'игры', 'игр']) => `${count(value)} ${forms[{one: 0, few: 1}[plurals.select(value)] ?? 2]}`;
  const palette = ['#714be3', '#f09441', '#2a9087', '#d7577c', '#a57be5', '#4b70c3', '#e4bb5a', '#8a7b98'];
  const shortMonths = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
  const charts = [];
  let memo, chosenPlayer = '', chosenMonth = 0;

  function tournamentLink(game, text = 'Открыть турнир ↗') {
    return `<button type="button" class="year-story-link" data-tournament="${escape(game.id)}">${escape(text)}</button>`;
  }
  function metric(label, value, note = '') {
    return `<div class="year-kpi"><span>${escape(label)}</span><b>${escape(value)}</b>${note ? `<small>${escape(note)}</small>` : ''}</div>`;
  }
  function story(label, title, detail, action = '') {
    return `<article class="year-story"><span class="year-story-label">${escape(label)}</span><h4>${escape(title)}</h4><p>${escape(detail)}</p>${action}</article>`;
  }
  function bestStory(game) {
    if (!game) return story('Турнир года', 'Балл B недоступен', 'В этом срезе нет выступлений с турнирным баллом.');
    const place = finite(game.position) && finite(game.fieldSize) ? ` · место ${number(game.position)} из ${count(game.fieldSize)}` : '';
    return story('Турнир года', game.name, `${number(game.performance)} B · ${date(game.date)}${place}`, tournamentLink(game));
  }
  function panel(title, body, note = '', extra = '') {
    return `<article class="year-panel ${extra}"><h4>${escape(title)}</h4>${note ? `<p>${escape(note)}</p>` : ''}${body}</article>`;
  }
  function chartNode(id, label, extra = '') {
    return `<div id="${id}" class="year-chart ${extra}" role="img" aria-label="${escape(label)}"></div>`;
  }
  function empty(text) {
    return `<div class="year-blank">${escape(text)}</div>`;
  }
  function table(headers, rows, label) {
    if (!rows.length) return empty('В этом срезе нет данных.');
    return `<div class="table-wrap"><table aria-label="${escape(label)}"><thead><tr>${headers.map(header => `<th scope="col">${escape(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function selection(data) {
    const options = [...data.players].sort((a, b) => a.name.localeCompare(b.name, 'ru')).map(player =>
      `<option value="${escape(player.id)}">${escape(player.name)} · ${escape(gameCount(player.games))}</option>`).join('');
    return `<div class="year-picker"><label for="yearReviewPlayer">Чьи итоги показать<select id="yearReviewPlayer"><option value="">Вся команда</option>${options ? `<optgroup label="Игроки от 10 игр">${options}</optgroup>` : ''}</select></label><p class="year-picker-note">Личные итоги открыты для игроков с ${MIN_GAMES} и более играми за 2026 год.</p></div><div id="yearReviewContent"></div>`;
  }
  function listedTogether(rows) {
    const first = rows[0];
    if (!first) return [];
    return rows.filter(row => row.games === first.games);
  }
  function togetherStory(rows, player) {
    const top = listedTogether(rows);
    if (!top.length) return story(player ? 'Чаще всего вместе' : 'Связка года', 'Мало данных о составах', 'Совместные игры считаются по опубликованным спискам.');
    const name = top.map(row => row.name).join(' / ');
    const shared = gameCount(top[0].games, ['совместная игра', 'совместные игры', 'совместных игр']);
    const detail = top.length > 1 ? `${shared} у каждой связки.` : `${shared}${finite(top[0].avgPerformance) ? ` · средний балл команды ${number(top[0].avgPerformance)} B` : ''}.`;
    return story(player ? 'Чаще всего вместе' : 'Связка года', name, detail);
  }
  function teamTopics(data) {
    return data.team.topics.filter(row => row.questions >= data.thresholds.minTopicQuestions && row.games >= data.thresholds.minTopicGames && finite(row.delta))
      .sort((a, b) => b.delta - a.delta || b.questions - a.questions || a.label.localeCompare(b.label, 'ru'));
  }
  function playerTopics(player) {
    return player.topics.filter(row => row.eligible && finite(row.effect))
      .sort((a, b) => b.effect - a.effect || Math.min(b.with.questions, b.without.questions) - Math.min(a.with.questions, a.without.questions) || a.label.localeCompare(b.label, 'ru'));
  }
  function strongestPresentTopic(player, thresholds) {
    return player.topics.filter(row => row.with.questions >= thresholds.minTopicQuestions && row.with.games >= thresholds.minTopicGames && finite(row.with.delta))
      .sort((a, b) => b.with.delta - a.with.delta || b.with.questions - a.with.questions)[0];
  }
  function categoryStory(top, player, thresholds) {
    if (!top && player) {
      const observed = strongestPresentTopic(player, thresholds);
      if (observed) return story('Тема с лучшим результатом при вас', observed.label,
        `${points(observed.with.delta)} к полю на ${count(observed.with.questions)} вопросах. Для сравнения без вас данных пока мало.`);
    }
    if (!top) return story('Тема года', 'Сравнение пока недоступно', 'Для темы нужно достаточно вопросов из нескольких разных турниров.');
    if (!player) return story('Тема года', top.label, `${points(top.delta)} к полю на ${count(top.questions)} вопросах.`);
    const interval = top.uncertainty;
    const precision = interval.available
      ? `95% ДИ от ${points(interval.low)} до ${points(interval.high)}.${interval.includesZero ? ' Интервал включает ноль.' : ''}`
      : 'Точность этой разницы пока не удалось оценить.';
    return story('Наибольшая разница по темам', top.label,
      `${points(top.effect)} по разнице с полем · вопросов с вами и без вас: ${count(top.with.questions)} / ${count(top.without.questions)}. ${precision}`);
  }
  function topicTable(rows, player) {
    const sign = value => value > 0 ? 'year-positive' : value < 0 ? 'year-negative' : '';
    if (player) return table(['Тема', 'С игроком', 'Без игрока', 'Разница', '95% ДИ', 'Вопросы с / без', 'Турниры с / без'], rows.map(row => [
      escape(row.label), points(row.with.delta), points(row.without.delta), `<b class="${sign(row.effect)}">${points(row.effect)}</b>`,
      row.uncertainty ? `${points(row.uncertainty.low)} … ${points(row.uncertainty.high)}` : '—',
      `${count(row.with.questions)} / ${count(row.without.questions)}`, `${count(row.with.games)} / ${count(row.without.games)}`
    ]), 'Разница с полем в тематических категориях с игроком и без него');
    return table(['Тема', 'Команда', 'Поле', 'Разница', 'Вопросы', 'Турниры'], rows.map(row => [escape(row.label), percent(row.takeRate), percent(row.fieldTakeRate), `<b class="${sign(row.delta)}">${points(row.delta)}</b>`, count(row.questions), count(row.games)]), 'Темы команды и разница с полем');
  }
  function topicPanel(rows, data, player) {
    const t = data.thresholds;
    const note = player ? `Разница между «команда минус поле» с игроком и без него. В каждой группе от ${t.minTopicQuestions} вопросов из ${t.minTopicGames} турниров, от ${t.minFieldCount} соперников на вопрос.` : `Доля взятия команды минус доля остальных команд. От ${t.minTopicQuestions} вопросов, ${t.minTopicGames} турниров и ${t.minFieldCount} ответов соперников на вопрос.`;
    let content;
    if (rows.length) {
      content = `${chartNode('yearTopicsChart', 'Сравнение с полем по выбранным темам', 'year-chart-topics')}<details><summary>Все темы с достаточной выборкой · ${count(rows.length)}</summary>${topicTable(rows, player)}</details>`;
    } else if (player) {
      const best = strongestPresentTopic(player, t);
      const detail = best ? `По теме «${best.label}» есть ${count(best.with.questions)} вопросов с вами и ${count(best.without.questions)} без вас.` : '';
      content = empty(`Для сравнения не набралось достаточно вопросов. Игр с известным составом без вас: ${count(player.coverage.withoutKnownRosterGames)}. ${detail}`);
    } else {
      content = empty('Темы появятся, когда накопится достаточно сопоставимых вопросов.');
    }
    return panel(player ? 'Какие темы отличались с вами' : 'На каких темах команда отрывалась от поля', content, note, 'year-panel-wide');
  }
  function togetherTable(rows, player) {
    return table([player ? 'Партнёр' : 'Связка', 'Совместные игры', 'Средний B', 'Игр с B'], rows.map(row => [escape(row.name), count(row.games), number(row.avgPerformance), count(row.performanceGames)]), player ? 'Партнёры игрока' : 'Пары игроков');
  }
  function togetherPanel(rows, player) {
    if (!rows.length) return panel(player ? 'Партнёры' : 'Связки', empty('Совместные игры в этом срезе неизвестны.'));
    const main = togetherTable(rows.slice(0, 6), player);
    const other = rows.length > 6 ? `<details><summary>Все ${count(rows.length)} ${player ? 'партнёров' : 'связок'}</summary>${togetherTable(rows, player)}</details>` : '';
    return panel(player ? 'С кем вы играли' : 'Связки за столом', main + other, 'Средний B относится к результатам команды в совместных играх.');
  }
  function timePanels(months, split, label) {
    return `<div class="year-grid">${panel('Ритм года', chartNode('yearMonthsChart', 'Столбчатая диаграмма игр по месяцам'), 'Нажмите столбец, чтобы отфильтровать список турниров.')}${panel(label, split.some(row => row.games > 0) ? chartNode('yearDonutChart', `Кольцевая диаграмма. ${label}`) : empty('Данных для диаграммы пока нет.'), 'Нажмите легенду, чтобы скрыть категорию.')}</div>`;
  }
  function splitTable(rows, label, name) {
    return table([name, 'Игры', 'Средний B', 'Медиана B', '95% ДИ среднего'], rows.filter(row => row.games).map(row => [
      escape(row.name || row.label), count(row.games), number(row.avgPerformance), number(row.medianPerformance),
      finite(row.lower) && finite(row.upper) ? `${number(row.lower)} … ${number(row.upper)}` : '—'
    ]), label);
  }
  function seasons(quarters, sizes) {
    return `<div class="year-grid">${panel('Результаты по кварталам', splitTable(quarters, 'Результаты по кварталам', 'Квартал'), 'У всех игр с баллом B одинаковый вес.')}${panel('Результаты по размеру состава', splitTable(sizes, 'Размер заявки и результаты', 'Состав'), 'Размер взят из опубликованной заявки. Интервалы показывают разброс оценок среднего B.')}</div>`;
  }
  function archive(timeline, months) {
    const options = months.filter(row => row.games).map(row => `<option value="${row.month}">${escape(row.label)} · ${count(row.games)}</option>`).join('');
    return `<article id="yearArchive" class="year-panel year-panel-wide year-archive"><div class="year-archive-head"><div><h4>Турниры за год</h4><p class="year-detail-note" id="yearArchiveCount"></p></div><label for="yearReviewMonth">Месяц<select id="yearReviewMonth"><option value="0">Весь год</option>${options}</select></label></div><div id="yearArchiveRows">${timeline.length ? '' : empty('Турниров в этом срезе нет.')}</div></article>`;
  }
  function drawArchive(timeline, months, scroll = false) {
    const select = $('yearReviewMonth');
    if (!select) return;
    select.value = String(chosenMonth);
    const games = timeline.filter(game => !chosenMonth || Number(game.date.slice(5, 7)) === chosenMonth).slice().reverse();
    $('yearArchiveCount').textContent = `${chosenMonth ? months[chosenMonth - 1].label : '2026 год'} · ${gameCount(games.length)}`;
    $('yearArchiveRows').innerHTML = table(['Дата', 'Турнир', 'Баллы B', 'Взято', 'Место', 'Состав'], games.map(game => [
      date(game.date), `<span class="year-table-title">${tournamentLink(game, game.name)}</span>`, number(game.performance), count(game.score),
      finite(game.position) && finite(game.fieldSize) ? `${number(game.position)} / ${count(game.fieldSize)}` : '—', count(game.rosterSize)
    ]), 'Турниры выбранного месяца');
    if (scroll) $('yearArchive').scrollIntoView({block: 'start'});
  }
  function methodology(data, player) {
    const coverage = player ? player.coverage : data.team.coverage;
    const coverageText = `${count(coverage.matchedQuestions)} вопросов с подтверждённым текстом · ${count(coverage.comparableQuestions)} вошли в тематическое сравнение.`;
    return `<details class="year-panel year-method"><summary>Как посчитаны итоги</summary><p>Учтены опубликованные выступления, чьё окно началось в 2026 году по дате турнира в рейтинге. Перфоманс берётся из официального балла B, а составы — из опубликованных заявок. При равном B показан один из турниров с максимальным баллом.</p><p>${escape(coverageText)} Теги присваиваются автоматически и могут пересекаться. Размер состава включает всех указанных игроков.</p>${player ? '<p>Игры без известного состава исключены из группы «без игрока». Интервалы учитывают группировку вопросов по турнирам. Они рассчитаны для каждой темы отдельно. При просмотре десятков тем особенно большие разницы могут возникать случайно. На сравнение могут влиять другие игроки и подбор турниров.</p>' : ''}</details>`;
  }
  function displayTeam(data) {
    const team = data.team, summary = team.summary, topics = teamTopics(data);
    const snapshot = window.SAMURAI_DATA?.cutoff || window.SAMURAI_DATA?.fetchedAt;
    const headline = `<article class="year-review-hero"><div class="year-hero-copy"><p class="year-kicker">Самурайская самоизоляция · ${YEAR}</p><h3>${escape(gameCount(summary.games))} за год</h3><p>Календарь команды, лучшие турниры и личные итоги. Данные на ${escape(date(snapshot))}.</p></div></article>`;
    return headline + `<div class="year-figures">${metric('Медианный B', number(summary.medianPerformance), `${count(summary.performanceGames)} игр с баллом`)}${metric('Взято вопросов', count(summary.takes), `${percent(summary.takeRate)} из ${count(summary.knownAnswers)} известных ответов`)}${metric('Личные итоги', count(data.players.length), 'Игроки с 10 и более играми')}${metric('Вопросов с тегами', count(team.coverage.classifiedQuestions), 'Подтверждённые тексты из сыгранных пакетов')}</div>` +
      `<div class="year-highlights">${bestStory(team.best)}${togetherStory(team.pairs, false)}${categoryStory(topics[0], false)}</div>` +
      timePanels(team.months, team.rosterSizes, 'Игры по размеру состава') + seasons(team.quarters, team.rosterSizes) + topicPanel(topics, data, false) +
      `<div class="year-grid">${togetherPanel(team.pairs, false)}${panel('Как менялся балл B', chartNode('yearTrendChart', 'Турнирный балл B от игры к игре', 'year-chart-trend'), 'Нажмите точку, чтобы открыть соответствующий турнир.')}</div>`;
  }
  function roleNumber(role) {
    if (!finite(role.value)) return '';
    if (['avgPerformance', 'performanceSd', 'recentChange'].includes(role.metric)) return `${number(role.value)} B`;
    return number(role.value);
  }
  function displayPlayer(data, player) {
    const topics = playerTopics(player), role = player.role;
    const roleCard = `<article class="year-role" data-role="${escape(role.id)}"><div><p class="year-kicker">${escape(player.name)} · Роль сезона</p><h3>${escape(role.label)}</h3><p class="year-role-data">${escape(role.evidence)}</p></div>${roleNumber(role) ? `<div class="year-role-number" aria-hidden="true">${escape(roleNumber(role))}</div>` : ''}</article>`;
    const figures = `<div class="year-figures">${metric('Игры за команду', count(player.games), `${percent(player.games / data.team.summary.games)} выступлений команды`)}${metric('Средний балл B', number(player.avgPerformance), `${count(player.performanceGames)} игр с оценкой`)}${metric('Разных партнёров', count(player.diversity.teammates), `${count(player.diversity.lineups)} разных составов`)}${metric('Взято командой', count(player.summary.takes), `${percent(player.summary.takeRate)} известных ответов`)}</div>`;
    const observations = player.facts.filter(fact => !['best', 'teammates', 'lineups'].includes(fact.id));
    const change = player.splits.change;
    if (change.eligible) observations.push({label: 'Последние пять игр', text: `${number(change.recent.avgPerformance)} B в среднем против ${number(change.previous.avgPerformance)} B в предыдущих пяти. Разница ${signed(change.delta)} B.`});
    const distribution = player.distributions.performance;
    if (distribution.count >= 8) observations.push({label: 'Типичный диапазон', text: `Средние 50% результатов лежат в диапазоне ${number(distribution.q25)}–${number(distribution.q75)} B. Медиана ${number(distribution.median)} B.`});
    const facts = observations.length ? `<div class="year-facts">${observations.map(fact => `<article class="year-fact"><h4>${escape(fact.label)}</h4><p>${escape(fact.text)}</p></article>`).join('')}</div>` : '';
    const formatRows = player.splits.formats;
    const formatPanel = panel('В каких форматах вы играли', formatRows.length ? chartNode('yearFormatChart', 'Кольцевая диаграмма игр по формату') : empty('В опубликованных играх формат не указан.'), 'Доли рассчитаны по числу игр.');
    return roleCard + figures + `<div class="year-highlights">${bestStory(player.best)}${togetherStory(player.teammates, true)}${categoryStory(topics[0], player, data.thresholds)}</div>` +
      timePanels(player.months, player.splits.rosterSizes, 'Размеры составов') + facts + seasons(player.splits.quarters, player.splits.rosterSizes) + topicPanel(topics, data, player) +
      `<div class="year-grid">${togetherPanel(player.teammates, true)}${formatPanel}</div>` +
      panel('Ваш год в турнирных баллах', chartNode('yearTrendChart', 'Динамика официального балла B', 'year-chart-trend'), 'Показан балл всей команды в играх с вами. Нажмите точку для разбора турнира.', 'year-panel-wide');
  }

  const axisText = {color: '#514d68', fontSize: 11};
  const gridLines = {lineStyle: {color: '#ece6ef'}};
  const tooltip = {confine: true, textStyle: {fontSize: 12, color: '#231e3e'}, borderColor: '#ded6ee', backgroundColor: '#fffdf8'};
  function chart(id, option, onClick) {
    const node = $(id);
    if (!node) return;
    if (!window.echarts) { node.textContent = 'График недоступен в этом браузере.'; return; }
    const instance = window.echarts.init(node, null, {renderer: 'canvas'});
    charts.push(instance);
    instance.setOption({animation: false, color: palette, textStyle: axisText, aria: {enabled: true, label: {enabled: false}}, ...option});
    if (onClick) instance.on('click', onClick);
  }
  function monthlyChart(months, timeline) {
    chart('yearMonthsChart', {
      tooltip: {...tooltip, trigger: 'axis', formatter: ([point]) => {
        const row = months[point.dataIndex];
        return `<b>${escape(row.label)}</b><br>Игр ${count(row.games)} · средний B ${number(row.avgPerformance)}`;
      }},
      grid: {left: 31, right: 12, top: 16, bottom: 31},
      xAxis: {type: 'category', data: shortMonths, axisLabel: {interval: 0, ...axisText}},
      yAxis: {type: 'value', minInterval: 1, axisLabel: axisText, splitLine: gridLines},
      series: [{type: 'bar', data: months.map(row => row.games), barMaxWidth: 31, itemStyle: {borderRadius: [4, 4, 0, 0]}}]
    }, point => { if (months[point.dataIndex]?.games) { chosenMonth = point.dataIndex + 1; drawArchive(timeline, months, true); } });
  }
  function donut(id, rows) {
    const usable = rows.filter(row => row.games > 0);
    if (!usable.length) return;
    const total = usable.reduce((sum, row) => sum + row.games, 0);
    const counts = new Map(usable.map(row => [row.name, row.games]));
    chart(id, {
      title: {text: count(total), subtext: 'игр', left: 'center', top: '33%', textStyle: {color: '#252040', fontSize: 28}, subtextStyle: axisText},
      tooltip: {...tooltip, formatter: point => `<b>${escape(point.name)}</b><br>${count(point.value)} игр · ${number(point.percent)}%`},
      legend: {type: 'scroll', bottom: 0, textStyle: axisText, formatter: name => `${name} · ${count(counts.get(name))}`},
      series: [{type: 'pie', radius: ['43%', '70%'], center: ['50%', '45%'], data: usable.map(row => ({name: row.name, value: row.games})),
        label: {show: false}, itemStyle: {borderColor: '#fffdf6', borderWidth: 2}}]
    });
  }
  function trend(timeline) {
    chart('yearTrendChart', {
      tooltip: {...tooltip, trigger: 'axis', formatter: ([point]) => {
        const game = timeline[point.dataIndex];
        return `<b>${escape(game.name)}</b><br>${date(game.date)} · B ${number(game.performance)}`;
      }},
      grid: {left: 46, right: 18, top: 17, bottom: 38},
      xAxis: {type: 'category', data: timeline.map(game => date(game.date).slice(0, 5)), axisLabel: {...axisText, hideOverlap: true}},
      yAxis: {type: 'value', minInterval: 1, axisLabel: axisText, splitLine: gridLines},
      series: [{type: 'line', data: timeline.map(game => game.performance), showSymbol: true, symbolSize: 8, lineStyle: {width: 2}}]
    }, point => { if (timeline[point.dataIndex]) window.SAMURAI_APP?.openTournament(timeline[point.dataIndex].id); });
  }
  function topicsChart(rows, player) {
    if (!rows.length) return;
    // Show both ends of the ranking while keeping all rows in the table.
    const visible = rows.length <= 8 ? rows : [...rows.slice(0, 4), ...rows.slice(-4)];
    const series = player ? [{name: 'С игроком', get: row => row.with.delta}, {name: 'Без игрока', get: row => row.without.delta}]
      : [{name: 'Команда минус поле', get: row => row.delta}];
    chart('yearTopicsChart', {
      tooltip: {...tooltip, trigger: 'axis', formatter: values => {
        const row = visible[values[0].dataIndex];
        return player ? `<b>${escape(row.label)}</b><br>С игроком ${points(row.with.delta)} · ${count(row.with.questions)} вопр.<br>Без игрока ${points(row.without.delta)} · ${count(row.without.questions)} вопр.<br>Разница ${points(row.effect)}` : `<b>${escape(row.label)}</b><br>${points(row.delta)} · ${count(row.questions)} вопр. из ${count(row.games)} турниров`;
      }},
      legend: {show: Boolean(player), bottom: 0, textStyle: axisText},
      grid: {left: '4%', containLabel: true, right: '7%', top: 12, bottom: player ? 42 : 25},
      xAxis: {type: 'value', axisLabel: {...axisText, formatter: '{value} п. п.'}, splitLine: gridLines},
      yAxis: {type: 'category', inverse: true, axisLabel: {...axisText, width: 120, overflow: 'truncate'}, data: visible.map(row => row.label)},
      series: series.map(s => ({name: s.name, type: 'bar', barMaxWidth: 18, data: visible.map(row => Number((s.get(row) * 100).toFixed(2)))}))
    });
  }
  function clearCharts() {
    for (const instance of charts.splice(0)) instance.dispose();
  }
  function render() {
    const mount = $('yearReviewRoot');
    if (!mount) return;
    const core = window.SamuraiYearReview;
    const input = window.SAMURAI_DATA?.tournaments;
    const tags = window.SAMURAI_TOPICS;
    if (!core || !Array.isArray(input)) { mount.innerHTML = empty('Данные для годовых итогов недоступны.'); return; }
    if (memo?.input !== input || memo?.tags !== tags) memo = {input, tags, data: core.build(input, tags, {year: YEAR, minPlayerGames: MIN_GAMES})};
    const data = memo.data;
    if (!$('yearReviewPlayer') || mount.dataset.yearReviewPlayers !== data.players.map(p => p.id).join(',')) {
      mount.innerHTML = selection(data);
      mount.dataset.yearReviewPlayers = data.players.map(p => p.id).join(',');
    }
    const player = data.players.find(row => String(row.id) === chosenPlayer);
    chosenPlayer = player ? String(player.id) : '';
    const select = $('yearReviewPlayer');
    select.value = chosenPlayer;
    select.onchange = event => { chosenPlayer = event.target.value; chosenMonth = 0; render(); };
    const content = $('yearReviewContent');
    clearCharts();
    if (!data.team.summary.games) { content.innerHTML = empty(`За ${YEAR} год в снимке нет опубликованных игр.`); return; }
    const months = player ? player.months : data.team.months;
    const timeline = player ? player.timeline : data.team.timeline;
    const sizes = player ? player.splits.rosterSizes : data.team.rosterSizes;
    content.innerHTML = (player ? displayPlayer(data, player) : displayTeam(data)) + archive(timeline, months) + methodology(data, player);
    $('yearReviewMonth').onchange = event => { chosenMonth = Number(event.target.value); drawArchive(timeline, months); };
    drawArchive(timeline, months);
    monthlyChart(months, timeline);
    donut('yearDonutChart', sizes);
    if (player) donut('yearFormatChart', player.splits.formats);
    trend(timeline);
    topicsChart(player ? playerTopics(player) : teamTopics(data), player);
  }
  window.addEventListener('resize', () => { for (const instance of charts) instance.resize(); });
  window.SamuraiYearReviewView = {render, hide: clearCharts};
})();
