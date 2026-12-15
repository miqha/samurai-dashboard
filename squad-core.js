/* Portable challenges: explicit question IDs, no server or shared mutable state. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SamuraiSquadCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const limit = 36, seats = 6;
  const levels = [25, 50, 80, 100];
  const format = 'samurai-six-v1';
  const nameKey = s => s.normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('ru').replace(/ё/g, 'е');
  function playerName(value) {
    if (typeof value !== 'string' || value.length > 64 || !value.trim() || /[\u0000-\u001f]/.test(value)) {
      throw new Error('Укажите имя или псевдоним до 64 символов.');
    }
    return value.trim().replace(/\s+/g, ' ');
  }
  // Detect accidental mixing of snapshots, not authentication. Topic labels
  // can be refined independently without changing the question itself.
  function fingerprint(questions, nonce) {
    let h = 2166136261;
    const source = JSON.stringify([nonce, questions.map(q => [q.id, q.text, q.handoutText, q.form,
      q.answer, q.acceptedAnswers, q.acceptedText, q.rejectedText, q.media?.map(m => m.url)])]);
    for (let i = 0; i < source.length; i++) h = Math.imul(h ^ source.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }
  function codeFor(questions, nonce) {
    const ids = questions.map(q => {
      const match = /^gq-pack-(\d+)-question-(\d+)$/.exec(q.id);
      if (!match) throw new Error('У вопроса нет постоянного номера.');
      return match[1] + '-' + match[2];
    });
    if (!ids.length || ids.length > limit || new Set(ids).size !== ids.length) throw new Error('Некорректный набор вопросов.');
    return ['sx1', nonce, fingerprint(questions, nonce), ...ids].join('.');
  }
  function resolve(input, index) {
    const code = String(input).trim().split('#squad/').pop();
    const [version, nonce, hash, ...ids] = code.split('.');
    if (code.length > 1200 || version !== 'sx1' || !/^[a-z0-9]{1,12}$/.test(nonce) ||
        !hash || !ids.length || ids.length > limit || new Set(ids).size !== ids.length ||
        ids.some(id => !/^\d{1,12}-\d{1,12}$/.test(id))) {
      throw new Error('Не удалось прочитать код. Скопируйте ссылку или код целиком.');
    }
    const deck = ids.map(id => index.get('gq-pack-' + id.replace('-', '-question-')));
    if (deck.some(q => !q)) throw new Error('Часть вопросов недоступна в этой версии базы. Откройте тот же снимок, что и у автора подборки.');
    if (fingerprint(deck, nonce) !== hash) throw new Error('Код повреждён или вопросы изменились. Проверьте ссылку и версию базы.');
    return {code, deck};
  }
  function pack(code, name, attempts) {
    return { format, code, name:playerName(name), answers:attempts.map(a => ({
      answer:a.answer, grade:a.grade, confidence:a.answer.trim() ? a.confidence ?? null : null
    })) };
  }
  // Only fully played and judged records enter the same denominator.
  function validate(record, code, count) {
    if (record?.format !== format) throw new Error('Нужен файл результата из раздела «Шесть самураев».');
    if (record.code !== code) throw new Error('Это другая подборка. Откройте приглашение, по которому играл участник.');
    const name = playerName(record.name);
    if (!Array.isArray(record.answers) || record.answers.length !== count) throw new Error('Не совпало число вопросов.');
    const answers = record.answers.map(a => {
      if (!a || typeof a.answer !== 'string' || a.answer.length > 2000 ||
          ![0, 1].includes(a.grade) || (!a.answer.trim() && (a.grade !== 0 || a.confidence !== null)) ||
          (a.confidence !== null && !levels.includes(a.confidence))) {
        throw new Error('Есть непроверенный ответ или некорректная оценка.');
      }
      return { answer:a.answer, grade:a.grade, confidence:a.confidence };
    });
    return {format, code, name, answers};
  }
  function addPlayer(players, record) {
    if (players.some(p => nameKey(p.name) === nameKey(record.name))) throw new Error('Этот игрок уже добавлен. Для замены удалите прежний результат.');
    if (players.length >= seats) throw new Error('Все шесть мест заняты.');
    return [...players, record];
  }
  function summarize(deck, players) {
    const people = players.map(p => ({name:p.name, correct:0, unique:0, confidence:levels.map(level => ({level,n:0,correct:0}))}));
    const topics = new Map(), missed = [], hits = [], distribution = Array(players.length + 1).fill(0);
    for (const [i,q] of deck.entries()) {
      const winners = [];
      for (const [j,person] of people.entries()) {
        const a = players[j].answers[i];
        if (a.grade === 1) { person.correct++; winners.push(j); }
        const bin = person.confidence.find(b => b.level === a.confidence);
        if (bin) { bin.n++; bin.correct += a.grade; }
      }
      distribution[winners.length]++;
      if (!winners.length) missed.push(i);
      if (winners.length === 1 && people.length > 1) people[winners[0]].unique++;
      hits.push(winners);
      for (const id of new Set(q.topicTags || [])) {
        if (!topics.has(id)) topics.set(id, {id,label:q.topicLabels?.[id] || id, total:0, missed:0, byPlayer:people.map(() => 0)});
        const topic = topics.get(id);
        topic.total++;
        if (!winners.length) topic.missed++;
        for (const j of winners) topic.byPlayer[j]++;
      }
    }
    const pairs = [];
    for (let a = 0; a < people.length; a++) for (let b = a + 1; b < people.length; b++) {
      let onlyA = 0, onlyB = 0, both = 0;
      for (const row of hits) {
        const x = row.includes(a), y = row.includes(b);
        if (x && y) both++;
        else if (x) onlyA++;
        else if (y) onlyB++;
      }
      pairs.push({a,b,onlyA,onlyB,both,total:onlyA + onlyB + both,gain:Math.min(onlyA,onlyB)});
    }
    pairs.sort((a,b) => b.total - a.total || b.gain - a.gain);
    return {people, pairs, hits, missed, distribution, potential:deck.length - missed.length,
      topics:[...topics.values()].sort((a,b)=> b.missed-a.missed || b.total-a.total || a.label.localeCompare(b.label,'ru'))};
  }
  return {limit,seats,levels,nameKey,playerName,codeFor,resolve,pack,validate,addPlayer,summarize};
});
