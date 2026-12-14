/* Descriptive topic statistics. A topic is never assigned a tournament rating B. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SamuraiTopicStats = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const mean = values => values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null;

  function taxonomy(data) {
    const seen = new Set();
    return (Array.isArray(data?.taxonomy) ? data.taxonomy : []).filter(tag => {
      if (!tag || typeof tag.id !== 'string' || !tag.id || typeof tag.label !== 'string' || seen.has(tag.id)) return false;
      seen.add(tag.id); return true;
    });
  }
  function validTags(annotation, allowed) {
    // Most records have one or two tags. Avoid a Set per question.
    const result = [];
    if (Array.isArray(annotation?.tags)) {
      for (const id of annotation.tags) {
        if (typeof id === 'string' && allowed.has(id) && !result.includes(id)) result.push(id);
      }
    }
    return result;
  }
  function questionTags(question, data, allowed) {
    // Session snapshots retain their original labels, including an explicit
    // empty array. Older saved sessions can use the current annotation index.
    return validTags(Array.isArray(question?.topicTags) ? { tags: question.topicTags } : data?.training?.[String(question?.id)], allowed);
  }
  function wilson(successes, total) {
    if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(successes) || successes < 0 || successes > total) return null;
    const z = 1.959963984540054, p = successes / total, denominator = 1 + z * z / total;
    const center = (p + z * z / (2 * total)) / denominator;
    const half = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / denominator;
    return [Math.max(0, center - half), Math.min(1, center + half)];
  }
  function opponent(tournament, index) {
    const count = tournament.fieldCounts?.[index], success = tournament.fieldSuccesses?.[index];
    if (!finite(count) || count <= 0) return null;
    // Prefer the unrounded source ratio. An explicitly invalid count of takes
    // cannot be repaired by silently falling back to a rounded rate.
    if (success !== undefined && success !== null) {
      return finite(success) && success >= 0 && success <= count ? { rate: success / count, count } : null;
    }
    const rate = tournament.fieldRates?.[index];
    return finite(rate) && rate >= 0 && rate <= 1 ? { rate, count } : null;
  }

  function summarizePlayed(data, selectedGames) {
    const tags = taxonomy(data), allowed = new Set(tags.map(tag => tag.id));
    const games = [...new Map((Array.isArray(selectedGames) ? selectedGames : []).filter(t => t && t.id != null && t.included !== false).map(t => [String(t.id), t])).values()];
    const coverage = { games: games.length, totalQuestions: 0, knownQuestions: 0, missingTeamAnswers: 0,
      withText: 0, taggedQuestions: 0, unclassifiedQuestions: 0, unavailableQuestions: 0,
      comparableQuestions: 0, missingOpponentData: 0, mappedGames: 0 };
    const questions = [], mapped = new Set(), byTopic = new Map(tags.map(tag => [tag.id, []]));
    for (const tournament of games) {
      const total = Number.isInteger(tournament.totalQuestions) && tournament.totalQuestions >= 0 ? tournament.totalQuestions : String(tournament.mask || '').length;
      const canceled = new Set(tournament.canceledQuestions || []);
      for (let number = 1; number <= total; number++) {
        if (canceled.has(number)) continue;
        coverage.totalQuestions++;
        const result = String(tournament.mask || '')[number - 1];
        if (result !== '0' && result !== '1') { coverage.missingTeamAnswers++; continue; }
        coverage.knownQuestions++;
        const annotation = data?.played?.[String(tournament.id) + ':' + number];
        if (!annotation || annotation.status === 'unavailable') { coverage.unavailableQuestions++; continue; }
        coverage.withText++; mapped.add(String(tournament.id));
        const topics = validTags(annotation, allowed);
        if (!topics.length) { coverage.unclassifiedQuestions++; continue; }
        coverage.taggedQuestions++;
        const field = opponent(tournament, number - 1);
        if (!field) { coverage.missingOpponentData++; continue; }
        const row = { ...annotation, tags: topics, tournamentId: tournament.id, tournamentName: tournament.name,
          number, date: tournament.date, result: Number(result), fieldRate: field.rate, fieldCount: field.count };
        questions.push(row);
        for (const id of topics) byTopic.get(id).push(row);
      }
    }
    coverage.comparableQuestions = questions.length;
    coverage.mappedGames = mapped.size;
    const rows = tags.map(tag => {
      const tagged = byTopic.get(tag.id);
      const n = tagged.length, takes = tagged.reduce((sum, q) => sum + q.result, 0), expectedTakes = tagged.reduce((sum, q) => sum + q.fieldRate, 0);
      return { ...tag, questions: n, takes, games: new Set(tagged.map(q => String(q.tournamentId))).size,
        teamRate: n ? takes / n : null, fieldRate: n ? expectedTakes / n : null,
        difference: n ? (takes - expectedTakes) / n : null, expectedTakes,
        opponentResponses: tagged.reduce((sum, q) => sum + q.fieldCount, 0),
        share: questions.length ? n / questions.length : null, interval: wilson(takes, n) };
    });
    return { rows, questions, coverage };
  }

  function flattenRecords(records) {
    const rows = [], seenSessions = new Set();
    for (const record of Array.isArray(records) ? records : []) {
      if (!record || typeof record !== 'object') continue;
      if (Array.isArray(record.questions) && Array.isArray(record.attempts)) {
        if (record.id != null && seenSessions.has(String(record.id))) continue;
        if (record.id != null) seenSessions.add(String(record.id));
        record.questions.forEach((question, index) => {
          const attempt = record.attempts[index];
          if (question && attempt && attempt.status !== 'unplayed') rows.push({ ...question, ...attempt, id: question.id, sessionId: record.id });
        });
      } else if (record.status !== 'unplayed') rows.push(record);
    }
    return rows.filter(row => row.id != null && row.status !== 'unplayed');
  }
  function summarizeTraining(data, bank, records = []) {
    const tags = taxonomy(data), allowed = new Set(tags.map(tag => tag.id));
    const source = Array.isArray(bank) ? bank : Array.isArray(bank?.questions) ? bank.questions : [];
    // Last occurrence wins for duplicate IDs. Count each question once per
    // distinct tag, without materialising a copy of the bank for every topic.
    const ids = new Set(), counts = new Map();
    let taggedQuestions = 0;
    for (let i = source.length - 1; i >= 0; i--) {
      const question = source[i];
      if (question?.id == null) continue;
      const key = String(question.id);
      if (ids.has(key)) continue;
      ids.add(key);
      const topics = questionTags(question, data, allowed);
      if (topics.length) taggedQuestions++;
      for (const id of topics) counts.set(id, (counts.get(id) || 0) + 1);
    }
    const attempts = flattenRecords(records);
    const byTopic = new Map(tags.map(tag => [tag.id, []]));
    let taggedAttempts = 0;
    for (const row of attempts) {
      const topics = questionTags(row, data, allowed);
      if (topics.length) taggedAttempts++;
      for (const id of topics) byTopic.get(id).push(row);
    }
    const judged = attempts.filter(row => row.grade === 0 || row.grade === 1);
    const rows = tags.map(tag => {
      const practice = byTopic.get(tag.id), scored = practice.filter(row => row.grade === 0 || row.grade === 1);
      const correct = scored.reduce((sum, row) => sum + row.grade, 0);
      return { ...tag, bankCount: finite(tag.trainingCount) ? tag.trainingCount : 0,
        poolCount: counts.get(tag.id) || 0,
        attempted: practice.length, count: practice.length, judged: scored.length, correct,
        pending: practice.length - scored.length, rate: scored.length ? correct / scored.length : null,
        meanElapsed: mean(practice.map(row => row.elapsed).filter(finite)), interval: wilson(correct, scored.length),
        uniqueQuestions: new Set(practice.map(row => String(row.id))).size,
        sessions: new Set(practice.filter(row => row.sessionId != null).map(row => String(row.sessionId))).size };
    });
    return { rows, coverage: { poolQuestions: ids.size, taggedQuestions, unclassifiedQuestions: ids.size - taggedQuestions,
      attempted: attempts.length, judged: judged.length, correct: judged.reduce((sum, row) => sum + row.grade, 0),
      pending: attempts.length - judged.length, taggedAttempts,
      unclassifiedAttempts: attempts.length - taggedAttempts } };
  }
  return { taxonomy, questionTags, wilson, summarizePlayed, summarizeTraining };
});
