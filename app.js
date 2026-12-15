/* Local, offline-first dashboard. Source values are escaped before HTML rendering. */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const e = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const numberFormats = new Map();
  function num(v, d = 0) {
    if (!finite(v)) return '—';
    if (!numberFormats.has(d)) numberFormats.set(d, new Intl.NumberFormat('ru-RU', {
      maximumFractionDigits: d, minimumFractionDigits: d
    }));
    return numberFormats.get(d).format(v);
  }
  const pct = (v,d=1) => finite(v) ? `${num(v*100,d)}%` : '—';
  const signed = (v,d=1) => finite(v) ? `${v>0?'+':''}${num(v,d)}` : '—';
  const calendar = options => new Intl.DateTimeFormat('ru-RU', {...options, timeZone:'Europe/Moscow'});
  const fullDate = calendar({day:'2-digit', month:'2-digit', year:'numeric'});
  const compactDate = calendar({day:'2-digit', month:'2-digit', year:'2-digit'});
  const monthDate = calendar({month:'short', year:'2-digit'});
  const date = s => s && finite(Date.parse(s)) ? fullDate.format(new Date(s)) : '—';
  const shortDate = s => s && finite(Date.parse(s)) ? monthDate.format(new Date(s)) : '';
  const plural = (n,a,b,c) => `${num(n)} ${n%100>=11&&n%100<=14?c:n%10===1?a:n%10>=2&&n%10<=4?b:c}`;
  const dash = '<span class="muted-dash">—</span>';
  const difficultyIndex = new Map((window.SAMURAI_DIFFICULTY?.tournaments || []).map(row => [String(row.id), row]));
  const difficultyOf = t => difficultyIndex.get(String(t.id)) || {};
  const D = window.SAMURAI_DATA, A = window.SamuraiStats;
  if (!D || !A || !window.echarts || !window.SamuraiRuntime) {
    $('#emptyState').hidden = false;
    $('#emptyState').innerHTML = '<h3>Не удалось загрузить файлы дашборда</h3><p>Обновите страницу. При работе без интернета откройте samurai-dashboard.html или index.html из полной папки проекта.</p>';
    return;
  }
  const all = A.filter(D.tournaments,{});
  const state = {view:'overview',year:'all',type:'all',player:'all',trend:'performance',question:'absolute',rareMinTeams:0,missMinTeams:0,search:'',rosterPoints:true,playersMinGames:false,personalPlayer:''};
  try {
    const saved=window.localStorage.getItem('samurai-personal-player');
    if(all.some(t=>(t.players||[]).some(p=>String(p.id)===saved)))state.personalPlayer=saved;
  } catch (_) { /* File viewers may not expose browser storage. */ }
  const charts = window.SamuraiRuntime.chartRegistry();
  const loadView = window.SamuraiRuntime.viewAssets();
  let currentView;
  let renderSequence = 0;
  let scrollTarget = null;
  let selected = all, summary, dialogChart = null;
  const colors = {red:'#dc503b', green:'#44836f', gray:'#c1d2c8', ink:'#475750', line:'#e3e7e2', blue:'#547e99'};
  const names = {
    overview: ['Обзор команды', 'КОМАНДА В ЦИФРАХ', 'Статистика команды'],
    tournaments: ['Турниры', 'КОМАНДА', 'История выступлений'],
    rivals: ['Соперники', 'КОМАНДА', 'Личные встречи'],
    race: ['Ход турнира', 'КОМАНДА', 'Ход турнира'],
    squad: ['Шесть самураев', 'ПРАКТИКА', 'Шесть самураев'],
    questions: ['Вопросы', 'КОМАНДА', 'Анализ вопросов'],
    players: ['Игроки', 'КОМАНДА', 'Статистика игроков'],
    roster: ['Размер состава', 'КОМАНДА', 'Размер состава и результат'],
    authors: ['Авторы и редакторы', 'КОМАНДА', 'Авторы и редакторы'],
    focus: ['Фокус команды', 'ПРАКТИКА', 'Фокус команды'],
    training: ['Тренировки', 'ПРАКТИКА', 'Тренировки'],
    play: ['Что сыграть', 'ПРАКТИКА', 'Подбор турнира'],
    personal: ['Моя статистика', 'ИГРОК', 'Моя статистика'],
    'year-review': ['Итоги года', 'САМУРАЙСКАЯ САМОИЗОЛЯЦИЯ', 'Итоги года'],
    method: ['Источники и методика', 'СПРАВКА', 'Как устроены расчёты']
  };
  const tableEmpty = msg => `<div class="no-data">${e(msg||'Нет данных для этого среза.')}</div>`;
  const perf = t => A.performance(t);
  const performanceTag = v => finite(v) ? `<span class="performance-tag">${num(v)}</span>` : dash;
  const progress = v => finite(v) ? `<span class="progress-inline"><span class="number">${pct(v)}</span><span class="progress-track"><span class="progress-fill" style="display:block;width:${Math.max(0,Math.min(100,v*100))}%"></span></span></span>` : dash;
  const tinySample = n => n<3?'<span class="sample-small">мало игр</span>':'';
  function base() {
    const axisLabel = {color:'#596860', fontSize:11, hideOverlap:true};
    return {
      animation: !matchMedia('(prefers-reduced-motion: reduce)').matches, animationDuration:300,
      textStyle: {fontFamily:'-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif', fontSize:12, color:colors.ink},
      aria:{enabled:true}, grid:{left:44, right:18, top:20, bottom:35, containLabel:false},
      tooltip:{
        trigger:'axis', confine:true, backgroundColor:'#fffefa', borderColor:'#dde4dc',
        textStyle:{fontSize:12, color:'#26332c'},
        extraCssText:'box-shadow:0 6px 25px #24301418;border-radius:8px;max-width:min(330px,85vw);white-space:normal;overflow-wrap:anywhere'
      },
      xAxis:{type:'category', axisLine:{lineStyle:{color:'#d2dad6'}}, axisTick:{show:false}, axisLabel:{...axisLabel}},
      yAxis:{type:'value', axisLine:{show:false}, axisTick:{show:false}, axisLabel:{...axisLabel}, splitLine:{lineStyle:{color:colors.line,type:'dashed'}}}
    };
  }
  function chart(id, option, handler) {
    const el = document.getElementById(id);
    if (!el) return;
    const label = el.dataset.chartLabel ||= el.getAttribute('aria-label') || 'График';
    const scope = el.dataset.chartScope === 'training' ? '.' : '. Выбрано турниров: ' + selected.length + '.';
    option.aria = {enabled: true, label: {description: label + scope + ' Значения доступны в подсказках и таблицах.'}};
    return charts.mount(id, option, handler);
  }
  function noChart(id, message) {
    charts.dispose(id);
    document.getElementById(id).innerHTML = tableEmpty(message);
  }
  function populate(){
    [...new Set(all.map(t=>t.date.slice(0,4)))].sort().reverse().forEach(y=>{
      for(const id of ['filterYear','playersYear'])$('#'+id).insertAdjacentHTML('beforeend',`<option value="${y}">${y} год</option>`);
    });
    const types=new Map(all.map(t=>[String(t.type),t.typeName]));[...types].forEach(([id,name])=>$('#filterType').insertAdjacentHTML('beforeend',`<option value="${e(id)}">${e(name)}</option>`));
    const players=new Map(all.flatMap(t=>t.players||[]).map(p=>[p.id,p.name]));[...players].sort((a,b)=>a[1].localeCompare(b[1],'ru')).forEach(([id,name])=>$('#filterPlayer').insertAdjacentHTML('beforeend',`<option value="${id}">${e(name)}</option>`));
    $('#snapshotLabel').dataset.date = date(D.fetchedAt);
    $('#snapshotLabel').textContent = `Данные от ${date(D.fetchedAt)}`;
    $('#footerCoverage').textContent=`${plural(all.length,'выступление','выступления','выступлений')} · rating.chgk.info · ${date(D.fetchedAt)}`;
  }
  function switchView(view) {
    if (currentView && currentView !== view) {
      if (currentView === 'overview') $('#resetZoom').onclick = null;
      // Only remove generated markup. Form values and unfinished sessions are
      // owned by the controllers, which re-create their contents on return.
      for (const mount of $$('.view.active [data-view-content]')) mount.replaceChildren();
    }
    currentView = view;
    $$('.view').forEach(section => section.classList.toggle('active', section.dataset.section === view));
    $$('#navigation button').forEach(button => {
      const active = button.dataset.view === view;
      button.classList.toggle('active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
  }
  let fragment = location.hash.slice(1);
  function routeOf(value) {
    return value.startsWith('squad/') ? 'squad' : value.startsWith('race/') ? 'race' : value;
  }
  function replaceFragment(route) {
    fragment = route;
    try { window.history.replaceState(null,'','#'+route); }
    catch { location.hash = route; }
  }
  // A tournament opened from the annual review or a personal profile can be
  // outside the global selection. Keep the compatible filters on this jump.
  function alignRaceFilters(route) {
    if (!route.startsWith('race/')) return;
    const id = route.split('/')[1];
    const game = all.find(t => String(t.id) === id);
    if (!game) return;
    for (const [key,field] of [['year','filterYear'],['type','filterType'],['player','filterPlayer']]) {
      if (state[key] !== 'all' && !A.filter([game],{[key]:state[key]}).length) {
        state[key] = $('#'+field).value = 'all';
        if (key === 'year') $('#playersYear').value = 'all';
      }
    }
  }
  function openRace(tournamentId, rivalId) {
    if ($('#tournamentDialog').open) $('#tournamentDialog').close();
    const parts = ['race', tournamentId];
    if (rivalId != null) parts.push(rivalId);
    go('race', null, parts.join('/'));
  }
  function go(view, target, route){
    if(!Object.hasOwn(names,view))view='overview';
    state.view=view;
    scrollTarget=target||null;
    fragment = route || view;
    alignRaceFilters(fragment);
    location.hash=fragment;
    if(!scrollTarget)window.scrollTo({top:0,behavior:'instant'});
    render();
  }
  function render(){
    const sequence = ++renderSequence;
    window.SamuraiPlanner?.hide();
    window.SamuraiRace?.hide?.();
    window.SamuraiRivals?.hide?.();
    if (state.view !== 'squad') window.SamuraiSquad?.hide?.();
    if(state.view!=='year-review')window.SamuraiYearReviewView?.hide();
    window.SamuraiTrainingView?.setActive(state.view==='training');
    const personal=state.view==='personal';
    const yearReview=state.view==='year-review';
    selected=personal&&!state.personalPlayer?[]:A.filter(D.tournaments,{year:state.year,type:state.type,player:personal?state.personalPlayer:state.player});
    // A manual filter change can move playback to another game. Do not leave
    // a link to the previous one in the address bar.
    if (state.view === 'race' && fragment.startsWith('race/') && !selected.some(t=>String(t.id) === fragment.split('/')[1])) {
      replaceFragment(selected.length ? 'race/'+selected[selected.length-1].id : 'race');
    }
    summary=A.summarize(selected);
    charts.clear();
    const [crumb,eyebrow,title]=names[state.view];$('#breadcrumb').textContent=crumb;$('#sectionEyebrow').textContent=eyebrow;$('#pageTitle').innerHTML=`${e(title)}<span class="red">.</span>`;
    switchView(state.view);
    const status = $('#viewStatus');
    status.hidden = true;
    $('#mobileView').textContent = crumb;
    $('#pageHeading').classList.toggle('overview-heading', state.view === 'overview');
    $('#yearReviewBanner').hidden=state.view!=='overview';
    $('#filterCount').textContent=personal&&!state.personalPlayer?'Выберите игрока':plural(selected.length,'турнир','турнира','турниров');
    $('#periodLabel').textContent=selected.length?`${date(summary.firstDate)} — ${date(summary.lastDate)}`:personal&&!state.personalPlayer?'Выберите своё имя':'Нет выступлений';
    const practice = state.view === 'training' || state.view === 'squad';
    const special=yearReview||state.view==='method'||state.view==='play'||practice,allowEmpty=special||personal||state.view==='focus';
    $('#emptyState').hidden=selected.length>0||allowEmpty;$('#views').hidden=!selected.length&&!allowEmpty;$('.filters').hidden=special;
    $('#globalPlayerFilter').hidden=personal;
    $('#globalYearFilter').hidden=personal||state.view==='players';
    const activeFilters = [];
    if (!$('#globalYearFilter').hidden && state.year !== 'all') activeFilters.push(state.year);
    if (state.type !== 'all') activeFilters.push($('#filterType').selectedOptions[0]?.textContent);
    if (!personal && state.player !== 'all') activeFilters.push($('#filterPlayer').selectedOptions[0]?.textContent);
    $('#filterSummary').textContent = [...activeFilters, $('#filterCount').textContent].filter(Boolean).join(' · ');
    if(yearReview)$('#periodLabel').textContent='2026 год';
    if(state.view === 'method') $('#periodLabel').textContent = 'Данные от ' + date(D.fetchedAt);
    $('#resetFilters').disabled = state.year === 'all' && state.type === 'all' && (personal || state.player === 'all');
    $('#exportCsv').title = state.view === 'play' ? 'Скачать список турниров в CSV' : 'Скачать турниры выбранного среза в CSV';
    const noCsv = yearReview || practice || (personal && !state.personalPlayer);
    $('#exportCsv').disabled = noCsv;
    if(!selected.length&&!allowEmpty)return;
    const failed = error => {
      if (sequence !== renderSequence) return;
      console.error(error);
      charts.clear();
      $('#views').hidden = true;
      $('#exportCsv').disabled = true;
      status.hidden = false;
      status.innerHTML = '<p>Не удалось открыть раздел. Проверьте соединение или откройте полную папку дашборда.</p><button type="button" class="button" data-retry-view>Повторить загрузку</button>';
    };
    const draw = () => {
      const protocolContext = {selected, protocols: window.SAMURAI_PROTOCOLS, topics: window.SAMURAI_TOPICS,
        chart, base, colors, openTournament, go, openRace};
      const [, tournamentId, rivalId] = fragment.split('/');
      const viewsByName = {
        focus: renderFocus, play: () => window.SamuraiPlanner?.render(), overview: renderOverview,
        tournaments: renderTournaments, questions: renderQuestions, players: renderPlayers,
        personal: renderPersonal, training: renderTraining, roster: renderRoster, authors: renderAuthors,
        'year-review': () => window.SamuraiYearReviewView?.render(), method: renderMethod,
        rivals: () => window.SamuraiRivals.render(protocolContext),
        race: () => window.SamuraiRace.render({...protocolContext, tournamentId, rivalId}),
        squad: () => {
          $('#periodLabel').textContent = 'Командная тренировка';
          window.SamuraiSquad.render({all, invite: fragment.slice('squad/'.length), clearInvite: () => replaceFragment('squad')});
        }
      };
      viewsByName[state.view]();
      window.SamuraiPlanner?.checkWhenNeeded?.();
      if(scrollTarget){
        const anchor=document.getElementById(scrollTarget);
        anchor?.scrollIntoView({block:'start'});
        if(anchor?.getAttribute('tabindex')==='-1')anchor.focus({preventScroll:true});
        scrollTarget=null;
      }
    };
    const loading = loadView(state.view);
    if (!loading) {
      try { draw(); } catch (error) { failed(error); }
      return;
    }

    const views = $('#views');
    views.hidden = true;
    $('#exportCsv').disabled = true;
    status.hidden = false;
    status.textContent = practice || state.view === 'focus'
      ? 'Загружаем базу вопросов…' : 'Загружаем данные раздела…';
    loading.then(() => {
      if (sequence !== renderSequence) return;
      status.hidden = true;
      views.hidden = false;
      $('#exportCsv').disabled = noCsv;
      draw();
    }).catch(failed);
  }
  function kpi(label,value,sub,icon){return `<article class="kpi"><div class="kpi-label">${label}<svg class="icon" aria-hidden="true"><use href="#i-${icon}"></use></svg></div><div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></article>`;}
  function minis(id,items){$('#'+id).innerHTML=items.map(([label,value,note])=>`<div class="mini-kpi"><span>${e(label)}</span><b>${value}</b><small>${e(note||'')}</small></div>`).join('');}
  function renderOverview(){
    const s=summary;
    $('#kpis').innerHTML = [
      kpi('Средний перфоманс B',num(s.avgPerformance),`${num(s.performanceGames)} из ${num(s.games)} игр с оценкой`,'trend'),
      kpi('Медиана B',num(s.medianPerformance),`Максимум за период · ${num(s.maxPerformance)}`,'median'),
      kpi('Турниры',num(s.games),plural(s.totalQuestions,'действительный вопрос','действительных вопроса','действительных вопросов'),'tournaments'),
      kpi('Взято вопросов',num(s.takes),`${pct(s.takeRate)} из ${num(s.knownAnswers)} известных`,'check')
    ].join('');
    drawTrend();
    drawDifficulty();
    drawRounds();
    const latest = [...selected].sort((a,b) => b.date.localeCompare(a.date) || b.id-a.id).slice(0,5);
    $('#recentTable').innerHTML = `<table><thead><tr><th>Турнир</th><th>Дата</th><th>Балл B</th></tr></thead>
      <tbody>${latest.map(t => `<tr class="clickable-row" data-tournament="${e(t.id)}" tabindex="0" aria-label="Разобрать ${e(t.name)}">
        <td class="table-title" data-sort-value="${e(t.name)}"><span title="${e(t.name)}">${e(t.name)}</span></td>
        <td data-sort-value="${e(t.date)}">${finite(Date.parse(t.date)) ? compactDate.format(new Date(t.date)) : '—'}</td>
        <td data-sort-value="${perf(t)??''}">${performanceTag(perf(t))}</td></tr>`).join('')}</tbody></table>`;
  }
  function drawTrend() {
    const games = [...selected].sort((a,b) => a.date.localeCompare(b.date) || a.id-b.id);
    const isPerformance = state.trend === 'performance';
    const values = games.map(t => {
      if (isPerformance) return perf(t);
      const rate = A.tournamentStats(t).takeRate;
      return finite(rate) ? rate * 100 : null;
    });
    const rolling = values.map((_, i) => {
      if (i < 4) return null;
      const sample = values.slice(i-4, i+1);
      return sample.every(finite) ? avg(sample) : null;
    });
    const unit = isPerformance ? 'Перфоманс' : 'Взятие';
    const display = value => !finite(value) ? '—' : isPerformance ? num(value) : num(value,1) + '%';
    $('#trendNote').textContent = isPerformance
      ? 'Турнирный балл B по играм. Выберите точку для разбора.'
      : 'Доля взятых вопросов среди известных ответов команды.';
    const o = base();
    o.grid = {left:46, right:18, top:16, bottom:56};
    o.xAxis.data = games.map(t => shortDate(t.date));
    o.xAxis.axisLabel.interval = Math.max(0, Math.floor(games.length / (innerWidth < 640 ? 3 : 6)));
    o.yAxis.scale = isPerformance;
    if (isPerformance) o.yAxis.axisLabel.formatter = value => num(value);
    if (!isPerformance) Object.assign(o.yAxis, {min:0, max:100, axisLabel:{...o.yAxis.axisLabel, formatter:'{value}%'}});
    o.dataZoom = [
      {type:'inside',filterMode:'none',zoomOnMouseWheel:'ctrl',moveOnMouseWheel:false,preventDefaultMouseMove:false},
      {type:'slider',height:18,bottom:3,borderColor:'transparent',backgroundColor:'#eef1ed',fillerColor:'#c7d9d1a8',handleSize:18,showDetail:false}
    ];
    o.tooltip.formatter = points => {
      const i = points[0].dataIndex, t = games[i];
      const moving = finite(rolling[i]) ? `<br>Среднее за 5 игр: ${display(rolling[i])}` : '';
      return `<b>${e(t.name)}</b><br>${date(t.date)} · ${num(t.score)}/${A.tournamentStats(t).totalQuestions}<br>${unit}: <b>${display(values[i])}</b>${moving}<br>Место ${num(t.position,1)} из ${num(t.fieldSize)}`;
    };
    o.series = [
      {name:unit, type:'line', data:values, symbol:'circle', symbolSize:6, connectNulls:false,
        lineStyle:{width:2,color:colors.red},itemStyle:{color:colors.red,borderWidth:1,borderColor:'#fff'},
        areaStyle:{color:new echarts.graphic.LinearGradient(0,0,0,1,[{offset:0,color:'#e969493c'},{offset:1,color:'#e9694900'}])}},
      {name:'Среднее за 5 игр', type:'line', data:rolling, symbol:'none', connectNulls:false, lineStyle:{color:colors.green,width:2,type:'dashed'}}
    ];
    const instance = chart('trendChart', o, p => {
      if (games[p.dataIndex]) openTournament(games[p.dataIndex].id);
    });
    const reset = $('#resetZoom');
    reset.hidden = true;
    instance.on('datazoom', event => {
      const range = event.batch?.[0] || event;
      reset.hidden = range.start === 0 && range.end === 100;
    });
    reset.onclick = () => {
      instance.dispatchAction({type:'dataZoom', start:0, end:100});
      reset.hidden = true;
    };
  }
  function avg(values){const v=values.filter(finite);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;}
  function percentile(t){return finite(t.position)&&t.fieldSize>1?100*(t.fieldSize-t.position)/(t.fieldSize-1):null;}
  function drawDifficulty(){
    const bins=Array.from({length:5},()=>({n:0,takes:0,expected:0}));A.questionDetails(selected).forEach(q=>{if((q.result===0||q.result===1)&&finite(q.fieldRate)){const idx=Math.max(0,Math.min(4,Math.ceil(q.fieldRate*5)-1));bins[idx].n++;bins[idx].takes+=q.result;bins[idx].expected+=q.fieldRate;}});
    if(!bins.some(b=>b.n))return noChart('difficultyChart','Нет повопросных данных поля.');
    let o=base();o.grid.left=42;o.legend={data:['Команда','Поле'],bottom:0,itemWidth:8,itemHeight:8,textStyle:{fontSize:11,color:colors.ink}};o.grid.bottom=54;o.xAxis.data=['≤20%','20–40%','40–60%','60–80%','>80%'];o.yAxis={...o.yAxis,max:100,axisLabel:{...o.yAxis.axisLabel,formatter:'{value}%'}};o.tooltip.formatter=p=>{let b=bins[p[0].dataIndex];return `Доля ответивших в поле: ${p[0].axisValue}<br>Вопросов: <b>${b.n}</b><br>Команда: ${pct(b.n?b.takes/b.n:null)}<br>Среднее поля: ${pct(b.n?b.expected/b.n:null)}`;};o.series=[{name:'Команда',type:'bar',barWidth:'24%',data:bins.map(b=>b.n?100*b.takes/b.n:null),itemStyle:{color:colors.red,borderRadius:[3,3,0,0]}},{name:'Поле',type:'bar',barWidth:'24%',data:bins.map(b=>b.n?100*b.expected/b.n:null),itemStyle:{color:'#c9d1ba',borderRadius:[3,3,0,0]}}];chart('difficultyChart',o);
  }
  function drawRounds(){
    const rs=A.byRound(selected);let o=base();o.xAxis.data=rs.map(r=>`Тур ${r.round||r.number||r.id}`);o.yAxis={...o.yAxis,max:100,axisLabel:{...o.yAxis.axisLabel,formatter:'{value}%'}};o.legend={data:['Команда','Поле'],bottom:0,itemWidth:8,itemHeight:8,textStyle:{fontSize:11,color:colors.ink}};o.grid.bottom=54;o.tooltip.formatter=p=>{let r=rs[p[0].dataIndex];return `<b>${e(r.name)}</b><br>Вопросов: ${r.knownAnswers} · турниров: ${r.games}<br>Команда: ${pct(r.takeRate)}<br>Поле: ${pct(r.fieldTakeRate)}`;};o.series=[{name:'Команда',type:'line',data:rs.map(r=>r.takeRate*100),symbolSize:6,lineStyle:{color:colors.red,width:2},itemStyle:{color:colors.red}},{name:'Поле',type:'line',data:rs.map(r=>finite(r.fieldTakeRate)?r.fieldTakeRate*100:null),lineStyle:{color:'#b6c2a4',type:'dashed',width:2},itemStyle:{color:'#b6c2a4'},symbolSize:4}];chart('roundChart',o);
  }
  function tournamentTable(ts,sortable=true){
    if(!ts.length)return tableEmpty('По вашему запросу турниров не нашлось.');const th=(text,key)=>`<th data-sort-key="${key}">${text}</th>`;
    return `<table><thead><tr>${th('Турнир','name')}${th('Дата старта','date')}${th('Перфоманс B','performance')}${th('Вопросы','score')}${th('trueDL','trueDL')}${th('Место','position')}</tr></thead><tbody>${ts.map(t=>{const s=A.tournamentStats(t),dl=difficultyOf(t);return `<tr class="clickable-row" data-tournament="${t.id}" tabindex="0" aria-label="Разобрать ${e(t.name)}"><td class="table-title" data-sort-value="${e(t.name)}">${e(t.name)}<span class="table-sub">${e(t.typeName)} · ${num(t.fieldSize)} команд</span></td><td data-sort-value="${e(t.date)}">${date(t.date)}</td><td data-sort-value="${perf(t)??''}">${performanceTag(perf(t))}</td><td class="table-score" data-sort-value="${t.score??''}">${num(t.score)} <small>/ ${num(s.totalQuestions)}</small></td><td class="number" data-sort-value="${dl.trueDL??''}">${num(dl.trueDL,2)}${finite(dl.difficultyForecast)?`<span class="table-sub">Прогноз: ${num(dl.difficultyForecast,1)}</span>`:''}</td><td class="number" data-sort-value="${t.position??''}">${num(t.position,1)} <span class="muted-dash">/ ${num(t.fieldSize)}</span></td></tr>`;}).join('')}</tbody></table>${sortable?'<p class="tiny-note">Перфоманс — турнирный балл B из колонки «Рейтинг». Каждый турнир имеет одинаковый вес. Пропуски не заменяются процентом взятия или нулём.</p>':''}`;
  }
  function renderTournaments(){
    const s=summary,values=selected.map(perf).filter(finite);minis('tournamentKpis',[['Средний перфоманс',num(s.avgPerformance),`${num(s.performanceGames)} игр с оценкой`],['Медианный перфоманс',num(s.medianPerformance),'Каждый турнир имеет одинаковый вес'],['Лучший перфоманс',num(values.length?Math.max(...values):null),'В выбранном срезе'],['Опубликованных игр',num(s.games),`${num(s.games-s.performanceGames)} без перфоманса`]]);
    const points=selected.map((t,i)=>[difficultyOf(t).trueDL,perf(t),i,t.totalQuestions]).filter(v=>finite(v[0])&&finite(v[1]));
    $('#tournamentScatterCoverage').textContent=`На графике ${num(points.length)} из ${num(selected.length)} игр: нужны перфоманс и фактический trueDL. Остальные есть в таблице.`;
    if(!points.length){noChart('tournamentScatter','В этом срезе нет игр одновременно с перфомансом и фактическим trueDL.');drawTournamentTable();return;}
    let o=base();o.grid={left:60,right:30,top:30,bottom:45};o.xAxis={...o.xAxis,type:'value',scale:true,name:'Фактический trueDL пакета',nameLocation:'middle',nameGap:28};o.yAxis={...o.yAxis,scale:true,name:'Перфоманс',nameTextStyle:{fontSize:9,color:'#95a385'}};
    o.tooltip={...o.tooltip,trigger:'item',formatter:p=>{const t=selected[p.data[2]];return `<b>${e(t.name)}</b><br>${date(t.date)} · ${e(t.typeName)}<br>Перфоманс: <b>${num(perf(t))}</b><br>trueDL: ${num(difficultyOf(t).trueDL,2)}<br>${t.score}/${A.tournamentStats(t).totalQuestions} · место ${num(t.position,1)}/${num(t.fieldSize)}<br><small>Нажмите для разбора</small>`;}};
    o.series=[{type:'scatter',data:points,symbolSize:v=>Math.max(10,Math.sqrt(v[3])*2),itemStyle:{color:colors.red,opacity:.65,borderWidth:1,borderColor:'#fff'},emphasis:{itemStyle:{opacity:1,color:'#b63324'}}}];chart('tournamentScatter',o,p=>openTournament(selected[p.data[2]].id));drawTournamentTable();
  }
  function drawTournamentTable(){const ts=selected.filter(t=>t.name.toLocaleLowerCase('ru').includes(state.search.toLocaleLowerCase('ru'))).sort((a,b)=>b.date.localeCompare(a.date)||a.id-b.id);$('#tournamentTable').innerHTML=tournamentTable(ts);}
  function renderQuestions(){
    const qs=A.questionDetails(selected),s=summary;minis('questionKpis',[['Ответов известно',num(s.knownAnswers),`${s.maskGames} игр с повопросной маской`],['Редких взятий',num(s.rareTakes),'Ответило ≤20% остальных команд'],['Популярных потерь',num(s.popularMisses),'Ответило ≥60% остальных команд'],['Серия взятий',num(s.longestTakeStreak),'Максимум подряд в одном турнире']]);
    drawQuestionNumbers();
    window.SamuraiPlanner?.renderHistory(selected);
    drawHeatmap(qs);renderQuestionLists(qs);
    window.SamuraiQuestionTypes?.render({data:window.SAMURAI_PLAYED_QUESTIONS,selected,chart,base,colors,mountId:'questionTypes'});
    window.SamuraiTopicView?.render({data:window.SAMURAI_TOPICS,selected,chart,base,colors,mountId:'questionTopics'});
  }
  function drawQuestionNumbers(){
    const rows=A.byQuestion(selected,state.question);let o=base();o.grid.bottom=56;o.xAxis.data=rows.map(r=>String(r.number??r.id));o.xAxis.name=state.question==='round'?'Вопрос в туре':'Вопрос в пакете';o.xAxis.nameLocation='middle';o.xAxis.nameGap=28;o.yAxis={...o.yAxis,max:100,axisLabel:{...o.yAxis.axisLabel,formatter:'{value}%'}};o.tooltip.formatter=p=>{let r=rows[p[0].dataIndex];return `<b>${state.question==='round'?'Номер в туре':'Номер в пакете'} ${r.number??r.id}</b><br>Взято ${r.takes} из ${r.knownAnswers}<br>Команда: <b>${pct(r.takeRate)}</b><br>Поле: ${pct(r.fieldTakeRate)}<br>Турниров: ${r.games}${r.games<5?'<br><small>Малая выборка</small>':''}`;};o.series=[{name:'Команда',type:'bar',data:rows.map(r=>finite(r.takeRate)?r.takeRate*100:null),barMaxWidth:16,itemStyle:{color:colors.red,borderRadius:[2,2,0,0]}},{name:'Поле',type:'line',data:rows.map(r=>finite(r.fieldTakeRate)?r.fieldTakeRate*100:null),symbol:'none',lineStyle:{color:'#a8b797',width:2}}];chart('questionChart',o);
  }
  function renderQuestionLists(qs = A.questionDetails(selected), kind) {
    for (const key of kind ? [kind] : ['rare', 'miss']) {
      const rare = key === 'rare';
      const minTeams = state[key + 'MinTeams'];
      // Our known answer counts towards coverage, but not towards fieldRate.
      const rows = qs.filter(q =>
        finite(q.fieldRate) &&
        (rare ? q.result === 1 && q.fieldRate <= .2 : q.result === 0 && q.fieldRate >= .6) &&
        (!minTeams || (finite(q.fieldCount) && q.fieldCount + 1 >= minTeams))
      );
      rows.sort((a, b) => rare ? a.fieldRate - b.fieldRate : b.fieldRate - a.fieldRate);
      $('#' + key + 'MinTeams').value = String(minTeams);
      $('#' + key + 'Count').textContent = plural(rows.length, 'вопрос', 'вопроса', 'вопросов');
      $('#' + key + 'Table').innerHTML = questionList(rows);
    }
  }
  function questionList(rows){return rows.length?`<table><thead><tr><th>Турнир</th><th>№</th><th>Взяло поле</th><th>Сыграло команд</th></tr></thead><tbody>${rows.map(q=>`<tr class="clickable-row" data-tournament="${e(q.tournamentId)}" data-question-number="${q.number}" tabindex="0"><td class="table-title" data-sort-value="${e(q.tournamentName)}">${e(q.tournamentName)}<span class="table-sub">${date(q.date)} · тур ${q.round}, №${q.slot} в туре</span></td><td class="number" data-sort-value="${q.number}">${q.number}</td><td data-sort-value="${q.fieldRate??''}">${progress(q.fieldRate)}<span class="table-sub">Ответов поля: ${num(q.fieldCount)}</span></td><td class="number" data-sort-value="${finite(q.fieldCount)?q.fieldCount+1:''}">${num(finite(q.fieldCount)?q.fieldCount+1:null)}</td></tr>`).join('')}</tbody></table>`:tableEmpty('В этом срезе таких вопросов нет. Измените ограничение числа команд или фильтры.');}
  function drawHeatmap(qs){
    const ts=[...selected].sort((a,b)=>b.date.localeCompare(a.date));const index=new Map(ts.map((t,i)=>[t.id,i]));const max=Math.max(...ts.map(t=>t.totalQuestions));const lookup=new Map(qs.map(q=>[`${q.tournamentId}-${q.number}`,q]));const values=[];ts.forEach(t=>{for(let n=1;n<=t.totalQuestions;n++){const q=lookup.get(`${t.id}-${n}`);values.push([n-1,index.get(t.id),q?.result===1?1:q?.result===0?0:-1]);}});
    let o=base();o.grid={left:Math.min(210,Math.max(95,innerWidth*.14)),right:20,top:15,bottom:36};o.xAxis={...o.xAxis,data:Array.from({length:max},(_,i)=>i+1),splitArea:{show:false},axisLabel:{fontSize:8,color:'#a0ad90',interval:max>50?4:2}};o.yAxis={type:'category',data:ts.map(t=>t.name),inverse:true,axisLine:{show:false},axisTick:{show:false},axisLabel:{fontSize:8,color:'#8e9e7e',width:o.grid.left-15,overflow:'truncate'}};o.visualMap={show:false,type:'piecewise',pieces:[{value:1,color:'#7d9b7a'},{value:0,color:'#eed8cd'},{value:-1,color:'#e6e9df'}]};o.tooltip={...o.tooltip,trigger:'item',formatter:p=>{const [n,i,r]=p.data,t=ts[i],q=lookup.get(`${t.id}-${n+1}`);return `<b>${e(t.name)}</b><br>Вопрос ${n+1} · тур ${q?.round??'—'}<br>${r===1?'✓ Взяли':r===0?'× Не взяли':'Снят / нет данных'}<br>Поле: ${pct(q?.fieldRate)} · ответов ${num(q?.fieldCount)}<br><small>Нажмите для разбора турнира</small>`;}};o.dataZoom=[{type:'slider',yAxisIndex:0,right:0,width:10,startValue:0,endValue:Math.min(ts.length-1,17),showDetail:false,handleSize:9,borderColor:'transparent',fillerColor:'#d2ddc2',backgroundColor:'#f2f4ed'},{type:'slider',xAxisIndex:0,bottom:0,height:10,startValue:0,endValue:Math.min(max-1,35),showDetail:false,handleSize:9,borderColor:'transparent',fillerColor:'#d2ddc2',backgroundColor:'#f2f4ed'}];o.series=[{type:'heatmap',data:values,itemStyle:{borderColor:'#fffefa',borderWidth:2,borderRadius:2},emphasis:{itemStyle:{borderColor:'#566d43',borderWidth:1}}}];chart('heatmapChart',o,p=>openTournament(ts[p.data[1]].id, p.data[0] + 1));
  }
  function renderPlayers(){
    const everyone=A.byPlayer(selected).sort((a,b)=>b.games-a.games);
    const ps=everyone.filter(p=>!state.playersMinGames||p.games>=10),visibleIds=new Set(ps.map(p=>String(p.id)));
    $('#playersYear').value=state.year;
    $('#playersMin10').setAttribute('aria-pressed',String(state.playersMinGames));
    $('#playersMin10').textContent=state.playersMinGames?'✓ Только участники с 10+ играми':'Скрыть участников с <10 играми';
    $('#playersVisibleCount').textContent=`Показано ${ps.length} из ${everyone.length} участников · число игр в выбранном срезе`;
    $('#playersChartNote').textContent='До 16 участников по числу игр в выбранном срезе. Нажмите на игрока для фильтра; полный список — в таблице.';
    $('#networkChartNote').textContent='До 13 видимых участников. Толщина связи — совместные игры, размер узла — число участий. Узлы можно двигать.';
    $('#pairScopeNote').textContent='Пары от 3 совместных игр.'+(state.playersMinGames?' Оба участника имеют не менее 10 игр в выбранном срезе.':'')+' Перфоманс относится ко всей команде.';
    if(!ps.length){
      const message=state.playersMinGames?'В этом срезе нет участников с 10 играми. Отключите ограничение или выберите другой год.':'В этом срезе нет данных об участниках.';
      noChart('playersChart',message);noChart('networkChart',message);
      $('#playerTable').innerHTML=tableEmpty(message);$('#pairTable').innerHTML=tableEmpty(message);return;
    }
    const shown=ps.slice(0,16).reverse();let o=base();
    o.grid={left:112,right:35,top:12,bottom:20};o.xAxis={...o.xAxis,type:'value',minInterval:1};
    o.yAxis={type:'category',data:shown.map(p=>p.name),axisLine:{show:false},axisTick:{show:false},axisLabel:{fontSize:11,color:colors.ink,width:105,overflow:'truncate'}};
    o.tooltip={...o.tooltip,trigger:'item',formatter:p=>{const r=shown[p.dataIndex];return `<b>${e(r.name)}</b><br>Турниров: ${r.games}<br>Средний перфоманс B: <b>${num(r.avgPerformance)}</b><br>Игр с оценкой: ${num(r.performanceGames)}<br><small>Нажмите, чтобы выбрать игрока</small>`;}};
    o.series=[{type:'bar',data:shown.map(p=>p.games),barMaxWidth:13,itemStyle:{color:colors.green,borderRadius:[0,4,4,0]},label:{show:true,position:'right',fontSize:11,color:colors.ink}}];
    chart('playersChart',o,p=>choosePlayer(shown[p.dataIndex].id));
    drawNetwork(ps);$('#playerTable').innerHTML=statsTable(ps,'player');
    const pairs=A.pairs(selected).filter(p=>p.games>=3&&p.players.every(p=>visibleIds.has(String(p.id)))).sort((a,b)=>b.games-a.games);
    $('#pairTable').innerHTML=statsTable(pairs,'pair');
  }
  function chooseYear(year){
    state.year=String(year);$('#filterYear').value=state.year;$('#playersYear').value=state.year;render();
  }
  function choosePersonalPlayer(id){
    const value=String(id||'');
    state.personalPlayer=all.some(t=>(t.players||[]).some(p=>String(p.id)===value))?value:'';
    try{window.localStorage.setItem('samurai-personal-player',state.personalPlayer);}catch(_){}
    render();
  }
  function renderPersonal(){
    if(!window.SamuraiPersonalView){$('#personalRoot').innerHTML=tableEmpty('Не удалось загрузить личную статистику. Обновите страницу.');return;}
    window.SamuraiPersonalView.render({allTournaments:all,playerId:state.personalPlayer,year:state.year,type:state.type,onPlayerChange:choosePersonalPlayer,onYearChange:chooseYear,chart,base,colors,openTournament,tournamentTable});
  }
  function renderFocus(){
    if(!window.SamuraiFocusView){$('#focusRoot').innerHTML=tableEmpty('Разборы пока не загрузились. Обновите страницу.');return;}
    window.SamuraiFocusView.render({selected,playedData:window.SAMURAI_PLAYED_QUESTIONS,trainingData:window.SAMURAI_TRAINING_DATA,difficultyData:window.SAMURAI_DIFFICULTY,chart,base,colors,openTournament,onTrain:config=>{
      const prepared=window.SamuraiTrainingView?.prepareFocus(config);
      if(!prepared?.accepted)return false;
      go('training',config.focusKind==='mistakes'?'trainingRemediationTitle':null);return true;
    }});
  }
  function renderTraining(){
    if(!window.SamuraiTrainingView){$('#trainingRoot').innerHTML=tableEmpty('Не удалось загрузить тренировку. Обновите страницу.');return;}
    const ds=all.map(t=>difficultyOf(t).trueDL).filter(finite).sort((a,b)=>a-b);
    const recommendedDifficulty = ds.length ? Number(ds[Math.floor(ds.length / 2)].toFixed(2)) : 5;
    window.SamuraiTrainingView.render({data:window.SAMURAI_TRAINING_DATA,history:all,playedData:window.SAMURAI_PLAYED_QUESTIONS,chart,base,colors,openTournament,active:true,recommendedDifficulty});
    $('#periodLabel').textContent='Вопросы из опубликованных пакетов';
  }
  function renderRoster(){
    if(!window.SamuraiRosterStats){$('#rosterTable').innerHTML=tableEmpty('Не удалось загрузить статистику составов. Обновите страницу.');return;}
    const r=window.SamuraiRosterStats.summarize(selected,{performance:perf}),groups=r.groups,observed=groups.filter(g=>g.count),overSix=groups.filter(g=>g.size>6).reduce((n,g)=>n+g.games,0);
    minis('rosterKpis',[['Игр для сравнения',num(r.groupedPerformanceGames),`Из ${num(r.totalGames)} выступлений в срезе`],['Размеров заявки',num(observed.length),'С известным перфомансом'],['Неизвестен состав',num(r.unknownRosterGames),'Исключены из групп по размеру'],['Нет перфоманса',num(r.missingPerformanceGames),'Не заменяем нулём или взятием']]);
    $('#rosterCaution').hidden=!overSix;
    $('#rosterCaution').textContent=`В ${plural(overSix,'турнире','турнирах','турнирах')} заявлено больше 6 участников. Заявка может включать замены; это не означает, что все играли одновременно.`;
    $('#rosterCoverage').textContent=`Перфоманс и известный состав: ${num(r.groupedPerformanceGames)} из ${num(r.totalGames)} игр. Фильтры периода, формата и игрока применяются ко всем группам.`;
    $('#rosterShowGames').setAttribute('aria-pressed',String(state.rosterPoints));$('#rosterShowGames').textContent=state.rosterPoints?'✓ Отдельные игры':'Показать отдельные игры';
    $('#rosterTable').innerHTML=`<table><thead><tr><th>Участников в заявке</th><th>Все игры</th><th>Игр с оценкой</th><th>Средний перфоманс</th><th title="Сортировка по нижней границе">95% ДИ среднего</th><th>Медиана</th><th>Станд. отклонение</th><th>Покрытие</th></tr></thead><tbody>${groups.map(g=>`<tr class="${g.count?'':'roster-empty-row'}"><td class="table-title" data-sort-value="${g.size}">${plural(g.size,'участник','участника','участников')}${g.size>6?'<span class="table-sub">Заявка с возможными заменами</span>':''}</td><td class="number" data-sort-value="${g.games??''}">${num(g.games)}</td><td class="number" data-sort-value="${g.count??''}">${num(g.count)}${g.count>0&&g.count<5?'<span class="sample-small">мало игр</span>':''}</td><td data-sort-value="${g.mean??''}">${performanceTag(g.mean)}</td><td class="number" data-sort-value="${g.lower??''}">${finite(g.lower)&&finite(g.upper)?`${num(g.lower)} — ${num(g.upper)}`:g.count===1?'Не оценён · 1 игра':'—'}</td><td class="number" data-sort-value="${g.median??''}">${num(g.median)}</td><td class="number" data-sort-value="${g.sd??''}">${num(g.sd)}</td><td class="number" data-sort-value="${g.games?g.count/g.games:''}">${g.games?pct(g.count/g.games,0):'Нет игр'}</td></tr>`).join('')}</tbody></table>`;
    $('#rosterFinding').innerHTML='';
    if(!observed.length)return noChart('rosterChart','Нет игр одновременно с известным составом и перфомансом.');
    const maxSize=Math.max(6,...groups.map(g=>g.size)),individual=groups.flatMap(g=>g.individualGames.map(t=>[g.size+(((Number(t.id)||0)%17)/16-.5)*.24,t.performance,t.id,g.size,t.name,t.date]));
    let o=base();o.grid={left:68,right:30,top:45,bottom:58};o.xAxis={...o.xAxis,type:'value',min:0,max:maxSize+1,interval:1,name:'Участников в заявке на турнир',nameLocation:'middle',nameGap:32,axisLabel:{...o.xAxis.axisLabel,formatter:v=>Number.isInteger(v)&&v>=1&&v<=maxSize?String(v):''}};o.yAxis={...o.yAxis,type:'value',scale:true,name:'Перфоманс',nameTextStyle:{fontSize:10,color:colors.ink}};o.tooltip={...o.tooltip,trigger:'item',formatter:p=>{if(p.seriesName==='Отдельные игры'){const v=p.data;return `<b>${e(v[4])}</b><br>${date(v[5])}<br>${plural(v[3],'участник','участника','участников')} в заявке<br>Перфоманс: <b>${num(v[1])}</b><br><small>Нажмите для разбора турнира</small>`;}const g=groups.find(g=>g.size===p.data[0]);if(!g)return '';return `<b>${plural(g.size,'участник','участника','участников')} в заявке</b><br>Игр с оценкой: ${num(g.count)} из ${num(g.games)}<br>Средний перфоманс: <b>${num(g.mean)}</b><br>Медиана: ${num(g.median)}<br>95% ДИ среднего: ${finite(g.lower)?`${num(g.lower)} — ${num(g.upper)}`:'не оценён — одна игра'}<br><small>Интервал среднего, не диапазон следующей игры</small>`;}};
    const intervals=groups.filter(g=>finite(g.lower)&&finite(g.upper)).map(g=>[g.size,g.lower,g.upper]);
    o.series=[{name:'95% ДИ среднего',type:'custom',data:intervals,z:2,encode:{x:0,y:[1,2]},renderItem:(params,api)=>{const low=api.coord([api.value(0),api.value(1)]),high=api.coord([api.value(0),api.value(2)]),style={stroke:colors.green,lineWidth:2};return {type:'group',children:[{type:'line',shape:{x1:low[0],y1:low[1],x2:high[0],y2:high[1]},style},{type:'line',shape:{x1:low[0]-7,y1:low[1],x2:low[0]+7,y2:low[1]},style},{type:'line',shape:{x1:high[0]-7,y1:high[1],x2:high[0]+7,y2:high[1]},style}]};}},{name:'Средний перфоманс',type:'scatter',data:observed.map(g=>[g.size,g.mean,g.count]),symbol:'diamond',symbolSize:15,z:4,itemStyle:{color:colors.red,borderColor:'#fffefa',borderWidth:2},label:{show:true,position:'top',distance:12,color:colors.ink,fontSize:10,formatter:p=>`n=${p.data[2]}`}}];
    if(state.rosterPoints)o.series.push({name:'Отдельные игры',type:'scatter',data:individual,symbolSize:7,z:1,itemStyle:{color:colors.blue,opacity:.48},emphasis:{itemStyle:{opacity:1,color:colors.red}}});
    chart('rosterChart',o,p=>{if(p.seriesName==='Отдельные игры')openTournament(p.data[2]);});
    const strongest=[...observed].sort((a,b)=>b.mean-a.mean)[0];
    $('#rosterFinding').innerHTML=strongest?`<div class="eyebrow muted">В ВЫБРАННОМ СРЕЗЕ</div><h3>${plural(strongest.size,'участник','участника','участников')} в заявке</h3><p>Наибольший средний перфоманс — <b>${num(strongest.mean)}</b> по ${plural(strongest.count,'игре','играм','играм')}. ${strongest.count<5?'Игр мало: среднее чувствительно к отдельным выступлениям.':'Сравнивайте средние вместе с интервалами и числом игр.'}</p><p>Это наблюдаемая связь. Она не показывает, насколько вырастет результат, если добавить одного человека: различаются годы, игроки, турниры и форматы.</p>`:'';
  }
  function choosePlayer(id){state.player=String(id);$('#filterPlayer').value=String(id);render();$('#tooltipLive').textContent='Выбран игрок: '+$('#filterPlayer').selectedOptions[0]?.textContent;}
  function drawNetwork(ps){
    const top=ps.slice(0,13),ids=new Set(top.map(p=>String(p.id)));const pairs=A.pairs(selected).filter(p=>p.games>=2);const nodes=top.map((p,i)=>({id:String(p.id),name:p.name,value:p.games,symbolSize:Math.max(17,Math.sqrt(p.games)*5),itemStyle:{color:i<4?'#d95c46':'#9ba98a'},label:{show:true,position:'bottom',fontSize:9,color:'#82936e',formatter:p.name.split(' ').slice(-1)[0]}}));
    const links=[];pairs.forEach(p=>{const pairIds=p.playerIds||p.players?.map(x=>x.id)||String(p.id).split(/[+|:_-]/);if(pairIds?.length===2&&pairIds.every(id=>ids.has(String(id))))links.push({source:String(pairIds[0]),target:String(pairIds[1]),value:p.games,lineStyle:{width:Math.min(5,.4+p.games*.1),opacity:.24,color:'#9bab85'}});});
    let o=base();delete o.xAxis;delete o.yAxis;delete o.grid;o.tooltip={...o.tooltip,trigger:'item',formatter:p=>p.dataType==='edge'?`Совместных турниров: ${p.value}`:`<b>${e(p.name)}</b><br>${p.value} турниров в заявленном составе`};o.series=[{type:'graph',layout:'force',roam:true,draggable:true,data:nodes,links,force:{repulsion:230,edgeLength:[65,155],gravity:.12},emphasis:{focus:'adjacency',lineStyle:{opacity:.8}},label:{fontFamily:'Arial',fontSize:9}}];chart('networkChart',o);
  }
  function statsTable(rows,kind){
    if(!rows.length)return tableEmpty(kind==='author'?'Для этого среза нет явных авторских диапазонов.':'Недостаточно данных для этого среза.');
    const th=(text,key)=>`<th data-sort-key="${key}">${text}</th>`;
    const author=kind==='author';
    return `<p class="tiny-note">Нажмите заголовок: по возрастанию → по убыванию → исходный порядок. ${author?'Здесь считаем взятие только вопросов из авторских диапазонов; турнирный перфоманс нельзя приписать части пакета.':'Перфоманс относится ко всей команде в этих турнирах. Влияние человека, состава и периода не разделено.'}</p><table><thead><tr>${th(kind==='player'?'Игрок':kind==='pair'?'Пара':author?'Авторская группа из титров':'Редактор','name')}${th('Турниры','games')}${author?th('Вопросы','knownAnswers')+th('Взятие','takeRate')+th('Поле*','fieldTakeRate')+th('Δ взятия, п.п.','excessPerQuestion'):th('Средний перфоманс','avgPerformance')+th('Медиана','medianPerformance')+th('Игр с оценкой','performanceGames')}</tr></thead><tbody>${rows.map(r=>`<tr ${kind==='player'?`class="clickable-row" data-player="${r.id}" tabindex="0"`:''}><td class="table-title" data-sort-value="${e(r.name)}">${e(r.name)}${tinySample(r.games)}${author?`<span class="table-sub">Группа соавторов · ${r.authors?.length||1} чел.${r.unresolvedAuthors||r.unmatchedAuthors?' · имена требуют сверки':''}</span>`:''}</td><td class="number" data-sort-value="${r.games}">${r.games}</td>${author?`<td class="number" data-sort-value="${r.knownAnswers??''}">${num(r.takes)} <span class="muted-dash">/ ${num(r.knownAnswers)}</span></td><td data-sort-value="${r.takeRate??''}">${progress(r.takeRate)}</td><td class="number" data-sort-value="${r.fieldTakeRate??''}">${pct(r.fieldTakeRate)}</td><td data-sort-value="${r.excessPerQuestion??''}" class="number ${r.excessPerQuestion>=0?'green':'red'}">${finite(r.excessPerQuestion)?signed(r.excessPerQuestion*100):'—'}</td>`:`<td data-sort-value="${r.avgPerformance??''}">${performanceTag(r.avgPerformance)}</td><td class="number" data-sort-value="${r.medianPerformance??''}">${num(r.medianPerformance)}</td><td class="number" data-sort-value="${r.performanceGames??''}">${num(r.performanceGames)} <span class="muted-dash">/ ${num(r.games)}</span></td>`}</tr>`).join('')}</tbody></table><p class="tiny-note">${author?'* Поле — остальные команды на тех же известных вопросах. Δ взятия — разница долей на сопоставимых вопросах. ':'Игры без перфоманса исключены из среднего и медианы. '}Строки пересекаются, их нельзя складывать.</p>`;
  }
  function renderAuthors(){
    const groups=A.byAuthor?A.byAuthor(selected):[];const editors=A.byEditor(selected).sort((a,b)=>b.games-a.games);const details=A.questionDetails(selected);const covered=details.filter(q=>(q.result===1||q.result===0)&&q.authorGroups?.length);$('#authorCoverage').textContent=`${num(covered.length)} из ${num(summary.knownAnswers)} вопросов`;
    $('#authorNotice').textContent='Авторы и редакторы — разные роли. В этой вкладке рейтинг перечисляет авторов диапазона вопросов, без точного авторства каждого вопроса. Титры покрывают часть истории и могут содержать ошибки распознавания имён. Ниже — реальные группы из титров, без догадок об индивидуальном вкладе.';
    drawPeopleComparison('authorsChart',groups.filter(g=>g.knownAnswers>=12).sort((a,b)=>b.knownAnswers-a.knownAnswers).slice(0,10),'group');$('#authorTable').innerHTML=statsTable(groups.sort((a,b)=>b.knownAnswers-a.knownAnswers),'author');
    drawPeopleComparison('editorsChart',editors.filter(p=>p.games>=3).slice(0,16),'editor');$('#editorTable').innerHTML=statsTable(editors,'editor');
  }
  function drawPeopleComparison(id,rows,kind){
    const author=kind==='group';
    if(!rows.length)return noChart(id,author?'Нет авторских групп хотя бы с 12 известными вопросами.':'Нет редакторов хотя бы с 3 турнирами.');rows=[...rows].reverse();let o=base();o.grid={left:Math.min(240,Math.max(120,innerWidth*.17)),right:35,top:12,bottom:38};o.xAxis={...o.xAxis,type:'value',min:0,axisLabel:{...o.xAxis.axisLabel,formatter:author?'{value}%':'{value}'}};if(author)o.xAxis.max=100;o.yAxis={type:'category',data:rows.map(r=>r.name),axisLine:{show:false},axisTick:{show:false},axisLabel:{fontSize:11,color:colors.ink,width:o.grid.left-15,overflow:'truncate'}};o.tooltip.formatter=p=>{const r=rows[p[0].dataIndex];return `<b>${e(r.name)}</b><br>${r.games} турниров${author?` · ${r.knownAnswers} известных вопросов<br>Взято: ${r.takes} · ${pct(r.takeRate)}<br>Среднее поля: ${pct(r.fieldTakeRate)}`:`<br>Средний перфоманс: <b>${num(r.avgPerformance)}</b><br>Медиана: ${num(r.medianPerformance)}<br>Игр с оценкой: ${num(r.performanceGames)}`}<br><small>${author?'Групповые титры диапазонов вопросов':'Ассоциация по полному пакету; редакторы пересекаются'}</small>`;};
    o.series=[{name:author?'Команда':'Средний перфоманс',type:'bar',data:rows.map(r=>author?r.takeRate*100:r.avgPerformance),barMaxWidth:author?9:13,itemStyle:{color:colors.red,borderRadius:[0,3,3,0]}}];if(author){o.legend={data:['Команда','Поле'],bottom:0,itemWidth:8,itemHeight:8,textStyle:{fontSize:11,color:colors.ink}};o.series.push({name:'Поле',type:'bar',data:rows.map(r=>finite(r.fieldTakeRate)?r.fieldTakeRate*100:null),barMaxWidth:9,itemStyle:{color:'#c1ccb1',borderRadius:[0,3,3,0]}});}chart(id,o);
  }
  function renderMethod(){
    const c=D.coverage||{},s=A.summarize(all);
    const topicCutoff=window.SamuraiTopicView?.thresholdLabel?.(window.SAMURAI_TOPICS?.threshold);
    const refresh = D.source?.refresh;
    const checks = refresh?.mode === 'scheduled'
      ? 'В этом запуске проверено записей турниров: ' + num(refresh.checkedTournaments) + '. Из архива использовано: ' + num(refresh.reusedTournaments) + (refresh.archiveOldestCheckedAt ? '. Самая ранняя проверка: ' + date(refresh.archiveOldestCheckedAt) : '') + '.'
      : 'Полное обновление проверяет весь набор данных.';
    const authorQs=A.questionDetails(all).filter(q=>(q.result===0||q.result===1)&&q.authorGroups?.length).length;
    const publishedRules='https://docs.google.com/document/d/e/2PACX-1vRc4IKAKqmKY8f_KSyvyyRFIjjV6lq8GUQjkplTBkQfAIjPAnOUcJje4k6wvKBXEQ8H8sEJ9tb68GQU/pub';
    $('#methodContent').innerHTML=`
    <div class="coverage-grid">
      ${[['Записей в API',D.tournaments.length],['Сыграно турниров',all.length],['С баллом B',s.performanceGames],['Составов',c.withRosters??all.filter(t=>t.players?.length).length],['Известных ответов',s.knownAnswers],['Вопросов с титрами рейтинга',authorQs]].map(([k,v])=>`<div class="coverage-item"><b>${num(v)}</b>${k}</div>`).join('')}
    </div>
    <h4>Даты проверки источников</h4>
    <p>Снимок собран ${date(D.builtAt || D.fetchedAt)}. ${e(checks)} Проверки архива при запусках по расписанию распределены между обновлениями.</p>
    <h4>Перфоманс — турнирный балл B</h4>
    <p>По выбранному командой определению перфомансом здесь называем <b>турнирный балл B</b> — колонку «Рейтинг» в результатах турнира, поле rating.b публичного API. Это результат отдельного выступления.</p>
    <p>Входные рейтинги состава и команды (RT, RB, RG, R), прогноз BP и изменение рейтинга D — другие величины и не подставляются вместо B.</p>
    <p>По <a href="${publishedRules}" target="_blank" rel="noopener">Положению о рейтинговании, приложение А</a>, B зависит от занятого места, дележа мест и рейтингов команд в игровом поле. trueDL и оценка каждого вопроса напрямую в формулу B не входят.</p>
    <p>Нормирование и сила поля со временем меняются, поэтому межсезонные сравнения остаются описательными.</p>
    <p>Средний B — обычное среднее по турнирам с известным B; длинный пакет не получает больший вес. Медиана показывает середину этой же выборки. Нулевой B — известный результат.</p>
    <p>Рассчитанный B при inRating=false тоже учитывается: флаг означает отсутствие зачисления бонуса, а не отсутствие результата. Пропуски исключены из среднего, медианы и интервалов; их число видно рядом с метриками. На текущем снимке B известен для ${num(s.performanceGames)} из ${num(s.games)} выступлений.</p>
    <h4>Соперники и ход турнира</h4>
    <p>Личные встречи считаем по числу взятых вопросов в общих турнирах. Для сравнения по темам нужны известные ответы обеих команд и метки вопроса. В повторе показываем все места при равенстве очков, без дополнительных показателей. Пропуски восстанавливаем, только если итоговый счёт допускает единственный вариант. В сценариях с дополнительными взятиями результаты соперников фиксированы, B не пересчитывается.</p>
    <h4>Шесть самураев</h4>
    <p>Каждый играет одну и ту же подборку отдельно и проверяет свои ответы. Потенциал — число вопросов, где хотя бы один участник дал верную версию. Прирост пары считаем относительно лучшего из двух личных результатов. Уверенность сравниваем с долей зачётов лишь у ответов с отметкой. Выводы относятся к этой подборке и загруженным участникам.</p>
    <h4>Размер состава и 95% доверительные интервалы</h4>
    <p>Группируем игры по числу разных участников в опубликованном составе за весь турнир. По <a href="https://rating.chgk.gg/rules/" target="_blank" rel="noopener">правилам ЧГК</a> за столом одновременно играют не более шести человек, но состав за турнир может включать замены.</p>
    <p>Поэтому семь участников — отдельная группа, а не игра всемером. Пустой или неполный состав исключается из групп; отсутствие состава не означает игру в одиночку.</p>
    <p>Для группы из n турниров с известным B считаем среднее, медиану и выборочное стандартное отклонение s. При n ≥ 2 приближённый 95% ДИ среднего: <b>среднее ± t(0,975; n − 1) × s / √n</b>.</p>
    <p>При одной игре межтурнирную дисперсию оценить нельзя, поэтому ДИ не показывается. Если игр нет, оценка отсутствует. Единица наблюдения — турнир, а не отдельный вопрос.</p>
    <p>Это интервал среднего при предположении независимых наблюдений и приемлемости t-приближения, а не диапазон результата следующей игры. Повторяющиеся составы, малые выборки и зависимость игр во времени ограничивают точность.</p>
    <p>Разные размеры состава встречаются в разные годы; рост команды и выбор партнёров смешиваются с размером. График описывает связь и не оценивает причинный эффект дополнительного игрока. Используйте фильтры года, формата и участника для сопоставимых срезов.</p>
    <h4>Тематические теги</h4>
    <p>Сначала правила выбирают теги каждого вопроса. По этим назначениям считаем, как часто встречаются темы во всей тренировочной базе. Затем в тренировочной и сыгранной разметке сохраняем только уже назначенные теги тем, прошедших порог${topicCutoff ? ` (${e(topicCutoff)})` : ''}.</p>
    <p>Правила без ИИ придают больший вес предмету вопроса, самому ответу и его объяснению, чем подтверждающему контексту. Обычно остаётся один или два наиболее подходящих тега, изредка больше. Из общей темы и её подтемы выбирается один тег. Вводные фразы, источники и случайные упоминания сами по себе не дают тега. Если уверенных признаков мало или тема не прошла порог, вопрос остаётся без тега. В разборе темы видны использованные фрагменты и ссылки на оригиналы.</p>
    <p>Проценты команды и поля сравниваются на одинаковом наборе известных неснятых вопросов; тематический перфоманс B не рассчитывается. Темы пересекаются, поэтому их доли могут суммироваться более чем в 100%. В тренировках тема отдельного вопроса раскрывается после ответа; личная статистика считает только оценённые ответы. Отдельные теги в старых тренировках восстанавливаются по текущей базе, если в записи не было снимка меток.</p>
    <h4>Где остаётся процент взятия</h4>
    <p>Для отдельных вопросов, номеров и туров считаем сумму известных ответов «1», делённую на число известных действительных ответов «0» и «1». Снятые вопросы и неизвестные символы исключаются.</p>
    <p>Повопросное поле — доля ответивших среди остальных команд с известным ответом; наша команда исключена. Редкое взятие — доля поля ≤20%, популярная потеря — доля ≥60%. Это диагностика вопросов, а не общий показатель силы выступления.</p>
    <p>В регрессии по trueDL и прогнозе взятий сохраняется доля взятия: там моделируется именно число ответов при заданной сложности пакета. Фактический trueDL и прогноз организатора калибруются отдельно. Сложность относится к пакету; индивидуальные оценки вопросов GotQuestions не получены.</p>
    <h4>Игроки, пары, редакторы и авторские группы</h4>
    <p>У игроков, пар и редакторов сравниваем средний B всей команды на полных турнирах с их участием. Это не личные ответы и не оценка причинного вклада человека. Строки пересекаются, их итоги нельзя складывать.</p>
    <p>Малые выборки отмечены; график редакторов использует минимум три турнира. Для авторских диапазонов турнирный B неприменим: он относится к целой игре. Здесь остаётся взятие вопросов из явно указанных диапазонов и доля поля на тех же вопросах.</p>
    <p>В титрах рейтинга авторы перечислены группой; точное авторство по таким титрам неизвестно; распознавание титров может ошибаться. Внутри одной группы вопрос считается один раз, разные группы могут пересекаться. Титры покрывают ${num(authorQs)} из ${num(s.knownAnswers)} известных ответов.</p>
    <h4>Игроки и личная статистика</h4>
    <p>На вкладке «Игроки» можно выбрать год и скрыть участников с менее чем десятью играми. Порог считается в текущем срезе: год, формат и выбранный состав. Ограничение применяется к таблице, графикам и списку пар; число самих турниров не меняется.</p>
    <p>Вкладка «Моя статистика» охватывает только игры выбранного человека за «Самурайскую самоизоляцию». Список имён включает всю опубликованную историю и не сужается выбранным годом. Выбор игрока в общей статистике здесь не применяется; год и формат действуют на личные отыгрыши и их экспорт.</p>
    <p>Динамика B и командные взятия на личной странице относятся ко всей команде при участии игрока. Для изменения формы сравниваем последние пять игр с B с предыдущими пятью, без пересечения. До десяти таких игр изменение не оценивается.</p>
    <p>Тиммейтов сравниваем по среднему B в общих турнирах. По умолчанию нужны три совместные игры с B; можно показать всех от одной игры. Рядом видны число игр и 95% ДИ среднего. Это описательное сравнение, не оценка индивидуального вклада: периоды, партнёры и турниры меняются.</p>
    <h4>Типы вопросов GotQuestions</h4>
    <p>Идентичность пакета устанавливается официальной ссылкой gotQuestionsTags или прямой ссылкой на турнир в GotQuestions. Позиции вопросов сопоставляются с порядком и турами пакета; неоднозначные случаи исключаются. Для раздаток используются поля раздатки и медиа, для дуплетов, блицев и форм ответа — явные инструкции источника. Неоднозначные и нераспознанные формы показаны отдельно; автоматическая классификация не гарантирует полного распознавания всех формулировок.</p>
    <p>Команда и соперники сравниваются на одном наборе сопоставленных вопросов с известным ответом команды и хотя бы одного соперника. У каждого вопроса одинаковый вес: среднее долей взятия поля, а не объединённая доля всех ответов команд из турниров разного размера. Несколько форм ответа могут встречаться в одном вопросе, поэтому такие строки пересекаются. Охват и пропуски видны в разделе «Вопросы».</p>
    <h4>Фокус команды</h4>
    <p>Карта изменений сравнивает два непересекающихся отрезка по 5–10 турниров в выбранной истории. Рядом показаны средние B на этих отрезках. Повопросные сравнения используют только известные неснятые ответы и минимум 30 ответов соперников; взятие поля усредняется на тех же вопросах с одинаковым весом каждого вопроса.</p>
    <p>Для изменения в диапазоне нужно минимум 15 вопросов на каждом отрезке. Даты — начало турнирных окон. Изменение состава, опыта, пакетов и поля ограничивает интерпретацию сравнения.</p>
    <p>Доступные потери — невзятые вопросы с долей поля не менее 60% при 30+ известных ответах соперников. Срезы по авторам и приёмам строятся только на точно сопоставленных записях GotQuestions. Крупная группа — от 10 вопросов на 3 турнирах; меньшие можно открыть отдельно. Количество потерь помогает выбирать материал для разбора.</p>
    <p>Кнопка тренировки подбирает вопросы подтверждённых авторов из годового банка и исключает известные сыгранные вопросы и пакеты. В несопоставленных играх возможны повторы. Подборка по авторам может содержать другие форматы и приёмы. Незавершённая тренировка сохраняется при попытке открыть новую подборку.</p>
    <h4>Фильтры вопросов и сортировка</h4>
    <p>«Редкие взятия» и «Обидные потери» имеют независимые ограничения: без ограничения, от 10 или от 30 команд. Считаем команды с известным ответом на конкретный вопрос, включая нас. Долю взятия поля по-прежнему считаем без нашей команды. Ограничение действует на списки, а не на графики или общие карточки вкладки.</p>
    <p>Любую таблицу можно отсортировать нажатием заголовка: по возрастанию, по убыванию, затем вернуть исходный порядок. Пропуски остаются внизу. В ячейках с доверительным интервалом сортируем по нижней границе; в ячейках «взято / вопросов» — по числу взятых, кроме авторской колонки «Вопросы», где сортируем по общему числу известных вопросов.</p>
    <h4>Тренировки</h4>
    <p>Тренировка — отдельная подборка опубликованных вопросов по автору и сложности пакета trueDL. Сложность пакета не является оценкой отдельного вопроса. Общие фильтры истории команды не ограничивают тренировку. База содержит все опубликованные записи публичного годового каталога GotQuestions. Авторы сортируются по фамилии. Для иллюстраций и аудио нужен интернет; текст хранится в HTML. Полнота, границы периода и источники описаны в README-data.md.</p>
    <p>Сначала текст вопроса и раздатки доступны для чтения без отсчёта. Таймер запускается только кнопкой «Начать отсчёт» перед каждым вопросом. После запуска даётся 60 секунд: один звуковой сигнал на 50-й секунде, два на 60-й, затем 10 секунд для сдачи. По истечении 70 секунд автоматически фиксируется введённый черновик. Следующий вопрос открывается кнопкой и также ждёт запуска отсчёта. Запущенный таймер продолжает идти при смене вкладки; чтение до запуска и паузы исключаются. Ответы раскрываются после завершения по кнопке «Посмотреть результаты».</p>
    <p>Автоматический зачёт требует точного совпадения с опубликованным вариантом после нормализации регистра, пробелов и «ё/е». Смысловые варианты проверяет сам игрок по ответу, зачёту и комментарию. Взятие считается только по оценённым вопросам; неоценённые версии показаны отдельно. Результаты тренировок не являются официальным перфомансом B.</p>
    <p>Сессия и последние 12 тренировок сохраняются в этом браузере. График истории показывает сложность и результат каждого подхода. Сравнение с прошлым появляется только для подходов с тем же фильтром автора, близким средним trueDL и достаточным числом оценённых вопросов. При недоступном сохранении результаты можно скачать.</p>
    <h4>Тренировка по заявке</h4>
    <p>Выберите турнир из заявок команды. Для опубликованного пакета берётся объединение авторов его вопросов. Если пакет пока не опубликован, доступны редакторы из официальной карточки: интерфейс явно подписывает эту замену и показывает совпадение с годовой базой. Подборка содержит прошлые авторские вопросы выбранных людей; выбранный турнир и связанные с ним пакеты исключаются.</p>
    <h4>Полное обновление</h4>
    <p>Общая кнопка обновляет историю и B, составы и маски, trueDL, пересечения, титры, календарь и заявки, связи GotQuestions, годовую базу вопросов, типы сыгранных вопросов, авторов заявок и практические разборы команды. После проверки согласованности сохраняется новый снимок и пересобирается этот HTML. При ошибке остаётся предыдущий полный снимок. Локальная история ваших тренировок хранится в браузере.</p>
    <h4>Источники, даты и охват</h4>
    <p>Команда №100321 «Самурайская самоизоляция», Санкт-Петербург; прежнее название — «Вафля в тесте». История — <a href="https://rating.chgk.info/team/100321" target="_blank" rel="noopener">карточка команды</a> и <a href="https://api.rating.chgk.info/index.html?ui=re_doc" target="_blank" rel="noopener">публичный API</a>.</p>
    <p>Документы: <a href="https://rating.chgk.info/documents" target="_blank" rel="noopener">официальный раздел</a>. Полезные ресурсы: <a href="https://github.com/gltronred/awesome-chgk" target="_blank" rel="noopener">awesome-chgk</a>. Снимок загружен ${date(D.fetchedAt)}, дата отсечения — ${e(D.cutoff)}.</p>
    <p>Берём опубликованные результаты с началом окна не позднее даты отсечения. Дата турнира — начало общего окна, а не обязательно точный день игры команды. Студенческий зачёт отдельно не выделен.</p>
    <p>Официальный счёт и взятия в маске проверяются отдельно, снятые вопросы исключаются из повопросных долей. Ошибок загрузки: ${num(c.errors?.length||0)}.</p>
    <h4>Исключённые записи</h4>
    ${c.excluded?.length?`<ul>${c.excluded.map(t=>`<li>№${t.id} «${e(t.name)}» — ${t.reason==='future'?'будущий турнир':'нет опубликованного результата'}.</li>`).join('')}</ul>`:'<p>Нет исключённых записей.</p>'}
    <h4>Рекомендации и обновление</h4>
    <p>Вкладка «Что сыграть» использует текущий каталог, сроки проведения и заявок. Уже сыгранные и заявленные турниры, официальные пересечения вопросов и известные общие пакеты исключаются из рекомендаций.</p>
    <p>Прогноз по последним 24 подходящим играм — эмпирический ориентир; площадку и допуск нужно подтвердить у организатора.</p>
    <p>Откройте start-dashboard.command и оставьте окно запуска открытым. Каталог проверяется при открытии и каждые 15 минут; игровые окна пересчитываются по часам. Кнопка «Обновить каталог» загружает только каталог.</p>
    <p>Общая кнопка «Обновить данные» обновляет историю, B, сложность, пересечения вопросов, титры и каталог, пересобирает автономный HTML и перезагружает страницу. В обычном HTML работает сохранённый снимок; браузер не запускает системные скрипты.</p>
    <p>Экспорт сохраняет турниры выбранного среза с отдельной колонкой «Перфоманс B».</p>`;
  }
  function openTournament(id, questionNumber) {
    const t = all.find(row => String(row.id) === String(id));
    if (!t) return;
    const s = A.tournamentStats(t), qs = new Map(A.questionDetails([t]).map(q => [q.number, q]));
    let offset = 0;
    const rounds = (t.questionQty || [t.totalQuestions]).map((length, i) => {
      const cells = Array.from({length}, (_, j) => {
        const number = offset + j + 1, q = qs.get(number), result = q?.result;
        const answer = result === 1 ? 'взяли' : result === 0 ? 'не взяли' : 'снят / нет данных';
        const label = `Вопрос ${number}: ${answer}; поле ${pct(q?.fieldRate)} (${num(q?.fieldCount)} ответов)`;
        return `<button type="button" class="question-cell ${result === 1 ? 'take' : result === 0 ? 'miss' : 'unknown'}" data-topic-position="${number}" aria-pressed="false" title="${e(label)}" aria-label="${e(label)}">${number}</button>`;
      }).join('');
      offset += length;
      return `<div class="question-round"><span class="round-label">ТУР ${i+1}</span>${cells}</div>`;
    }).join('');
    $('#dialogContent').innerHTML=`<h3 id="dialogTitle" class="dialog-title">${e(t.name)}</h3><div class="dialog-meta"><span>${date(t.date)} — ${date(t.dateEnd)}</span><span>${e(t.typeName)}</span><span>#${t.id}</span>${t.fieldSize<20?'<span class="red">Малое поле: осторожно со сравнением</span>':''}</div><div class="dialog-kpis">${[['Взято',`${num(t.score)} / ${num(s.totalQuestions)}`],['Место',`${num(t.position,1)} / ${num(t.fieldSize)}`],['Перфоманс B',num(perf(t))],['trueDL',num(difficultyOf(t).trueDL,2)]].map(([l,v])=>`<div><span>${l}</span><b>${v}</b></div>`).join('')}</div><button type="button" class="text-button" data-open-race="${e(t.id)}">Ход турнира и цена вопроса ↗</button><div class="dialog-section"><h4>Каждый вопрос</h4><div class="dialog-tip">Зелёный — взяли, красный — пропустили, серый — снят или нет данных.</div>${rounds}<div id="dialogQuestion" role="status">Нажмите на номер вопроса, чтобы увидеть темы и результат поля.</div></div><div class="dialog-section"><h4>Заявленный состав</h4><div class="roster-chips">${(t.players||[]).map(p=>`<button class="roster-chip" data-player="${p.id}">${e(p.name)} ↗</button>`).join('')||'Нет данных'}</div></div><div class="dialog-section"><h4>Редакторы пакета</h4><div class="roster-chips">${(t.editors||[]).map(p=>`<span class="roster-chip">${e(p.name)}</span>`).join('')||'Нет данных'}</div></div><div class="dialog-section"><h4>Распределение результатов поля</h4><div class="dialog-chart" id="distributionChart" role="img" aria-label="Число команд по результату"></div></div><a class="dialog-source" href="${e(t.url||`https://rating.chgk.info/tournament/${t.id}`)}" target="_blank" rel="noopener">Карточка турнира и полный протокол ↗</a>`;
    const cells = [...document.querySelectorAll('#dialogContent [data-topic-position]')];
    const details = $('#dialogQuestion');
    let current;
    function selectQuestion(cell) {
      current?.setAttribute('aria-pressed', 'false');
      current = cell;
      cell.setAttribute('aria-pressed', 'true');
      details.textContent = cell.getAttribute('aria-label');
    }
    for (const cell of cells) {
      cell.onclick = cell.onfocus = () => selectQuestion(cell);
    }
    const addTopics = () => {
      if (!details.isConnected) return;
      const topics = window.SAMURAI_TOPICS;
      const describe = window.SamuraiTopicView?.playedTopicDescription;
      if (!topics || !describe) return;
      const labels = new Map((topics.taxonomy || []).map(tag => [tag.id, tag.label]));
      for (const cell of cells) {
        const row = topics.played?.[`${t.id}:${cell.dataset.topicPosition}`];
        const label = cell.getAttribute('aria-label') + ' · Темы: ' + describe(row, labels, topics.threshold);
        cell.setAttribute('title', label);
        cell.setAttribute('aria-label', label);
        if (cell === current) details.textContent = label;
      }
    };
    const loading = loadView('tournament-detail');
    if (loading) loading.then(addTopics).catch(() => {});
    else addTopics();
    const dialog = $('#tournamentDialog');
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    const target = cells.find(cell => cell.dataset.topicPosition === String(questionNumber));
    if (target) {
      target.focus({preventScroll:true});
      details.scrollIntoView({block:'nearest'});
    }
    dialogChart?.dispose();
    dialogChart = null;
    const dist = t.scoreDistribution || [];
    if(dist.length){dialogChart=echarts.init($('#distributionChart'),null,{renderer:'svg'});let o=base();o.grid={left:40,right:15,top:15,bottom:32};o.xAxis.data=dist.map(r=>r.score);o.xAxis.name='Взято';o.yAxis.minInterval=1;o.tooltip.formatter=p=>`${p[0].axisValue} взятых: ${p[0].value} команд${Number(p[0].axisValue)===t.score?' · результат самураев':''}`;o.series=[{type:'bar',data:dist.map(r=>({value:r.count,itemStyle:{color:r.score===t.score?colors.red:'#c6d0b9'}})),barMaxWidth:18,itemStyle:{borderRadius:[2,2,0,0]}}];dialogChart.setOption(o);}else $('#distributionChart').innerHTML=tableEmpty('Распределение недоступно.');
  }
  function exportCsv(){const headers=['ID','Турнир','Дата старта','Дата окончания','Формат','Взято','Действительных вопросов','Взятие %','Перфоманс B','Место','Команд в поле','Команд позади %','Среднее поля','Разница к полю','Состав'];const rows=selected.map(t=>{const s=A.tournamentStats(t);return [t.id,t.name,t.date,t.dateEnd,t.typeName,t.score,s.totalQuestions,finite(s.takeRate)?(s.takeRate*100).toFixed(3):'',perf(t)??'',t.position,t.fieldSize,finite(percentile(t))?percentile(t).toFixed(3):'',finite(s.fieldExpected)?s.fieldExpected.toFixed(3):'',finite(s.excess)?s.excess.toFixed(3):'',(t.players||[]).map(p=>p.name).join(', ')];});const csv='\uFEFF'+[headers,...rows].map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\r\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`samurai-tournaments-${state.year}-${new Date().toISOString().slice(0,10)}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const sectionMenu = $('#sectionMenu');
  const compactMenu = matchMedia('(max-width: 960px)');
  const syncSectionMenu = () => { sectionMenu.open = !compactMenu.matches; };
  compactMenu.addEventListener('change', syncSectionMenu);
  syncSectionMenu();
  const toggleFilters = $('#toggleFilters');
  toggleFilters.onclick = () => {
    toggleFilters.setAttribute('aria-expanded', String(toggleFilters.getAttribute('aria-expanded') !== 'true'));
  };
  document.addEventListener('click',ev=>{
    const retry=ev.target.closest('[data-retry-view]');if(retry){render();return;}
    const race = ev.target.closest('[data-open-race]');
    if (race) { openRace(race.dataset.openRace); return; }
    const jump = ev.target.closest('[data-jump]');
    if (jump) {
      const target = document.getElementById(jump.dataset.jump);
      target.setAttribute('tabindex', '-1');
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'start'});
      return;
    }
    const v=ev.target.closest('[data-view]');
    if(v){
      if (v.tagName === 'A') ev.preventDefault();
      const fromCompactMenu=compactMenu.matches&&sectionMenu.contains(v);
      if(fromCompactMenu)sectionMenu.open=false;
      go(v.dataset.view,v.dataset.scrollTarget);
      if(fromCompactMenu)$('#main').focus({preventScroll:true});
      return;
    }
    const t=ev.target.closest('[data-tournament]');if(t){openTournament(t.dataset.tournament,t.dataset.questionNumber);return;}
    const p=ev.target.closest('[data-player]');if(p){if($('#tournamentDialog').open)$('#tournamentDialog').close();if(state.view!=='players'){state.view='players';fragment='players';location.hash='players';}choosePlayer(p.dataset.player);}
  });
  document.addEventListener('keydown',ev=>{if((ev.key==='Enter'||ev.key===' ')&&ev.target.matches('tr[data-tournament],tr[data-player]')){ev.preventDefault();ev.target.click();}});
  [['filterYear','year'],['filterType','type'],['filterPlayer','player']].forEach(([id,key])=>$('#'+id).addEventListener('change',ev=>{if(key==='year'){chooseYear(ev.target.value);return;}state[key]=ev.target.value;render();}));
  const reset=()=>{state.year=state.type=state.player='all';['filterYear','filterType','filterPlayer'].forEach(id=>$('#'+id).value='all');render();};$('#resetFilters').onclick=()=>{reset();$('#playersYear').value=state.year;};$('#resetEmpty').onclick=$('#resetFilters').onclick;
  function bindMode(key, redraw) {
    const selector = '#' + key + 'Mode';
    $(selector).onclick = ev => {
      const button = ev.target.closest('button');
      if (!button || state[key] === button.dataset.mode) return;
      state[key] = button.dataset.mode;
      $$(selector + ' button').forEach(item => {
        item.classList.toggle('active', item === button);
        item.setAttribute('aria-pressed', String(item === button));
      });
      redraw();
    };
  }
  bindMode('trend', drawTrend);
  bindMode('question', drawQuestionNumbers);
  $('#playersYear').onchange=ev=>chooseYear(ev.target.value);
  $('#playersMin10').onclick=()=>{state.playersMinGames=!state.playersMinGames;render();};
  $('#rosterShowGames').onclick=()=>{state.rosterPoints=!state.rosterPoints;renderRoster();};
  for(const kind of ['rare','miss'])$('#'+kind+'MinTeams').onchange=ev=>{const value=Number(ev.target.value);state[kind+'MinTeams']=[0,10,30].includes(value)?value:0;renderQuestionLists(undefined,kind);};
  $('#tournamentSearch').oninput=ev=>{state.search=ev.target.value;drawTournamentTable();};$('#exportCsv').onclick=()=>{if(state.view==='play'&&window.SamuraiPlanner)window.SamuraiPlanner.exportCsv();else exportCsv();};$('#closeDialog').onclick=()=>$('#tournamentDialog').close();$('#tournamentDialog').addEventListener('click',ev=>{if(ev.target===$('#tournamentDialog')){const r=ev.target.getBoundingClientRect();if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)ev.target.close();}});
  window.addEventListener('hashchange', () => {
    const next = location.hash.slice(1);
    const view = routeOf(next);
    if (!Object.hasOwn(names, view) || (fragment === next && view === state.view)) return;
    if ($('#tournamentDialog').open) $('#tournamentDialog').close();
    fragment = next;
    alignRaceFilters(fragment);
    scrollTarget = null;
    state.view = view;
    render();
  });
  $('#tournamentDialog').addEventListener('close', () => {
    if ($('#tournamentDialog').open) return;
    dialogChart?.dispose();
    dialogChart = null;
    $('#dialogContent').replaceChildren();
  });
  let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{charts.resize();if(dialogChart)dialogChart.resize();},120);});
  populate();
  if (Object.hasOwn(names, routeOf(fragment))) state.view = routeOf(fragment);
  window.SAMURAI_APP={state,get selected(){return selected;},get summary(){return summary;},go,openTournament};
  render();
})();
