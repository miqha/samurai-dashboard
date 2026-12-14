/* Topic coverage, comparison and auditable question drill-down. */
(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SamuraiTopicView = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';
  const Stats = root.SamuraiTopicStats || (typeof require === 'function' ? require('./topic-stats.js') : null);
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const e = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const number = (value, decimals = 0) => finite(value) ? value.toLocaleString('ru-RU', { maximumFractionDigits: decimals }) : '—';
  const pct = value => finite(value) ? number(value * 100, 1) + '%' : '—';
  const gap = value => finite(value) ? (value > 0 ? '+' : '') + number(value * 100, 1) + ' п.п.' : '—';
  const fieldLabels = { text: 'Вопрос', answer: 'Ответ', comment: 'Комментарий', parent: 'Связанная тема' };
  const basisLabels = { answer_subject: 'предмет ответа', question_clue: 'ключевая подсказка',
    answer_explanation: 'объяснение ответа', supporting_context: 'подтверждающий контекст', subject_parent: 'более узкая тема' };
  const state = { minQuestions: 10, sort: 'count', search: '', detailId: '', showAll: false, trainMessage: '' };
  let ownChart = null, listeningResize = false;

  function sourceUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.hostname === 'gotquestions.online' && !url.username && !url.password && /^\/(?:question|pack)\/\d+\/?$/.test(url.pathname) ? url.origin + url.pathname : null;
    } catch (_) { return null; }
  }
  function visibleRows(stats, view = state) {
    const search = String(view.search || '').trim().toLocaleLowerCase('ru');
    return stats.rows.filter(row => row.questions > 0 && row.questions >= Number(view.minQuestions || 0) && (!search || row.label.toLocaleLowerCase('ru').includes(search)))
      .slice().sort((a, b) => (view.sort === 'better' ? b.difference - a.difference : view.sort === 'worse' ? a.difference - b.difference : b.questions - a.questions)
        || b.questions - a.questions || a.label.localeCompare(b.label, 'ru'));
  }
  function thresholdLabel(threshold) {
    const { share, minCount, denominator } = threshold || {};
    const percentage = finite(share) ? number(share * 100, 3) + '%' : '';
    const total = finite(denominator) ? ` из ${number(denominator)}` : '';
    const minimum = finite(minCount) ? `от ${number(minCount)}${total} вопросов` : '';
    return [percentage, minimum].filter(Boolean).join(' · ');
  }
  function playedTopicDescription(annotation, labels, threshold) {
    if (Array.isArray(annotation?.tags) && annotation.tags.length) return annotation.tags.map(id => labels?.get(id) || id).join(', ');
    if (!annotation || annotation.reason === 'no_exact_text_mapping') return 'точное совпадение с вопросом GotQuestions не найдено';
    if (annotation.reason === 'exact_source_text_unavailable') return 'текст сопоставленного вопроса недоступен';
    if (annotation.status === 'unavailable') return 'доступного текста для разметки нет';
    if (annotation.reason === 'below_catalog_threshold') {
      const label = thresholdLabel(threshold);
      return `тема не прошла порог тренировочной базы${label ? ` (${label})` : ''}`;
    }
    if (annotation.reason === 'insufficient_evidence') return 'тему не удалось уверенно определить';
    return 'тематический тег отсутствует';
  }
  function evidenceMarkup(item) {
    const field = Object.hasOwn(fieldLabels, item.field) ? fieldLabels[item.field] : 'Признак';
    const basis = Object.hasOwn(basisLabels, item.basis) ? ` · ${basisLabels[item.basis]}` : '';
    return `<span class="topic-evidence"><b>${field}${basis}</b>${item.excerpt ? ` — ${e(item.excerpt)}` : ''}</span>`;
  }
  function sourceTable(rows, tagId) {
    if (!rows.length) return '<div class="no-data">В выбранном срезе нет сравнимых вопросов с этим тегом.</div>';
    return `<table><thead><tr><th>Турнир</th><th>№</th><th>Результат</th><th>Поле</th><th>Почему этот тег</th></tr></thead><tbody>${rows.map(row => {
      const url = sourceUrl(row.sourceUrl), evidence = (Array.isArray(row.evidence) ? row.evidence : []).filter(item => item && (!tagId || item.tagId === tagId));
      return `<tr><td class="table-title" data-sort-value="${e(row.tournamentName)}">${e(row.tournamentName)}<span class="table-sub">${e(String(row.date || '').slice(0, 10))}</span></td><td class="number" data-sort-value="${row.number}">${number(row.number)}</td><td data-sort-value="${row.result}">${row.result ? '✓ Взяли' : '× Не взяли'}</td><td class="number" data-sort-value="${row.fieldRate}">${pct(row.fieldRate)}<span class="table-sub">${number(row.fieldCount)} команд</span></td><td>${evidence.length ? evidence.slice(0, 3).map(evidenceMarkup).join('') : '<span class="table-sub">Для этой метки цитата не сохранена</span>'}${url ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">Исходный вопрос ↗</a>` : ''}</td></tr>`;
    }).join('')}</tbody></table>`;
  }
  function summaryTable(rows, detailId) {
    if (!rows.length) return '<div class="no-data">Под этот фильтр тегов не нашлось. Снизьте минимальное число вопросов или очистите поиск.</div>';
    return `<table><thead><tr><th>Тема</th><th>Вопросов</th><th>Турниров</th><th>Взяли</th><th>Команда</th><th>Поле</th><th>Разница</th><th>В тренировочной базе</th></tr></thead><tbody>${rows.map(row => `<tr${detailId === row.id ? ' class="topic-selected-row"' : ''}><td class="table-title" data-sort-value="${e(row.label)}"><button type="button" class="topic-row-link" data-topic-id="${e(row.id)}" aria-pressed="${detailId === row.id}">${e(row.label)} ↗</button>${row.questions < 10 ? '<span class="table-sub">Малая выборка</span>' : ''}</td><td class="number" data-sort-value="${row.questions}">${number(row.questions)}</td><td class="number" data-sort-value="${row.games}">${number(row.games)}</td><td class="number" data-sort-value="${row.takes}">${number(row.takes)}</td><td class="number" data-sort-value="${row.teamRate}">${pct(row.teamRate)}</td><td class="number" data-sort-value="${row.fieldRate}">${pct(row.fieldRate)}</td><td class="number ${row.difference > 0 ? 'green' : row.difference < 0 ? 'red' : ''}" data-sort-value="${row.difference}">${gap(row.difference)}</td><td class="number" data-sort-value="${row.trainingCount ?? ''}">${number(row.trainingCount)}<span class="table-sub">${pct(row.trainingShare)} базы</span></td></tr>`).join('')}</tbody></table>`;
  }
  function chartOptions(stats, view = state, context = {}) {
    const rows = visibleRows(stats, view).slice(0, 14), base = typeof context.base === 'function' ? context.base() : {};
    const options = { ...base, animation: false, grid: { left: 160, right: 30, top: 22, bottom: 30 },
      legend: { show: false },
      xAxis: { type: 'value', min: 0, max: 100, axisLabel: { formatter: '{value}%', color: '#718169', fontSize: 10 }, splitLine: { lineStyle: { color: '#e8ece0', type: 'dashed' } } },
      yAxis: { type: 'category', inverse: true, data: rows.map(row => row.label), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: '#506345', fontSize: 11, width: 145, overflow: 'truncate' } },
      tooltip: { ...(base.tooltip || {}), trigger: 'item', confine: true, formatter: item => {
        const row = rows[item.dataIndex];
        return row ? `<b>${e(row.label)}</b><br>Команда: ${pct(row.teamRate)} · ${row.takes}/${row.questions}<br>Поле: ${pct(row.fieldRate)}<br>Разница: <b>${gap(row.difference)}</b><br>${row.questions} вопросов · ${row.games} турниров${row.questions < 10 ? '<br>Малая выборка' : ''}<br><small>Нажмите для конкретных вопросов</small>` : '';
      } },
      series: [{ name: 'Разница взятия', type: 'custom', silent: true, z: 1,
        renderItem: (_, api) => {
          const from = api.coord([api.value(0), api.value(1)]), to = api.coord([api.value(2), api.value(1)]);
          return { type: 'line', shape: { x1: from[0], y1: from[1], x2: to[0], y2: to[1] }, style: { stroke: '#bac6ab', lineWidth: 3 } };
        }, data: rows.map((row, index) => [row.fieldRate * 100, index, row.teamRate * 100]) },
      { name: 'Поле', type: 'scatter', symbol: 'circle', symbolSize: 10, z: 2, itemStyle: { color: '#95a67f', borderColor: '#fffef8', borderWidth: 1 }, data: rows.map((row, index) => [row.fieldRate * 100, index]) },
      { name: 'Команда', type: 'scatter', symbol: 'diamond', symbolSize: 14, z: 3, itemStyle: { color: context.colors?.red || '#c65b43', borderColor: '#fffef8', borderWidth: 1 }, data: rows.map((row, index) => [row.teamRate * 100, index]) }] };
    return { rows, options };
  }
  function markup(stats, data, view = state) {
    const c = stats.coverage, rows = visibleRows(stats, view), detail = stats.rows.find(row => row.id === view.detailId);
    const questionRows = detail ? stats.questions.filter(question => question.tags.includes(detail.id)) : [];
    const shown = view.showAll ? questionRows : questionRows.slice(0, 40);
    const cutoff = thresholdLabel(data.threshold);
    const eligible = rows.filter(row => row.questions >= 10).sort((a, b) => b.difference - a.difference);
    const best = eligible[0], worst = eligible.length > 1 ? eligible[eligible.length - 1] : null;
    return `<article class="panel topics-panel"><div class="panel-head wrap"><div><div class="eyebrow muted">ТЕМАТИЧЕСКИЙ ПРОФИЛЬ</div><h3>От литературы до интернет-культуры</h3></div><span class="pill">${number(stats.rows.length)} тегов · обычно 1–2 на вопрос</span></div><p class="chart-note">Теги показывают, какие знания нужны для ответа. Сравниваем взятие команды и поля на одних и тех же вопросах с тегами, с одинаковым весом каждого вопроса.</p><div class="topics-coverage"><div><strong>${number(c.taggedQuestions)} / ${number(c.knownQuestions)}</strong><span>известных ответов команды<br>с тематическими метками</span></div><div><strong>${number(c.comparableQuestions)}</strong><span>вопросов в сравнении<br>с полем</span></div><div><strong>${number(c.unavailableQuestions)}</strong><span>вопросов без точно сопоставленного<br>доступного текста</span></div></div><p class="tiny-note">Сопоставленный текст есть, тега нет — ${number(c.unclassifiedQuestions)}. Тема либо не определилась уверенно, либо не прошла порог тренировочной базы. Без данных поля — ${number(c.missingOpponentData)} вопросов с тегами.</p><div class="topics-toolbar"><label>Минимум вопросов<select id="topicsMinQuestions" aria-label="Минимум вопросов в тематической категории">${[[0, 'Все категории'], [10, 'Не менее 10'], [30, 'Не менее 30']].map(([value, label]) => `<option value="${value}"${Number(view.minQuestions) === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label><label>Порядок<select id="topicsSort" aria-label="Порядок тематических категорий">${[['count', 'Чаще встречаются'], ['better', 'Где мы выше поля'], ['worse', 'Где мы ниже поля']].map(([value, label]) => `<option value="${value}"${view.sort === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label><label class="topics-search">Найти тему<input id="topicsSearch" type="search" aria-label="Найти тематический тег" value="${e(view.search)}" placeholder="Например, кино"></label></div><div id="questionTopicsChart" class="chart topics-chart" style="height:${Math.max(250, Math.min(rows.length, 14) * 35 + 62)}px" role="img" aria-label="Взятие команды и поля по тематическим тегам"></div><div class="topics-legend"><span><i class="topics-team-dot"></i> Команда</span><span><i class="topics-field-dot"></i> Поле</span><small>На графике ${Math.min(rows.length, 14)} из ${rows.length} категорий. Нажмите тему для разбора.</small></div>${best ? `<div class="topics-insights"><div><span>${best.difference > 0 ? 'Наибольшее преимущество' : 'Ближе всего к полю'}</span><strong>${e(best.label)} · ${gap(best.difference)}</strong><small>${number(best.takes)} / ${number(best.questions)} взятий в этом срезе</small></div>${worst ? `<div><span>${worst.difference < 0 ? 'Наибольшее отставание' : 'Наименьшее преимущество'}</span><strong>${e(worst.label)} · ${gap(worst.difference)}</strong><small>${number(worst.takes)} / ${number(worst.questions)} взятий в этом срезе</small></div>` : ''}</div>` : '<p class="tiny-note">Для выделения сильных и слабых тем нужны категории хотя бы с 10 вопросами.</p>'}<div class="table-wrap topics-table">${summaryTable(rows, view.detailId)}</div><p class="tiny-note">Категории пересекаются: их количества и доли не складываются в 100%. Разница описывает этот срез и не доказывает устойчивую силу или слабость. Это статистика взятий, а не отдельный перфоманс B по теме.</p><details class="topics-method"><summary>Как отобраны и размечены темы</summary><p>${Array.isArray(data.candidates) ? `В исходном словаре ${number(data.candidates.length)} тем. ` : ''}Сначала правила назначают теги. Затем считаем частоты по этим тегам во всей тренировочной базе и удаляем темы, которые не прошли порог${cutoff ? ` (${e(cutoff)})` : ''}. Состав тегов не меняется при фильтрации истории.</p><p>Правила без ИИ выше оценивают предмет вопроса, ответ и его объяснение. Подтверждающий контекст имеет меньший вес. Обычно сохраняются один или два тега, изредка больше. Общая тема и её подтема не дублируются. Вводные, источники и случайные упоминания сами по себе тегов не дают. Без уверенных признаков тегов может не быть.</p><p>Разметка и порог пересчитываются при полном обновлении данных. Поле усредняется по тем же вопросам, без объединения всех ответов соперников в один общий процент.</p></details></article><article class="panel topics-details" id="questionTopicDetails"><div class="panel-head wrap"><div><div class="eyebrow muted">ОТ ТЕМЫ К ПРАКТИКЕ</div><h3>${detail ? e(detail.label) : 'Выберите тему на графике или в таблице'}</h3></div>${detail ? `<button type="button" id="topicTrain" class="topic-train" data-topic-train="${e(detail.id)}"${detail.trainingCount > 0 ? '' : ' disabled'}>Тренировать тему ↗</button>` : ''}</div><p id="topicTrainMessage" class="tiny-note" aria-live="polite">${e(view.trainMessage)}</p>${detail ? `<p class="chart-note">Показано ${number(shown.length)} из ${number(questionRows.length)} вопросов. Для каждого вопроса указаны фрагмент и основание тега. Цитата и исходная страница могут раскрыть ответ. В тренировках признаки и теги скрыты до завершения вопроса.</p><div class="table-wrap topics-evidence-table">${sourceTable(shown, detail.id)}</div>${questionRows.length > 40 ? `<button type="button" id="topicsShowAll" class="topic-row-link">${view.showAll ? 'Показать первые 40' : 'Показать все ' + number(questionRows.length)}</button>` : ''}` : '<p class="chart-note">Здесь появятся конкретные взятия и потери, признаки разметки и переход к подборке тренировочных вопросов.</p>'}</article>`;
  }
  function render(context = {}) {
    const mount = root.document?.querySelector('#' + (context.mountId || 'questionTopics'));
    if (!mount) return;
    const data = context.data || root.SAMURAI_TOPICS;
    if (!Stats || !Array.isArray(data?.taxonomy)) {
      mount.innerHTML = '<article class="panel"><h3>Темы вопросов</h3><p class="chart-note">Тематическая разметка ещё не собрана. Выполните полное обновление данных дашборда.</p></article>';
      return;
    }
    const stats = Stats.summarizePlayed(data, context.selected || []);
    draw(context, mount, data, stats);
  }

  function draw(context, mount, data, stats) {
    if (state.detailId && !stats.rows.some(row => row.id === state.detailId)) state.detailId = '';
    mount.innerHTML = markup(stats, data, state);
    const redraw = () => draw(context, mount, data, stats);
    const showDetail = id => { state.detailId = id; state.showAll = false; state.trainMessage = ''; redraw(); root.document.querySelector('#questionTopicDetails')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); };
    const minimum = mount.querySelector('#topicsMinQuestions'); if (minimum) minimum.onchange = event => { state.minQuestions = Number(event.target.value); redraw(); };
    const sort = mount.querySelector('#topicsSort'); if (sort) sort.onchange = event => { state.sort = event.target.value; redraw(); };
    const search = mount.querySelector('#topicsSearch'); if (search) search.onchange = event => { state.search = event.target.value; redraw(); };
    mount.querySelectorAll('[data-topic-id]').forEach(button => { button.onclick = () => showDetail(button.dataset.topicId); });
    const all = mount.querySelector('#topicsShowAll'); if (all) all.onclick = () => { state.showAll = !state.showAll; redraw(); };
    const train = mount.querySelector('#topicTrain');
    if (train) train.onclick = () => {
      const handler = context.onTrain || root.SamuraiTrainingView?.prepareTopic;
      const result = typeof handler === 'function' ? handler(state.detailId) : null;
      const accepted = result === true || result?.accepted === true;
      if (accepted) {
        state.trainMessage = '';
        if (typeof context.onNavigate === 'function') context.onNavigate('training');
        else root.SAMURAI_APP?.go?.('training');
      } else {
        state.trainMessage = result?.reason === 'active_session'
          ? 'Подборка не открыта: сначала завершите текущую тренировку. Незавершённый подход сохранён.'
          : result?.reason === 'unavailable_topic'
            ? 'Подборка не открыта: эта тема сейчас недоступна. Обновите данные и проверьте её во вкладке «Тренировки».'
            : 'Подборка не открыта. Сначала завершите текущую тренировку или проверьте доступность темы во вкладке «Тренировки».';
        const message = mount.querySelector('#topicTrainMessage'); if (message) message.textContent = state.trainMessage;
      }
    };
    const chart = chartOptions(stats, state, context);
    if (!chart.rows.length) {
      const element = mount.querySelector('#questionTopicsChart'); if (element) element.innerHTML = '<div class="no-data">Недостаточно размеченных вопросов под выбранные условия.</div>';
      if (ownChart) { ownChart.dispose(); ownChart = null; }
    } else if (typeof context.chart === 'function') {
      context.chart('questionTopicsChart', chart.options, event => { const row = chart.rows[event.dataIndex]; if (row) showDetail(row.id); });
    } else if (root.echarts) {
      if (ownChart) ownChart.dispose();
      ownChart = root.echarts.init(mount.querySelector('#questionTopicsChart'), null, { renderer: 'svg' });
      ownChart.setOption(chart.options);
      ownChart.on('click', event => { const row = chart.rows[event.dataIndex]; if (row) showDetail(row.id); });
      if (!listeningResize && root.addEventListener) { root.addEventListener('resize', () => ownChart?.resize()); listeningResize = true; }
    }
    if (root.SamuraiTableSort?.refresh) mount.querySelectorAll('table').forEach(table => root.SamuraiTableSort.refresh(table));
  }
  return { render, markup, sourceTable, playedTopicDescription, thresholdLabel, visibleRows, chartOptions, state };
});
