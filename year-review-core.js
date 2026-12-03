/* Descriptive annual review. No network, DOM, randomness or personal-answer attribution. */
(function (root, factory) {
  'use strict';
  const api = factory(typeof module === 'object' && module.exports ? require('./analytics.js') : root.SamuraiStats);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SamuraiYearReview = api;
})(typeof window !== 'undefined' ? window : globalThis, function (A) {
  'use strict';
  const number = value => typeof value === 'number' && Number.isFinite(value);
  const mean = values => values.length ? values.reduce((sum, value) => sum + value / values.length, 0) : null;
  const fraction = (value, count) => count > 0 ? value / count : null;
  const unique = values => Array.from(new Set(values));
  const chronological = (a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.id).localeCompare(String(b.id));
  const months = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  const positiveInteger = (value, fallback) => Number.isInteger(value) && value > 0 ? value : fallback;
  const validCalendarDate = value => {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(String(value || ''));
    if (!match) return false;
    const [year, month, day] = match.slice(1).map(Number), date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  };
  const format = (value, digits = 0) => number(value) ? value.toLocaleString('ru-RU', { maximumFractionDigits: digits }) : '—';
  const roster = t => {
    const seen = new Set(), result = [];
    for (const p of Array.isArray(t?.players) ? t.players : []) {
      if (!p || typeof p !== 'object' || p.id === null || p.id === undefined || !String(p.id).trim() || p.tentative || p.ambiguous) continue;
      const id = String(p.id);
      if (seen.has(id)) continue;
      seen.add(id); result.push({ id, name: typeof p.name === 'string' && p.name.trim() ? p.name : 'Участник ' + id });
    }
    return result;
  };
  const knownRoster = t => Array.isArray(t?.players) && t.players.length > 0 && t.rosterKnown !== false && t.rosterComplete !== false && t.players.every(p => p && typeof p === 'object' && p.id !== null && p.id !== undefined && String(p.id).trim() && !p.tentative && !p.ambiguous);
  const hasPlayer = (t, id) => roster(t).some(p => p.id === String(id));
  const rosterSize = t => knownRoster(t) ? roster(t).length : null;
  const sampleSd = values => values.length > 1 ? Math.sqrt(values.reduce((sum, value) => sum + Math.pow(value - mean(values), 2) / (values.length - 1), 0)) : null;
  const quantile = (values, p) => {
    const sorted = values.slice().sort((a, b) => a - b);
    if (!sorted.length) return null;
    const position = (sorted.length - 1) * p, lower = Math.floor(position), upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  };
  // Two-sided 95% Student-t critical values; using df=30 above 30 is conservative.
  const criticalValues = [null, 12.706205, 4.302653, 3.182446, 2.776445, 2.570582, 2.446912, 2.364624, 2.306004, 2.262157, 2.228139, 2.200985, 2.178813, 2.160369, 2.144787, 2.131450, 2.119905, 2.109816, 2.100922, 2.093024, 2.085963, 2.079614, 2.073873, 2.068658, 2.063899, 2.059539, 2.055529, 2.051831, 2.048407, 2.045230, 2.042272];
  const critical = df => criticalValues[Math.max(1, Math.min(30, Math.floor(df)))];

  function performanceDistribution(games) {
    const values = games.map(A.performance).filter(number);
    const edges = [0, 250, 500, 750, 1000, 1500];
    return { count: values.length, min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null,
      median: quantile(values, .5), q25: quantile(values, .25), q75: quantile(values, .75), sd: sampleSd(values),
      bins: edges.map((from, i) => ({ from, to: edges[i + 1] ?? null, label: i === edges.length - 1 ? from + '+' : from + '–' + (edges[i + 1] - 1), count: values.filter(v => v >= from && (i === edges.length - 1 || v < edges[i + 1])).length })) };
  }

  function groupSummary(games) {
    const summary = A.summarize(games), sd = sampleSd(games.map(A.performance).filter(number));
    const half = summary.performanceGames >= 2 ? critical(summary.performanceGames - 1) * sd / Math.sqrt(summary.performanceGames) : null;
    return { games: summary.games, performanceGames: summary.performanceGames, missingPerformanceGames: summary.missingPerformanceGames,
      tournamentIds: games.map(t => t.id),
      avgPerformance: summary.avgPerformance, mean: summary.avgPerformance, medianPerformance: summary.medianPerformance,
      knownAnswers: summary.knownAnswers, takes: summary.takes, takeRate: summary.takeRate,
      lower: half === null ? null : summary.avgPerformance - half, upper: half === null ? null : summary.avgPerformance + half,
      sd, best: summary.best, worst: summary.worst };
  }
  function grouped(games, keyOf, descriptor) {
    const groups = new Map();
    for (const t of games) { const key = keyOf(t); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(t); }
    return Array.from(groups, ([key, rows]) => ({ ...descriptor(key, rows), ...groupSummary(rows) }));
  }
  function monthGroups(games, year) {
    return months.map((label, index) => {
      const id = String(year) + '-' + String(index + 1).padStart(2, '0');
      return { month: index + 1, id, label, ...groupSummary(games.filter(t => String(t.date).slice(0, 7) === id)) };
    });
  }
  function quarterGroups(games) {
    return [1, 2, 3, 4].map(quarter => ({ quarter, id: 'q' + quarter, label: ['I', 'II', 'III', 'IV'][quarter - 1] + ' квартал', ...groupSummary(games.filter(t => Math.ceil(Number(String(t.date).slice(5, 7)) / 3) === quarter)) }));
  }
  function rosterGroups(games) {
    return grouped(games, rosterSize, size => ({ size, name: size === null ? 'Состав неизвестен' : String(size) + ' в заявке', basis: 'published-team-members' })).sort((a, b) => a.size === null ? 1 : b.size === null ? -1 : a.size - b.size);
  }
  function formatGroups(games) {
    return grouped(games, t => t.type === null || t.type === undefined ? 'unknown' : String(t.type), (id, rows) => ({ id, name: rows[0].typeName || 'Формат неизвестен' })).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name, 'ru'));
  }
  function progress(games) {
    const rated = games.filter(t => number(A.performance(t))).slice().sort(chronological);
    const recent = rated.length >= 5 ? groupSummary(rated.slice(-5)) : null;
    const previous = rated.length >= 10 ? groupSummary(rated.slice(-10, -5)) : null;
    return { eligible: !!(recent && previous), previous, recent, delta: recent && previous ? recent.avgPerformance - previous.avgPerformance : null,
      window: 5, previousIds: previous ? rated.slice(-10, -5).map(t => t.id) : [], recentIds: recent ? rated.slice(-5).map(t => t.id) : [] };
  }
  function opponent(t, index) {
    const count = t?.fieldCounts?.[index], success = t?.fieldSuccesses?.[index];
    if (!Number.isInteger(count) || count <= 0) return null;
    if (success !== undefined && success !== null) return Number.isInteger(success) && success >= 0 && success <= count ? { count, rate: success / count } : null;
    const rate = t?.fieldRates?.[index];
    return number(rate) && rate >= 0 && rate <= 1 ? { count, rate } : null;
  }
  function taxonomy(data) {
    const seen = new Set();
    return (Array.isArray(data?.taxonomy) ? data.taxonomy : []).filter(tag => {
      if (!tag || typeof tag.id !== 'string' || !tag.id || typeof tag.label !== 'string' || seen.has(tag.id)) return false;
      seen.add(tag.id); return true;
    }).map(({ id, label, parent = null, group = null }) => ({ id, label, parent, group }));
  }
  function questionIndex(games, data, tags, threshold) {
    const allowed = new Set(tags.map(t => t.id)), byId = new Map(games.map(t => [String(t.id), t]));
    return A.questionDetails(games).map(q => {
      const t = byId.get(String(q.tournamentId)), annotation = data?.played?.[String(q.tournamentId) + ':' + q.number];
      const matched = !!annotation && annotation.status !== 'unavailable' && annotation.cancelled !== true && annotation.canceled !== true && (annotation.tournamentId == null || String(annotation.tournamentId) === String(q.tournamentId)) && (annotation.number == null || annotation.number === q.number);
      const valid = matched ? unique((Array.isArray(annotation.tags) ? annotation.tags : []).filter(id => typeof id === 'string' && allowed.has(id))) : [];
      const field = opponent(t, q.number - 1);
      return { ...q, players: roster(t), matched, tags: valid, fieldRate: field ? field.rate : null, fieldCount: field ? field.count : null,
        comparable: (q.result === 0 || q.result === 1) && !!field && field.count >= threshold,
        rosterKnown: knownRoster(t), questionId: matched ? annotation.questionId ?? null : null };
    });
  }
  function questionSummary(questions) {
    const takes = questions.reduce((sum, q) => sum + q.result, 0), expected = questions.reduce((sum, q) => sum + q.fieldRate, 0);
    return { questions: questions.length, knownAnswers: questions.length, games: unique(questions.map(q => q.tournamentKey)).length, takes,
      tournamentIds: unique(questions.map(q => q.tournamentId)),
      takeRate: fraction(takes, questions.length), fieldTakeRate: fraction(expected, questions.length), delta: fraction(takes - expected, questions.length),
      fieldExpected: questions.length ? expected : null, excess: questions.length ? takes - expected : null,
      opponentResponses: questions.reduce((sum, q) => sum + q.fieldCount, 0) };
  }
  function difficultyBands(questions) {
    const reliable = questions.filter(q => q.comparable);
    return [
      { id: 'rare', label: '≤20%', lower: 0, upper: .2 },
      { id: 'hard', label: '>20–40%', lower: .2, upper: .4 },
      { id: 'middle', label: '>40–60%', lower: .4, upper: .6 },
      { id: 'popular', label: '>60–80%', lower: .6, upper: .8 },
      { id: 'very-popular', label: '>80–100%', lower: .8, upper: 1 }
    ].map((band, index) => ({ ...band, ...questionSummary(reliable.filter(q => (index === 0 ? q.fieldRate >= 0 : q.fieldRate > band.lower) && q.fieldRate <= band.upper)) }));
  }
  function rarity(questions) {
    const reliable = questions.filter(q => q.comparable), rare = reliable.filter(q => q.fieldRate <= .2), popular = reliable.filter(q => q.fieldRate >= .6);
    return { rareTakes: questionSummary(rare.filter(q => q.result === 1)), popularMisses: questionSummary(popular.filter(q => q.result === 0)),
      rareQuestions: questionSummary(rare), popularQuestions: questionSummary(popular) };
  }
  function coverage(questions, games) {
    const known = questions.filter(q => q.result === 0 || q.result === 1);
    return { totalQuestions: questions.length, knownAnswers: known.length,
      matchedQuestions: known.filter(q => q.matched).length, matchedGames: unique(known.filter(q => q.matched).map(q => q.tournamentKey)).length,
      classifiedQuestions: known.filter(q => q.tags.length).length, comparableQuestions: known.filter(q => q.tags.length && q.comparable).length,
      unknownRosterGames: games.filter(t => !knownRoster(t)).length, knownRosterGames: games.filter(knownRoster).length,
      missingOpponentQuestions: known.filter(q => !q.comparable).length };
  }
  function clusterVariance(questions) {
    const groups = new Map();
    for (const q of questions) {
      if (!groups.has(q.tournamentKey)) groups.set(q.tournamentKey, { count: 0, sum: 0 });
      const group = groups.get(q.tournamentKey); group.count++; group.sum += q.result - q.fieldRate;
    }
    if (groups.size < 2) return null;
    const total = questions.reduce((sum, q) => sum + q.result - q.fieldRate, 0);
    const jackknife = Array.from(groups.values(), g => (total - g.sum) / (questions.length - g.count));
    const center = mean(jackknife);
    return (groups.size - 1) / groups.size * jackknife.reduce((sum, value) => sum + Math.pow(value - center, 2), 0);
  }
  function differenceInterval(withQuestions, withoutQuestions, eligible, effect) {
    const unavailable = reason => ({ low: null, high: null, lower: null, upper: null, available: false, level: .95, method: 'tournament-cluster-jackknife', reason, standardError: null, df: null, includesZero: null });
    if (!eligible) return unavailable('insufficient_support');
    const a = clusterVariance(withQuestions), b = clusterVariance(withoutQuestions);
    if (a === null || b === null) return unavailable('insufficient_clusters');
    const se = Math.sqrt(a + b), df = Math.min(unique(withQuestions.map(q => q.tournamentKey)).length - 1, unique(withoutQuestions.map(q => q.tournamentKey)).length - 1);
    // Identical observed clusters cannot justify certainty about an unseen game.
    if (!(se > 1e-12)) return unavailable('no_observed_cluster_variation');
    const half = critical(df) * se, low = Math.max(-2, effect - half), high = Math.min(2, effect + half);
    return { low, high, lower: low, upper: high, available: true, level: .95, method: 'tournament-cluster-jackknife', reason: null, standardError: se, df, includesZero: low <= 0 && high >= 0 };
  }
  function compareTopics(tags, questions, playerId, thresholds) {
    return tags.map(tag => {
      const selected = questions.filter(q => q.tags.includes(tag.id) && q.comparable);
      const present = selected.filter(q => q.players.some(p => String(p.id) === playerId));
      const absent = selected.filter(q => q.rosterKnown && !q.players.some(p => String(p.id) === playerId));
      const withSummary = questionSummary(present), withoutSummary = questionSummary(absent);
      const eligible = [withSummary, withoutSummary].every(s => s.questions >= thresholds.minTopicQuestions && s.games >= thresholds.minTopicGames);
      const effect = withSummary.delta === null || withoutSummary.delta === null ? null : withSummary.delta - withoutSummary.delta;
      const uncertainty = differenceInterval(present, absent, eligible, effect);
      const reason = eligible ? null : 'Нужно не менее ' + thresholds.minTopicQuestions + ' вопросов и ' + thresholds.minTopicGames + ' турниров в каждой группе.';
      const signal = !eligible ? 'insufficient' : !uncertainty.available || uncertainty.includesZero ? 'uncertain'
        : effect >= thresholds.minPracticalEffect && uncertainty.low > 0 ? 'positive'
          : effect <= -thresholds.minPracticalEffect && uncertainty.high < 0 ? 'negative' : 'near-zero';
      return { ...tag, with: withSummary, without: withoutSummary, effect, eligible, uncertainty, reason, signal,
        excludedUnknownRosterQuestions: selected.filter(q => !q.rosterKnown && !q.players.some(p => String(p.id) === playerId)).length };
    });
  }
  function timeline(games) {
    return games.map(t => ({ id: t.id, name: t.name || '', date: t.date || '', performance: A.performance(t), score: number(t.score) ? t.score : null,
      position: number(t.position) ? t.position : null, fieldSize: number(t.fieldSize) ? t.fieldSize : null,
      rosterSize: rosterSize(t), players: roster(t), type: t.type, typeName: t.typeName || '', url: t.url || null }));
  }
  function teammateRows(games, playerId) {
    const registry = new Map(games.flatMap(roster).filter(p => p.id !== playerId).map(p => [p.id, p]));
    return Array.from(registry.values(), p => ({ ...p, ...groupSummary(games.filter(t => hasPlayer(t, p.id))) })).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name, 'ru'));
  }
  function contextualSplits(games, questions, quarters) {
    const reliable = questions.filter(q => q.comparable), window = 5, runs = [];
    for (let i = 0; i + window <= games.length; i++) {
      const segment = games.slice(i, i + window), ids = new Set(segment.map(t => String(t.id)));
      const stats = questionSummary(reliable.filter(q => ids.has(String(q.tournamentId))));
      if (stats.games >= 3 && stats.questions >= 30) runs.push({ ...stats, window, ids: segment.map(t => t.id), firstDate: segment[0].date, lastDate: segment.at(-1).date });
    }
    const roundCounts = new Map(games.map(t => [String(t.id), Array.isArray(t.questionQty) ? t.questionQty.filter(n => number(n) && n > 0).length : 0]));
    const eligibleGames = new Set(games.filter(t => {
      const id = String(t.id), last = roundCounts.get(id);
      return last >= 2 && reliable.some(q => String(q.tournamentId) === id && q.round === 1) && reliable.some(q => String(q.tournamentId) === id && q.round === last);
    }).map(t => String(t.id)));
    const opening = questionSummary(reliable.filter(q => eligibleGames.has(String(q.tournamentId)) && q.round === 1));
    const final = questionSummary(reliable.filter(q => eligibleGames.has(String(q.tournamentId)) && q.round === roundCounts.get(String(q.tournamentId))));
    const supportedQuarters = quarters.filter(q => q.performanceGames >= 3);
    const previous = supportedQuarters.length >= 2 ? supportedQuarters[0] : null, recent = supportedQuarters.length >= 2 ? supportedQuarters.at(-1) : null;
    return { relativeRuns: { window, best: runs.slice().sort((a, b) => b.delta - a.delta || a.firstDate.localeCompare(b.firstDate))[0] || null, windows: runs.length },
      rounds: { opening, final, eligible: opening.games >= 3 && final.games >= 3 && opening.questions >= 10 && final.questions >= 10,
        delta: opening.delta === null || final.delta === null ? null : final.delta - opening.delta },
      quarterChange: { eligible: !!(previous && recent), previous, recent, delta: previous && recent ? recent.avgPerformance - previous.avgPerformance : null } };
  }
  function playerFacts(player) {
    const active = player.months.filter(m => m.games), max = active.length ? Math.max(...active.map(m => m.games)) : 0;
    const peak = active.filter(m => m.games === max);
    const { rareTakes, popularMisses } = player.rarity;
    const rare = rareTakes.questions, losses = popularMisses.questions;
    const facts = [
      { id: 'months', label: 'Самый насыщенный месяц', text: peak.length ? peak.map(m => m.label).join(', ') + ': игр — ' + max + '.' : 'Нет опубликованных игр.', value: max, months: peak.map(m => m.month) },
      { id: 'teammates', label: 'Партнёры по году', text: 'Уникальных партнёров в опубликованных заявках — ' + player.diversity.teammates + '.', value: player.diversity.teammates },
      { id: 'lineups', label: 'Разные составы', text: 'Разных полностью известных заявок с участием игрока — ' + player.diversity.lineups + '.', value: player.diversity.lineups },
      { id: 'rare', label: 'Редкие командные взятия', text: 'В турнирах с игроком команда взяла ' + rare + ' вопросов с долей поля ≤20% и минимум 30 ответами соперников.', value: rare, tournamentIds: rareTakes.tournamentIds },
      { id: 'popularMisses', label: 'Материал для разбора', text: 'Команда не взяла ' + losses + ' вопросов с долей поля ≥60% в турнирах с игроком; это не личные ошибки.', value: losses, tournamentIds: popularMisses.tournamentIds }
    ];
    if (player.best) facts.unshift({ id: 'best', label: 'Пик B', text: player.best.name + ': B = ' + format(player.best.performance) + '.', value: player.best.performance, tournamentId: player.best.id });
    const run = player.splits.relativeRuns.best;
    if (run) facts.push({ id: 'field-run', label: 'Лучший отрезок к полю', text: 'С ' + run.firstDate.slice(0, 10) + ' по ' + run.lastDate.slice(0, 10) + ': в окне из пяти игр команда взяла ' + format(run.takeRate * 100, 1) + '% против ' + format(run.fieldTakeRate * 100, 1) + '% поля; сопоставимых вопросов — ' + run.questions + ', турниров с ними — ' + run.games + '. Это выбранный лучший отрезок, без проверки значимости.', value: run.delta, tournamentIds: run.tournamentIds, contextTournamentIds: run.ids });
    const rounds = player.splits.rounds;
    if (rounds.eligible) facts.push({ id: 'round-balance', label: 'Старт и финиш', text: 'На одних и тех же ' + rounds.opening.games + ' турнирах первый тур: ' + format(rounds.opening.takeRate * 100, 1) + '% (' + rounds.opening.takes + '/' + rounds.opening.questions + '), последний: ' + format(rounds.final.takeRate * 100, 1) + '% (' + rounds.final.takes + '/' + rounds.final.questions + '). Разница с полем: ' + format(rounds.opening.delta * 100, 1) + ' → ' + format(rounds.final.delta * 100, 1) + ' п.п. Сложность вопросов и длина туров могут различаться.', value: rounds.delta, tournamentIds: rounds.opening.tournamentIds });
    const quarterly = player.splits.quarterChange;
    if (quarterly.eligible) facts.push({ id: 'quarter-progress', label: 'Квартальная дуга', text: quarterly.previous.label + ': средний B ' + format(quarterly.previous.avgPerformance) + ' (' + quarterly.previous.performanceGames + ' оценок); ' + quarterly.recent.label + ': ' + format(quarterly.recent.avgPerformance) + ' (' + quarterly.recent.performanceGames + '). Турниры, соперники и составы менялись.', value: quarterly.delta });
    return facts;
  }
  function assignRoles(players) {
    const remaining = new Set(players.map(p => p.id));
    const specs = [
      { id: 'ronin', label: 'Ронин', metric: 'soloGames', value: p => p.timeline.filter(t => t.rosterSize === 1).length || null, text: p => 'Турниров с единственным участником в опубликованной заявке — ' + p.timeline.filter(t => t.rosterSize === 1).length + '. Заявка не подтверждает фактическое число людей за столом.' },
      { id: 'small-roster', label: 'Малый отряд', metric: 'smallRosterGames', value: p => { const n = p.timeline.filter(t => t.rosterSize === 2 || t.rosterSize === 3).length; return n >= 2 ? n : null; }, text: p => 'Турниров с заявкой на двоих — ' + p.timeline.filter(t => t.rosterSize === 2).length + ', с заявкой на троих — ' + p.timeline.filter(t => t.rosterSize === 3).length + '. Это опубликованный список участников, не фактическое число людей за столом.' },
      { id: 'rhythm', label: 'Хранитель ритма', metric: 'games', value: p => p.games, text: p => 'Опубликованных игр за год — ' + p.games + '.' },
      { id: 'high-bar', label: 'Острый клинок', metric: 'avgPerformance', value: p => p.performanceGames >= 10 ? p.avgPerformance : null, text: p => 'Средний командный B в играх с участником — ' + format(p.avgPerformance) + '; оценок — ' + p.performanceGames + '.' },
      { id: 'progress', label: 'Восходящий путь', metric: 'recentChange', value: p => p.splits.change.eligible && p.splits.change.delta > 0 ? p.splits.change.delta : null, text: p => 'Средний B последних пяти игр выше предыдущих пяти на ' + format(p.splits.change.delta) + '.' },
      { id: 'connections', label: 'Связующий клана', metric: 'teammates', value: p => p.diversity.teammates, text: p => 'Разных партнёров в заявках за год — ' + p.diversity.teammates + '.' },
      { id: 'steady', label: 'Спокойная стойка', metric: 'performanceSd', value: p => p.performanceGames >= 10 && number(p.distributions.performance.sd) ? -p.distributions.performance.sd : null, text: p => 'Средний B — ' + format(p.avgPerformance) + ', выборочный разброс B — ' + format(p.distributions.performance.sd) + ' на ' + p.performanceGames + ' играх.' },
      { id: 'long-format', label: 'Дальний поход', metric: 'longGames', value: p => p.timeline.filter(t => p._longIds.has(String(t.id))).length || null, text: p => 'Турниров с пакетом от 60 вопросов — ' + p.timeline.filter(t => p._longIds.has(String(t.id))).length + '.' },
      { id: 'autumn', label: 'Осенний дозор', metric: 'autumnGames', value: p => p.months.slice(8, 11).reduce((sum, m) => sum + m.games, 0) || null, text: p => 'С сентября по ноябрь в заявке — ' + p.months.slice(8, 11).reduce((sum, m) => sum + m.games, 0) + ' игр.' },
      { id: 'routes', label: 'Смена построений', metric: 'lineups', value: p => p.diversity.lineups, text: p => 'Полностью известных разных составов с участником — ' + p.diversity.lineups + '.' },
      { id: 'calendar', label: 'Круг сезона', metric: 'activeMonths', value: p => p.months.filter(m => m.games).length, text: p => 'Месяцев с опубликованными выступлениями — ' + p.months.filter(m => m.games).length + '.' },
      { id: 'formats', label: 'Смена оружия', metric: 'formats', value: p => p.diversity.formats, text: p => 'Разных форматов турнира — ' + p.diversity.formats + '.' }
    ];
    for (const spec of specs) {
      const ranked = players.filter(p => number(spec.value(p))).slice().sort((a, b) => spec.value(b) - spec.value(a) || a.id.localeCompare(b.id));
      const p = ranked.find(p => remaining.has(p.id));
      if (!p) continue;
      const score = spec.value(p), value = spec.metric === 'performanceSd' ? -score : score;
      const source = p.timeline.filter(t => spec.id === 'ronin' ? t.rosterSize === 1 : spec.id === 'small-roster' ? t.rosterSize === 2 || t.rosterSize === 3
        : spec.id === 'long-format' ? p._longIds.has(String(t.id)) : spec.id === 'autumn' ? Number(t.date.slice(5, 7)) >= 9 && Number(t.date.slice(5, 7)) <= 11
          : ['high-bar', 'steady'].includes(spec.id) ? number(t.performance) : spec.id === 'progress' ? p.splits.change.previousIds.concat(p.splits.change.recentIds).includes(t.id) : true);
      const units = { soloGames: 'games', smallRosterGames: 'games', games: 'games', avgPerformance: 'performance', recentChange: 'performance', performanceSd: 'performance', teammates: 'players', longGames: 'games', autumnGames: 'games', lineups: 'lineups', activeMonths: 'months', formats: 'formats' };
      p.role = { id: spec.id, label: spec.label, evidence: spec.text(p), metric: spec.metric, value, unit: units[spec.metric] || 'count', tournamentIds: source.map(t => t.id),
        rankWithinYear: 1 + ranked.filter(other => spec.value(other) > score).length, descriptive: true };
      remaining.delete(p.id);
    }
    for (const p of players) if (remaining.has(p.id)) p.role = { id: 'own-path-' + p.id, label: 'Свой маршрут', evidence: 'Игр — ' + p.games + ', известных оценок B — ' + p.performanceGames + '.', metric: 'games', value: p.games, descriptive: true };
  }

  function build(tournaments, topicData, options) {
    if (!A || typeof A.performance !== 'function' || typeof A.summarize !== 'function') throw new TypeError('Load analytics.js before year-review-core.js.');
    const o = options || {}, year = Number.isInteger(Number(o.year)) && Number(o.year) >= 1900 ? Number(o.year) : 2026;
    const thresholds = { minPlayerGames: Math.max(10, positiveInteger(o.minPlayerGames, 10)), minFieldCount: Math.max(30, positiveInteger(o.minFieldCount, 30)),
      minTopicQuestions: Math.max(10, positiveInteger(o.minTopicQuestions, 10)), minTopicGames: Math.max(3, positiveInteger(o.minTopicGames, 3)),
      minPracticalEffect: number(o.minPracticalEffect) && o.minPracticalEffect >= 0 ? o.minPracticalEffect : .05 };
    const seen = new Set();
    const games = A.filter(Array.isArray(tournaments) ? tournaments : [], { year }).filter(t => {
      if (t.resultsAvailable !== true || !number(t.score) || !validCalendarDate(t.date)) return false;
      if (t.id !== null && t.id !== undefined) { if (seen.has(String(t.id))) return false; seen.add(String(t.id)); }
      return true;
    }).slice().sort(chronological);
    const tags = taxonomy(topicData), questions = questionIndex(games, topicData, tags, thresholds.minFieldCount);
    const registry = new Map(games.flatMap(roster).map(p => [p.id, p]));
    const longIds = new Set(games.filter(t => t.totalQuestions >= 60).map(t => String(t.id)));
    const allPlayers = Array.from(registry.values(), identity => {
      const present = games.filter(t => hasPlayer(t, identity.id)), presentIds = new Set(present.map(t => String(t.id)));
      const pq = questions.filter(q => presentIds.has(String(q.tournamentId))), summary = A.summarize(present);
      const topics = compareTopics(tags, questions, identity.id, thresholds), mates = teammateRows(present, identity.id);
      const profile = { ...identity, eligible: present.length >= thresholds.minPlayerGames, games: present.length, performanceGames: summary.performanceGames,
        avgPerformance: summary.avgPerformance, medianPerformance: summary.medianPerformance, summary, best: summary.best, worst: summary.worst,
        months: monthGroups(present, year), timeline: timeline(present), teammates: mates, topics,
        coverage: { ...coverage(pq, present), eligibleTopicCount: topics.filter(t => t.eligible).length, unknownRosterGames: games.filter(t => !knownRoster(t)).length,
          withKnownRosterGames: present.filter(knownRoster).length, withoutKnownRosterGames: games.filter(t => knownRoster(t) && !hasPlayer(t, identity.id)).length },
        splits: { rosterSizes: rosterGroups(present), formats: formatGroups(present), quarters: quarterGroups(present),
          firstHalf: groupSummary(present.filter(t => Number(String(t.date).slice(5, 7)) <= 6)),
          secondHalf: groupSummary(present.filter(t => Number(String(t.date).slice(5, 7)) > 6)), change: progress(present) },
        diversity: { teammates: mates.length, lineups: unique(present.filter(knownRoster).map(t => roster(t).map(p => p.id).sort().join('|'))).length,
          formats: unique(present.filter(t => t.type !== null && t.type !== undefined).map(t => String(t.type))).length },
        distributions: { performance: performanceDistribution(present) }, role: null, facts: [], _longIds: longIds };
      profile.difficultyBands = difficultyBands(pq); profile.rarity = rarity(pq);
      profile.distributions.rosterSizes = profile.splits.rosterSizes; profile.distributions.months = profile.months; profile.distributions.formats = profile.splits.formats;
      Object.assign(profile.splits, contextualSplits(present, pq, profile.splits.quarters));
      profile.topicHighlights = { positive: topics.filter(t => t.eligible && t.effect > 0).sort((a, b) => b.effect - a.effect), negative: topics.filter(t => t.eligible && t.effect < 0).sort((a, b) => a.effect - b.effect),
        supportedPositive: topics.filter(t => t.signal === 'positive').sort((a, b) => b.effect - a.effect), supportedNegative: topics.filter(t => t.signal === 'negative').sort((a, b) => a.effect - b.effect) };
      profile.facts = playerFacts(profile);
      return profile;
    }).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name, 'ru'));
    const players = allPlayers.filter(p => p.eligible); assignRoles(players);
    for (const p of allPlayers) delete p._longIds;
    const summary = A.summarize(games), teamTopics = tags.map(tag => ({ ...tag, ...questionSummary(questions.filter(q => q.comparable && q.tags.includes(tag.id))) }));
    const team = { summary, best: summary.best, worst: summary.worst, months: monthGroups(games, year), quarters: quarterGroups(games),
      topics: teamTopics, pairs: A.pairs(games.map(t => ({ ...t, players: roster(t) }))), rosterSizes: rosterGroups(games), formats: formatGroups(games), timeline: timeline(games),
      coverage: { ...coverage(questions, games), eligiblePlayers: players.length, allPlayers: allPlayers.length },
      difficultyBands: difficultyBands(questions), rarity: rarity(questions),
      diversity: { players: allPlayers.length, lineups: unique(games.filter(knownRoster).map(t => roster(t).map(p => p.id).sort().join('|'))).length },
      distributions: { performance: performanceDistribution(games) } };
    return { version: '1.0.0', year, thresholds, team, players, allPlayers, methodology };
  }

  const methodology = {
    scope: 'Опубликованные включённые турниры команды с годом начала ' + 'в выбранном календарном году. Дата — начало окна турнира, а не день фактической игры; год может быть неполным.',
    performance: 'B берётся только из SamuraiStats.performance (официальный rating.b). Каждый турнир с B имеет одинаковый вес; нулевой B учитывается, пропуски исключаются. Это результат команды в заявке игрока.',
    topics: 'По теме считаем среднее (ответ команды 0/1 − доля взятия остальных команд) отдельно с игроком и без него, затем вычитаем второе из первого. Каждый вопрос имеет одинаковый вес; минимум 30 известных ответов соперников на вопрос. Это не тематический B и не личные взятия.',
    absence: 'Без игрока считаются только непустые полностью идентифицированные заявки. Пустая, частично неизвестная или явно неполная заявка не доказывает отсутствия человека. Участие устанавливается по известному ID.',
    support: 'Сравнение темы требует минимум 10 известных сопоставимых вопросов и 3 разных турниров в каждой группе. Доли и эффект выражены в долях единицы, B — в официальных баллах.',
    uncertainty: 'Приближённый 95% интервал разности: delete-one-tournament jackknife для взвешенных по вопросам средних в двух непересекающихся группах; дисперсии складываются, t с df=min(число турниров групп)−1. Выше 30 df используется консервативный t для 30. При нулевой наблюдаемой кластерной вариации интервал не заявляется.',
    limitations: 'Небольшие выборки, повторные вопросы и пакеты, календарь, соперники, редакторы и совместно меняющиеся составы ограничивают сравнения. Интервалы не исправляют смешение причин и не учитывают перебор множества тем. Автоматические темы могут ошибаться и пересекаются; проценты тем нельзя складывать. Знак эффекта не доказывает влияние игрока.',
    signals: 'positive/negative требуют достаточной выборки, интервала по одну сторону нуля и эффекта не менее 5 п.п. по умолчанию. Это исследовательские метки, без поправки на множественные сравнения; uncertain не означает отсутствия связи.',
    roles: 'Роли — разные описательные подписи года с числовым основанием, а не оценка обязанностей, причинного вклада или личности. Один участник получает одну подпись; rankWithinYear показывает реальное место по выбранной метрике, когда оно определено.',
    facts: 'Лучший отрезок выбирается среди последовательных окон по пять опубликованных игр с минимум тремя турнирами и 30 надёжными вопросами. Старт и финиш сравниваются на одних играх с известным полем в обоих турах; это не доказательство усталости. Кварталы требуют минимум три известных B каждый. Все даты — окна турниров, не установленные даты фактической игры.',
    lineups: 'Размер и разнообразие состава относятся к опубликованным заявкам, не к фактическому числу людей за столом. Неизвестные составы выделены отдельно.'
  };
  return { build, methodology, version: '1.0.0' };
});
