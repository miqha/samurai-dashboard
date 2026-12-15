/* Reconstruct one tournament at a time. Only cumulative scores and the
   per-question score histogram are needed, not a sorted table per frame. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SamuraiRace = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const OUR_ID = 100321;
  const targets = size => [['Тройка', Math.min(3,size)], ['Топ-10%', Math.ceil(size / 10)], ['Топ-25%', Math.ceil(size / 4)]];
  const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
  const place = r => r.first === r.last ? String(r.first) : r.first + '–' + r.last;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

  function packageInfo(game) {
    const rounds = (game.questionQty || []).filter(q => nonnegative(q) && q);
    let offset = 0;
    const ends = rounds.map(q => offset += q);
    const count = offset || game.totalQuestions || game.mask?.length || 0;
    const canceled = new Set((game.canceledQuestions || []).map(x => Number(x?.number ?? x))
      .filter(x => nonnegative(x) && x && x <= count));
    return {count, ends, canceled, available:count - canceled.size};
  }

  // Remove our result exactly once before trying the counterfactual. Include
  // both the first and the last place in a tie, ignoring any tie-breaks.
  function price(game) {
    const {available} = packageInfo(game);
    if (!nonnegative(game.score) || game.score > available || !Array.isArray(game.scoreDistribution)) return null;
    const freq = new Map();
    for (const {score, count} of game.scoreDistribution) {
      if (!nonnegative(score) || !nonnegative(count) || score > available) return null;
      freq.set(score, (freq.get(score) || 0) + count);
    }
    const size = [...freq.values()].reduce((a,b) => a+b, 0);
    if (!freq.get(game.score) || size !== game.fieldSize) return null;
    freq.set(game.score, freq.get(game.score) - 1);
    const scenario = score => {
      let first = 1;
      for (const [points, count] of freq) if (points > score) first += count;
      return {score, first, last:first + (freq.get(score) || 0)};
    };
    const options = [0,1,2,3].filter(extra => game.score + extra <= available)
      .map(extra => scenario(game.score + extra));
    const goals = targets(size)
      .map(([label, limit]) => {
        let score = game.score;
        while (score < available && scenario(score).first > limit) score++;
        const result = scenario(score);
        return {label, limit, extra:score - game.score, ...result};
      });
    return {size, options, goals};
  }

  function prefix(row, pack) {
    const mask = row.mask || '';
    if (typeof mask !== 'string' || (mask && mask.length !== pack.count) || !nonnegative(row.score)) return null;
    let known = 0, missing = 0;
    for (let q = 1; q <= pack.count; q++) {
      if (pack.canceled.has(q)) continue;
      if (mask[q-1] === '1') known++;
      else if (mask[q-1] !== '0') missing++;
    }
    // A '?' isn't an automatic miss. Reconstruct only if the official total
    // leaves exactly one possible allocation of points among unknown slots.
    const delta = row.score - known;
    if (delta !== 0 && delta !== missing) return null;
    const scores = new Uint32Array(pack.count + 1);
    for (let q = 1; q <= pack.count; q++) {
      const c = mask[q-1];
      const credit = c === '1' || (c !== '0' && delta > 0);
      scores[q] = scores[q-1] + Number(!pack.canceled.has(q) && credit);
    }
    return {id:Number(row.id), name:row.name || ('Команда ' + row.id), mask, scores, missing};
  }

  function replay(game, protocol) {
    const pack = packageInfo(game);
    if (!protocol?.length || protocol.length !== game.fieldSize || !pack.count) {
      return {error:'Полного протокола команд пока нет.'};
    }
    const teams = new Map(), frames = Array.from({length:pack.count + 1},
      (_, q) => new Uint32Array(q + 1));
    let inferred = 0;
    for (const row of protocol) {
      const team = prefix(row, pack);
      if (!team || !Number.isSafeInteger(team.id) || teams.has(team.id)) {
        return {error:'В протоколе есть пропуски или расхождения. Однозначно восстановить промежуточные места нельзя.'};
      }
      teams.set(team.id, team);
      if (team.missing) inferred++;
      team.scores.forEach((value, q) => frames[q][value]++);
    }
    const own = teams.get(OUR_ID);
    if (!own || own.scores[pack.count] !== game.score) return {error:'В протоколе нет подтверждённого результата нашей команды.'};
    // Inclusive suffix sums give each tie's two boundaries in constant time.
    for (const f of frames) for (let i = f.length - 2; i >= 0; i--) f[i] += f[i+1];
    function rank(id, q) {
      const team = teams.get(id), score = team.scores[q];
      const first = 1 + (frames[q][score+1] || 0), last = frames[q][score];
      return {q, score, first, last, mid:(first + last) / 2};
    }
    const path = id => frames.map((_, q) => rank(id, q));
    const steps = path(OUR_ID);
    const moves = [];
    let best, worst, rise, fall;
    for (const current of steps.slice(1)) {
      const q = current.q;
      if (pack.canceled.has(q)) continue;
      const previous = steps[q-1];
      if (current.score > previous.score && previous.last > current.last) {
        moves.push({q, passed:previous.last - current.last, caught:previous.first - current.first});
      }
      if (worst && worst.mid > current.mid && (!rise || rise.delta < worst.mid - current.mid))
        rise = {from:worst, to:current, delta:worst.mid - current.mid};
      if (best && current.mid > best.mid && (!fall || fall.delta < current.mid - best.mid))
        fall = {from:best, to:current, delta:current.mid - best.mid};
      if (!best || current.mid < best.mid) best = current;
      if (!worst || current.mid > worst.mid) worst = current;
    }
    moves.sort((a,b) => b.passed-a.passed || a.q-b.q);
    return {pack, teams, own, inferred, rank, path, steps, rise, fall, moves};
  }

  const palette = ['#b63c2b','#15745c','#485caf'];
  const date = value => String(value || '').slice(0,10).split('-').reverse().join('.');
  const step = q => q ? '№ ' + q : 'Старт';
  const label = (m, q) => {
    if (!q) return 'До начала игры';
    if (m.pack.canceled.has(q)) return 'Вопрос снят';
    if (!['0','1'].includes(m.own.mask[q-1])) return 'Нет отметки в протоколе';
    return m.own.mask[q-1] === '1' ? 'Взяли' : 'Не взяли';
  };
  const decimal = value => value.toLocaleString('ru-RU',{maximumFractionDigits:1});

  function priceCard(game) {
    const data = price(game);
    if (!data) return '<div class="notice">Для расчёта цены вопроса нужно полное распределение результатов.</div>';
    return `<article class="panel race-price">
      <div class="panel-head wrap"><h3>Цена одного вопроса</h3><span class="pill">На финише · команд: ${data.size}</span></div>
      <p class="chart-note">Как изменились бы места, если бы мы взяли больше при тех же результатах соперников?</p>
      <div class="race-options">${data.options.map((r,i) => `<div>
        <span>${i ? '+' + i : 'Факт'} · взято ${r.score}</span>
        <strong>${place(r)}</strong>
        <small>${i ? 'Обошли бы ещё: ' + (data.options[0].last - r.last) : 'Места по взятиям'}</small>
      </div>`).join('')}</div>
      <div class="race-goals">${data.goals.map(g => `<div>
        <span>${g.label} · до ${g.limit}-го места</span>
        <strong>${g.extra ? '+' + g.extra : 'В цели'}</strong>
        <small>${g.score} из ${packageInfo(game).available} · места ${place(g)}</small>
      </div>`).join('')}</div>
      <p class="tiny-note">Процент от числа команд округляем вверх. Для попадания достаточно делить последнее проходное место. Сравнение по взятым вопросам, без дополнительных показателей и пересчёта B.</p>
    </article>`;
  }

  function highlights(model) {
    const cards = [[model.rise,'Максимальный подъём'],[model.fall,'Самый большой спад']];
    return `<div class="grid equal"><article class="panel">
      <h3>Повороты игры</h3>
      <p class="chart-note">Самое большое изменение среднего места среди делящих позицию. Считаем после первого действительного вопроса.</p>
      ${cards.map(([event,title], i) => !event ? `<p class="chart-note">${title}: нет движения</p>`
        : `<button class="race-event" type="button" data-seek="${event.to.q}">
          <span><b>${title}</b><small>${step(event.from.q)} → ${step(event.to.q)} · места ${place(event.from)} → ${place(event.to)}</small></span>
          <strong class="${i ? 'red' : 'green'}">${i ? '↓' : '↑'} ${decimal(event.delta)}</strong>
        </button>`).join('')}
    </article><article class="panel">
      <h3>Сколько команд обошли за вопрос</h3>
      <p class="chart-note">Считаем команды, с которыми шли вровень и которые оставили позади. Нажмите на строку для повтора.</p>
      ${model.moves.slice(0,3).map(move => `<button type="button" class="race-event" data-seek="${move.q}">
        <span><b>Вопрос ${move.q}</b><small>Догнали ещё: ${move.caught} · место ${place(model.steps[move.q])}</small></span>
        <strong class="green">+${move.passed}</strong>
      </button>`).join('') || '<p class="chart-note">Таких взятий не было.</p>'}
    </article></div>`;
  }

  function replayPanel(m) {
    return `<article class="panel race-stage">
      <div class="panel-head wrap">
        <h3>Места после каждого вопроса</h3>
        <span class="pill">Команд: ${m.teams.size} · вопросов в зачёте: ${m.pack.available}</span>
      </div>
      <div class="race-live">
        <div class="race-player">
          <div class="race-score">
            <span>Место <b id="racePlace"></b></span>
            <span>Взято <b id="raceTaken"></b></span>
            <button type="button" id="raceAnswer"></button>
          </div>
          <div id="raceChart" class="chart" role="img" aria-label="Место по числу взятых вопросов. Верхняя позиция — лидер."></div>
          <div class="race-controls">
            <button id="racePlay" type="button">▶ Пуск</button>
            <button id="racePrev" type="button" aria-label="Предыдущий вопрос">‹</button>
            <input id="raceSeek" type="range" min="0" max="${m.pack.count}" step="1" value="${m.pack.count}" aria-label="Номер вопроса">
            <button id="raceNext" type="button" aria-label="Следующий вопрос">›</button>
            <select id="raceSpeed" aria-label="Скорость воспроизведения"><option value="1400">½×</option><option value="700" selected>1×</option><option value="350">2×</option></select>
          </div>
          <div class="race-rounds">
            <button type="button" data-frame="0">Старт</button>
            ${m.pack.ends.map((q,i) => `<button type="button" data-frame="${q}">Тур ${i+1} · ${m.steps[q].score} из ${q - [...m.pack.canceled].filter(c => c <= q).length}</button>`).join('')}
          </div>
          <div class="race-gaps" id="raceGaps"></div>
          <p class="tiny-note">Линия — середина диапазона общих мест. Заливка — все места, которые мы делим по взятиям. Нажмите точку, чтобы перейти к вопросу.</p>
        </div>
        <section class="race-standings">
          <div class="race-standings-head"><b>Лидеры и соседи</b><span>Взято</span></div>
          <ol id="raceBoard" aria-label="Лидеры и выбранные команды"></ol>
          <details id="raceFull"><summary>Все команды</summary><div id="raceFullTable" class="table-wrap"></div></details>
        </section>
      </div>
      <div class="race-watch">
        <strong><i style="--swatch:${palette[0]}"></i>Самурайская самоизоляция</strong>
        ${[1,2].map(i => `<label><i style="--swatch:${palette[i]}"></i><select id="raceTeam${i}" aria-label="Соперник ${i}"></select></label>`).join('')}
      </div>
      <p class="tiny-note">Выберите до двух команд для сравнения. Места считаем по числу взятий после каждого вопроса, без дополнительных показателей. Очерёдность при равенстве — по алфавиту.</p>
      ${m.inferred ? `<p class="tiny-note">Команд с пробелами в ответах: ${m.inferred}. Для них начисление баллов однозначно следует из итоговой суммы. Неизвестные ответы остаются без отметки.</p>` : ''}
      <span class="sr-only" role="status" id="raceStatus"></span>
    </article>`;
  }

  function drawChart(m, ctx, follows, q, jump) {
    const paths = follows.map(id => id ? (id === OUR_ID ? m.steps : m.path(id)) : null);
    const o = ctx.base();
    o.animation = false;
    o.grid = {left:39, right:14, top:16, bottom:28};
    o.xAxis.data = m.steps.map(s => String(s.q));
    o.xAxis.boundaryGap = false;
    o.xAxis.axisLabel = {...o.xAxis.axisLabel, showMaxLabel:true, interval:Math.max(1, Math.ceil(m.pack.count / 9)-1)};
    o.yAxis = {...o.yAxis, inverse:true, min:1, max:Math.max(m.teams.size,2), minInterval:1};
    o.tooltip.formatter = points => {
      const index = points[0]?.dataIndex;
      if (!m.steps[index]) return '';
      return '<b>' + step(index) + ' · ' + label(m,index) + '</b>' + follows.map((id,i) => {
        if (!id) return '';
        const r = paths[i][index];
        return '<br>' + esc(m.teams.get(id).name) + ': ' + place(r) + ' · взято ' + r.score;
      }).join('');
    };
    const band = {type:'line', stack:'places', lineStyle:{opacity:0}, symbol:'none', silent:true, tooltip:{show:false}};
    o.series = [
      {...band, data:m.steps.map(s => s.first)},
      {...band, data:m.steps.map(s => s.last - s.first), stackStrategy:'all', areaStyle:{color:'#eaa690',opacity:.36}},
      ...follows.flatMap((id, i) => id ? [{
        type:'line', id:'race-path-' + id, name:m.teams.get(id).name,
        data:paths[i].map(r => r.mid), symbol:'circle', symbolSize:i ? 4 : 6,
        showAllSymbol:true, itemStyle:{color:palette[i]}, lineStyle:{width:i ? 1.8 : 2.8, type:i === 2 ? 'dashed' : 'solid'},
        z:i ? 3 : 4
      }] : []),
      {id:'race-cursor',type:'scatter',symbolSize:12, silent:true, tooltip:{show:false},
       itemStyle:{color:palette[0],borderColor:'white',borderWidth:2,opacity:1}, z:5,
       markLine:{symbol:'none',silent:true,label:{show:false},lineStyle:{color:'#627870',width:1.2},data:[{xAxis:q}]},
       data:[[q,m.steps[q].mid]]}
    ];
    const chart = ctx.chart('raceChart',o, p => jump(p.dataIndex));
    return index => chart?.setOption({series:[{
      id:'race-cursor',markLine:{data:[{xAxis:index}]},data:[[index,m.steps[index].mid]]
    }]});
  }

  function drawBoard(m, nodes, sorted, follows, q) {
    // Keep only a handful of keyed rows in the animation. All teams remain
    // accessible on demand, even in a field of close to a thousand.
    const pinned = new Set(follows.filter(Boolean));
    const ownIndex = sorted.findIndex(row => row.id === OUR_ID);
    sorted.slice(0,3).forEach(row => pinned.add(row.id));
    for (let d=1; pinned.size < Math.min(sorted.length,8); d++) {
      if (sorted[ownIndex-d]) pinned.add(sorted[ownIndex-d].id);
      if (pinned.size < 8 && sorted[ownIndex+d]) pinned.add(sorted[ownIndex+d].id);
    }
    const board = nodes.board;
    board.style.height = pinned.size * 36 + 'px';
    const old = new Map(Array.from(board.children, node => [Number(node.dataset.team),node]));
    const leader = sorted[0].scores[q];
    nodes.gaps.innerHTML = targets(sorted.length).map(([label,limit]) => {
      const gap = sorted[limit-1].scores[q] - m.own.scores[q];
      return '<span>'+label+' <b class="'+(gap>0?'red':'green')+'">'+
        (!q ? '—' : gap>0 ? 'ещё '+gap : '✓')+'</b></span>';
    }).join('');
    let pos = 0;
    for (const team of sorted) {
      if (!pinned.has(team.id)) continue;
      const rank = m.rank(team.id, q), idx = follows.indexOf(team.id);
      let row = old.get(team.id);
      if (!row) {
        row = document.createElement('li');
        row.dataset.team = String(team.id);
        row.innerHTML = '<span></span><b></b><strong></strong>';
        row.children[1].textContent = team.name;
        board.appendChild(row);
      }
      old.delete(team.id);
      row.className = idx < 0 ? '' : 'race-pinned';
      row.style.setProperty('--swatch',palette[idx] || '#789887');
      row.style.setProperty('--progress', (leader ? rank.score/leader*100 : 0) + '%');
      row.style.transform = 'translateY(' + (36*pos++) + 'px)';
      row.title = team.name + ': ' + place(rank) + ', взято ' + rank.score;
      row.children[0].textContent = place(rank);
      row.children[2].textContent = rank.score;
    }
    for (const row of old.values()) row.remove();
    if (nodes.full.open) {
      nodes.table.innerHTML = `<table><thead><tr><th>Место</th><th>Команда</th><th>Взято</th></tr></thead><tbody>${sorted.map(team => {
        const r = m.rank(team.id,q);
        return `<tr${follows.includes(team.id) ? ' class="race-highlight"' : ''}>
          <td data-sort-value="${r.mid}">${place(r)}</td><td>${esc(team.name)}</td><td>${r.score}</td></tr>`;
      }).join('')}</tbody></table>`;
    }
  }

  let selectedGame = null, marked = [null,null], cleanup;
  function hide() {
    cleanup?.();
    cleanup = null;
  }

  function bindPlayer(m, ctx, game, mount) {
    const $ = id => mount.querySelector('#race' + id);
    const sortedNames = [...m.teams.values()].sort((a,b) => a.name.localeCompare(b.name,'ru') || a.id-b.id);
    const dropdowns = [$('Team1'),$('Team2')];
    const follows = [OUR_ID, ...marked.map(id => m.teams.has(id) && id !== OUR_ID ? id : null)];
    const nodes = {board:$('Board'), full:$('Full'), table:$('FullTable'), gaps:$('Gaps')};
    const play = $('Play'), seek = $('Seek'), answer = $('Answer'), speed = $('Speed');
    const end = m.pack.count;
    let q = end, timer = null, moveCursor;

    function pause() {
      clearInterval(timer);
      timer = null;
      nodes.board.classList.remove('is-playing');
      play.textContent = '▶ Пуск';
      play.setAttribute('aria-label', q === end ? 'Воспроизвести с начала' : 'Продолжить воспроизведение');
    }
    function updateBoard() {
      const order = [...sortedNames].sort((a,b) => b.scores[q] - a.scores[q]);
      drawBoard(m,nodes,order,follows,q);
    }
    function update(next) {
      q = Math.max(0, Math.min(end,next));
      const r = m.steps[q];
      $('Place').textContent = place(r);
      $('Taken').textContent = r.score;
      $('Prev').disabled = q === 0;
      $('Next').disabled = q === end;
      answer.textContent = q ? step(q) + ' · ' + label(m,q) + ' ↗' : 'До начала игры';
      answer.disabled = !q;
      seek.value = String(q);
      seek.setAttribute('aria-valuetext', q ? 'Вопрос ' + q + ' из ' + end : 'Старт');
      for (const b of mount.querySelectorAll('[data-frame]')) {
        b.setAttribute('aria-pressed',String(Number(b.dataset.frame) === q));
      }
      if (!timer) $('Status').textContent = step(q) + '. Место ' + place(r) + '. Взято ' + r.score;
      moveCursor?.(q);
      updateBoard();
    }
    function jump(value) {
      if (!nonnegative(value)) return;
      pause();
      update(value);
    }
    function start() {
      nodes.full.open = false;
      if (q === end) update(0);
      nodes.board.classList.add('is-playing');
      play.textContent = 'Ⅱ Пауза';
      play.setAttribute('aria-label','Пауза');
      timer = setInterval(() => {
        if (document.hidden || !play.isConnected) { pause(); return; }
        if (q+1 === end) pause();
        update(q+1);
      }, Number(speed.value));
    }
    function refreshLines() {
      dropdowns.forEach((select,i) => {
        const target = follows[i+1], other = follows[2-i];
        select.innerHTML = '<option value="">Соперник ' + (i+1) + '</option>' + sortedNames
          .filter(team => team.id !== OUR_ID && team.id !== other)
          .map(team => `<option value="${team.id}">${esc(team.name)}</option>`).join('');
        select.value = target ? String(target) : '';
        select.disabled = select.options.length === 1;
      });
      moveCursor = drawChart(m,ctx,follows,q,jump);
      updateBoard();
    }
    dropdowns.forEach((select,i) => {
      select.onchange = () => {
        pause();
        follows[i+1] = marked[i] = Number(select.value) || null;
        refreshLines();
      };
    });
    seek.oninput = () => jump(Number(seek.value));
    play.onclick = () => timer ? pause() : start();
    $('Prev').onclick = () => jump(q-1);
    $('Next').onclick = () => jump(q+1);
    speed.onchange = () => { if (timer) { pause(); start(); } };
    answer.onclick = () => { pause(); ctx.openTournament(game.id,q); };
    nodes.full.ontoggle = () => {
      if (nodes.full.open) { pause(); updateBoard(); }
      else nodes.table.replaceChildren();
    };
    for (const b of mount.querySelectorAll('[data-frame]')) b.onclick = () => jump(Number(b.dataset.frame));
    for (const b of mount.querySelectorAll('[data-seek]')) b.onclick = () => {
      jump(Number(b.dataset.seek));
      seek.focus({preventScroll:true});
      $('Chart').scrollIntoView({block:'center'});
    };
    pause();
    refreshLines();
    update(q);
    cleanup = pause;
    mount.querySelector('#raceDetails').onclick = () => { pause(); ctx.openTournament(game.id); };
  }

  function render(ctx) {
    hide();
    const mount = document.getElementById('raceRoot');
    const games = [...ctx.selected].sort((a,b) => b.date.localeCompare(a.date) || b.id-a.id);
    if (!games.length) {
      mount.innerHTML = '<p class="notice">Нет выступлений в этом срезе.</p>';
      return;
    }
    const key = ctx.tournamentId ?? selectedGame;
    const game = games.find(t => String(t.id) === String(key)) || games[0];
    selectedGame = game.id;
    if (ctx.rivalId && Number(ctx.rivalId) !== OUR_ID) {
      marked = [Number(ctx.rivalId),...marked.filter(id => id !== Number(ctx.rivalId))].slice(0,2);
    }
    const m = replay(game,ctx.protocols?.tournaments?.[game.id]);
    mount.innerHTML = `<div class="race-heading">
      <label>Турнир<select id="raceGame">${games.map(t => `<option value="${esc(t.id)}">${date(t.date)} · ${esc(t.name)}</option>`).join('')}</select></label>
      <button id="raceDetails" type="button" class="text-button">Разбор игры ↗</button>
    </div>
    ${m.error ? '<div class="notice">' + esc(m.error) + ' Повтор недоступен. Для итогов используем распределение баллов.</div>' : replayPanel(m)}
    ${priceCard(game)}
    ${m.error ? '' : highlights(m)}`;
    const select = mount.querySelector('#raceGame');
    select.value = String(game.id);
    select.onchange = () => {
      if (ctx.openRace) ctx.openRace(select.value);
      else render({...ctx,tournamentId:select.value,rivalId:null});
      mount.querySelector('#raceGame').focus({preventScroll:true});
    };
    if (!m.error) bindPlayer(m,ctx,game,mount);
    else mount.querySelector('#raceDetails').onclick = () => ctx.openTournament(game.id);
  }

  return {render, hide, price, replay};
});
