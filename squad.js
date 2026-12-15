/* Six Samurai: each browser plays the same deck independently. */
(() => {
  'use strict';
  const C = window.SamuraiTrainingCore, T = window.SamuraiTrainingView, S = window.SamuraiSquadCore;
  const e = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const text = v => e(v).replace(/\n/g, '<br>');
  const pct = (n, d) => d ? Math.round(100*n/d) + '%' : '—';
  const storage = 'samurai-six-1';
  const $ = id => document.getElementById(id);
  const nonce = () => crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
  const stamp = code => code.split('.')[2].toUpperCase();
  const button = (action, label, cls='sx-secondary') => '<button type="button" class="'+cls+'" data-six="'+e(action)+'">'+label+'</button>';
  const note = msg => '<p class="chart-note">'+msg+'</p>';
  const option = (v, title) => '<option value="'+e(v)+'">'+e(title)+'</option>';
  const tab = (headers, rows) => '<div class="table-wrap"><table><thead><tr>'+headers.map(t => '<th>'+t+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
  const recent = new Map();
  let ctx, root, bank, index, available, storageError = false;
  let active = false, room = null, page = 'setup', clock = null, pending = false;
  function read() {
    try {
      const records = JSON.parse(localStorage.getItem(storage) || '[]');
      if (Array.isArray(records)) for (const r of records.slice(0,6)) {
        if (typeof r?.code === 'string' && /^sx1\.[a-z0-9]+\.[a-z0-9]+\./.test(r.code) && Array.isArray(r.players)) recent.set(r.code,r);
      }
    } catch { storageError = true; }
  }
  function save() {
    if (!room) return;
    recent.delete(room.code);
    const {deck,session,...record} = room;
    if (session) {
      const {questions,...progress} = session;
      record.session = progress;
    }
    recent.set(room.code,record);
    if (recent.size > 6) recent.delete(recent.keys().next().value);
    try { localStorage.setItem(storage, JSON.stringify([...recent.values()])); }
    catch {
      storageError = true;
      if ($('sixStorageWarning')) $('sixStorageWarning').hidden = false;
    }
  }
  function mine() {
    if (!room?.session || room.session.status !== 'complete' || room.session.attempts.some(a => a.grade == null)) return null;
    return S.pack(room.code,room.name,room.session.attempts);
  }
  function roster() {
    const personal = mine();
    return personal ? [personal, ...room.players] : room.players.slice();
  }
  function initBank() {
    const next = T.sharedBank(window.SAMURAI_TRAINING_DATA, window.SAMURAI_TOPICS);
    if (bank === next) return;
    bank = next;
    const pool = C.candidates(bank.pool, {format:'kvrm'});
    index = new Map(pool.map(q => [q.id,q]));
    const played = window.SAMURAI_PLAYED_QUESTIONS?.questions || [];
    const used = new Set(played.map(q=>String(q.questionId)));
    const packs = new Set(played.map(q=>String(q.packageId)));
    const tournaments = new Set(ctx.all.map(t=>String(t.id)));
    available = pool.filter(q => !used.has(String(q.canonicalQuestionId)) && !packs.has(String(q.package.id)) &&
      !(q.package.ratingTournamentIds || [q.package.ratingTournamentId]).some(id=>tournaments.has(String(id))));
  }
  function open(input) {
    const {code,deck} = S.resolve(input,index);
    const record = recent.get(code);
    const players = [];
    if (record) {
      for (const raw of record.players) {
        const p = S.validate(raw,code,deck.length);
        if (players.length < S.seats && !players.some(i=>S.nameKey(p.name)===S.nameKey(i.name))) players.push(p);
      }
    }
    const session = record?.session ? {...record.session,questions:deck} : null;
    if (session && (!C.validSession(session) || !record.name)) throw new Error('В браузере повреждено сохранение этой подборки.');
    leaveRoom();
    room = {code,deck,players,revealed:!!record?.revealed,name:record?.name || '',session,created:record?.created || Date.now()};
    if (session) C.advance(session,Date.now());
    page = session ? (session.status === 'complete' ? 'review' : 'play') : 'lobby';
    save();
  }
  function show(next) {
    page = next;
    draw();
    root.scrollIntoView({block:'start'});
    $('sixHeading')?.focus({preventScroll:true});
  }
  function clearNotice() {
    if ($('sixNotice')) $('sixNotice').hidden = true;
  }
  function notice(message, bad=false) {
    const el = $('sixNotice');
    if (!el) return;
    el.hidden = false;
    el.classList.toggle('sx-error',bad);
    el.textContent = message;
    el.scrollIntoView({block:'nearest'});
  }
  function heading(title) { return '<h3 tabindex="-1" id="sixHeading">'+title+'</h3>'; }
  function pick() {
    const difficulty = $('sixDifficulty').value;
    const topic = $('sixTopic').value;
    const size = Number($('sixCount').value);
    const pool = C.candidates(available, {topic, difficulty:difficulty === '' ? null : Number(difficulty),
      tolerance:Number($('sixTolerance').value)}).filter(q => !$('sixPlain').checked || !q.media.some(m=>!m.role || ['question','handout'].includes(m.role)));
    $('sixTolerance').disabled = difficulty === '';
    $('sixAvailable').textContent = 'Доступно: '+pool.length.toLocaleString('ru-RU')+' · В подборке: '+Math.min(size,pool.length);
    $('sixCreate').disabled = !pool.length;
    return {size,pool};
  }
  function setup() {
    const tags = [...window.SAMURAI_TOPICS.taxonomy].sort((a,b)=>a.label.localeCompare(b.label,'ru'));
    const last = [...recent.values()].reverse();
    return `<div class="sx-intro">
      <div><b>01</b><strong>Соберите подборку</strong><span>Отправьте всем ссылку или код.</span></div>
      <div><b>02</b><strong>Сыграйте отдельно</strong><span>Запишите версию и отметьте уверенность.</span></div>
      <div><b>03</b><strong>Сравните ответы</strong><span>Загрузите результаты до шести игроков.</span></div>
    </div>
    <div class="sx-columns"><article class="panel">${heading('Новая подборка')}
      <p class="chart-note">Только ЧГК. Из банка исключены известные отыгрыши команды.</p>
      <div class="sx-fields" id="sixOptions">
        <label>Тема<select id="sixTopic">${option('all','Все темы')+tags.map(t=>option(t.id,t.label)).join('')}</select></label>
        <label>Вопросов<select id="sixCount">${[10,1,3,5,12,15,24,36].map(n=>option(n,n)).join('')}</select></label>
        <label>Сложность пакета<select id="sixDifficulty">${option('','Любой trueDL')+Array.from({length:21},(_,i)=>option(i/2,'trueDL '+String(i/2).replace('.',','))).join('')}</select></label>
        <label>Разброс<select id="sixTolerance">${[0.5,1,2].map(n=>option(n,'± '+String(n).replace('.',','))).join('')}</select></label>
        <label class="sx-check"><input id="sixPlain" type="checkbox" checked> Без изображений, аудио и видео к вопросу</label>
      </div>
      <div class="sx-row"><span id="sixAvailable" role="status"></span><button type="button" class="button" id="sixCreate" data-six="create">Создать подборку</button></div>
    </article>
    <article class="panel"><h3>Есть приглашение?</h3>
      <form id="sixJoin"><label>Ссылка или код<input id="sixCode" type="text" required maxlength="2000" autocomplete="off" placeholder="sx1.…"></label>
      <button class="button" type="submit">Присоединиться</button></form>
      ${last.length ? '<h4>Недавние подборки</h4>'+last.map(r=>button('room:'+r.code,
        '<b>№ '+e(stamp(r.code))+'</b> · '+(r.code.split('.').length-3)+' вопр. · '+(r.session ? r.session.status==='complete'?'Разбор':'Продолжить' : 'Открыть')+' ↗','sx-recent')).join('') :
        note('Откройте ссылку от капитана или вставьте код из чата. Для игры в автономном HTML используйте одну версию файла.')}
    </article></div>
    ${note('В этом браузере сохраняются последние шесть подборок. Сайт не отправляет ваши ответы другим игрокам автоматически.')}`;
  }
  function share() {
    const isWeb = ['https:','http:'].includes(location.protocol) &&
      !['localhost','127.0.0.1','[::1]'].includes(location.hostname);
    const value = isWeb ? location.href.split('#')[0]+'#squad/'+room.code : room.code;
    return `<div class="sx-share">
      <label>${isWeb ? 'Приглашение для игроков' : 'Код для игроков с той же версией базы'}<input id="sixShare" readonly value="${e(value)}"></label>
      ${button('copy',isWeb?'Копировать ссылку':'Копировать код')}
    </div>`;
  }
  function importBox() {
    return `<article class="panel sx-import"><h3>Собрать ответы</h3>
      ${note('Выберите файлы JSON от участников этой подборки. Данные останутся в вашем браузере.')}
      <label class="sx-upload">Добавить файлы игроков<input id="sixFiles" type="file" accept=".json,application/json" multiple></label>
      <div id="sixImportNotice" role="status"></div>
      <ul class="sx-people">${roster().map(p=>`<li><strong>${e(p.name)}</strong>${p.name === room.name ? '<span>Вы</span>' :
        button('remove:'+room.players.indexOf(p),'Убрать','text-button')}</li>`).join('')}</ul>
      <div class="sx-row"><span>${roster().length} из 6 участников</span>
      ${roster().length && page !== 'board' ? button('board','Сравнить ответы','button') : ''}</div>
      ${!room.session && !room.revealed && roster().length ? note('Сыграйте до просмотра отчёта. После разбора чужих версий начать эту подборку будет нельзя.') : ''}
    </article>`;
  }
  function lobby() {
    const names = new Set(ctx.all.flatMap(t => t.players || []).map(p=>p.name));
    return `<article class="panel">${heading('Все играют одни и те же вопросы')}
      ${note('Сначала разошлите приглашение. Каждый проходит подборку у себя, проверяет ответы и отправляет файл тому, кто собирает результаты.')}
      ${share()}</article>
      <div class="sx-columns"><article class="panel"><h3>Сыграть самостоятельно</h3>
      ${room.revealed ? note('Вы уже открывали ответы. Можно собрать остальные результаты или создать новую подборку.') : `
      ${note('Можно указать псевдоним. Имя будет видно другим в файле результатов.')}
      <form id="sixStart"><label>Игрок<input id="sixName" list="sixNames" autocomplete="off" placeholder="Имя или псевдоним" required maxlength="64">
      <datalist id="sixNames">${[...names].sort((a,b)=>a.localeCompare(b,'ru')).map(n=>option(n,n)).join('')}</datalist></label>
      <button class="button" type="submit"${room.players.length>=S.seats?' disabled':''}>Открыть первый вопрос</button></form>
      ${note('Чтение без ограничения времени. Отсчёт 60 + 10 секунд запускаете сами. Разбор доступен в конце.')}`}
      </article>${importBox()}</div>`;
  }
  function clockLabel() {
    const session = room.session, now = Date.now();
    const phase = C.phase(session,now);
    const seconds = C.remaining(session,now);
    $('sixTimer').textContent = phase === 'locked' ? '✓' : seconds;
    $('sixPhase').textContent = session.paused ? 'Пауза' : ({
      reading:'Чтение', thinking:'Обсуждение', submission:'Сдача ответа',locked:'Ответ принят'
    })[phase];
    $('sixTimer').classList.toggle('sx-last',phase === 'submission');
  }
  function tick() {
    const s = room?.session;
    if (s?.status !== 'running' || s.paused) return;
    const events = C.advance(s,Date.now());
    if (events.includes('signal60')) T.beep(true);
    else if (events.includes('signal50')) T.beep(false);
    if (events.length) save();
    if (s.status === 'locked') { syncClock(); if (active && page === 'play') draw(); }
    else if (active && page === 'play') clockLabel();
  }
  function syncClock() {
    const run = room?.session?.status === 'running' && !room.session.paused;
    if (run && clock === null) clock = setInterval(tick,200);
    if (!run && clock !== null) { clearInterval(clock); clock = null; }
  }
  function play() {
    const s = room.session, a = C.current(s), q = room.deck[s.index];
    const locked = s.status === 'locked', reading = s.status === 'reading', enabled = !s.paused && !locked && !reading;
    const label = s.index === room.deck.length-1 ? 'Завершить и проверить' : 'Дальше →';
    return `<article class="panel sx-play">
      <div class="sx-row"><div><div class="eyebrow muted">${e(room.name)}</div>${heading('Вопрос '+(s.index+1)+' из '+room.deck.length)}</div>
      <div class="sx-watch"><span id="sixPhase"></span><b id="sixTimer" role="timer"></b>
      ${reading ? button('timer','Начать отсчёт','button') : locked ? '' : button('pause',s.paused?'Продолжить':'Пауза')}</div></div>
      <progress max="${room.deck.length}" value="${s.index+Number(locked)}"></progress>
      ${q.form ? '<p>Форма ответа: '+e(q.form)+'</p>' : ''}
      <div class="sx-task${s.paused?' training-blurred':''}">${text(q.text)}</div>
      ${T.mediaMarkup(q,false,s.paused)}
      <label>Ваша версия<textarea rows="2" maxlength="2000" id="sixAnswer"${enabled?'':' disabled'}>${e(a.answer)}</textarea></label>
      <div class="sx-row"><fieldset ${enabled?'':'disabled'}><legend>Насколько вы уверены?</legend>
      ${S.levels.map(l=>`<label class="sx-level"><input type="radio" name="certainty" value="${l}"${a.confidence===l?' checked':''}><span>${l}%</span></label>`).join('')}</fieldset>
      ${locked?button('next',label,'button'):enabled ? '<div>'+button('skip','Пропустить','text-button')+' '+button('submit','Сдать ответ','button')+'</div>':''}</div>
      <div class="sx-row">${note('Сигналы на 50-й и 60-й секундах. Через 70 секунд черновик будет сдан автоматически.')}
      <label class="sx-check"><input id="sixSound" type="checkbox"${T.soundEnabled?' checked':''}>Звук</label></div>
    </article>`;
  }
  function solution(q,i) {
    return `<details class="sx-solution"><summary>Вопрос ${i+1} · ${e(q.package.name)}</summary>
      <p>${text(q.text)}</p>${T.mediaMarkup(q,true)}
      <p><b>Ответ:</b> ${text(q.answer)}</p>
      ${q.acceptedText ? '<p><b>Зачёт:</b> '+text(q.acceptedText)+'</p>' : ''}
      ${q.rejectedText ? '<p><b>Не принимать:</b> '+text(q.rejectedText)+'</p>' : ''}
      ${q.comment ? '<p>'+text(q.comment)+'</p>' : ''}
      <small>${e(q.authors.map(a=>a.name).join(', '))}</small></details>`;
  }
  function review() {
    const attempts = room.session.attempts;
    const pending = attempts.filter(a=>a.grade === null).length;
    const score = attempts.filter(a=>a.grade === 1).length;
    return `<article class="panel"><div class="sx-row">
      <div>${heading(e(room.name)+' · '+score+' из '+attempts.length)}
      ${note(pending ? 'Ответов на проверке: '+pending+'. Сверьте версии с зачётом, чтобы открыть выгрузку.' :
        'Передайте файл тому, кто собирает результаты. В нём будут ваше имя, ответы, оценки и уверенность.')}</div>
      ${pending ? button('pending','К спорной версии ↓') : '<div class="sx-row">'+button('download','Скачать мой результат','button')+button('board','Сравнить ответы')+'</div>'}
      </div>${share()}</article>
      <div class="sx-columns"><article class="panel"><h3>Проверка ответов</h3>
      ${note('Точные совпадения зачтены автоматически. При необходимости измените оценку.')}
      ${attempts.map((a,i)=>`<div id="sixReview${i}" class="sx-answer" ${a.grade === null?'data-pending':''}>
        ${solution(room.deck[i],i)}
        <p>Ваш ответ: <strong>${text(a.answer)||'Нет ответа'}</strong> ${a.confidence&&a.answer.trim()?' · '+a.confidence+'%':''}</p>
        <p>Правильный: <strong>${text(room.deck[i].answer)}</strong></p>
        ${a.answer.trim()? `<div class="sx-row">${[1,0].map(v=>`<button type="button" class="sx-grade" aria-pressed="${v===a.grade}" data-six="grade:${i}:${v}">${v?'Зачесть':'Не зачесть'}</button>`).join('')}${a.grade===null?'<small>Нужна оценка</small>':''}</div>` : ''}
      </div>`).join('')}</article>
      <div>${pending?'<article class="panel"><h3>Сравнение с командой</h3>'+note('Завершите проверку, чтобы добавить файлы остальных игроков.')+'</article>':importBox()}</div></div>`;
  }
  function calibration(people) {
    return `<article class="panel"><h3>Можно ли доверять уверенности?</h3>
      ${note('Столбцы — заявленная уверенность. В ячейках — фактическая доля зачётов и число ответов. Без отметки уверенности ответ сюда не попадает.')}
      ${tab(['Игрок',...S.levels.map(l=>l+'%')],people.map(p=>'<tr><td>'+e(p.name)+'</td>'+p.confidence.map(b=>b.n ?
        `<td data-sort-value="${b.correct/b.n}"><strong>${pct(b.correct,b.n)}</strong><span class="table-sub">${b.correct} из ${b.n}</span></td>` : '<td data-sort-value="">—</td>').join('')+'</tr>'))}</article>`;
  }
  function heat(cell,n) {
    return '<td data-sort-value="'+cell/n+'"><span class="sx-heat" style="--v:'+(cell/n)+'">'+cell+' / '+n+'</span></td>';
  }
  function board() {
    const players = roster(), n = room.deck.length;
    const {people,pairs,missed,distribution,potential,topics} = S.summarize(room.deck,players);
    const solo = players.length === 1;
    const best = Math.max(...people.map(p=>p.correct));
    const metrics = [['Взял хотя бы один',potential+' / '+n],['Прирост к лучшему результату','+'+(potential-best)],
      ['Взял только один',solo?'—':distribution[1]],['Никто не взял',missed.length]];
    const lean = topics.filter(t=>t.missed===t.total);
    const headers = people.map(p=>e(p.name));
    return `<div class="sx-metrics">${metrics.map(([l,v])=>'<div><span>'+l+'</span><b>'+v+'</b></div>').join('')}</div>
      <p class="notice">${solo ? 'Пока загружен один результат. Добавьте второй, чтобы увидеть уникальные взятия и пары.' :
       'Если бы каждый раз выбирали верную версию из всех индивидуальных ответов, получилось бы '+potential+' из '+n+'. В обсуждении могут появиться и новые версии.'}</p>
      <div class="sx-columns"><article class="panel">${heading('Кто дополнил команду')}
      ${tab(['Игрок','Взято','Доля','Только у него'],people.map(p=>`<tr><td>${e(p.name)}</td><td>${p.correct}</td><td>${pct(p.correct,n)}</td><td>${solo?'—':p.unique}</td></tr>`))}
      <h4>Сколько человек знали ответ</h4>
      <div class="sx-bars">${distribution.map((count,i)=>`<div><b>${i===0?'Никто':i+' из '+players.length}</b><i style="--v:${count/n}"></i><span>${count}</span></div>`).join('')}</div>
      ${note('Длина полосы — доля подборки, справа — число вопросов.')}</article>${importBox()}</div>
      ${pairs.length ? `<article class="panel"><h3>Взаимодополняемость пар</h3>
        ${note('По охвату впереди '+e(people[pairs[0].a].name)+' и '+e(people[pairs[0].b].name)+' · '+pairs[0].total+' из '+n+'. Прирост — на сколько взятий пара опережает лучшего из двоих.')}
        ${tab(['Первый','Второй','Только первый','Только второй','Оба','Вместе','Прирост'],pairs.map(p=>`<tr><td>${headers[p.a]}</td><td>${headers[p.b]}</td><td>${p.onlyA}</td><td>${p.onlyB}</td><td>${p.both}</td><td><b>${p.total}</b></td><td>+${p.gain}</td></tr>`))}
      </article>` : ''}
      <article class="panel"><h3>Карта знаний</h3>
      ${note('Взято / вопросов с темой. Чем насыщеннее цвет, тем выше доля. Темы могут пересекаться.')}
      ${topics.length ? tab(['Тема',...headers,'Команда'],topics.map(t=>`<tr><td>${e(t.label)}</td>${t.byPlayer.map(v=>heat(v,t.total)).join('')}${heat(t.total-t.missed,t.total)}</tr>`)) :
        '<p>У вопросов этой подборки нет тематических меток.</p>'}
      ${lean.length ? '<h4>В этих темах пока нет взятий</h4><p>'+lean.map(t=>e(t.label)+' ('+t.total+')').join(' · ')+'</p>'+note('Это наблюдение об этой подборке. Один вопрос не характеризует знания команды.') : ''}
      </article>
      ${calibration(people)}
      <article class="panel"><h3>Все версии по вопросам</h3>
        <div class="sx-row"><label>Показать<select id="sixFilter">${option('all','Все вопросы')+option('0','Никто не взял')+(solo?'':option('1','Уникальные взятия'))+
          people.map((p,j)=>option('p'+j,'Взял: '+p.name)).join('')}</select></label><span id="sixRowsCount" role="status"></span></div>
        <div id="sixRows"></div>
      </article>`;
  }
  function versions() {
    const list = roster(), filter = $('sixFilter').value;
    const rows = [];
    room.deck.forEach((q,i) => {
      const winners = list.filter(p=>p.answers[i].grade === 1).length;
      if (filter.startsWith('p') ? !list[Number(filter.slice(1))].answers[i].grade :
          filter!=='all' && winners!==Number(filter)) return;
      rows.push(`<div class="sx-answer">${solution(q,i)}
        <p><b>${winners} из ${list.length}</b> · Ответ: ${text(q.answer)}</p>
        ${list.map(p=>{ const a=p.answers[i];
          return `<p><b class="${a.grade?'green':'red'}">${a.grade?'✓':'×'} ${e(p.name)}</b> · ${text(a.answer)||'Нет ответа'} ${a.confidence?' · '+a.confidence+'%':''}</p>`;
        }).join('')}</div>`);
    });
    $('sixRows').innerHTML = rows.join('') || '<p>Таких вопросов в подборке нет.</p>';
    $('sixRowsCount').textContent = 'Вопросов: '+rows.length;
  }
  function draw() {
    syncClock();
    if (!active) return;
    const reviewLink = page === 'board' ? button('return',room.session?'Мои ответы':'К приглашению') : '';
    root.innerHTML = `<div id="sixStorageWarning" class="notice"${storageError?'':' hidden'}>Сохранение в этом браузере недоступно. После игры скачайте свой результат.</div>
      <div class="notice" id="sixNotice" role="status" hidden></div>
      ${page==='setup'?'':`<div class="sx-top"><strong>Подборка № ${e(stamp(room.code))} · ${room.deck.length} вопр.</strong>
        <div class="sx-actions">${reviewLink}${button('setup','Все подборки','text-button')}</div></div>`}
      ${({setup,lobby,play,review,board})[page]()}`;
    if (page === 'setup') pick();
    if (page === 'play') clockLabel();
    if (page === 'board') versions();
  }
  async function importFiles(input) {
    const target = room, files = [...input.files];
    if (!files.length || pending) return;
    pending = true;
    input.disabled = true;
    const failed = [];
    let added = 0;
    try {
      for (const file of files.slice(0,6)) {
        try {
          if (file.size > 512*1024) throw new Error('Файл больше 512 КБ.');
          const raw = JSON.parse(await file.text());
          if (room !== target) return;
          const p = S.validate(raw,room.code,room.deck.length);
          if (room.name && S.nameKey(room.name)===S.nameKey(p.name)) throw new Error('Свой результат уже добавлен.');
          if (room.session && room.players.length>=S.seats-1) throw new Error('Все места заняты.');
          room.players = S.addPlayer(room.players,p);
          added++;
          save();
        } catch (ex) {
          failed.push(file.name+': '+(ex instanceof SyntaxError?'ошибка в JSON.':ex.message));
        }
      }
      if (files.length > 6) failed.push('За один раз можно загрузить до шести файлов.');
    } finally { pending = false; input.disabled = false; }
    if (room!==target || !active) return;
    draw();
    const status = $('sixImportNotice');
    if (status) {
      status.textContent = ['Добавлено: '+added,...failed].join(' ');
      status.classList.toggle('sx-error',!!failed.length);
      status.scrollIntoView({block:'nearest'});
    }
  }
  function download() {
    const record = mine();
    if (!record) return;
    const blob = new Blob([JSON.stringify(record)],{type:'application/json;charset=utf-8'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'six-'+stamp(room.code)+'-'+record.name.replace(/[^\p{L}\p{N}-]/gu,'_')+'.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  async function copy() {
    const field = $('sixShare');
    try {
      await navigator.clipboard.writeText(field.value);
      if (field.isConnected) notice('Приглашение скопировано. Отправьте его участникам.');
    } catch {
      field.select();
      notice('Приглашение выделено. Скопируйте его с помощью Ctrl+C или ⌘C.');
    }
  }
  function clockAction(action) {
    const s = room.session;
    if (!s || page!=='play') return;
    tick();
    const now = Date.now();
    if (action === 'timer') { T.unlockAudio(); C.startTimer(s,now); }
    if (action === 'pause') s.paused ? C.resume(s,now) : C.pause(s,now);
    if ((action === 'submit' || action === 'skip') && !s.paused && s.status === 'running') {
      C.current(s).answer = $('sixAnswer').value;
      C.lock(s,now,action==='skip'?'skipped':undefined);
    }
    if (action === 'next') C.next(s,now);
    save();
    if (s.status==='complete') show('review');
    else if (action==='next') show('play');
    else {
      draw();
      if (s.status==='running' && !s.paused) $('sixAnswer').focus();
      if (s.status==='locked') root.querySelector('[data-six="next"]').focus();
    }
  }
  function handleSubmit(ev) {
    ev.preventDefault();
    try {
      if (ev.target.id === 'sixJoin') {
        open($('sixCode').value);
        show(page);
      } else if (ev.target.id === 'sixStart') {
        if (room.revealed || room.session) return;
        const name = S.playerName($('sixName').value);
        if (room.players.some(p=>S.nameKey(p.name)===S.nameKey(name))) throw new Error('Имя уже занято. Укажите другой псевдоним.');
        if (room.players.length >= S.seats) throw new Error('Все места заняты.');
        room.name = name;
        room.session = C.orderedSession(room.deck,{count:room.deck.length},Date.now());
        save();
        show('play');
      }
    } catch (ex) { notice(ex.message,true); }
  }
  function change(ev) {
    const field = ev.target;
    if (field.closest('#sixOptions')) pick();
    if (field.id==='sixFiles') importFiles(field);
    if (field.id==='sixFilter') versions();
    if (field.id==='sixSound') T.setSound(field.checked);
    if (field.name==='certainty') {
      tick();
      if (room.session.status==='running' && !room.session.paused) {
        C.current(room.session).confidence = Number(field.value);
        save();
      }
    }
  }
  function leaveRoom() {
    if (room?.session?.status === 'running') {
      C.pause(room.session,Date.now());
      save();
    }
    room = null;
    page = 'setup';
    syncClock();
  }
  function focusPending() {
    const row = root.querySelector('[data-pending]');
    if (!row) return;
    row.scrollIntoView({block:'center'});
    row.querySelector('.sx-grade')?.focus({preventScroll:true});
  }
  async function click(ev) {
    const b = ev.target.closest('[data-six]');
    if (!b) return;
    const [action,value,grade] = b.dataset.six.split(':');
    clearNotice();
    try {
      switch (action) {
        case 'create': {
          const {size,pool} = pick();
          open(S.codeFor(C.shuffle(pool).slice(0,size),nonce()));
          show(page);
          break;
        }
        case 'room':
          open(value);
          show(page);
          break;
        case 'setup':
          leaveRoom();
          if (ctx.invite) ctx.clearInvite();
          show('setup');
          break;
        case 'copy': await copy(); break;
        case 'download': download(); break;
        case 'board':
          if (!roster().length) return;
          if (!room.session) { room.revealed = true; save(); }
          show('board');
          break;
        case 'return': show(room.session ? 'review' : 'lobby'); break;
        case 'remove':
          room.players.splice(Number(value),1);
          save();
          if (page === 'board' && !roster().length) show('lobby');
          else draw();
          break;
        case 'pending': focusPending(); break;
        case 'grade': {
          const last = b.closest('[data-pending]') && root.querySelectorAll('[data-pending]').length === 1;
          const expanded = [...root.querySelectorAll('.sx-answer details[open]')].map(d=>d.parentElement.id);
          C.grade(room.session,Number(value),Number(grade));
          save();
          draw();
          for (const id of expanded) $(id).querySelector('details').open = true;
          if (last) {
            root.querySelector('[data-six="download"]')?.focus();
          } else {
            root.querySelector('[data-six="grade:'+Number(value)+':'+Number(grade)+'"]')?.focus();
          }
          break;
        }
        case 'timer': case 'pause': case 'skip': case 'submit': case 'next':
          clockAction(action);
          break;
      }
    } catch (ex) { notice(ex.message,true); }
  }
  function input(ev) {
    if (ev.target.id !== 'sixAnswer') return;
    tick();
    if (room.session.status === 'running' && !room.session.paused) {
      C.current(room.session).answer = ev.target.value;
      save();
    }
  }
  function render(context) {
    ctx = context;
    root = $('squadRoot');
    active = true;
    if (!bank) read();
    initBank();
    root.onclick = click;
    root.oninput = input;
    root.onchange = change;
    root.onsubmit = handleSubmit;
    if (ctx.invite && ctx.invite !== room?.code) {
      try { open(ctx.invite); }
      catch (ex) {
        leaveRoom();
        ctx.clearInvite();
        draw();
        notice(ex.message,true);
        return;
      }
    }
    if (room?.session?.status === 'running') {
      C.advance(room.session,Date.now());
      save();
    }
    draw();
  }
  window.SamuraiSquad = {render, hide() { active = false; }};
})();
