/* Compare published team scores first; only expand masks for the chosen opponent. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SamuraiRivals = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  const TEAM = 100321;
  const validScore = x => Number.isInteger(x) && x >= 0;
  const clean = x => String(x).trim().toLowerCase().replace(/ё/g, 'е');
  const chronological = (a, b) => Date.parse(a.date) - Date.parse(b.date) || a.id - b.id;
  const words = new Intl.Collator('ru', {sensitivity:'base', numeric:true});

  function standings(selected, protocols) {
    const seen = new Set(), opponents = new Map();
    let covered = 0;
    for (const t of [...selected].sort(chronological)) {
      if (t.included === false || seen.has(t.id) || !validScore(t.score)) continue;
      seen.add(t.id);
      const rows = protocols?.tournaments?.[t.id];
      if (!Array.isArray(rows) || !rows.some(r => r.id === TEAM && r.score === t.score)) continue;
      const used = new Set();
      for (const r of rows) {
        if (r.id === TEAM || !Number.isInteger(r.id) || r.id <= 0 || !validScore(r.score) || used.has(r.id)) continue;
        used.add(r.id);
        let team = opponents.get(r.id);
        if (!team) {
          team = {id:r.id, name:'#' + r.id, matches:[], wins:0, ties:0, losses:0, margin:0};
          opponents.set(r.id, team);
        }
        // Keep former names searchable even when the team renamed itself.
        if (r.name) team.name = r.name;
        const gap = t.score - r.score;
        team.matches.push({t, r, gap});
        team.margin += gap;
        if (gap > 0) team.wins++;
        else if (gap < 0) team.losses++;
        else team.ties++;
      }
      if (used.size) covered++;
    }
    const teams = [...opponents.values()];
    for (const team of teams) {
      team.search = clean([team.id, ...new Set(team.matches.map(m => m.r.name))].join(' '));
      team.games = team.matches.length;
      team.balance = team.games - Math.abs(team.wins - team.losses);
    }
    teams.sort((a,b) => b.games-a.games || b.balance-a.balance || words.compare(a.name,b.name) || a.id-b.id);
    // A one-sided series cannot be a rivalry. Ties count as balanced games.
    const derby = teams.reduce((best,t) => t.games >= 3 && t.balance > (best?.balance || 0) ? t : best, null);
    return {teams, covered, derby};
  }

  function compareMasks(match, topics, labels) {
    const {t, r} = match;
    const canceled = new Set(t.canceledQuestions || []);
    const questions = [];
    let total = 0;
    for (let n = 1; n <= (t.totalQuestions ?? t.mask?.length ?? 0); n++) {
      if (canceled.has(n)) continue;
      total++;
      const a = t.mask?.[n-1], b = r.mask?.[n-1];
      if ((a !== '1' && a !== '0') || (b !== '1' && b !== '0')) continue;
      const tag = topics?.played?.[t.id + ':' + n];
      const tags = Array.isArray(tag?.tags) ? [...new Set(tag.tags.filter(k => labels.has(k)))] : [];
      const field = t.fieldRates?.[n-1];
      questions.push({t, n, tags, outcome:a+b, source:Number.isSafeInteger(tag?.questionId) && tag.questionId > 0 ? tag.questionId : null,
        field:Number.isFinite(field) && field >= 0 && field <= 1 ? field : null});
    }
    return {questions, total};
  }

  function surprise(matches) {
    // Use only tournaments whose entire playing window had already closed.
    // Overlapping start dates cannot reveal the order the teams actually played.
    let best = null;
    for (const match of matches) {
      if (match.gap <= 0) continue;
      const past = matches.filter(m => Date.parse(m.t.dateEnd) < Date.parse(match.t.date));
      const losses = past.filter(m => m.gap < 0).length;
      if (past.length < 3 || losses * 2 <= past.length) continue;
      const rate = losses / past.length;
      if (!best || rate > best.rate || (rate === best.rate && match.gap > best.match.gap))
        best = {match, rate, losses, games:past.length};
    }
    return best;
  }

  function duel(team, topics) {
    const labels = new Map((topics?.taxonomy || []).map(x => [x.id,x.label]));
    const all = [], groups = new Map(), outcomes = {'10':0,'01':0,'11':0,'00':0};
    let wins = 0, losses = 0, mostWins = 0, mostLosses = 0, total = 0, tagged = 0;
    let narrow = null, peak = null;
    const matches = team.matches.map(match => {
      const pair = compareMasks(match, topics, labels);
      total += pair.total;
      let ours = 0, theirs = 0, costly = null;
      for (const q of pair.questions) {
        all.push(q);
        outcomes[q.outcome]++;
        if (q.outcome === '10') ours++;
        if (q.outcome === '01') {
          theirs++;
          if (q.field != null && (!costly || q.field > costly.field)) costly = q;
        }
        if (q.tags.length) tagged++;
        for (const id of q.tags) {
          if (!groups.has(id)) groups.set(id,{id,label:labels.get(id),n:0,ours:0,theirs:0});
          const g = groups.get(id);
          g.n++;
          if (q.outcome[0] === '1') g.ours++;
          if (q.outcome[1] === '1') g.theirs++;
        }
      }
      const result = {...match, ours, theirs, costly, compared:pair.questions.length};
      const {gap} = match;
      if (gap < 0 && (!narrow || gap > narrow.gap ||
          (gap === narrow.gap && (costly?.field ?? -1) > (narrow.costly?.field ?? -1)))) narrow = result;
      if (gap > 0 && (!peak || gap > peak.gap)) peak = result;
      wins = gap > 0 ? wins + 1 : 0;
      losses = gap < 0 ? losses + 1 : 0;
      mostWins = Math.max(mostWins, wins);
      mostLosses = Math.max(mostLosses, losses);
      return result;
    });
    const themes = [...groups.values()].map(g => ({...g, gap:(g.ours-g.theirs)/g.n}))
      .sort((a,b) => b.n-a.n || words.compare(a.label,b.label));
    return {matches, themes, labels, questions:all, total, tagged, outcomes, mostWins, mostLosses,
      wins, losses, narrow, peak, upset:surprise(matches)};
  }

  const e = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const number = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1});
  const fmt = n => number.format(n);
  const delta = n => (n>0?'+':'') + fmt(n);
  const dateFmt = new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow'});
  const date = t => Number.isFinite(Date.parse(t.date)) ? dateFmt.format(new Date(t.date)) : '—';
  const score = m => m.t.score + ' : ' + m.r.score;
  const side = n => n > 0 ? 'rv-win' : n < 0 ? 'rv-loss' : '';
  const outcomeNames = {'10':'Только мы', '01':'Только соперник', '11':'Обе взяли', '00':'Обе пропустили'};
  const outcomeOrder = ['10','01','11','00'];
  const head = labels => '<thead><tr>' + labels.map(x => '<th>' + x + '</th>').join('') + '</tr></thead>';
  const tourButton = (t, text, n) => `<button type="button" class="text-button" data-tournament="${t.id}"${n ? ` data-question-number="${n}"` : ''}>${e(text)} ↗</button>`;
  const option = (id,text) => `<option value="${e(id)}">${e(text)}</option>`;
  const blank = text => `<p class="chart-note">${e(text)}</p>`;
  const versus = (team, data, derby) => {
    const record = [[team.wins,'Победы'],[team.ties,'Ничьи'],[team.losses,'Поражения']];
    const recent = data.wins ? 'Побед подряд сейчас: ' + data.wins : data.losses ? 'Поражений подряд сейчас: ' + data.losses : 'Последняя встреча — ничья';
    return `<section class="rv-score panel">
      <div>
        <div class="eyebrow">${derby ? 'Главное дерби' : 'Личные встречи'} · Игр: ${team.games}</div>
        <h3 id="rivalTitle" tabindex="-1">${e(team.name)}</h3>
        <div class="rv-streak">${recent}</div>
      </div>
      <div>
        <div class="rv-totals">${record.map(([n,x])=>`<div><strong>${n}</strong>${x}</div>`).join('')}</div>
        <div class="rv-bar" aria-hidden="true">${record.map(([n])=>`<i style="flex:${n}"></i>`).join('')}</div>
        <div class="rv-streak">Лучшая серия побед: ${data.mostWins} · Самая длинная серия поражений: ${data.mostLosses}</div>
      </div>
    </section>`;
  };

  function moment(title, m, text, extra = '') {
    return `<article class="panel rv-moment">
      <div class="panel-head"><h3>${title}</h3><b class="${side(m.gap)}">${score(m)}</b></div>
      ${tourButton(m.t,m.t.name)}
      <p class="chart-note">${e(text)} ${extra}</p></article>`;
  }
  function highlights(data) {
    const {narrow,upset,peak} = data;
    const items = [];
    if (upset) items.push(moment('Неожиданная победа',upset.match,
      `До этой игры соперник обошёл нас в ${upset.losses} из ${upset.games} завершившихся встреч. Здесь наш отрыв: +${upset.match.gap}.`));
    else if (peak) items.push(moment('Крупнейшая победа',peak,`Отрыв по взятым вопросам: +${peak.gap}.`));
    if (narrow) {
      const q = narrow.costly;
      items.push(moment('Обидное поражение',narrow,
        `Минимальное отставание: ${-narrow.gap}.` + (q ? ` Соперник взял, мы пропустили. Взяло поле: ${fmt(100*q.field)}%.` : ''),
        q ? tourButton(q.t,'Вопрос №' + q.n,q.n) : ''));
    }
    return items.length ? `<div class="rv-highlights">${items.join('')}</div>` : '';
  }

  function trend(context,matches) {
    const {chart,base,colors,openTournament} = context;
    const o = base();
    const bound = Math.ceil(1.25 * Math.max(1,...matches.map(m => Math.abs(m.gap))));
    o.grid = {left:34,right:18,top:25,bottom:40};
    o.xAxis.data = matches.map(m => date(m.t));
    o.xAxis.axisLine = {onZero:false,lineStyle:{color:colors.gray}};
    o.yAxis = {...o.yAxis,min:-bound,max:bound,minInterval:1,axisLabel:{...o.yAxis.axisLabel,formatter:delta}};
    o.tooltip.formatter = points => {
      const m = matches[points[0].dataIndex];
      return `<b>${e(m.t.name)}</b><br>${date(m.t)} · ${e(m.r.name)}<br>Мы : соперник — ${score(m)}<br>Разница: <b>${delta(m.gap)}</b>`;
    };
    o.series = [{
      type:'bar',name:'Разница взятий',barMaxWidth:40,
      data:matches.map(m => ({value:m.gap,itemStyle:{color:m.gap>0 ? colors.green : colors.red,
        borderRadius:m.gap>0 ? [4,4,0,0] : [0,0,4,4]}})),
      labelLayout:{hideOverlap:true},
      label:{show:matches.length<=18,position:'outside',fontSize:11,color:colors.ink,formatter:p=>p.value ? delta(p.value) : ''},
      markLine:{silent:true,symbol:'none',label:{show:false},lineStyle:{type:'solid',color:'#94a69e'},data:[{yAxis:0}]}
    },{
      type:'scatter',name:'Ничья',symbol:'diamond',symbolSize:12,itemStyle:{color:'#8b6520'},
      data:matches.map(m => m.gap === 0 ? 0 : null)
    }];
    chart('rivalTrend',o,p => openTournament(matches[p.dataIndex].t.id));
  }

  function topicsTable(themes, min) {
    const visible = themes.filter(row => row.n >= min);
    if (!visible.length) return blank('Недостаточно вопросов. Снизьте порог над таблицей.');
    const ratio = (count, n) => `<td data-sort-value="${count/n}">${fmt(100*count/n)}%<span class="table-sub">${count} / ${n}</span></td>`;
    return `<table>${head(['Тема','Вопросов','Мы','Соперник','Разница, п. п.'])}<tbody>${visible.map(g => `<tr>
      <td class="table-title" data-sort-value="${e(g.label)}"><button type="button" class="text-button" data-rv-theme="${e(g.id)}">${e(g.label)} ↓</button></td>
      <td>${g.n}</td>${ratio(g.ours,g.n)}${ratio(g.theirs,g.n)}
      <td data-sort-value="${g.gap}"><span class="rv-delta ${side(g.gap)}">
        <span class="rv-scale" aria-hidden="true"><i style="width:${Math.abs(g.gap)*50}%;left:${50+Math.min(g.gap,0)*50}%"></i></span>
        ${delta(g.gap*100)}</span></td></tr>`).join('')}</tbody></table>`;
  }

  function questionTable(rows, labels) {
    if (!rows.length) return blank('Таких вопросов нет. Смените тему или выберите другой результат.');
    return `<table>${head(['Турнир','№','Кто взял','Темы','Взяло поле','Текст'])}
      <tbody>${rows.map(q => `<tr>
        <td class="table-title">${e(q.t.name)}<span class="table-sub">${date(q.t)}</span></td>
        <td data-sort-value="${q.n}">${tourButton(q.t,q.n,q.n)}</td>
        <td class="${side(+q.outcome[0]-q.outcome[1])}">${outcomeNames[q.outcome]}</td>
        <td class="table-title">${q.tags.map(id => e(labels.get(id))).join(', ') || '—'}</td>
        <td data-sort-value="${q.field ?? ''}">${q.field == null ? '—' : fmt(q.field*100)+'%'}</td>
        <td>${q.source ? `<a class="inline-link" href="https://gotquestions.online/question/${q.source}" target="_blank" rel="noopener">Вопрос ↗</a>` : '—'}</td>
      </tr>`).join('')}</tbody></table>`;
  }

  function compareQuestions(mount, data) {
    const {questions, themes, outcomes, labels, total, tagged} = data;
    if (!questions.length) {
      mount.innerHTML = '<div class="notice">Нет вопросов с известным ответом обеих команд. Можно сравнить итоговые счета ниже.</div>';
      return;
    }
    const min = [10,5,1].find(n => themes[0]?.n >= n) || 1;
    mount.innerHTML = `<section class="panel">
      <div class="panel-head wrap"><h3>По каким темам мы сильнее</h3>
      ${themes.length ? `<label>Вопросов на тему <select id="rivalMin">${[10,5,1].map(n=>option(n,'От '+n)).join('')}</select></label>` : ''}</div>
      <p class="chart-note">С темами: ${tagged} из ${questions.length} сравнимых вопросов. ${themes.length ? 'Один вопрос может входить в несколько тем. Выберите тему для разбора. На малых выборках разница неустойчива.' : 'Разметка для этой пары недоступна.'}</p>
      <div class="table-wrap" id="rivalThemes"></div>
    </section>
    <section class="panel" id="rivalQuestions" tabindex="-1">
      <div class="panel-head wrap"><h3>Кто взял вопрос</h3>
        <select id="rivalQuestionTheme" aria-label="Тема вопроса">${option('','Все темы')}${themes.map(row=>option(row.id,row.label)).join('')}</select>
      </div>
      <p class="chart-note">Сравнили ${questions.length} из ${total} действительных вопросов. Пропуски в масках исключены. Номер открывает разбор турнира, ссылка на текст — GotQuestions.</p>
      <div class="rv-counts">${outcomeOrder.map(k=>`<button type="button" data-outcome="${k}" aria-pressed="false"><span>${outcomeNames[k]}</span><b>${outcomes[k]}</b></button>`).join('')}</div>
      <div class="rv-line"><div role="status" id="rivalQuestionCount"></div><button class="text-button" id="rivalClearQuestions">Все вопросы</button></div>
      <div id="rivalQuestionTable" class="table-wrap"></div>
      <button type="button" class="text-button" id="rivalShowQuestions">Показать все найденные вопросы</button>
    </section>`;
    const get = selector => mount.querySelector(selector);
    const topic = get('#rivalQuestionTheme'), show = get('#rivalShowQuestions'), clear = get('#rivalClearQuestions');
    const choices = [...mount.querySelectorAll('[data-outcome]')];
    let outcome = '', expanded = false;
    function drawQuestions() {
      const byTheme = questions.filter(q => !topic.value || q.tags.includes(topic.value));
      const rows = byTheme.filter(q => !outcome || q.outcome === outcome).reverse();
      for (const button of choices) {
        const key = button.dataset.outcome;
        button.setAttribute('aria-pressed',String(outcome===key));
        button.querySelector('b').textContent = byTheme.filter(q => q.outcome===key).length;
      }
      const visible = expanded ? rows : rows.slice(0,60);
      show.hidden = visible.length===rows.length;
      clear.hidden = !topic.value && !outcome;
      get('#rivalQuestionCount').textContent = show.hidden ? 'Вопросов: ' + rows.length : `Показано ${visible.length} из ${rows.length}`;
      const slot = get('#rivalQuestionTable');
      slot.innerHTML = questionTable(visible,labels);
      slot.scrollTop = 0;
    }
    function filter(key = '') {
      outcome = key;
      expanded = false;
      drawQuestions();
    }
    choices.forEach(button => button.onclick = () => filter(outcome === button.dataset.outcome ? '' : button.dataset.outcome));
    clear.onclick = () => { topic.value = ''; filter(); };
    topic.onchange = () => filter(outcome);
    show.onclick = () => { expanded = true; drawQuestions(); };
    if (themes.length) {
      const minimum = get('#rivalMin'), table = get('#rivalThemes');
      minimum.value = String(min);
      minimum.onchange = () => { table.innerHTML = topicsTable(themes, Number(minimum.value)); table.scrollTop = 0; };
      minimum.onchange();
      table.onclick = event => {
        const button = event.target.closest('[data-rv-theme]');
        if (!button) return;
        topic.value = button.dataset.rvTheme;
        filter();
        const section = get('#rivalQuestions');
        section.focus({preventScroll:true});
        section.scrollIntoView({block:'start'});
      };
    }
    drawQuestions();
  }

  function archive(data, race) {
    return `<article class="panel"><h3>Все встречи</h3>
      <p class="chart-note">Первый счёт — наш. В разменах считаем вопросы, на которые ответила одна из двух команд. При неполных масках их разница может отличаться от итоговой.</p>
      <div class="table-wrap" id="rivalMatches"><table>${head(['Турнир','Старт','Мы','Соперник','Отрыв','Только мы','Только они',...(race ? ['Повтор'] : [])])}
        <tbody>${[...data.matches].reverse().map(m => `<tr>
        <td class="table-title" data-sort-value="${e(m.t.name)}">${tourButton(m.t,m.t.name)}</td>
        <td data-sort-value="${e(m.t.date)}">${date(m.t)}</td><td>${m.t.score}</td><td>${m.r.score}</td>
        <td class="${side(m.gap)}">${delta(m.gap)}</td><td>${m.compared ? m.ours : '—'}</td><td>${m.compared ? m.theirs : '—'}</td>
        ${race ? `<td><button class="text-button" data-rv-race="${m.t.id}">Ход игры ↗</button></td>` : ''}
      </tr>`).join('')}</tbody></table></div></article>`;
  }

  function showDuel(mount, context, team, derby) {
    const data = duel(team, context.topics);
    mount.innerHTML = versus(team,data,team===derby) + `
      <article class="panel">
        <div class="panel-head wrap"><h3>Разница по взятым вопросам</h3><span class="pill">Средний отрыв: ${delta(team.margin/team.games)}</span></div>
        <p class="chart-note">Выше нуля — наша победа, ниже — поражение, ромб — ничья. Нажмите на результат для разбора игры.</p>
        <div id="rivalTrend" class="chart" role="img" aria-label="Разница взятий в хронологическом порядке"></div>
      </article>
      ${highlights(data)}
      <div id="rivalComparison"></div>${archive(data,context.openRace)}
      <details class="panel rv-notes"><summary>Как считаем встречи и серии</summary>
        <p>Побеждает команда с большим числом взятий в общем турнире. При равном счёте ставим ничью. Учитываем команды по ID и показываем их последнее название в выборке. Считаем только турниры с доступными протоколами.</p>
        <p>Главное дерби выбираем среди пар с тремя встречами и более: из числа встреч вычитаем разницу между числом побед и поражений по модулю. Выше — более частые и равные встречи. При равенстве предпочитаем больше игр. Односторонние серии исключены.</p>
        <p>Даты — начало окна турнира. Серии идут по этим датам, при совпадении — по ID. Ничья прерывает серию. Дни фактической игры могли отличаться.</p>
        <p>Для неожиданной победы ищем максимальную долю поражений выше 50% как минимум в трёх уже завершившихся на тот момент встречах. При равенстве долей выбираем больший отрыв. Если такой истории нет, показываем самую крупную победу.</p>
        <p>Обидное поражение — проигрыш с наименьшим отставанием. При равенстве смотрим, где соперник взял самый популярный из пропущенных нами вопросов. Поле включает все команды с известным ответом, кроме нашей.</p>
      </details>`;
    trend(context,data.matches);
    compareQuestions(mount.querySelector('#rivalComparison'),data);
    if (context.openRace) mount.querySelectorAll('[data-rv-race]').forEach(button => {
      button.onclick = () => context.openRace(Number(button.dataset.rvRace),team.id);
    });
  }

  function teamTable(teams) {
    if (!teams.length) return blank('Команд по этому запросу нет. Попробуйте часть названия или другой период.');
    return `<table>${head(['Соперник','Встречи','Победы','Ничьи','Поражения','Средний отрыв'])}
      <tbody>${teams.map(t => `<tr>
        <td class="table-title" data-sort-value="${e(t.name)}"><button type="button" class="text-button" data-rv-id="${t.id}">${e(t.name)} ↗</button><span class="table-sub">№${t.id}</span></td>
        <td>${t.games}</td><td>${t.wins}</td><td>${t.ties}</td><td>${t.losses}</td>
        <td class="${side(t.margin)}" data-sort-value="${t.margin/t.games}">${delta(t.margin/t.games)}</td>
      </tr>`).join('')}</tbody></table>`;
  }

  let chosen = null;
  function render(context) {
    const root = document.getElementById('rivalsRoot');
    if (!root) return;
    const {selected,protocols} = context;
    const {teams,covered,derby} = standings(selected,protocols);
    if (!teams.length) {
      root.innerHTML = '<p class="notice">В этом срезе нет протоколов с результатами соперников. Выберите другой период или обновите данные.</p>';
      return;
    }
    const selectedTeam = teams.find(t=>t.id===chosen) || derby || teams[0];
    const featured = [...new Set([derby,...teams].filter(Boolean))].slice(0,3);
    root.innerHTML = `<article class="panel rv-picker">
      <div class="panel-head wrap"><h3>Выберите соперника</h3><span class="tiny-note">Команд: ${fmt(teams.length)} · Протоколов: ${covered} из ${selected.length}</span></div>
      <div class="rv-line">
        <label class="search-box"><input type="search" autocomplete="off" placeholder="Название или ID команды" aria-label="Найти соперника" id="rivalSearch"></label>
        <button type="button" class="text-button" id="rivalBrowse" aria-controls="rivalDirectory" aria-expanded="false">Все соперники ↓</button>
      </div>
      <div class="rv-shortcuts">${featured.map(t => `<button type="button" data-rv-id="${t.id}">${t===derby?'Дерби · ':''}${e(t.name)} <b>${t.games}</b></button>`).join('')}</div>
      <div id="rivalDirectory" hidden>
        <p class="chart-note" role="status" id="rivalMatchesCount"></p>
        <div class="table-wrap" id="rivalTeams"></div>
        <button type="button" class="text-button" id="rivalMore">Показать ещё</button>
      </div>
    </article>
    <div id="rivalDuel"></div>`;
    const get = id => root.querySelector('#'+id);
    const directory = get('rivalDirectory'), input = get('rivalSearch'), browse = get('rivalBrowse');
    const results = get('rivalTeams'), more = get('rivalMore');
    let limit = 50;
    function list(visible, reset = true) {
      if (reset) limit = 50;
      directory.hidden = !visible;
      browse.setAttribute('aria-expanded',String(visible));
      browse.textContent = visible ? 'Закрыть список ↑' : 'Все соперники ↓';
      if (!visible) { results.replaceChildren(); return; }
      const needle = clean(input.value);
      const found = needle ? teams.filter(t=>t.search.includes(needle)) : teams;
      const subset = found.slice(0,limit);
      get('rivalMatchesCount').textContent = `Показано ${subset.length} из ${found.length}. Победы и поражения — наши.`;
      results.innerHTML = teamTable(subset);
      more.hidden = limit>=found.length;
      if (reset) results.scrollTop = 0;
    }
    function choose(team, focus) {
      const slot = get('rivalDuel');
      showDuel(slot,context,team,derby);
      root.querySelectorAll('.rv-shortcuts button').forEach(button =>
        button.setAttribute('aria-pressed', String(Number(button.dataset.rvId)===team.id)));
      if (focus) {
        const title = get('rivalTitle');
        title.focus({preventScroll:true});
        slot.scrollIntoView({block:'nearest'});
      }
    }
    browse.onclick = () => list(directory.hidden);
    input.oninput = () => list(Boolean(input.value));
    input.onkeydown = ev => {
      if (ev.key==='Escape') list(false);
      if (ev.key==='Enter' && !directory.hidden) results.querySelector('[data-rv-id]')?.click();
    };
    more.onclick = () => { limit += 100; list(true,false); };
    root.querySelector('.rv-picker').onclick = ev => {
      const button = ev.target.closest('[data-rv-id]');
      if (!button) return;
      const team = teams.find(t=>t.id===Number(button.dataset.rvId));
      if (!team) return;
      chosen = team.id;
      input.value = '';
      list(false);
      choose(team,true);
    };
    choose(selectedTeam,false);
  }

  return {standings,duel,render};
});
