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
  const rosterLabel = size => size === null ? 'Состав неизвестен' : gameCount(size, ['игрок', 'игрока', 'игроков']);
  const palette = ['#714be3', '#f09441', '#2a9087', '#d7577c', '#a57be5', '#4b70c3', '#e4bb5a', '#8a7b98'];
  const shortMonths = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
  const charts = [];
  const slices = new Map();
  const G = window.SamuraiYearGraphics;
  let memo, chosenPlayer = '', chosenMonth = 0, activeSlice = null;

  function sliceButton(text, label, ids, className = 'year-story-link', body = '') {
    if (!ids?.length) return '';
    const key = String(slices.size);
    slices.set(key, {label, ids});
    return `<button type="button" class="${className}" data-year-slice="${key}" aria-label="${escape(text)}">${body || escape(text)}</button>`;
  }
  const gameIds = games => games.map(game => game.id);
  const isPartner = (game, id) => game.players.some(player => String(player.id) === String(id));
  function sharedGames(row, timeline, player) {
    const partners = player ? [row.id] : row.players.map(person => person.id);
    return timeline.filter(game => partners.every(id => isPartner(game, id)));
  }

  function tournamentLink(game, text = 'Открыть турнир ↗') {
    return `<button type="button" class="year-story-link" data-tournament="${escape(game.id)}">${escape(text)}</button>`;
  }
  function metric(label, value, note, graphic) {
    return `<div class="year-kpi"><span>${escape(label)}</span><b>${escape(value)}</b>${graphic || G.icons('chart')}${note ? `<small>${escape(note)}</small>` : ''}</div>`;
  }
  function story(label, title, detail, graphic, action = '') {
    return `<article class="year-story"><span class="year-story-label">${escape(label)}</span><h4>${escape(title)}</h4>${graphic}<p>${escape(detail)}</p>${action}</article>`;
  }
  function bestStory(game, profile) {
    if (!game) return story('Турнир года', 'Балл B недоступен', 'В этом срезе нет выступлений с турнирным баллом.', G.icons('trophy'));
    const place = finite(game.position) && finite(game.fieldSize) ? ` · место ${number(game.position)} из ${count(game.fieldSize)}` : '';
    return story('Турнир года', game.name, `${number(game.performance)} B · ${date(game.date)}${place}`,
      G.comparison([profile.summary.medianPerformance, game.performance], {names: ['Медиана', 'Лучший'], unit: ' B', color: 'gold'}), tournamentLink(game));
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
    return `<div class="table-wrap"><table aria-label="${escape(label)}"><thead><tr>${headers.map(header => `<th scope="col">${escape(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => typeof cell === 'object' ? `<td data-sort-value="${escape(cell.sort)}">${cell.html}</td>` : `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  const sortCell = (html, sort) => ({html, sort: sort ?? '—'});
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
  function togetherStory(rows, profile, player) {
    const top = listedTogether(rows);
    if (!top.length) return story(player ? 'Чаще всего вместе' : 'Связка года', 'Мало данных о составах', 'Совместные игры считаются по опубликованным спискам.', G.icons('team'));
    const name = top.map(row => row.name).join(' / ');
    const shared = gameCount(top[0].games, ['совместная игра', 'совместные игры', 'совместных игр']);
    const detail = top.length > 1 ? `${shared} у каждой связки.` : `${shared}${finite(top[0].avgPerformance) ? ` · средний балл команды ${number(top[0].avgPerformance)} B` : ''}.`;
    const actions = top.map(row => sliceButton(top.length > 1 ? row.name + ' ↗' : 'Совместные игры ↗', row.name, gameIds(sharedGames(row, profile.timeline, player)))).join('');
    return story(player ? 'Чаще всего вместе' : 'Связка года', name, detail,
      G.meter(top[0].games, profile.summary.games, {label: 'Доля совместных игр', color: 'rose'}), actions);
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
        `${points(observed.with.delta)} к полю на ${count(observed.with.questions)} вопросах. Для сравнения без вас данных пока мало.`,
        G.diverge(observed.with.takeRate, observed.with.fieldTakeRate, {names: ['Команда', 'Поле']}),
        sliceButton('Турниры с вами ↗', `${observed.label} · с игроком`, observed.with.tournamentIds));
    }
    if (!top) return story('Тема года', 'Сравнение пока недоступно', 'Для темы нужно достаточно вопросов из нескольких разных турниров.', G.icons('chart'));
    if (!player) return story('Тема года', top.label, `${points(top.delta)} к полю на ${count(top.questions)} вопросах.`,
      G.diverge(top.takeRate, top.fieldTakeRate, {names: ['Команда', 'Поле']}), sliceButton('Турниры по теме ↗', top.label, top.tournamentIds));
    const interval = top.uncertainty;
    const precision = interval.available
      ? `95% ДИ от ${points(interval.low)} до ${points(interval.high)}.${interval.includesZero ? ' Интервал включает ноль.' : ''}`
      : 'Точность этой разницы пока не удалось оценить.';
    return story('Наибольшая разница по темам', top.label,
      `${points(top.effect)} по разнице с полем · вопросов с вами и без вас: ${count(top.with.questions)} / ${count(top.without.questions)}. ${precision}`,
      G.comparison([top.with.delta * 100, top.without.delta * 100], {names: ['С вами', 'Без вас'], unit: ' п. п.'}),
      sliceButton('С вами ↗', `${top.label} · с игроком`, top.with.tournamentIds) + sliceButton('Без вас ↗', `${top.label} · без игрока`, top.without.tournamentIds));
  }
  function topicTable(rows, player) {
    const sign = value => value > 0 ? 'year-positive' : value < 0 ? 'year-negative' : '';
    if (player) return table(['Тема', 'С игроком', 'Без игрока', 'Разница', '95% ДИ', 'Вопросы с / без', 'Турниры с / без'], rows.map(row => [
      escape(row.label), ...['with', 'without'].map((group, i) => {
        const label = i === 0 ? 'с игроком' : 'без игрока';
        const current = row[group];
        return sortCell(sliceButton(`${row.label}, ${label}: ${points(current.delta)}. Показать турниры`, `${row.label} · ${label}`, current.tournamentIds, 'year-story-link', `${points(current.delta)} ↗`) || points(current.delta), current.delta);
      }), sortCell(`<b class="${sign(row.effect)}">${points(row.effect)}</b>`, row.effect),
      row.uncertainty.available ? sortCell(`${points(row.uncertainty.low)} … ${points(row.uncertainty.high)}`, row.uncertainty.low) : '—',
      `${count(row.with.questions)} / ${count(row.without.questions)}`, `${count(row.with.games)} / ${count(row.without.games)}`
    ]), 'Разница с полем в тематических категориях с игроком и без него');
    return table(['Тема', 'Команда', 'Поле', 'Разница', 'Вопросы', 'Турниры'], rows.map(row => [
      sortCell(sliceButton(`Турниры по теме «${row.label}»`, row.label, row.tournamentIds, 'year-story-link', `${escape(row.label)} ↗`) || escape(row.label), row.label),
      percent(row.takeRate), percent(row.fieldTakeRate), sortCell(`<b class="${sign(row.delta)}">${points(row.delta)}</b>`, row.delta), count(row.questions), count(row.games)
    ]), 'Темы команды и разница с полем');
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
    return panel(player ? 'Какие темы отличались с вами' : 'На каких темах команда отрывалась от поля', content, rows.length ? `${note} Нажмите столбец, чтобы открыть его турниры.` : note, 'year-panel-wide');
  }
  function togetherTable(rows, timeline, player) {
    return table([player ? 'Партнёр' : 'Связка', 'Совместные игры', 'Средний B', 'Игр с B'], rows.map(row => [
      sortCell(sliceButton(`${row.name}. Показать совместные игры`, row.name, gameIds(sharedGames(row, timeline, player)), 'year-story-link', `${escape(row.name)} ↗`), row.name),
      count(row.games), number(row.avgPerformance), count(row.performanceGames)
    ]), player ? 'Партнёры игрока' : 'Пары игроков');
  }
  function togetherPanel(rows, timeline, player) {
    if (!rows.length) return panel(player ? 'Партнёры' : 'Связки', empty('Совместные игры в этом срезе неизвестны.'));
    const graph = chartNode('yearPartnersChart', 'Самые частые партнёры по числу игр');
    const details = `<details><summary>Все совместные игры и баллы B</summary>${togetherTable(rows, timeline, player)}</details>`;
    return panel(player ? 'С кем вы играли' : 'Связки за столом', graph + details, 'Нажмите столбец, чтобы открыть совместные игры.');
  }
  function donutPanel(id, rows, title) {
    const usable = rows.filter(row => row.games > 0);
    if (!usable.length) return panel(title, empty('Данных для диаграммы пока нет.'));
    const buttons = usable.map((row, i) => sliceButton(`${row.name}, ${gameCount(row.games)}. Показать турниры`, row.name,
      row.tournamentIds, 'year-chart-key', `<i aria-hidden="true" style="background:${palette[i % palette.length]}"></i><span>${escape(row.name)}</span><b>${escape(gameCount(row.games))}</b>`)).join('');
    return panel(title, chartNode(id, `Кольцевая диаграмма. ${title}`, 'year-chart-ring') + `<div class="year-chart-keylist">${buttons}</div>`, 'Нажмите сектор или подпись, чтобы сверить список игр.');
  }
  function timePanels(rosterRows) {
    const monthPanel = panel('Ритм года', chartNode('yearMonthsChart', 'Столбчатая диаграмма игр по месяцам'), 'Нажмите столбец, чтобы открыть игры выбранного месяца.');
    const rosterPanel = donutPanel('yearDonutChart', rosterRows, 'Игры по размеру заявки');
    return `<div class="year-grid">${monthPanel}${rosterPanel}</div>`;
  }
  function splitTable(rows, label, name) {
    return table([name, 'Игры', 'Средний B', 'Медиана B', '95% ДИ среднего'], rows.filter(row => row.games).map(row => [
      sortCell(sliceButton(`Показать игры: ${row.name || row.label}`, row.name || row.label, row.tournamentIds, 'year-story-link', `${escape(row.name || row.label)} ↗`), row.size ?? row.quarter),
      count(row.games), number(row.avgPerformance), number(row.medianPerformance),
      finite(row.lower) && finite(row.upper) ? sortCell(`${number(row.lower)} … ${number(row.upper)}`, row.lower) : '—'
    ]), label);
  }
  const matchingQuarter = (timeline, quarter) => timeline.filter(game => Math.ceil(Number(game.date.slice(5, 7)) / 3) === quarter);
  function seasons(quarters, sizes) {
    const quarterDetails = `<details><summary>Таблица кварталов и интервалы</summary>${splitTable(quarters, 'Результаты по кварталам', 'Квартал')}</details>`;
    const quarterPanel = panel('Перфоманс по кварталам', chartNode('yearQuarterChart', 'Средний балл B по кварталам') + quarterDetails, 'Нажмите столбец, чтобы открыть игры с известным B.');
    const sizePanel = panel('Перфоманс по размеру заявки', splitTable(sizes, 'Размер заявки и результаты', 'Игроки'), 'Размер взят из опубликованной заявки. ДИ показывает неопределённость среднего B.');
    return `<div class="year-grid">${quarterPanel}${sizePanel}</div>`;
  }
  function archive() {
    return `<article id="yearArchive" class="year-panel year-panel-wide year-archive"><div class="year-archive-head"><div><h4 tabindex="-1" id="yearArchiveTitle">Турниры за год</h4><p class="year-detail-note" id="yearArchiveCount" role="status"></p></div><div class="year-archive-controls"><button type="button" class="year-story-link" id="yearClearSlice" hidden>Сбросить выбор</button><label for="yearReviewMonth">Месяц<select id="yearReviewMonth"></select></label></div></div><div id="yearArchiveRows"></div></article>`;
  }
  function drawArchive(team, profile, scroll = false) {
    const select = $('yearReviewMonth');
    if (!select) return;
    const identifiers = activeSlice && new Set(activeSlice.ids.map(String));
    const base = identifiers ? team.timeline.filter(game => identifiers.has(String(game.id))) : profile.timeline;
    const monthCounts = new Map();
    for (const game of base) {
      const month = Number(game.date.slice(5, 7));
      monthCounts.set(month, (monthCounts.get(month) || 0) + 1);
    }
    const options = '<option value="0">Все месяцы</option>' + team.months.filter(row => monthCounts.has(row.month)).map(row => `<option value="${row.month}">${escape(row.label)} · ${count(monthCounts.get(row.month))}</option>`).join('');
    if (select.dataset.options !== options) { select.innerHTML = options; select.dataset.options = options; }
    if (chosenMonth && !monthCounts.has(chosenMonth)) chosenMonth = 0;
    select.value = String(chosenMonth);
    const games = base.filter(game => !chosenMonth || Number(game.date.slice(5, 7)) === chosenMonth).slice().reverse();
    const labels = [activeSlice?.label || `${YEAR} год`, chosenMonth ? team.months[chosenMonth - 1].label : '', gameCount(games.length)];
    $('yearArchiveCount').textContent = labels.filter(Boolean).join(' · ');
    $('yearClearSlice').hidden = !activeSlice && !chosenMonth;
    $('yearArchiveRows').innerHTML = table(['Начало окна', 'Турнир', 'Баллы B', 'Взято', 'Место', 'Состав по заявке'], games.map(game => [
      date(game.date), sortCell(`<span class="year-table-title">${tournamentLink(game, game.name)}</span>`, game.name), number(game.performance), count(game.score),
      finite(game.position) && finite(game.fieldSize) ? `${number(game.position)} / ${count(game.fieldSize)}` : '—',
      sortCell(`<details class="year-lineup"><summary>${escape(rosterLabel(game.rosterSize))}</summary><ul>${game.players.map(person => `<li>${escape(person.name)}</li>`).join('')}</ul></details>`, game.rosterSize)
    ]), 'Турниры выбранного среза');
    if (scroll) {
      $('yearArchive').scrollIntoView({block: 'start'});
      $('yearArchiveTitle').focus({preventScroll: true});
    }
  }
  function methodology(data, player) {
    const coverage = player ? player.coverage : data.team.coverage;
    const coverageText = `${count(coverage.matchedQuestions)} вопросов с подтверждённым текстом · ${count(coverage.comparableQuestions)} вошли в тематическое сравнение.`;
    return `<details class="year-panel year-method"><summary>Как посчитаны итоги</summary><p>Учтены опубликованные выступления, чьё окно началось в 2026 году по дате турнира в рейтинге. Перфоманс берётся из официального балла B, а составы — из опубликованных заявок. При равном B показан один из турниров с максимальным баллом.</p><p>${escape(coverageText)} Теги присваиваются автоматически и могут пересекаться. Размер состава включает всех указанных игроков.</p>${player ? '<p>Игры без известного состава исключены из группы «без игрока». Интервалы учитывают группировку вопросов по турнирам. Они рассчитаны для каждой темы отдельно. При просмотре десятков тем особенно большие разницы могут возникать случайно. На сравнение могут влиять другие игроки и подбор турниров.</p>' : ''}</details>`;
  }
  function difficultyPanel(bands) {
    const support = bands.filter(row => row.questions > 0);
    const rows = table(['Доля взятия поля', 'Вопросы', 'Команда', 'Поле'], support.map(row => [
      sortCell(sliceButton(`Показать игры с вопросами: ${row.label}`, `Сложность · ${row.label}`, row.tournamentIds, 'year-story-link', `${escape(row.label)} ↗`), bands.indexOf(row)),
      count(row.questions), percent(row.takeRate), percent(row.fieldTakeRate)
    ]), 'Взятие по группам сложности');
    return panel('От редких взятий до простых вопросов', support.length ? chartNode('yearDifficultyChart', 'Сравнение взятий команды и поля по сложности') + `<details><summary>Числа и турниры</summary>${rows}</details>` : empty('Не хватает известных ответов соперников.'), 'Сложность определяется долей других команд, взявших вопрос. На каждый вопрос нужно минимум 30 известных ответов соперников.');
  }
  function performancePanel(profile) {
    return panel('Распределение баллов B', profile.performanceGames || profile.summary.performanceGames
      ? chartNode('yearPerformanceChart', 'Число турниров в каждом диапазоне официального B') : empty('Опубликованных баллов B нет.'), 'Столбец открывает игры из этого диапазона.');
  }
  function formatPanel(profile) {
    const rows = profile.splits?.formats || profile.formats;
    return donutPanel('yearFormatChart', rows, 'Игры по формату');
  }
  function displayTeam(data, sizes) {
    const team = data.team, summary = team.summary, topics = teamTopics(data);
    const snapshot = window.SAMURAI_DATA?.cutoff || window.SAMURAI_DATA?.fetchedAt;
    const headline = `<article class="year-review-hero"><div class="year-hero-copy"><p class="year-kicker">Самурайская самоизоляция · ${YEAR}</p><h3>${escape(gameCount(summary.games))} за год</h3><p>Календарь команды, лучшие турниры и личные итоги. Данные на ${escape(date(snapshot))}.</p></div></article>`;
    const figures = `<div class="year-figures">${metric('Медианный B', number(summary.medianPerformance), gameCount(summary.performanceGames) + ' с баллом', G.spark(team.timeline.map(game => game.performance), {label: 'Баллы команды по турнирам', unit: ' B'}))}${metric('Взято вопросов', count(summary.takes), `${percent(summary.takeRate)} из ${count(summary.knownAnswers)} известных ответов`, G.meter(summary.takes, summary.knownAnswers, {color: 'gold'}))}${metric('Личные итоги', count(data.players.length), `Из ${count(team.diversity.players)} игроков за год`, G.meter(data.players.length, team.diversity.players, {color: 'rose'}))}${metric('Вопросов с тегами', count(team.coverage.classifiedQuestions), 'Среди известных ответов команды', G.meter(team.coverage.classifiedQuestions, summary.knownAnswers, {label: 'Доля размеченных вопросов', color: 'mint'}))}</div>`;
    return headline + figures + `<div class="year-highlights">${bestStory(team.best, team)}${togetherStory(team.pairs, team, false)}${categoryStory(topics[0], false)}</div>` +
      timePanels(sizes) + seasons(team.quarters, sizes) + topicPanel(topics, data, false) +
      `<div class="year-grid">${togetherPanel(team.pairs, team.timeline, false)}${formatPanel(team)}</div>` +
      `<div class="year-grid">${difficultyPanel(team.difficultyBands)}${performancePanel(team)}</div>` +
      panel('Как менялся балл B', chartNode('yearTrendChart', 'Турнирный балл B от игры к игре', 'year-chart-trend'), 'Нажмите точку, чтобы открыть соответствующий турнир.', 'year-panel-wide');
  }
  function roleGraphic(player, team, sizes) {
    const role = player.role;
    if (role.id === 'ronin' || role.id === 'small-roster') {
      const groups = sizes.filter(row => role.id === 'ronin' ? row.size === 1 : row.size >= 2 && row.size <= 3);
      const graphic = G.comparison(groups.map(row => row.games), {label: 'Игры в заявках малого размера', names: groups.map(row => row.name), color: 'gold'});
      return graphic + sliceButton(`${gameCount(role.value)} в таких составах ↗`, role.label, role.tournamentIds, 'year-role-link');
    }
    if (role.metric === 'recentChange') return G.comparison([player.splits.change.previous.avgPerformance, player.splits.change.recent.avgPerformance], {label: 'Последние десять оценённых игр', names: ['Предыдущие 5', 'Последние 5'], unit: ' B', color: 'gold'});
    if (role.metric === 'avgPerformance' || role.metric === 'performanceSd') return G.spark(player.timeline.map(game => game.performance), {label: 'Турнирные баллы B', unit: ' B', color: 'gold'});
    if (role.metric === 'teammates') return G.comparison(player.teammates.slice(0, 3).map(row => row.games), {label: 'Игры с частыми партнёрами', names: player.teammates.slice(0, 3).map(row => row.name), color: 'gold'});
    if (role.metric === 'games') return G.meter(player.games, team.summary.games, {label: 'Доля игр сезона', color: 'gold'});
    if (role.metric === 'longGames') return G.meter(role.value, player.games, {label: 'Игры на пакетах от 60 вопросов', color: 'gold'});
    if (role.metric === 'autumnGames') return G.meter(role.value, player.games, {label: 'Игры с сентября по ноябрь', color: 'gold'});
    return G.spark(player.months.map(row => row.games), {label: 'Календарь игр', zero: true, color: 'gold'});
  }
  function factGraphic(fact, player) {
    const {rounds, quarterChange, relativeRuns, change} = player.splits;
    if (fact.id === 'months') return G.spark(player.months.map(month => month.games), {label: 'Число игр с января по декабрь', zero: true});
    if (fact.id === 'rare') return G.meter(fact.value, player.rarity.rareQuestions.questions, {label: 'Взято сложных вопросов', color: 'mint'});
    if (fact.id === 'popularMisses') return G.meter(fact.value, player.rarity.popularQuestions.questions, {label: 'Пропущено простых вопросов', color: 'rose'});
    if (fact.id === 'field-run') return G.diverge(relativeRuns.best.takeRate, relativeRuns.best.fieldTakeRate, {label: 'Доля взятий на отрезке', names: ['Команда', 'Поле']});
    if (fact.id === 'round-balance') return G.comparison([rounds.opening.delta * 100, rounds.final.delta * 100], {label: 'Отрыв от поля', names: ['Первый тур', 'Последний тур'], unit: ' п. п.'});
    if (fact.id === 'quarter-progress') return G.comparison([quarterChange.previous.avgPerformance, quarterChange.recent.avgPerformance], {label: 'Средний B по кварталам', names: [quarterChange.previous.label, quarterChange.recent.label], unit: ' B'});
    if (fact.id === 'recent') return G.comparison([change.previous.avgPerformance, change.recent.avgPerformance], {label: 'Средний B по пяти играм', names: ['Предыдущие', 'Последние'], unit: ' B'});
    if (fact.id === 'distribution') return G.spark(player.distributions.performance.bins.map(bin => bin.count), {label: 'Число игр в диапазонах B', zero: true});
    return G.icons('chart');
  }
  function displayPlayer(data, player, sizes) {
    const topics = playerTopics(player), role = player.role;
    const roleAction = ['ronin', 'small-roster'].includes(role.id) ? '' : sliceButton('Турниры этой роли ↗', role.label, role.tournamentIds, 'year-role-link');
    const roleCard = `<article class="year-role" data-role="${escape(role.id)}"><div><p class="year-kicker">${escape(player.name)} · Роль сезона</p><h3>${escape(role.label)}</h3><p class="year-role-data">${escape(role.evidence)}</p></div><div class="year-role-vis">${roleGraphic(player, data.team, sizes) || G.icons('chart', {color: 'gold'})}${roleAction}</div></article>`;
    const figures = `<div class="year-figures">${metric('Игры за команду', count(player.games), `${percent(player.games / data.team.summary.games)} выступлений команды`, G.meter(player.games, data.team.summary.games))}${metric('Средний балл B', number(player.avgPerformance), gameCount(player.performanceGames) + ' с оценкой', G.spark(player.timeline.map(game => game.performance), {label: 'Баллы по турнирам с вами', unit: ' B', color: 'gold'}))}${metric('Разных партнёров', count(player.diversity.teammates), `${count(player.diversity.lineups)} разных составов`, G.meter(player.diversity.teammates, data.team.diversity.players - 1, {label: 'Доля встречавшихся партнёров', color: 'rose'}))}${metric('Взято командой', count(player.summary.takes), `${percent(player.summary.takeRate)} известных ответов`, G.meter(player.summary.takes, player.summary.knownAnswers, {color: 'mint'}))}</div>`;
    const observations = player.facts.filter(fact => !['best', 'teammates', 'lineups'].includes(fact.id));
    const change = player.splits.change;
    if (change.eligible) observations.push({id: 'recent', label: 'Последние пять игр', text: `${number(change.recent.avgPerformance)} B в среднем против ${number(change.previous.avgPerformance)} B в предыдущих пяти. Разница ${signed(change.delta)} B.`, tournamentIds: [...change.previousIds, ...change.recentIds]});
    const distribution = player.distributions.performance;
    if (distribution.count >= 8) observations.push({id: 'distribution', label: 'Типичный диапазон', text: `Границы средних 50% результатов — от ${number(distribution.q25)} до ${number(distribution.q75)} B. Медиана ${number(distribution.median)} B.`});
    const facts = `<div class="year-facts">${observations.map(fact => `<article class="year-fact"><h4>${escape(fact.label)}</h4>${factGraphic(fact, player) || G.icons('chart')}<p>${escape(fact.text)}</p>${sliceButton('Посмотреть турниры ↗', fact.label, fact.tournamentIds || fact.months?.flatMap(month => player.months[month - 1].tournamentIds))}</article>`).join('')}</div>`;
    return roleCard + figures + `<div class="year-highlights">${bestStory(player.best, player)}${togetherStory(player.teammates, player, true)}${categoryStory(topics[0], player, data.thresholds)}</div>` +
      timePanels(sizes) + facts + seasons(player.splits.quarters, sizes) + topicPanel(topics, data, player) +
      `<div class="year-grid">${togetherPanel(player.teammates, player.timeline, true)}${formatPanel(player)}</div>` +
      `<div class="year-grid">${difficultyPanel(player.difficultyBands)}${performancePanel(player)}</div>` +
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
  function monthlyChart(months, chooseMonth) {
    chart('yearMonthsChart', {
      tooltip: {...tooltip, trigger: 'axis', formatter: ([point]) => {
        const row = months[point.dataIndex];
        return `<b>${escape(row.label)}</b><br>Игр ${count(row.games)} · средний B ${number(row.avgPerformance)}`;
      }},
      grid: {left: 31, right: 12, top: 16, bottom: 31},
      xAxis: {type: 'category', data: shortMonths, axisLabel: {interval: 0, ...axisText}},
      yAxis: {type: 'value', minInterval: 1, axisLabel: axisText, splitLine: gridLines},
      series: [{type: 'bar', data: months.map(row => row.games), barMaxWidth: 31, itemStyle: {borderRadius: [4, 4, 0, 0]}}]
    }, point => { if (months[point.dataIndex]?.games) chooseMonth(point.dataIndex + 1); });
  }
  function donut(id, rows, openSlice) {
    const usable = rows.filter(row => row.games > 0);
    if (!usable.length) return;
    const total = usable.reduce((sum, row) => sum + row.games, 0);
    chart(id, {
      title: {text: gameCount(total), left: 'center', top: 'middle', textStyle: {color: '#252040', fontSize: 21}},
      tooltip: {...tooltip, formatter: point => `<b>${escape(point.name)}</b><br>Турниры: ${count(point.value)} из ${count(total)} (${percent(point.value / total)})`},
      series: [{type: 'pie', radius: ['49%', '87%'], center: ['50%', '50%'], data: usable.map((row, i) => ({name: row.name, value: row.games, itemStyle: {color: palette[i % palette.length]}})),
        label: {show: false}, itemStyle: {borderColor: '#fffdf6', borderWidth: 2}}]
    }, point => { const row = usable[point.dataIndex]; if (row) openSlice(row.name, row.tournamentIds); });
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
  function topicsChart(rows, player, openSlice) {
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
      legend: {show: Boolean(player), bottom: 0, selectedMode: false, textStyle: axisText},
      grid: {left: '4%', containLabel: true, right: '7%', top: 12, bottom: player ? 42 : 25},
      xAxis: {type: 'value', axisLabel: {...axisText, formatter: '{value} п. п.'}, splitLine: gridLines},
      yAxis: {type: 'category', inverse: true, axisLabel: {...axisText, width: 120, overflow: 'truncate'}, data: visible.map(row => row.label)},
      series: series.map(s => ({name: s.name, type: 'bar', barMaxWidth: 18, data: visible.map(row => Number((s.get(row) * 100).toFixed(2)))}))
    }, point => {
      const row = visible[point.dataIndex];
      if (!row) return;
      if (!player) { openSlice(row.label, row.tournamentIds); return; }
      const withPlayer = point.seriesIndex === 0;
      openSlice(`${row.label} · ${withPlayer ? 'с игроком' : 'без игрока'}`, (withPlayer ? row.with : row.without).tournamentIds);
    });
  }
  function quarterChart(quarters, timeline, openSlice) {
    chart('yearQuarterChart', {
      tooltip: {...tooltip, trigger: 'axis', formatter: ([point]) => {
        const row = quarters[point.dataIndex];
        return `<b>${escape(row.label)}</b><br>Средний B: ${number(row.avgPerformance)}<br>Игры с B: ${count(row.performanceGames)} из ${count(row.games)}`;
      }},
      grid: {left: 44, right: 12, top: 16, bottom: 36},
      xAxis: {type: 'category', data: quarters.map(row => row.label), axisLabel: axisText},
      yAxis: {type: 'value', axisLabel: axisText, splitLine: gridLines},
      series: [{type: 'bar', data: quarters.map(row => row.avgPerformance), barMaxWidth: 34, itemStyle: {borderRadius: [4, 4, 0, 0]}}]
    }, point => {
      const row = quarters[point.dataIndex];
      if (row?.performanceGames) openSlice(`${row.label} · игры с баллом B`, gameIds(matchingQuarter(timeline, row.quarter).filter(game => finite(game.performance))));
    });
  }
  function difficultyChart(rows, openSlice) {
    chart('yearDifficultyChart', {
      tooltip: {...tooltip, trigger: 'axis', formatter: ([point]) => {
        const row = rows[point.dataIndex];
        return `<b>${escape(row.label)}</b><br>Команда ${percent(row.takeRate)} · поле ${percent(row.fieldTakeRate)}<br>Вопросов ${count(row.questions)} · турниров ${count(row.games)}`;
      }},
      legend: {bottom: 0, selectedMode: false, textStyle: axisText},
      grid: {left: 43, right: 12, top: 16, bottom: 55},
      xAxis: {type: 'category', data: rows.map(row => row.label), axisLabel: {...axisText, interval: 0, rotate: 17}},
      yAxis: {type: 'value', max: 100, axisLabel: {...axisText, formatter: '{value}%'}, splitLine: gridLines},
      series: [{name: 'Команда', type: 'bar', barMaxWidth: 22, data: rows.map(row => finite(row.takeRate) ? row.takeRate * 100 : null)},
        {name: 'Поле', type: 'bar', barMaxWidth: 22, data: rows.map(row => finite(row.fieldTakeRate) ? row.fieldTakeRate * 100 : null)}]
    }, point => { const row = rows[point.dataIndex]; if (row?.questions) openSlice(`Сложность · ${row.label}`, row.tournamentIds); });
  }
  const binLabel = row => row.to === null ? `${row.from}+` : `${row.from}–<${row.to}`;
  function performanceChart(bins, timeline, openSlice) {
    chart('yearPerformanceChart', {
      tooltip: {...tooltip, trigger: 'axis', formatter: ([point]) => `${escape(binLabel(bins[point.dataIndex]))} B · ${escape(gameCount(point.value))}`},
      grid: {left: 29, right: 12, top: 16, bottom: 43},
      xAxis: {type: 'category', data: bins.map(binLabel), axisLabel: {...axisText, interval: 0, rotate: 18}},
      yAxis: {type: 'value', minInterval: 1, axisLabel: axisText, splitLine: gridLines},
      series: [{type: 'bar', data: bins.map(row => row.count), barMaxWidth: 30, itemStyle: {borderRadius: [4, 4, 0, 0], color: palette[2]}}]
    }, point => {
      const row = bins[point.dataIndex];
      if (!row?.count) return;
      const games = timeline.filter(game => finite(game.performance) && game.performance >= row.from && (row.to === null || game.performance < row.to));
      openSlice(`Балл B · ${binLabel(row)}`, gameIds(games));
    });
  }
  function partnersChart(rows, timeline, player, openSlice) {
    const shown = rows.slice(0, 6);
    chart('yearPartnersChart', {
      tooltip: {...tooltip, trigger: 'axis', formatter: ([point]) => {
        const row = shown[point.dataIndex];
        return `<b>${escape(row.name)}</b><br>${escape(gameCount(row.games))} вместе · средний B ${number(row.avgPerformance)}`;
      }},
      grid: {left: '4%', containLabel: true, right: 12, top: 12, bottom: 22},
      xAxis: {type: 'value', minInterval: 1, axisLabel: axisText, splitLine: gridLines},
      yAxis: {type: 'category', inverse: true, data: shown.map(row => row.name), axisLabel: {...axisText, width: 120, overflow: 'truncate'}},
      series: [{type: 'bar', data: shown.map(row => row.games), barMaxWidth: 18, itemStyle: {borderRadius: [0, 4, 4, 0]}}]
    }, point => { const row = shown[point.dataIndex]; if (row) openSlice(row.name, gameIds(sharedGames(row, timeline, player))); });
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
    if (!core || !G || !Array.isArray(input)) { mount.innerHTML = empty('Данные для годовых итогов недоступны.'); return; }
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
    select.onchange = event => { chosenPlayer = event.target.value; chosenMonth = 0; activeSlice = null; render(); };
    const content = $('yearReviewContent');
    clearCharts();
    slices.clear();
    if (!data.team.summary.games) { content.innerHTML = empty(`За ${YEAR} год в снимке нет опубликованных игр.`); return; }
    const team = data.team, profile = player || team, timeline = profile.timeline;
    const formats = player ? player.splits.formats : team.formats;
    const quarters = player ? player.splits.quarters : team.quarters;
    const sizes = (player ? player.splits.rosterSizes : team.rosterSizes).map(row => ({...row, name: rosterLabel(row.size)}));
    const together = player ? player.teammates : team.pairs;
    const openSlice = (label, ids) => {
      if (!ids?.length) return;
      activeSlice = {label, ids};
      chosenMonth = 0;
      drawArchive(team, profile, true);
    };
    content.innerHTML = (player ? displayPlayer(data, player, sizes) : displayTeam(data, sizes)) + archive() + methodology(data, player);
    content.onclick = event => {
      const button = event.target.closest('[data-year-slice]');
      const slice = button && slices.get(button.dataset.yearSlice);
      if (slice) openSlice(slice.label, slice.ids);
    };
    $('yearClearSlice').onclick = () => { chosenMonth = 0; activeSlice = null; drawArchive(team, profile); $('yearReviewMonth').focus(); };
    $('yearReviewMonth').onchange = event => { chosenMonth = Number(event.target.value); drawArchive(team, profile); };
    drawArchive(team, profile);
    monthlyChart(profile.months, month => { activeSlice = null; chosenMonth = month; drawArchive(team, profile, true); });
    donut('yearDonutChart', sizes, openSlice);
    donut('yearFormatChart', formats, openSlice);
    quarterChart(quarters, timeline, openSlice);
    partnersChart(together, timeline, player, openSlice);
    difficultyChart(profile.difficultyBands, openSlice);
    performanceChart(profile.distributions.performance.bins, timeline, openSlice);
    trend(timeline);
    topicsChart(player ? playerTopics(player) : teamTopics(data), player, openSlice);
  }
  window.addEventListener('resize', () => { for (const instance of charts) instance.resize(); });
  window.SamuraiYearReviewView = {render, hide: clearCharts};
})();
