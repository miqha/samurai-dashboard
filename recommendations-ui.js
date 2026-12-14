/* Live tournament planning, with an explicit offline snapshot fallback. */
(() => {
  'use strict';
  const R=window.SamuraiRecommendations,D=window.SAMURAI_DATA,H=window.SAMURAI_DIFFICULTY;
  if(!R||!D||!H)return;
  const $=s=>document.querySelector(s), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const finite=v=>typeof v==='number'&&Number.isFinite(v);
  const setText=(id,text)=>{const node=$('#'+id);if(node.textContent!==text)node.textContent=text;};
  const numberFormats = new Map();
  function n(value, digits = 0) {
    if (!finite(value)) return '—';
    if (!numberFormats.has(digits)) numberFormats.set(digits, new Intl.NumberFormat('ru-RU', {maximumFractionDigits: digits}));
    return numberFormats.get(digits).format(value);
  }
  const pct=v=>finite(v)?n(v*100,0)+'%':'—';
  const dateOptions = {day:'2-digit', month:'2-digit', year:'numeric', timeZone:'Europe/Moscow'};
  const dateOnly = new Intl.DateTimeFormat('ru-RU',dateOptions);
  const dateAndTime = new Intl.DateTimeFormat('ru-RU',{...dateOptions, hour:'2-digit', minute:'2-digit'});
  const dt = (value, time = true) => value && finite(+new Date(value))
    ? (time ? dateAndTime : dateOnly).format(new Date(value)) : 'не указан';
  const dateLabel=date=>date.split('-').reverse().join('.');
  function parseDate(value){
    const parts=/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
    const date=parts?`${parts[3]}-${parts[2].padStart(2,'0')}-${parts[1].padStart(2,'0')}`:value;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return '';
    const timestamp=Date.parse(date);
    return finite(timestamp)&&new Date(timestamp).toISOString().slice(0,10)===date?date:'';
  }
  const hourMinute=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
  const safeUrl=v=>{try{const u=new URL(v);return ['http:','https:'].includes(u.protocol)?u.href:null;}catch{return null;}};
  const link=(url,label,cls='secondary-link')=>safeUrl(url)?`<a class="${cls}" href="${esc(safeUrl(url))}" target="_blank" rel="noopener">${esc(label)}</a>`:'';
  let nextBoundary = 0;
  const activeView=()=>window.SAMURAI_APP?.state.view;
  const hosted=window.SAMURAI_SITE?.mode==='static';
  const CHECK_INTERVAL = 15 * 60 * 1000;
  let catalogVersion = window.SAMURAI_SITE?.catalogVersion;
  let lastCatalogCheck = null;
  const state={mode:'recommended',playDate:'',playTime:'',dateInputInvalid:false,timeInputInvalid:false,target:'balanced',format:'all',length:'all',sort:'fit',search:'',limit:12};
  const targets={balanced:[.30,.65],comfort:[.45,.75],challenge:[.20,.50]};
  let catalog=window.SAMURAI_CATALOG||{tournaments:[],complete:false},busy=false,live=false,error='',lastStatus='offline',publishedCheckedAt=null,lastRank=null,boundaryTimer=null,pollTimer=null;
  const charts = new Map();
  let model;
  const getModel = () => model ||= R.buildModel(D.tournaments, H);

  // The standalone HTML already has a catalog. On Pages the same snapshot
  // arrives on first use and must never overwrite a newer local/API copy.
  let loadedSnapshot;
  function acceptSnapshot() {
    const snapshot = window.SAMURAI_CATALOG;
    if (!snapshot || snapshot === loadedSnapshot) return;
    loadedSnapshot = snapshot;
    if (!catalog.complete || Date.parse(snapshot.fetchedAt) > Date.parse(catalog.fetchedAt)) catalog = snapshot;
    if (hosted) return;
    try {
      const saved = JSON.parse(localStorage.getItem('samurai-catalog-v2') || 'null');
      if (saved?.complete && Array.isArray(saved.tournaments) && Date.parse(saved.fetchedAt) > Date.parse(catalog.fetchedAt)) {
        catalog = saved;
        delete catalog._live;
        if (saved._registrationTraining) window.SamuraiTrainingView?.setRegistrationData(saved._registrationTraining);
      }
    } catch { /* Storage is optional for local files. */ }
  }
  const typeId=t=>String(typeof t.type==='object'?t.type?.id:t.type);
  const typeName=t=>typeof t.type==='object'?t.type.name:t.typeName||'Формат не указан';
  function hide() {
    charts.forEach(c => c.dispose());
    charts.clear();
    clearTimeout(boundaryTimer);
    lastRank = null;
  }
  function duration(ms){if(!finite(ms))return 'срок не указан';if(ms<=0)return 'окно закрыто';const mins=Math.ceil(ms/60000),days=Math.floor(mins/1440),hours=Math.floor((mins%1440)/60);return days?`${days} дн. ${hours} ч.`:hours?`${hours} ч. ${mins%60} мин.`:`${mins} мин.`;}
  function rank(now=Date.now()){const [targetMin,targetMax]=targets[state.target];const input={...catalog,intersections:window.SAMURAI_INTERSECTIONS};return R.rank(input,D.tournaments,H,{now,playDate:state.playDate,playTime:state.playTime,targetMin,targetMax,model:getModel(),intersections:window.SAMURAI_INTERSECTIONS});}
  function selectionIssue(result){
    if(state.dateInputInvalid)return {field:'date',message:'Введите существующую дату в формате ДД.ММ.ГГГГ.'};
    if(state.playDate&&!result.playDay)return {field:'date',message:'Эта дата уже прошла по Москве. Выберите сегодня или более позднюю дату.'};
    if(state.timeInputInvalid||(result.playDay&&result.playTimeInvalid))return {field:'time',message:'Введите время по Москве в формате ЧЧ:ММ или оставьте поле пустым.'};
    if(state.playTime&&!result.playDay)return {field:'date',message:'Укажите дату игры для выбранного времени.'};
    if(result.playTimePast)return {field:'time',message:'Это время уже прошло по Москве. Выберите более позднее время или очистите поле времени.'};
    return null;
  }
  function candidatePool(result){
    if(result.playDay)return result.onDate;
    if(state.mode==='recommended')return result.suggested.filter(t=>!t.availability.downloadClosed&&!t.knownIntersection&&!t.possibleDuplicate);
    return state.mode==='open'?result.active:state.mode==='upcoming'?result.upcoming:result.planned;
  }
  function filterPool(candidates){
    const query=state.search.toLocaleLowerCase('ru');
    return candidates.filter(t=>(state.format==='all'||typeId(t)===state.format)&&(state.length==='all'||(finite(t.totalQuestions)&&t.totalQuestions<=Number(state.length)))&&String(t.name||'').toLocaleLowerCase('ru').includes(query))
      .sort((a,b)=>state.sort==='end'?Date.parse(a.dateEnd)-Date.parse(b.dateEnd):state.sort==='start'?Date.parse(a.dateStart)-Date.parse(b.dateStart):(b.score-a.score)||(Date.parse(a.dateEnd)-Date.parse(b.dateEnd)));
  }
  function freshness(){
    const age=catalog.fetchedAt?(Date.now()-Date.parse(catalog.fetchedAt))/3600000:Infinity;
    const label=busy||lastStatus==='refreshing'?(hosted?'Проверяю публикацию':'Обновляю'):hosted?'Опубликованный каталог':live&&lastStatus==='fresh'?'Каталог проверен':live?'Сохранённый каталог':'Автономный снимок';
    const cls=!hosted&&live&&lastStatus==='fresh'&&!busy?'live':error||age>24?'stale':'offline';
    $('#plannerFreshness').innerHTML=`<span class="source-badge ${cls}">${label}</span> <span>${hosted?'Источник обновлён':'Загрузка'}: ${esc(dt(catalog.fetchedAt))} МСК · ${catalog.complete?'полный каталог':'полнота не подтверждена'}${hosted&&publishedCheckedAt?' · Публикация проверена: '+esc(dt(publishedCheckedAt))+' МСК':''}</span>`;
    const connection=$('#plannerConnection');
    if(location.protocol==='file:'){
      connection.hidden=false;connection.innerHTML='Сроки пересчитываются, но новые турниры здесь не загружаются. Для обновления запустите <b>start-dashboard.command</b> на Mac или <b>start-dashboard.cmd</b> на Windows.';
    }else if(error){connection.hidden=false;connection.textContent=(hosted?'Не удалось проверить опубликованный каталог: ':'Не удалось проверить источник: ')+error+'. Показан сохранённый каталог от '+dt(catalog.fetchedAt)+'. Сроки пересчитаны, но новые турниры и изменения регламента могли не попасть в список.';
    }else if(hosted){connection.hidden=false;connection.textContent='Кнопка проверяет версию опубликованного каталога. Дата обновления источника указана выше. Окна отыгрыша пересчитываются по часам устройства.';
    }else{connection.hidden=true;}
    const button=$('#plannerRefresh');button.hidden=location.protocol==='file:';button.disabled=busy;button.textContent=busy?(hosted?'↻ Проверяю…':'↻ Обновляю…'):(hosted?'↻ Проверить каталог':'↻ Обновить каталог');
  }
  function price(t){const entries=(t.paymentCategories||[]).filter(p=>finite(p.amount)&&!p.surcharge);if(!entries.length)return 'Взнос не указан';const p=entries.find(p=>/по умолчанию/i.test(p.reason||''))||entries[0];return `${n(p.amount)} ${p.currency||''}${entries.length>1?' · есть тарифы':''}`;}
  function editorContext(t){const ids=new Set((t.editors||[]).map(p=>String(p.id))),games=D.tournaments.filter(g=>g.included!==false&&(g.editors||[]).some(p=>ids.has(String(p.id))));if(!games.length)return 'С этими редакторами в истории нет выступлений.';const sum=window.SamuraiStats.summarize(games);return `С редакторами пакета уже ${games.length} игр: взятие команды ${pct(sum.takeRate)}. Состав редакторов мог различаться.`;}
  function hoursOnDay(availability, day){
    const start=Math.max(day.start,Date.parse(availability.opensAt));
    const end=Math.min(day.end,Date.parse(availability.closesAt));
    return `В этот день · ${hourMinute.format(start)}–${end===day.end?'24:00':hourMinute.format(end)}`;
  }
  function card(t,day,playAt){const a=t.availability,balanced=t.fit==='balanced',label=t.planned?'Есть в заявках':t.knownIntersection?'Пересечения вопросов':t.possibleDuplicate?'Возможен повтор':a.archived?'Архив':a.registrationClosed?'Заявки закрыты':a.downloadClosed?'Скачивание закрыто':{balanced:'По уровню',easy:'Разминка',hard:'Вызов',unrated:'Нет оценки'}[t.fit];
    const method=t.difficulty.kind==='trueDL'?`trueDL ${n(t.difficulty.value,2)} · по результатам` :t.difficulty.kind==='difficultyForecast'?`Прогноз организаторов ${n(t.difficulty.value,1)} / 10`:'Сложность не указана';
    const until=day?hoursOnDay(a,day):a.status==='upcoming'?`Начнётся через ${duration(Date.parse(t.dateStart)-Date.now())}`:`До конца ${duration(Date.parse(t.dateEnd)-Date.now())}`;
    const applyEarly=day&&Date.parse(a.requestsAllowedTo)<=(playAt??day.start);
    const signup=a.registrationClosed?'Приём заявок завершён':a.registrationDeadlineKnown?`${applyEarly?'Подайте заявку заранее · до ':'Заявки до '}${dt(a.requestsAllowedTo)}`:'Срок заявок не указан';
    const estimates=finite(t.predictedTakeRate)?`<div class="prediction"><div><span>Ориентир взятия команды</span><b class="expectedbig">≈ ${pct(t.predictedTakeRate)}</b><small>По истории команды; результат может отличаться</small></div><div class="prediction-range">${finite(t.expectedTaken)?`≈ ${n(t.expectedTaken)} / ${n(t.totalQuestions)}<br>`:''}${t.extrapolated?'вне изученного диапазона':'эмпирическая модель'}</div></div>`:'<div class="prediction"><div><span>Ориентир пока не рассчитан</span><p>Нет сложности пакета или недостаточно данных для этой шкалы.</p></div></div>';
    const editors=(t.editors||[]).slice(0,4).map(p=>p.name).join(', ')+((t.editors||[]).length>4?' и другие':'');
    const payment=(t.paymentCategories||[]).map(p=>`${p.surcharge?'Доплата: ':''}${p.reason||'Тариф'} — ${n(p.amount)} ${p.currency||''}`).join('; ');
    const dup=t.knownIntersection?'В официальном источнике указано пересечение вопросов с пакетом из истории команды. Повторный отыгрыш не рекомендуется.':t.possibleDuplicate?'Название похоже на вариант уже заявленного пакета. Это предположение: проверьте у организатора, совпадают ли вопросы.':'';
    return `<article class="tournament-card"><header><span class="tournament-kind">${esc(typeName(t))} · #${t.id} · ${finite(t.totalQuestions)?n(t.totalQuestions)+' вопросов':'объём не указан'}</span><span class="fit-badge ${balanced?'balanced':t.fit}">${esc(label)}</span></header><h3>${link(t.ratingUrl||`https://rating.chgk.info/tournament/${t.id}`,t.name,'')}</h3><div class="card-dates"><div><span>Окно отыгрыша · Москва</span><time>${esc(dt(t.dateStart))}<br>→ ${esc(dt(t.dateEnd))}</time></div><div><span>${esc(until)}</span><b class="${applyEarly||a.daysRemaining<2?'deadline':''}">${esc(signup)}</b></div></div>${estimates}<span class="difficulty-badge">${esc(method)}</span><p class="card-editor">${editors?`<b>Редакторы:</b> ${esc(editors)}`:'Редакторы пока не указаны'}</p><div class="card-foot">${link(t.ratingUrl||`https://rating.chgk.info/tournament/${t.id}`,'Площадка и регистрация ↗','button')}<small>${esc(price(t))}</small></div><details class="card-details"><summary>Почему в списке и что проверить</summary><p>${esc(t.recommendation||'Открыто окно отыгрыша.')} ${esc(dup)} ${a.archived?'Турнир в архиве.':''} ${a.downloadClosed?'Период скачивания ведущими завершён.':''}</p><p>${esc(editorContext(t))}</p><p>Доступ к пакету для ведущих: ${a.downloadQuestionsFrom?'с '+esc(dt(a.downloadQuestionsFrom)):'дата не указана'}. ${a.registrationDeadlineKnown?'Срок заявок указан источником.':'Приём заявок не подтверждён.'} Уточните площадку, допустимый состав, взнос и условия участия.</p>${payment?`<p>Тарифы источника: ${esc(payment)}. Единица оплаты и льгота подтверждаются организатором.</p>`:''}<p>${link(t.regulationsUrl,'Регламент ↗')} ${link(t.siteUrl,'Сайт организаторов ↗')}${(t.gqUrls||[]).map(u=>' '+link(u,'Got Questions: база вопросов ↗')).join('')}</p>${t.comment?`<p>${esc(String(t.comment).slice(0,1500))}</p>`:''}</details></article>`;
  }
  function updateDateReset(){
    const time=$('#plannerTime');
    $('#plannerDateClear').hidden=!($('#plannerDate').value||time.value||time.validity?.badInput);
  }
  function render(){
    if(!$('#plannerCards'))return;
    acceptSnapshot();
    const now=Date.now();
    lastRank=rank(now);
    const result=lastRank,issue=selectionIssue(result),rec=result.suggested.filter(t=>!t.availability.downloadClosed&&!t.knownIntersection&&!t.possibleDuplicate);
    const picker=$('#plannerDatePicker'),today=R.moscowDate(now);
    if(picker.min!==today)picker.min=today;
    for (const [field,id,hint] of [['date','plannerDate','plannerDateHint'],['time','plannerTime','plannerTimeHint']]) {
      const input=$('#'+id), invalid=issue?.field===field;
      input.setAttribute('aria-invalid',String(invalid));
      input.setAttribute('aria-describedby',invalid?`${hint} plannerScheduleError`:hint);
    }
    setText('plannerScheduleError',issue?.message||'');
    updateDateReset();
    $('#periodLabel').textContent='Москва · '+dt(now);
    freshness();
    const fields=[['Сейчас по уровню',n(rec.length),'Исключены известные повторы'],['Открытых новых окон',n(result.active.length),'Синхроны и асинхроны'],['Скоро начнутся',n(result.upcoming.length),'В пределах загруженных 90 дней'],['Взятие в последних играх',pct(model.recentTakeRate),`Игр в расчёте: ${model.recentGames}`]];
    $('#plannerKpis').innerHTML=fields.map(([label,value,note])=>`<div class="mini-kpi"><span>${label}</span><b>${value}</b><small>${note}</small></div>`).join('');
    drawResults(result, issue);
    const fit = model.models.trueDL;
    $('#plannerModelNote').innerHTML = `<h3>Ориентир по сложности</h3>
      <p>${fit.ready ? `При trueDL <b>${n(fit.level,1)}</b> модель даёт около 50% взятий. Расчёт по ${fit.games} последним играм с trueDL (${n(fit.questions)} известных ответов).` : esc(fit.reason)}</p>
      <p>История команды обновлена ${dt(D.fetchedAt,false)}.</p>
      <button type="button" class="text-button" data-view="questions" data-scroll-target="questionDifficultyChart">График взятия по trueDL</button>`;
    $('#plannerSources').innerHTML = '<p><b>trueDL</b> — фактическая сложность пакета из <a href="https://api.rating.chgk.info/docs.jsonopenapi" target="_blank" rel="noopener">Rating API</a>. Чем выше балл, тем сложнее пакет. Для предварительных оценок организаторов используется отдельная модель.</p>';
    scheduleBoundary();
  }
  // Local filters only change the visible list. Time, target, schedule and
  // source changes still rerun the model and refresh the available windows.
  function filterResults() {
    if (!lastRank || Date.now() >= nextBoundary) return render();
    drawResults(lastRank, selectionIssue(lastRank));
  }
  function drawResults(result, issue) {
    const day = result.playDay;
    const candidates = issue ? [] : candidatePool(result);
    const rows = filterPool(candidates);
    const horizon=catalog.query?.['dateStart[before]'];
    const beyondHorizon=day&&/^\d{4}-\d{2}-\d{2}$/.test(horizon)&&day.date>horizon;
    const dateNote=issue?'':beyondHorizon?`Выбранная дата за пределами горизонта каталога (${dateLabel(horizon)}). Список может быть неполным.`
      :day&&rows.length?'Проверьте расписание выбранной площадки.':'';
    setText('plannerDateNote',dateNote);
    const modes={recommended:'Подходящие пакеты с текущим окном',open:'Все новые открытые окна, включая сложные и без оценки',upcoming:'Пакеты с будущим началом отыгрыша',planned:'Пакеты, уже встречающиеся в регистрациях команды'};
    const heading=day?`Турниры на ${dateLabel(day.date)}${result.playTime?' в '+result.playTime:''}`:modes[state.mode];
    const resultCount=rows.length>state.limit?`${rows.length} · показано ${state.limit}`:String(rows.length);
    setText('plannerResultCount',issue?'':`${heading}: ${resultCount}. Все даты — по Москве.`);
    const filteredOut=candidates.length>0&&rows.length===0;
    $('#plannerClearFilters').hidden=!filteredOut;
    const emptyTitle=filteredOut?'По этим фильтрам турниров не нашлось'
      :result.playTime?'Нет доступных турниров в выбранное время'
      :day?'Нет доступных турниров на выбранную дату':'В этом списке пока нет турниров';
    const emptyHint=filteredOut?'Сбросьте фильтры или измените формат, объём или название.'
      :day?(result.playTime?'Выберите другое время или очистите его, чтобы посмотреть весь день.':'Выберите другую дату.')
      :state.mode==='recommended'?'Измените цель или откройте «Все открытые окна».':'Попробуйте другой список или выберите дату игры.';
    $('#plannerCards').innerHTML=issue?'':rows.length?rows.slice(0,state.limit).map(t=>card(t,day,result.playAt)).join(''):`<div class="planner-empty"><h3>${emptyTitle}</h3><p>${emptyHint}</p></div>`;
    $('#plannerMore').hidden=rows.length<=state.limit;const pager=$('#plannerMore').parentElement;if(pager)pager.hidden=rows.length<=state.limit;
    document.querySelectorAll('#plannerModes button').forEach(b=>{const active=!day&&!issue&&b.dataset.playMode===state.mode;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
  }
  function drawHistory(history,id,coverageId){const el=$('#'+id);if(!el||!window.echarts)return;const analysis=R.analysisByDifficulty(history,H,{model:getModel()}),points=analysis.points;const old=charts.get(id);if(old)old.dispose();$('#'+coverageId).textContent=`С trueDL: ${analysis.measuredGames} · без оценки: ${analysis.unknownGames}`;
    if(!points.length){el.innerHTML='<div class="no-data">В этом срезе нет фактического trueDL.</div>';return;}
    const chart=echarts.init(el,null,{renderer:'svg'});charts.set(id,chart);const fit=model.models.trueDL;const line=fit.ready?Array.from({length:51},(_,i)=>{const dl=fit.range[0]+i*(fit.range[1]-fit.range[0])/50;return[dl,R.classify(dl,model).predictedTakeRate*100];}):[];
    chart.setOption({animation:false,aria:{enabled:true,label:{description:'Сыгранные турниры: доля взятия команды в зависимости от фактической сложности пакета trueDL. Нажмите точку для разбора турнира.'}},textStyle:{fontFamily:'Arial',color:'#708361',fontSize:10},grid:{left:45,right:24,top:20,bottom:45},tooltip:{trigger:'item',confine:true,backgroundColor:'#fffef8',borderColor:'#dce3d0',textStyle:{fontSize:11,color:'#5d724e'},formatter:p=>{if(p.seriesIndex!==0)return 'Модель: '+n(p.data[0],1)+' trueDL → '+n(p.data[1],0)+'%';const q=points[p.data[2]];return `<b>${esc(q.name)}</b><br>${dt(q.date,false)} · trueDL ${n(q.trueDL,2)}<br>Взято: ${q.takes}/${q.questions} (${pct(q.takeRate)})<br>Нажмите для разбора`; }},xAxis:{type:'value',min:0,max:10,name:'Фактический trueDL пакета',nameLocation:'middle',nameGap:28,axisLine:{lineStyle:{color:'#c7d0ba'}},splitLine:{lineStyle:{color:'#edf0e6',type:'dashed'}}},yAxis:{type:'value',min:0,max:100,axisLabel:{formatter:'{value}%'},splitLine:{lineStyle:{color:'#edf0e6',type:'dashed'}}},series:[{name:'Выступления',type:'scatter',data:points.map((q,i)=>[q.trueDL,q.takeRate*100,i,q.questions]),symbolSize:v=>Math.max(8,Math.sqrt(v[3])*1.7),itemStyle:{color:'#cf5840',opacity:.7,borderColor:'#fff',borderWidth:1}},{name:'Ориентир по последним играм',type:'line',data:line,symbol:'none',lineStyle:{color:'#8da275',width:2,type:'dashed'}}]});
    chart.on('click',p=>{if(p.seriesIndex===0)window.SAMURAI_APP?.openTournament(points[p.data[2]].id);});
  }
  function renderHistory(history){drawHistory(history,'questionDifficultyChart','questionDlCoverage');}
  function exportCsv(){
    const result=rank(),rows=selectionIssue(result)?[]:filterPool(candidatePool(result)),header=['ID','Турнир','Формат','Начало','Окончание','Заявки до','Вопросов','Источник сложности','Сложность','Ориентир взятия %','Ориентир взятых','Ссылка','Каталог проверен'];
    const values=rows.map(t=>[t.id,t.name,typeName(t),t.dateStart,t.dateEnd,t.dateRequestsAllowedTo,t.totalQuestions,t.difficulty.label,t.difficulty.value,finite(t.predictedTakeRate)?Math.round(t.predictedTakeRate*1000)/10:null,finite(t.expectedTaken)?Math.round(t.expectedTaken*10)/10:null,t.ratingUrl,catalog.fetchedAt]);
    const cell=v=>{let value=String(v??'');if(typeof v==='string'&&/^[=+@\t\r]|^-(?!\d)/.test(value))value="'"+value;return '"'+value.replace(/"/g,'""')+'"';};
    const suffix=state.playDate?'date-'+state.playDate+(result.playTime?'-'+result.playTime.replace(':',''):''):state.mode+'-'+new Date().toISOString().slice(0,10);
    const csv='\uFEFF'+[header,...values].map(row=>row.map(cell).join(';')).join('\r\n'),blob=new Blob([csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download='samurai-play-'+suffix+'.csv';anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function scheduleBoundary(){
    clearTimeout(boundaryTimer);
    if (activeView() !== 'play') return;
    const now=Date.now();
    const dates=(catalog.tournaments||[]).flatMap(t=>[t.dateStart,t.dateEnd,t.dateRequestsAllowedTo,t.dateDownloadQuestionsTo]).map(Date.parse);
    if(finite(lastRank?.playAt))dates.push(lastRank.playAt+1);
    dates.push(lastRank?.playDay?.end);
    const next=Math.min(...dates.filter(value=>finite(value)&&value>now));
    nextBoundary = Math.min(next, now + 60000);
    if(finite(next))boundaryTimer=setTimeout(()=>{if(activeView()==='play')render();else scheduleBoundary();},Math.min(2147483000,next-now+100));
  }
  function repaint() { if (activeView() === 'play') render(); }
  function needsCatalog() {
    return activeView() === 'play' || (!hosted && activeView() === 'training');
  }
  function checkWhenNeeded() {
    const interval = lastStatus === 'refreshing' ? 2500 : CHECK_INTERVAL;
    if (!document.hidden && needsCatalog() && location.protocol !== 'file:'
        && (lastCatalogCheck === null || Date.now() - lastCatalogCheck >= interval)) {
      return refresh();
    }
  }
  async function refresh(force = false) {
    if (busy || location.protocol === 'file:') return;
    busy = true;
    lastCatalogCheck = Date.now();
    error = '';
    repaint();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    const readJson = async url => {
      const response = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
      if (!response.ok) throw new Error('Источник временно недоступен');
      return response.json();
    };
    try {
      let manifest;
      if (hosted) {
        manifest = await readJson('site-manifest.json');
        if (!/^[a-f0-9]{64}$/.test(manifest?.catalogVersion)
            || !finite(Date.parse(manifest.catalogFetchedAt))) throw new Error('Версия каталога не подтверждена');
        if (manifest.catalogVersion === catalogVersion) {
          publishedCheckedAt = new Date().toISOString();
          lastStatus = 'published';
          return;
        }
      }
      const endpoint = hosted ? 'data/catalog.json?v=' + manifest.catalogVersion : '/api/catalog' + (force ? '?refresh=1' : '');
      const next = await readJson(endpoint);
      if (!next || next.complete !== true || !Array.isArray(next.tournaments)) throw new Error('Каталог получен не полностью');
      if (hosted && (next.fetchedAt !== manifest.catalogFetchedAt || Date.parse(next.fetchedAt) < Date.parse(catalog.fetchedAt))) {
        throw new Error('Дата опубликованного каталога не подтверждена');
      }
      catalog = next;
      if (hosted) {
        catalogVersion = manifest.catalogVersion;
        publishedCheckedAt = new Date().toISOString();
        lastStatus = 'published';
      } else {
        if (next._registrationTraining) window.SamuraiTrainingView?.setRegistrationData(next._registrationTraining);
        live = Boolean(next._live);
        lastStatus = next._live?.status || 'stale';
        error = next._live?.error || '';
        try { localStorage.setItem('samurai-catalog-v2', JSON.stringify(next)); } catch {}
        if (lastStatus === 'refreshing') {
          clearTimeout(pollTimer);
          pollTimer = setTimeout(() => { if (!document.hidden && needsCatalog()) refresh(); }, 2500);
        }
      }
    } catch (ex) {
      lastStatus = 'stale';
      error = ex.name === 'AbortError' ? 'источник не ответил за 45 секунд' : 'проверка свежести не удалась';
    } finally {
      clearTimeout(timeout);
      busy = false;
      repaint();
      scheduleBoundary();
    }
  }
  function bindScheduleFilters(){
    const dateInput=$('#plannerDate'),timeInput=$('#plannerTime'),picker=$('#plannerDatePicker'),calendar=$('#plannerCalendarToggle');
    const resetList=()=>{state.limit=12;render();};
    const showCalendar=open=>{picker.hidden=!open;calendar.setAttribute('aria-expanded',String(open));};
    const commitDate=()=>{
      const value=dateInput.value.trim();
      state.playDate=parseDate(value);
      state.dateInputInvalid=Boolean(value&&!state.playDate);
      if(state.playDate)dateInput.value=dateLabel(state.playDate);
      picker.value=state.playDate;
      resetList();
    };
    const commitTime=()=>{
      state.playTime=timeInput.value;
      state.timeInputInvalid=Boolean(timeInput.validity?.badInput);
      resetList();
    };
    const clearSelection=()=>{
      dateInput.value=timeInput.value=picker.value='';
      state.playDate=state.playTime='';
      state.dateInputInvalid=state.timeInputInvalid=false;
      showCalendar(false);
      resetList();
    };
    showCalendar(false);
    dateInput.addEventListener('input',updateDateReset);
    dateInput.addEventListener('blur',commitDate);
    dateInput.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();commitDate();}});
    timeInput.addEventListener('input',updateDateReset);
    timeInput.addEventListener('change',commitTime);
    timeInput.addEventListener('blur',()=>{
      if(timeInput.value!==state.playTime||Boolean(timeInput.validity?.badInput)!==state.timeInputInvalid)commitTime();
    });
    calendar.addEventListener('click',()=>{
      const open=picker.hidden;
      showCalendar(open);
      if(!open)return;
      if(typeof picker.showPicker==='function')try{picker.showPicker();return;}catch{}
      picker.focus();
    });
    picker.addEventListener('change',()=>{
      dateInput.value=dateLabel(picker.value);
      commitDate();
      showCalendar(false);
      calendar.focus();
    });
    $('#plannerDateClear').addEventListener('click',()=>{clearSelection();dateInput.focus();});
    $('#plannerModes').addEventListener('click',ev=>{const button=ev.target.closest('[data-play-mode]');if(!button)return;state.mode=button.dataset.playMode;clearSelection();});
  }
  function init() {
    bindScheduleFilters();
    [['plannerTarget','target'],['plannerFormat','format'],['plannerLength','length'],['plannerSort','sort']].forEach(([id,key])=>$('#'+id).addEventListener('change',ev=>{state[key]=ev.target.value;state.limit=12;if(key==='target')render();else filterResults();}));
    $('#plannerClearFilters').addEventListener('click',()=>{
      state.format=$('#plannerFormat').value='all';
      state.length=$('#plannerLength').value='all';
      state.search=$('#plannerSearch').value='';
      state.limit=12;
      filterResults();
      $('#plannerSearch').focus();
    });
    $('#plannerSearch').addEventListener('input',ev=>{state.search=ev.target.value;state.limit=12;filterResults();});$('#plannerMore').addEventListener('click',()=>{state.limit+=12;filterResults();});$('#plannerRefresh').addEventListener('click',()=>refresh(true));
    window.addEventListener('resize',()=>charts.forEach(c=>c.resize()));
    document.addEventListener('visibilitychange',()=>{if(!document.hidden){repaint();scheduleBoundary();checkWhenNeeded();}});
    setInterval(()=>{if(activeView()==='play')render();},60000);
    setInterval(checkWhenNeeded,CHECK_INTERVAL);
    scheduleBoundary();
    repaint();
    if (activeView()==='questions') renderHistory(window.SAMURAI_APP.selected);
    checkWhenNeeded();
  }
  window.SamuraiPlanner={render,renderHistory,hide,refresh,checkWhenNeeded,exportCsv,state,get catalog(){return catalog;},get lastRank(){return lastRank;}};
  init();
})();
