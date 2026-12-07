import {WEEKDAYS, WORKWEEK, parseLocal, fmtDate, addDays, monday, planPeriod} from './planning.js';

// SeatPlace 2.0 : le navigateur ne détient jamais de mots de passe ni de clés privées.
// Les réservations et les présences sont protégées par l'authentification Supabase + RLS.
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const SEATS = [
  { id: 'A', x: 169, y: 157, w: 102, h: 92 },
  { id: 'B', x: 290, y: 157, w: 102, h: 92 },
  { id: 'C', x: 179, y: 442, w: 102, h: 92 },
  { id: 'D', x: 300, y: 442, w: 102, h: 92 },
  { id: 'E', x: 486, y: 145, w: 102, h: 104 },
  { id: 'F', x: 606, y: 145, w: 102, h: 104 },
  { id: 'EF_PLUS', label: 'E/F +', x: 496, y: 297, w: 200, h: 66 },
  // Position corrigée d'après le croquis fourni : H en haut, K en bas.
  { id: 'H', x: 830, y: 235, w: 180, h: 76 },
  { id: 'K', x: 830, y: 324, w: 180, h: 76 },
  // L et G sont deux bureaux allongés, côte à côte, en bas au centre-droit.
  { id: 'L', x: 610, y: 435, w: 88, h: 144 },
  { id: 'G', x: 714, y: 435, w: 88, h: 144 }
];
const queryReminder = new URLSearchParams(location.search).get('rappel');
const hasValidReminder = /^\d{4}-\d{2}-\d{2}$/.test(queryReminder || '');
const CAPACITY = SEATS.length;
const cfg = window.PLANPLACE_CONFIG ?? {};
const cfgOk = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test((cfg.supabaseUrl || '').trim()) &&
  typeof cfg.supabaseKey === 'string' && cfg.supabaseKey.length > 20 && !cfg.supabaseKey.includes('VOTRE_');
let sb = null, me = null, team = [], view = 'calendar', busy = false;
let day = hasValidReminder ? parseLocal(queryReminder) : new Date();
let rowsByDate = new Map(), loadedRange = null, currentRequest = 0;
let toastTimer, realtimeChannel = null, refreshTimer;
const dayFormatter = new Intl.DateTimeFormat('fr-FR', {weekday:'long',day:'numeric',month:'long'});
const monthFormatter = new Intl.DateTimeFormat('fr-FR', {day:'numeric',month:'long'});
const shortDate = new Intl.DateTimeFormat('fr-FR', {day:'numeric',month:'short',year:'numeric'});
const fullDayFormatter = new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
const fullMonthFormatter = new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric'});
function escapeHtml(s){return String(s??'').replace(/[&<>"']/g, x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));}
function initials(s){return (s||'PP').split(/[\s.@_-]+/).filter(Boolean).slice(0,2).map(x=>x[0]).join('').toUpperCase();}
function showScreen(name){for(const name2 of ['loading','loginScreen','pendingScreen','appScreen']){$('#'+name2).hidden=name2!==name;}}
function toast(msg){$('#toast').textContent=msg;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),3500);}
let planeFlightTimer = null, lastFlightAt = 0;
function launchPlane(){
  const el=$('#flightOverlay');
  if(!el)return;
  if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const now=Date.now();
  if(now-lastFlightAt<1600)return;
  lastFlightAt=now;
  el.classList.remove('flying');
  void el.offsetWidth;
  el.classList.add('flying');
  clearTimeout(planeFlightTimer);
  planeFlightTimer=setTimeout(()=>el.classList.remove('flying'),2900);
}
// Carillon de confirmation : synthèse locale Web Audio, aucun fichier audio externe.
// Le contexte est déverrouillé pendant le clic pour fonctionner aussi sur mobile.
const BOOKING_SOUND_PREF = 'seatplace.booking.sound.v1';
let bookingSoundEnabled = true;
try { bookingSoundEnabled = localStorage.getItem(BOOKING_SOUND_PREF) !== 'off'; } catch (_) {}
let bookingAudioContext = null;
function updateSoundButton(){
  const button = $('#bookingSoundToggle');
  if (!button) return;
  button.textContent = bookingSoundEnabled ? '🔊 Son activé' : '🔇 Son coupé';
  button.setAttribute('aria-pressed', String(bookingSoundEnabled));
  button.setAttribute('aria-label', bookingSoundEnabled ? 'Couper le son des réservations' : 'Activer le son des réservations');
  button.title = bookingSoundEnabled ? 'Couper le carillon de confirmation' : 'Activer le carillon de confirmation';
}
function prepareBookingSound(){
  if (!bookingSoundEnabled) return;
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!bookingAudioContext) bookingAudioContext = new Context();
    if (bookingAudioContext.state === 'suspended') bookingAudioContext.resume().catch(() => {});
    // Un très bref signal silencieux rend le contexte prêt après le geste utilisateur.
    const silent = bookingAudioContext.createOscillator();
    const zero = bookingAudioContext.createGain();
    zero.gain.value = 0;
    silent.connect(zero);
    zero.connect(bookingAudioContext.destination);
    silent.start();
    silent.stop(bookingAudioContext.currentTime + 0.012);
  } catch (error) { console.debug('Son non disponible :', error); }
}
function playBookingChime(){
  if (!bookingSoundEnabled || !bookingAudioContext || bookingAudioContext.state !== 'running') return;
  try {
    const ctx = bookingAudioContext;
    const start = ctx.currentTime + 0.012;
    const notes = [659.25, 783.99, 1046.5]; // mi, sol, do : mini carillon d'embarquement
    for (const [i, frequency] of notes.entries()) {
      const when = start + i * 0.125;
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, when);
      envelope.gain.setValueAtTime(0.0001, when);
      envelope.gain.exponentialRampToValueAtTime(0.065, when + 0.018);
      envelope.gain.exponentialRampToValueAtTime(0.0001, when + 0.35);
      osc.connect(envelope);
      envelope.connect(ctx.destination);
      osc.start(when);
      osc.stop(when + 0.36);
    }
  } catch (error) { console.debug('Carillon non disponible :', error); }
}
// Notifications Web Push, opt-in individuel, sans clé privée côté navigateur.
const PUSH_KEY = window.SEATPLACE_PUSH_PUBLIC_KEY || '';
let pushBusy = false;
function b64ToBytes(str) {
 const padded = (str + '='.repeat((4 - str.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
 const raw = atob(padded);
 return Uint8Array.from(raw, char => char.charCodeAt(0));
}
function pushSupported() {return !!(window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && PUSH_KEY);}
async function getPushRegistration() {
 // Register the same worker as the existing PWA to avoid conflicting scopes.
 await navigator.serviceWorker.register('./sw.js');
 return navigator.serviceWorker.ready;
}
async function refreshPushUi() {
 const btn=$('#pushToggle'), text=$('#pushHelp');
 if (!btn || !text || !me) return;
 if (!pushSupported()) {
   btn.disabled=true;
   text.textContent = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches
       ? 'Sur iPhone : installez SeatPlace sur l’écran d’accueil puis ouvrez-le depuis son icône.'
       : 'Les notifications ne sont pas disponibles sur ce navigateur ou cette installation.';
   return;
 }
 btn.disabled=pushBusy;
 if (Notification.permission === 'denied') {
   btn.disabled=true;
   text.textContent='Notifications bloquées : autorisez-les dans les réglages du téléphone.';
   return;
 }
 try {
   const reg=await getPushRegistration();
   const sub=await reg.pushManager.getSubscription();
   btn.textContent=sub ? 'Désactiver les rappels' : 'Activer les notifications';
   text.textContent=sub ? 'Rappels activés sur cet appareil. Vous pouvez vous désinscrire à tout moment.' : 'Les rappels sont désactivés sur cet appareil.';
 } catch (err) {console.warn('État notifications',err);text.textContent='Impossible de vérifier les notifications.';}
}
async function togglePush() {
 if(!me || !sb || pushBusy || !pushSupported())return;
 const btn=$('#pushToggle'), text=$('#pushHelp');
 pushBusy=true;btn.disabled=true;text.textContent='Configuration des notifications…';
 // Appeler requestPermission directement depuis l'événement tactile/clic (indispensable sur iOS).
 const permissionPromise = Notification.permission==='default' ? Notification.requestPermission() : Promise.resolve(Notification.permission);
 try{
   const regPromise=getPushRegistration();
   const reg=await regPromise;
   let sub=await reg.pushManager.getSubscription();
   if(sub) {
     const {error}=await sb.from('push_subscriptions').delete().eq('endpoint',sub.endpoint).eq('user_id',me.id);
     if(error) throw error;
     await sub.unsubscribe();
     toast('Notifications désactivées sur cet appareil.');
   } else {
     if ((await permissionPromise)!=='granted') {toast('Notifications non autorisées.');return;}
     sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64ToBytes(PUSH_KEY)});
     const keys=sub.toJSON().keys;
     if(!keys?.p256dh || !keys?.auth) throw new Error('Clés du navigateur indisponibles');
     const {error}=await sb.from('push_subscriptions').upsert({endpoint:sub.endpoint,user_id:me.id,p256dh:keys.p256dh,auth:keys.auth},{onConflict:'endpoint'});
     if(error)throw error;
     toast('Rappels mobiles activés ! 🔔');
   }
 }catch(err){console.error('Inscription push',err);toast('Activation impossible. Vérifiez la configuration Supabase.');}
 finally{pushBusy=false;await refreshPushUi();}
}
function showError(msg){const el=$('#appError');el.hidden=!msg;$('#appErrorText').textContent=msg||'';}
function selectedRows(){return rowsByDate.get(fmtDate(day)) || [];}
function seatOwner(id){return selectedRows().find(row=>row.mode==='office' && row.seat_id===id);}
function statFor(id){return selectedRows().find(row=>row.user_id===id);}
function personById(id){return team.find(p=>p.id===id);}
function myStat(){return me?statFor(me.id):null;}
function caption(st){return !st?'Non renseigné':st.mode==='office'?`Bureau ${st.seat_id==='EF_PLUS'?'Annexe E/F':st.seat_id}`:st.mode==='remote'?'Télétravail':'Absent(e)';}
function modeText(st){return !st?'Non prévu':st.mode==='office'?'Au bureau':st.mode==='remote'?'En TT':'Absent(e)';}
function calendarStart(){return monday(new Date(day.getFullYear(),day.getMonth(),1,12));}
function calendarLength(){
 const last=new Date(day.getFullYear(),day.getMonth()+1,0,12);
 const first=new Date(day.getFullYear(),day.getMonth(),1,12);
 return Math.ceil(((first.getDay()+6)%7 + last.getDate())/7)*7;
}
function visibleRange(){
 const start = view === 'calendar' ? calendarStart() : monday(day);
 const length = view === 'calendar' ? calendarLength() : 7;
 return {start:fmtDate(start), end:fmtDate(addDays(start,length-1))};
}
function initUi(){
 initPlanner();
 $('#retrySchedule').addEventListener('click',()=>loadSchedule(true));
 updateSoundButton();
 $('#pushToggle').addEventListener('click',togglePush);
 $('#bookingSoundToggle').addEventListener('click', () => {
   bookingSoundEnabled = !bookingSoundEnabled;
   try { localStorage.setItem(BOOKING_SOUND_PREF, bookingSoundEnabled ? 'on' : 'off'); } catch (_) {}
   updateSoundButton();
 });
 $('#togglePassword').addEventListener('click',()=>{const f=$('#password'),show=f.type==='password';f.type=show?'text':'password';$('#togglePassword').textContent=show?'Masquer':'Afficher';});
 $('#loginForm').addEventListener('submit',signIn);
 $('#signupForm').addEventListener('submit',signUp);
 $('#openSignup').addEventListener('click',()=>showAuthForm('signup'));
 $('#backToLogin').addEventListener('click',()=>showAuthForm('login'));
 $('#logoutDesktop').addEventListener('click',logOut);
 $('#logoutMobile').addEventListener('click',logOut);
 $('#pendingLogout').addEventListener('click',logOut);
 $$('[data-view], [data-go]').forEach(b=>b.addEventListener('click',()=>goto(b.dataset.view||b.dataset.go)));
 $('#prevWeek').addEventListener('click',()=>shiftWeek(-7));
 $('#nextWeek').addEventListener('click',()=>shiftWeek(7));
 $('#today').addEventListener('click',()=>selectDay(new Date()));
 $('#releaseSeat').addEventListener('click',()=>updateStatus(null));
 $('#prevMonth').addEventListener('click',()=>shiftMonth(-1));
 $('#nextMonth').addEventListener('click',()=>shiftMonth(1));
 $('#monthToday').addEventListener('click',()=>selectDay(new Date()));
 $('#calendarToMap').addEventListener('click',()=>goto('map'));
 $('#calendarRemote').addEventListener('click',()=>updateStatus('remote'));
 $('#calendarAbsent').addEventListener('click',()=>updateStatus('absent'));
 $('#monthGrid').addEventListener('click',e=>{
   const button=e.target.closest('[data-month-day]');
   if(button) selectDay(parseLocal(button.dataset.monthDay));
 });
 $('#seatQuickList').addEventListener('click',e=>{const b=e.target.closest('[data-quick-seat]');if(b&&!b.disabled)selectSeat(b.dataset.quickSeat);});
 $('#teamSearch').addEventListener('input',renderTeam);
 $('#teamFilter').addEventListener('change',renderTeam);
 $('#weekButtons').addEventListener('click',e=>{const b=e.target.closest('[data-day]');if(b){selectDay(parseLocal(b.dataset.day));}});
 $('#officePlan').addEventListener('click',e=>{const target=e.target.closest('[data-seat]');if(target)selectSeat(target.dataset.seat);});
 $('#officePlan').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){const target=e.target.closest('[data-seat]');if(target){e.preventDefault();selectSeat(target.dataset.seat);}}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden && me && team.length) scheduleRefresh();});
}
async function boot(){initUi();
 if('serviceWorker' in navigator && location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(()=>{});
 if(!cfgOk){showScreen('loginScreen');$('#setupNotice').hidden=false;$('#loginForm').hidden=true;$('#openSignup').hidden=true;return;}
 try{
   const sdk=await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
   sb=sdk.createClient(cfg.supabaseUrl.replace(/\/$/,''),cfg.supabaseKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
   const {data:{user},error}=await sb.auth.getUser();
   if(error || !user){showScreen('loginScreen');return;}
   await enterApp(user);
 } catch(err){showScreen('loginScreen');$('#loginError').textContent='Connexion au service impossible. Vérifiez votre connexion Internet et config.js.';console.error('SeatPlace initialization failed:',err);}
}
function showAuthForm(mode){
 const creating=mode==='signup';
 $('#loginForm').hidden=creating;
 $('#signupForm').hidden=!creating;
 $('#signupFeedback').hidden=true;
 $('#loginError').textContent='';
 $('#signupError').textContent='';
 $('.login-intro h1').textContent=creating?'Bienvenue à bord ✈️':'Bienvenue à bord 👋';
 $('.login-intro p').textContent=creating?'Créez votre compte en quelques instants, puis confirmez votre adresse e-mail.':'Connectez-vous pour consulter les présences et réserver une place au bureau.';
 (creating?$('#signupName'):$('#email')).focus();
}
async function signUp(e){
 e.preventDefault();if(!sb)return;
 const full_name=$('#signupName').value.trim().replace(/\s+/g,' '),
   email=$('#signupEmail').value.trim(),password=$('#signupPassword').value,
   confirm=$('#signupPasswordConfirm').value;
 $('#signupError').textContent='';
 if(full_name.length<2){$('#signupError').textContent='Indiquez votre nom et votre prénom.';return;}
 if(password.length<8){$('#signupError').textContent='Votre mot de passe doit contenir au moins 8 caractères.';return;}
 if(password!==confirm){$('#signupError').textContent='Les mots de passe ne correspondent pas.';return;}
 const button=$('#signupButton');button.disabled=true;button.textContent='Création du compte…';
 try {
   const redirect = new URL('./',window.location.href).href;
   const {data,error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:redirect,data:{full_name}}});
   if(error)throw error;
   // Si la confirmation e-mail est désactivée par erreur, ne pas conserver une session ouverte.
   if(data?.session)await sb.auth.signOut();
   $('#signupPassword').value='';$('#signupPasswordConfirm').value='';
   showAuthForm('login');$('#email').value=email;
   const box=$('#signupFeedback');box.hidden=false;
   box.textContent='Demande reçue ! Consultez votre boîte e-mail pour confirmer votre adresse. Une fois celle-ci confirmée et votre compte approuvé par l’administrateur, vous pourrez vous connecter.';
 } catch(err) {
   console.warn('Inscription refusée:',err);
   $('#signupError').textContent=err?.message?.toLowerCase().includes('signup')?'Les inscriptions ne sont pas encore activées. Contactez l’administrateur.':'Création impossible. Vérifiez vos informations ou réessayez plus tard.';
 } finally{button.disabled=false;button.innerHTML='Créer mon compte <span aria-hidden="true">→</span>';}
}
async function signIn(e){e.preventDefault();if(!sb)return;const email=$('#email').value.trim(),password=$('#password').value;
 $('#loginError').textContent='';$('#loginButton').disabled=true;$('#loginButton').textContent='Connexion…';
 try{const {data,error}=await sb.auth.signInWithPassword({email,password});if(error)throw error;if(!data.user)throw new Error('Aucun utilisateur reçu.');$('#password').value='';await enterApp(data.user);}
 catch(err){$('#loginError').textContent='Identifiant ou mot de passe incorrect, ou connexion indisponible.';console.warn('Login error:',err.message);}
 finally{$('#loginButton').disabled=false;$('#loginButton').innerHTML='Se connecter <span aria-hidden="true">→</span>';}}
async function enterApp(user){
 me=user;showError('');
 const {data,error}=await sb.from('profiles').select('id,display_name').order('display_name',{ascending:true});
 if(error)throw error;
 if(!data?.some(x=>x.id===user.id)){showScreen('pendingScreen');return;}
 team=data;
 $('#userName').textContent=personById(me.id)?.display_name||me.email;
 $('#userInitials').textContent=initials(personById(me.id)?.display_name||me.email);
 showScreen('appScreen');await goto('calendar');
 refreshPushUi().catch(err=>console.warn('Notifications :',err));
 if(realtimeChannel)await sb.removeChannel(realtimeChannel);
 realtimeChannel=sb.channel('planplace-days').on('postgres_changes',
   {event:'*',schema:'public',table:'work_days'}, payload=>{
     if (busy) return;
     if (payload.new?.work_date && loadedRange &&
         (payload.new.work_date < loadedRange.start || payload.new.work_date > loadedRange.end) &&
         payload.eventType === 'INSERT') return;
     scheduleRefresh();
   }).subscribe();
}
function scheduleRefresh(){
 clearTimeout(refreshTimer);
 refreshTimer=setTimeout(()=>loadSchedule(true),180);
}
async function logOut(){
 if(busy)return;
 if(realtimeChannel){await sb.removeChannel(realtimeChannel);realtimeChannel=null;}
 if(sb)await sb.auth.signOut();
 clearTimeout(refreshTimer);currentRequest++;
 me=null;team=[];loadedRange=null;rowsByDate.clear();
 if($('#planner').open)$('#planner').close();
 showScreen('loginScreen');toast('Vous êtes déconnecté.');
}
function goto(name){
 view=name;
 for(const el of $$('.view'))el.classList.toggle('active',el.id===name+'View');
 for(const button of $$('[data-view]')){
   const active=button.dataset.view===name;
   button.classList.toggle('active',active);
   if(active)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');
 }
 $('#weekHeading').hidden=name==='calendar';$('#weekButtons').hidden=name==='calendar';
 const title={map:['RÉSERVATION','Bureaux','Choisissez une place sur le plan pour la journée sélectionnée.'],
   calendar:['PRÉSENCES','Planning','Consultez le mois et organisez vos journées.'],
   team:['PRÉSENCES','Équipe','Retrouvez les collègues présents à la date sélectionnée.']}[name];
 $('#pageEyebrow').textContent=title[0];$('#pageTitle').textContent=title[1];$('#pageSubtitle').textContent=title[2];
 return loadSchedule();
}
function selectDay(date){day=date;return loadSchedule();}
function shiftWeek(n){return selectDay(addDays(day,n));}
function shiftMonth(n){
 const last=new Date(day.getFullYear(),day.getMonth()+n+1,0,12);
 return selectDay(new Date(last.getFullYear(),last.getMonth(),Math.min(day.getDate(),last.getDate()),12));
}
async function loadSchedule(force=false){
 if(!me||!team.length)return;
 const range=visibleRange();
 const covered=loadedRange && loadedRange.start<=range.start && loadedRange.end>=range.end;
 $('#appScreen').dataset.ready=String(Boolean(covered));
 $('#scheduleLoading').hidden=Boolean(covered);
 if(view==='calendar')$('#monthHeading').textContent=fullMonthFormatter.format(day);
 if(covered && !force){showError('');renderVisible();return;}
 if(!covered && view!=='calendar')renderWeek();
 const request=++currentRequest;
 if(!covered)showError('');
 try {
   const rows=[],pageSize=500;
   for(let offset=0;;offset+=pageSize){
     const {data,error}=await sb.from('work_days').select('user_id,work_date,mode,seat_id')
       .gte('work_date',range.start).lte('work_date',range.end)
       .order('work_date').order('user_id').range(offset,offset+pageSize-1);
     if(request!==currentRequest)return;
     if(error)throw error;
     rows.push(...data);
     if(data.length<pageSize)break;
   }
   const visible=visibleRange();
   if(range.start>visible.start || range.end<visible.end)return;
   rowsByDate=new Map();
   for(const row of rows){
     if(!rowsByDate.has(row.work_date))rowsByDate.set(row.work_date,[]);
     rowsByDate.get(row.work_date).push(row);
   }
   loadedRange=range;
   $('#appScreen').dataset.ready='true';$('#scheduleLoading').hidden=true;showError('');renderVisible();
 }catch(error){
   const visible=visibleRange();
   if(request!==currentRequest||range.start>visible.start||range.end<visible.end)return;
   $('#scheduleLoading').hidden=true;
   showError('Impossible de charger le planning. Vérifiez votre connexion puis réessayez.');
   console.warn('Chargement du planning',error);
 }
}
function renderVisible(){
 if(view==='calendar')return renderCalendar();
 renderWeek();
 if(view==='map')renderMap();else renderTeam();
}
function renderWeek(){
 const start=monday(day);
 $('#weekLabel').textContent=`Semaine du ${monthFormatter.format(start)} au ${monthFormatter.format(addDays(start,6))}`;
 $('#weekButtons').innerHTML=WEEKDAYS.map((label,i)=>{
   const date=addDays(start,i),key=fmtDate(date),selected=key===fmtDate(day);
   const count=(rowsByDate.get(key)||[]).filter(r=>r.mode==='office').length;
   return `<button class="day ${selected?'active':''}" data-day="${key}" aria-label="${fullDayFormatter.format(date)}" aria-pressed="${selected}"><small>${label.slice(0,3)}</small><strong>${date.getDate()}</strong><i title="${count} présences"></i></button>`;
 }).join('');
}
function renderCalendar(){
 if(!me||!team.length)return;
 const start=calendarStart(),todayKey=fmtDate(new Date());
 const days=[];
 const length=calendarLength();
 for(let i=0;i<length;i++){
   const d=addDays(start,i),key=fmtDate(d),rows=rowsByDate.get(key)||[];
   const office=rows.filter(r=>r.mode==='office').length,remote=rows.filter(r=>r.mode==='remote').length;
   const mine=rows.find(r=>r.user_id===me.id);const outside=d.getMonth()!==day.getMonth();
   const tag=mine?.mode==='office'?('Bureau '+(mine.seat_id==='EF_PLUS'?'E/F +':mine.seat_id)):mine?.mode==='remote'?'Mon TT':mine?.mode==='absent'?'Mon absence':'';
   const label=`${fullDayFormatter.format(d)} : ${office} au bureau, ${remote} en télétravail${tag?', '+tag:''}`;
   const officeTag=office?`<span class="month-count office">${office}<span class="month-count-label"> sur site</span></span>`:'';
   const remoteTag=remote?`<span class="month-count remote">${remote}<span class="month-count-label"> TT</span></span>`:'';
   days.push(`<button type="button" class="month-day ${outside?'other-month':''} ${(i%7>=5)?'weekend':''} ${key===fmtDate(day)?'selected':''} ${key===todayKey?'is-today':''}" data-month-day="${key}" aria-pressed="${key===fmtDate(day)}" aria-label="${escapeHtml(label)}"><span class="month-date">${d.getDate()}</span><span class="month-numbers">${officeTag}${remoteTag}</span>${tag?`<span class="month-my-tag">${escapeHtml(tag)}</span>`:'<span class="month-empty-tag">&nbsp;</span>'}</button>`);
 }
 $('#monthGrid').innerHTML=days.join('');
 const selected=selectedRows(),office=selected.filter(r=>r.mode==='office'),remote=selected.filter(r=>r.mode==='remote');
 $('#monthSelectedDate').textContent=fullDayFormatter.format(day).replace(/^./,c=>c.toUpperCase());
 $('#monthDayStats').innerHTML=`<div><strong>${office.length}<small>/${CAPACITY}</small></strong><span>Au bureau</span></div><div><strong>${remote.length}</strong><span>En TT</span></div><div><strong>${CAPACITY-office.length}</strong><span>Places libres</span></div>`;
 $('#leaveDates').textContent=`Du ${shortDate.format(day)} au ${shortDate.format(addDays(day,13))} inclus. Vos 10 journées du lundi au vendredi passent en absence et vos bureaux réservés sont libérés.`;
 const mine=selected.find(r=>r.user_id===me.id);$('#monthMyStatus').textContent=caption(mine);
 $('#monthOfficeCount').textContent=`${office.length}`;
 $('#monthPeople').innerHTML=office.length?office.map(r=>{const p=personById(r.user_id);return `<div><span class="mini-avatar">${escapeHtml(initials(p?.display_name||'?'))}</span><span>${escapeHtml(p?.display_name||'Collaborateur')}</span><b>${escapeHtml(r.seat_id==='EF_PLUS'?'E/F +':r.seat_id)}</b></div>`;}).join(''):'<p class="empty">Aucune réservation ce jour-là.</p>';
}
function personHtml(p,st){return `<div class="team-item"><span class="avatar">${escapeHtml(initials(p.display_name))}</span><span class="person-info"><span class="person-name">${escapeHtml(p.display_name)}${p.id===me.id?' · Vous':''}</span><span class="person-detail">${escapeHtml(caption(st))}</span></span><span class="tag ${st?.mode||''}">${escapeHtml(modeText(st))}</span></div>`;}
function renderTeam(){
 if(!me)return;
 $('#teamDate').textContent=dayFormatter.format(day);
 $('#teamCount').textContent=`${team.length} personnes`;
 const statuses=new Map(selectedRows().map(row=>[row.user_id,row]));
 const query=$('#teamSearch').value.toLocaleLowerCase('fr').trim();
 const filter=$('#teamFilter').value;
 const filtered=team.filter(person=>person.display_name.toLocaleLowerCase('fr').includes(query)
   && (filter==='all'||(statuses.get(person.id)?.mode||'none')===filter));
 $('#teamList').innerHTML=filtered.length?filtered.map(person=>personHtml(person,statuses.get(person.id))).join(''):
   '<div class="empty">Aucun collaborateur correspondant.</div>';
}
function renderMap(){if(!me)return;const occupied=selectedRows().filter(row=>row.mode==='office').length,mine=myStat();$('#mapSeatsCounter').textContent=`${CAPACITY-occupied} places libres / ${CAPACITY}`;$('#bookingDate').textContent=dayFormatter.format(day);$('#bookingTitle').textContent=mine?.mode==='office'?`Votre bureau : ${mine.seat_id==='EF_PLUS'?'Annexe E/F':mine.seat_id}`:'Choisissez une place';$('#bookingDescription').textContent=mine?.mode==='office'?'Votre place est confirmée pour cette journée. Pour la changer, sélectionnez un bureau libre sur le plan.':'Sélectionnez une place disponible pour enregistrer votre présence au bureau.';$('#releaseSeat').hidden=mine?.mode!=='office';
 $('#seatQuickList').innerHTML=SEATS.map(seat=>{const owner=seatOwner(seat.id),self=owner?.user_id===me.id;return `<button type="button" data-quick-seat="${seat.id}" class="quick-seat ${owner?(self?'mine':'taken'):'free'}" ${owner&&!self?'disabled':''} title="${escapeHtml(owner?'Occupé par '+(personById(owner.user_id)?.display_name||'un collègue'):'Disponible')}"><b>${escapeHtml(seat.label||seat.id)}</b><span>${owner?(self?'Ma place':'Occupé'):'Libre'}</span></button>`;}).join('');
 const ns='http://www.w3.org/2000/svg',root=$('#planSeats');root.replaceChildren();
 for(const seat of SEATS){const owner=seatOwner(seat.id),self=owner?.user_id===me.id,name=owner?personById(owner.user_id)?.display_name||'Occupé':'Disponible';
 const g=document.createElementNS(ns,'g');g.classList.add('spot');if(owner)g.classList.add(self?'mine':'occupied');g.setAttribute('data-seat',seat.id);g.setAttribute('tabindex','0');g.setAttribute('role','button');g.setAttribute('aria-label',`${seat.id==='EF_PLUS'?'Annexe E/F':'Bureau '+seat.id} : ${name}`);
 const rect=document.createElementNS(ns,'rect');for(const [k,v] of Object.entries({x:seat.x,y:seat.y,width:seat.w,height:seat.h,rx:10}))rect.setAttribute(k,v);rect.classList.add('spot-border');g.appendChild(rect);
 const label=document.createElementNS(ns,'text');label.setAttribute('x',seat.x+seat.w/2);label.setAttribute('y',seat.y+(seat.h>75?seat.h*.46:seat.h*.47));label.setAttribute('text-anchor','middle');label.setAttribute('font-family','system-ui,sans-serif');label.setAttribute('font-size',seat.id==='EF_PLUS'?'21':'30');label.setAttribute('font-weight','800');label.classList.add('spot-mainlabel');label.textContent=seat.label||seat.id;g.appendChild(label);
 const txt=document.createElementNS(ns,'text');txt.setAttribute('x',seat.x+seat.w/2);txt.setAttribute('y',seat.y+seat.h-13);txt.setAttribute('text-anchor','middle');txt.setAttribute('font-family','system-ui,sans-serif');txt.setAttribute('font-size','10');txt.classList.add('spot-sublabel');txt.textContent=owner?(self?'Ma place':(name.length>14?name.slice(0,12)+'…':name)):'Libre';g.appendChild(txt);
 const title=document.createElementNS(ns,'title');title.textContent=seat.id==='EF_PLUS'?'Poste annexe accolé à E/F':`Poste ${seat.id}`;g.appendChild(title);root.appendChild(g);
 }}
async function selectSeat(id){if(!me||busy)return;const owner=seatOwner(id);if(owner && owner.user_id!==me.id){toast(`Ce bureau est déjà réservé par ${personById(owner.user_id)?.display_name||'un collègue'}.`);return;}
 if(owner?.user_id===me.id){toast('Vous avez déjà réservé ce bureau.');return;}
 await updateStatus('office',id);}
function weekdaySelection(){
 return $$('#planWeekdays input:checked').map(input=>Number(input.value));
}
function currentPlan(){
 return planPeriod($('#planStart').value,$('#planEnd').value,weekdaySelection());
}
function planMode(){
 return $('#plannerForm input[name="planMode"]:checked').value;
}
function initPlanner(){
 const dialog=$('#planner');
 const seatSelect=$('#planSeat');
 seatSelect.add(new Option('Choisissez un bureau',''));
 for(const seat of SEATS)seatSelect.add(new Option('Bureau '+(seat.label||seat.id),seat.id));
 WEEKDAYS.forEach((name,index)=>{
   const label=document.createElement('label');
   const checkbox=document.createElement('input');
   checkbox.type='checkbox';checkbox.value=String((index+1)%7);
   checkbox.setAttribute('aria-label',name);
   label.append(checkbox,name.slice(0,3));$('#planWeekdays').append(label);
 });
 $('#openPlanner').addEventListener('click',()=>{
   if(!me||busy)return;
   $('#plannerForm').reset();
   const mode=view==='map'?'office':myStat()?.mode||'office';
   $('#plannerForm input[value="'+mode+'"][name="planMode"]').checked=true;
   seatSelect.value=myStat()?.seat_id||'';
   $('#planStart').value=fmtDate(day);$('#planEnd').value=fmtDate(addDays(day,6));
   for(const input of $$('#planWeekdays input'))input.checked=WORKWEEK.includes(Number(input.value));
   updatePlanPreview();dialog.showModal();
 });
 $('#closePlanner').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 $('#plannerForm').addEventListener('input',updatePlanPreview);
 $('#plannerForm').addEventListener('click',e=>{
   const button=e.target.closest('[data-duration]');
   if(!button||!$('#planStart').value)return;
   $('#planEnd').value=fmtDate(addDays(parseLocal($('#planStart').value),Number(button.dataset.duration)-1));
   updatePlanPreview();
 });
 $('#plannerForm').addEventListener('submit',async e=>{
   e.preventDefault();
   const period=currentPlan(),mode=planMode();
   if(period.error || (mode==='office' && !seatSelect.value))return;
   await saveDays(mode,seatSelect.value,period.dates(),true);
 });
 $('#twoWeekLeave').addEventListener('click',()=>{
   const period=planPeriod(fmtDate(day),fmtDate(addDays(day,13)),WORKWEEK);
   saveDays('absent',null,period.dates(),false);
 });
}
function updatePlanPreview(){
 const mode=planMode(),period=currentPlan(),seatSelect=$('#planSeat');
 $('#planSeatField').hidden=mode!=='office';seatSelect.disabled=mode!=='office';
 $('#planEnd').min=$('#planStart').value;
 const seat=seatSelect.selectedOptions[0]?.textContent;
 const label=mode==='office'?(seatSelect.value?seat:'Au bureau'):mode==='remote'?'Télétravail':'Congés / absence';
 const days=period.count===1?'1 jour':period.count+' jours';
 $('#planSummary').textContent=period.error || (label+' · '+days);
 $('#savePlan').textContent=period.error?'Enregistrer':'Enregistrer '+(period.count===1?'ce jour':'les '+days);
 $('#savePlan').disabled=busy || Boolean(period.error) || (mode==='office' && !seatSelect.value);
 $('#planError').textContent='';
}
async function conflictMessage(seatId,dates,userId){
 const fallback='Ce bureau est déjà réservé sur au moins une date. Choisissez un autre bureau ou ajustez la période.';
 try{
   const {data,error}=await sb.from('work_days').select('work_date')
     .eq('mode','office').eq('seat_id',seatId).neq('user_id',userId)
     .gte('work_date',dates[0]).lte('work_date',dates[dates.length-1]).order('work_date');
   if(error)return fallback;
   const requested=new Set(dates);
   const conflicts=data.filter(row=>requested.has(row.work_date));
   if(!conflicts.length)return fallback;
   const sample=conflicts.slice(0,5).map(row=>shortDate.format(parseLocal(row.work_date))).join(', ');
   return 'Bureau indisponible le '+sample+(conflicts.length>5?'…':'')+'. Choisissez un autre bureau ou ajustez les jours.';
 }catch{return fallback;}
}
function updateStatus(mode,seatId=null){
 return saveDays(mode,seatId,[fmtDate(day)],false);
}
async function saveDays(mode,seatId,dates,inDialog){
 if(!me||busy||!dates.length)return;
 const userId=me.id;
 busy=true;
 if(mode==='office')prepareBookingSound();
 $('#twoWeekLeave').disabled=true;
 if(inDialog){
   $('#plannerFields').disabled=true;$('#closePlanner').disabled=true;$('#savePlan').disabled=true;
   $('#savePlan').textContent='Enregistrement…';$('#planError').textContent='';
 }
 let message='';
 try{
   let result;
   if(mode===null){
     result=await sb.from('work_days').delete().eq('user_id',userId).eq('work_date',dates[0]);
   }else{
     const rows=dates.map(work_date=>({user_id:userId,work_date,mode,seat_id:mode==='office'?seatId:null}));
     // Un seul upsert pour que tout conflit annule la série complète.
     result=await sb.from('work_days').upsert(rows,{onConflict:'user_id,work_date'});
   }
   if(result.error)throw result.error;
   if(inDialog)$('#planner').close();
   if(mode==='office'){launchPlane();playBookingChime();}
   const single={office:'Siège réservé ! Bon vol ✈',remote:'Télétravail enregistré.',absent:'Absence enregistrée.'};
   const multiple={office:'au bureau',remote:'de télétravail',absent:'d’absence'};
   toast(!mode?'Réservation libérée.':dates.length===1?single[mode]:dates.length+' jours '+multiple[mode]+' enregistrés.');
 }catch(error){
   if(mode==='office' && error?.code==='23505'){
     message=dates.length===1?'Ce bureau vient d’être réservé. Choisissez une autre place.':
       'Aucune date modifiée. '+await conflictMessage(seatId,dates,userId);
   }else{
     message='Enregistrement non confirmé. Vérifiez votre connexion et votre planning avant de réessayer.';
   }
 }finally{
   clearTimeout(refreshTimer);
   try{await loadSchedule(true);}finally{
     busy=false;$('#twoWeekLeave').disabled=false;
     if(inDialog){
       $('#plannerFields').disabled=false;$('#closePlanner').disabled=false;
       updatePlanPreview();$('#planError').textContent=message;
     }else if(message)toast(message);
   }
 }
}
boot();
