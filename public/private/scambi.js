'use strict';
/* Uni & Turni · Cercatore di scambi turno.
   I turni dei colleghi NON stanno nel codice: si importano da CSV dentro l'app
   e restano nel calendario privato dell'utente (data.colleagues).
   Le proposte sono indicative: ogni cambio va approvato dal coordinatore. */
(function(){
const SW={};
const REST_MIN=11*60;           // riposo minimo tra due turni (D.Lgs. 66/2003)
const MAX_CONSEC=6;             // giorni lavorativi consecutivi massimi
const SWAPPABLE=['M','P','L','MREP','N'];
const HOURS={M:['07:00','14:00'],P:['13:10','20:00'],N:['19:40','07:00'],L:['07:00','17:00'],LL:['07:00','20:00'],MREP:['07:00','14:00'],REPG:['07:30','19:30']};
const WORK=new Set(['M','P','L','LL','N','MREP']);
const ABSENT=new Set(['FE','CP','RX','R*','F','PERM','MAL']);

function toMin(t){const [h,m]=t.split(':').map(Number);return h*60+m;}
function interval(code){const h=HOURS[code];if(!h)return null;let s=toMin(h[0]),e=toMin(h[1]);if(e<=s)e+=1440;return [s,e];}
function shiftLen(code){const i=interval(code);return i?(i[1]-i[0])/60:0;}
function addD(s,n){const [y,m,d]=s.split('-').map(Number);const x=new Date(Date.UTC(y,m-1,d+n));return x.toISOString().slice(0,10);}
function dayDiff(a,b){return Math.round((Date.parse(b)-Date.parse(a))/86400000);}

/* Normalizza una sigla del tabellone: {code, group, raw}.
   code: M P L N MREP REPG | OFF (libero) | S (smonto) | ABS (assenza) | UNK (vuoto/illeggibile) | ALTRO */
function normalize(raw){
  const r=String(raw??'').trim();const u=r.toUpperCase();
  if(!r||u==='VUOTO'||u==='?'||u.includes('?'))return {code:'UNK',group:'',raw:r};
  if(u==='LIBERO'||r==='\\\\'||u==='R'||u==='RIPOSO')return {code:'OFF',group:'',raw:r};
  if(u==='SMONTO'||r==='\\'||u==='S')return {code:'S',group:'',raw:r};
  if(u==='RG'||u==='REPG')return {code:'REPG',group:'',raw:r};
  if(ABSENT.has(u.replace(/[.:]/g,'')))return {code:'ABS',group:'',raw:r};
  const m=r.replace(/[.:\s]+$/g,'').match(/^(MRF|MR|MREP|M|P|L|LL|N)([A-Za-z])?$/i);
  if(m){const b=m[1].toUpperCase();const code=b.startsWith('MR')?'MREP':b;return {code,group:(m[2]||'').toLowerCase(),raw:r};}
  return {code:'ALTRO',group:'',raw:r};
}
SW.normalize=normalize;

/* Codici dell'utente dall'app (data.shifts): {date:code} */
function myCode(shifts,d){const s=shifts[d];if(!s)return 'UNK';const c=String(s.code||'').toUpperCase();
  if(c==='R'||c==='S')return 'OFF';if(c==='F'||c==='PERM')return 'ABS';return c||'UNK';}

/* Verifica riposi e giorni consecutivi per una persona, data una funzione codice(giorno).
   Controlla solo la finestra intorno ai giorni modificati. */
function legal(codeAt,changedDays){
  for(const d of changedDays){
    for(let k=-1;k<=0;k++){const a=addD(d,k),b=addD(d,k+1);const ca=codeAt(a),cb=codeAt(b);
      const ia=WORK.has(ca)||ca==='REPG'?interval(ca):null, ib=WORK.has(cb)||cb==='REPG'?interval(cb):null;
      if(ia&&ib&&(ib[0]+1440)-ia[1]<REST_MIN)return 'riposo inferiore a 11 ore';}
    let run=1;for(let k=1;k<=MAX_CONSEC&&WORK.has(codeAt(addD(d,-k)));k++)run++;for(let k=1;k<=MAX_CONSEC&&WORK.has(codeAt(addD(d,k)));k++)run++;
    if(WORK.has(codeAt(d))&&run>MAX_CONSEC)return `più di ${MAX_CONSEC} giorni di lavoro di fila`;
  }
  return '';
}

/* Lezioni che si sovrappongono a un turno (con margine per lo spostamento) */
function clashes(code,lessons,buffer){const i=interval(code);if(!i)return [];
  return lessons.filter(l=>{const s=toMin(l.start),e=toMin(l.end||l.start);return s<i[1]+buffer&&e>i[0]-buffer;});}

/* Motore principale. Input puro, testabile:
   my: {date:code}; people: {nome:{date:rawSigla}}; lessonsByDay: {date:[{start,end,title}]}
   opts: {buffer, groups:['g'], from} */
function findSwaps(my,people,lessonsByDay,opts={}){
  const buffer=opts.buffer??30, groups=opts.groups||['g'], from=opts.from||'0000';
  const check=opts.checkRest?legal:()=>'';
  const days=new Set();for(const p of Object.values(people))for(const d of Object.keys(p))days.add(d);
  const sortedDays=[...days].sort().filter(d=>d>=from);
  const col={};for(const [n,p] of Object.entries(people)){col[n]={};for(const [d,r] of Object.entries(p))col[n][d]=normalize(r);}
  const cAt=(n,d)=>col[n][d]?.code||'UNK';
  const okGroup=(n,d)=>groups.includes(col[n][d]?.group);
  const lessons=d=>lessonsByDay[d]||[];
  const out=[];
  for(const d of sortedDays){
    const X=my[d];if(!SWAPPABLE.includes(X))continue;
    const hit=clashes(X,lessons(d),buffer);if(!hit.length)continue;
    const options=[];
    for(const n of Object.keys(col)){
      const Yn=col[n][d];if(!Yn)continue;
      // 1) Scambio nello stesso giorno
      if(SWAPPABLE.includes(Yn.code)&&Yn.code!==X&&okGroup(n,d)&&!clashes(Yn.code,lessons(d),buffer).length){
        const meNew=x=>x===d?Yn.code:my[x]||'UNK', themNew=x=>x===d?X:cAt(n,x);
        const why=check(meNew,[d])||check(themNew,[d]);
        if(!why)options.push({kind:'same',name:n,give:{date:d,code:X},take:{date:d,code:Yn.code},deltaH:shiftLen(Yn.code)-shiftLen(X),dist:0});
      }
      // 2) Cessione con restituzione in un altro giorno
      if(Yn.code==='OFF'){
        for(const e of sortedDays){if(e===d)continue;
          const Z=col[n][e];if(!Z||!SWAPPABLE.includes(Z.code)||!groups.includes(Z.group))continue;
          if(my[e]!=='OFF')continue;
          if(clashes(Z.code,lessons(e),buffer).length)continue;
          const meNew=x=>x===d?'OFF':x===e?Z.code:my[x]||'UNK';
          const themNew=x=>x===d?X:x===e?'OFF':cAt(n,x);
          const why=check(meNew,[d,e])||check(themNew,[d,e]);
          if(!why)options.push({kind:'trade',name:n,give:{date:d,code:X},take:{date:e,code:Z.code},deltaH:shiftLen(Z.code)-shiftLen(X),dist:Math.abs(dayDiff(d,e))});
        }
      }
    }
    options.sort((a,b)=>(a.kind==='same'?0:1)-(b.kind==='same'?0:1)||Math.abs(a.deltaH)-Math.abs(b.deltaH)||a.dist-b.dist||a.name.localeCompare(b.name));
    out.push({date:d,code:X,lessons:hit,options});
  }
  return out;
}
SW.findSwaps=findSwaps;

/* CSV: nome,data,sigla[,nota] (anche con ; come separatore) */
function parseCSV(text){
  const lines=String(text||'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const people={};let n=0;const bad=[];
  for(const [i,line] of lines.entries()){
    const sep=line.includes(';')&&!line.includes(',')?';':',';
    const cells=[];let cur='',q=false;for(const ch of line){if(ch==='"'){q=!q;continue;}if(ch===sep&&!q){cells.push(cur);cur='';}else cur+=ch;}cells.push(cur);
    const [name,date,sigla]=cells.map(c=>c.trim());
    if(i===0&&/^nome$/i.test(name))continue;
    if(!name||!/^\d{4}-\d{2}-\d{2}$/.test(date||'')){bad.push(i+1);continue;}
    (people[name]??={})[date]=sigla??'';n++;
  }
  return {people,count:n,bad};
}
SW.parseCSV=parseCSV;

/* Riconosce l'utente nel tabellone confrontando i turni con quelli già nell'app */
function detectSelf(people,my){
  let best=null;
  for(const [n,p] of Object.entries(people)){let same=0,tot=0;
    for(const [d,r] of Object.entries(p)){const mine=my[d];if(!mine||mine==='UNK')continue;const c=normalize(r).code;tot++;if(c===mine)same++;}
    if(tot>=10&&same/tot>=.8&&(!best||same/tot>best.score))best={name:n,score:same/tot};}
  return best?.name||null;
}
SW.detectSelf=detectSelf;

if(typeof window==='undefined'){module.exports=SW;return;}

/* ---------- Integrazione con l'app ---------- */
function state(){data.colleagues??={people:{},self:null};data.swapPrefs??={buffer:30,electives:false,checkRest:false};return data;}
function myCodes(){const o={};const days=new Set();for(const p of Object.values(state().colleagues.people))for(const d of Object.keys(p))days.add(d);
  for(const d of days){o[d]=myCode(data.shifts,d);}
  for(const d of [...days]){o[addD(d,-1)]??=myCode(data.shifts,addD(d,-1));o[addD(d,1)]??=myCode(data.shifts,addD(d,1));}
  return o;}
function lessonsByDay(){const inc=state().swapPrefs.electives;const o={};
  for(const e of allEvents()){if(!(e.type==='mandatory'||(inc&&e.type==='elective')||e.type==='exam'))continue;if(!e.start)continue;(o[e.date]??=[]).push({start:e.start,end:e.end||e.start,title:e.title});}
  return o;}
function fmt(d){return typeof niceDate==='function'?niceDate(d,'medium'):d;}
function message(o){
  const first=o.name.split(' ').slice(-1)[0];
  return o.kind==='same'
    ?`Ciao ${first}, ti andrebbe di fare cambio turno ${fmt(o.give.date)}? Io ho ${o.give.code} e tu ${o.take.code}: io farei il tuo ${o.take.code} e tu il mio ${o.give.code}. Ho lezione all'università. Grazie!`
    :`Ciao ${first}, ti andrebbe di fare cambio? Ti cederei il mio ${o.give.code} di ${fmt(o.give.date)} (sei libero/a) e in cambio farei il tuo ${o.take.code} di ${fmt(o.take.date)}. Ho lezione all'università. Grazie!`;
}

let cache=[];
window.renderSwaps=function(){
  const st=state();const people=st.colleagues.people;const names=Object.keys(people).filter(n=>n!==st.colleagues.self);
  const ppl={};for(const n of names)ppl[n]=people[n];
  const months=[...new Set(Object.values(people).flatMap(p=>Object.keys(p).map(d=>d.slice(0,7))))].sort();
  const results=names.length?findSwaps(myCodes(),ppl,lessonsByDay(),{buffer:Number(st.swapPrefs.buffer)||0,groups:['g'],from:today(),checkRest:!!st.swapPrefs.checkRest}):[];
  cache=results;
  const optsHTML=(r,ri)=>r.options.length?r.options.slice(0,8).map((o,oi)=>`<div class="swap-opt"><div><span class="tag ${o.kind==='same'?'mandatory':'elective'}">${o.kind==='same'?'Stesso giorno':'Cambio su due giorni'}</span> <strong>${html(o.name)}</strong><div class="muted small">${o.kind==='same'?`Tu fai <b>${o.take.code}</b> invece di <b>${o.give.code}</b>, ${html(o.name.split(' ').slice(-1)[0])} fa il tuo ${o.give.code}`:`Cedi il tuo <b>${o.give.code}</b> del ${html(fmt(o.give.date))} e fai il suo <b>${o.take.code}</b> del ${html(fmt(o.take.date))}`}${o.deltaH?` · ${o.deltaH>0?'+':''}${fmtHours(o.deltaH)} h per te`:''}</div></div><button class="btn sm" data-action="swap-copy" data-r="${ri}" data-o="${oi}">Copia messaggio</button></div>`).join(''):'<p class="muted small">Nessuno scambio compatibile trovato con i colleghi importati.</p>';
  return `<div class="banner"><strong>Come funziona</strong><br>L'app confronta i tuoi turni con le lezioni obbligatorie (e gli esami). Per ogni conflitto cerca colleghi con turni del gruppo <b>g</b> (anche notturni e con specialità mista) con cui fare cambio.${state().swapPrefs.checkRest?` Controlla anche 11 ore di riposo e al massimo ${MAX_CONSEC} giorni di lavoro di fila.`:' Riposi e giorni consecutivi non vengono controllati.'} Sono proposte indicative: ogni cambio va approvato dalla coordinatrice.</div>
<div class="section twocol"><div class="card"><div class="section-title"><h2>Turni dei colleghi</h2>${names.length?`<span class="chip">${names.length} colleghi · ${months.map(m=>monthName(m)).join(', ')}</span>`:''}</div>
<p class="muted small">Incolla o carica il CSV del tabellone (colonne: nome, data, sigla). I dati restano nel tuo calendario privato.${st.colleagues.self?` Riconosciuto come te: <b>${html(st.colleagues.self)}</b> (escluso).`:''}</p>
<textarea id="swap-csv" rows="4" placeholder="nome,data,sigla&#10;Rossi Anna,2027-01-04,Mg"></textarea>
<div class="import-actions"><input type="file" id="swap-file" accept=".csv,text/csv,text/plain"><button class="btn primary" data-action="swap-import">Importa</button>${names.length?'<button class="btn" data-action="swap-clear">Elimina dati colleghi</button>':''}</div></div>
<div class="card"><div class="section-title"><h2>Opzioni</h2></div>
<label class="small">Margine per arrivare a lezione <select id="swap-buffer">${[0,15,30,45,60,90].map(v=>`<option value="${v}" ${Number(st.swapPrefs.buffer)===v?'selected':''}>${v} min</option>`).join('')}</select></label><br><br>
<label class="small"><input type="checkbox" id="swap-rest" ${st.swapPrefs.checkRest?'checked':''}> Controlla riposi (11 h) e max ${MAX_CONSEC} giorni di fila</label><br><br><label class="small"><input type="checkbox" id="swap-electives" ${st.swapPrefs.electives?'checked':''}> Considera anche le lezioni a scelta</label></div></div>
<div class="heading-block"><div><h2>Conflitti e scambi possibili</h2><p class="muted small">Da oggi in poi, nei mesi importati</p></div></div>
${!names.length?'<div class="card"><p class="muted">Importa prima i turni dei colleghi.</p></div>':results.length?results.map((r,ri)=>`<div class="card section"><div class="section-title"><h2>${html(fmt(r.date))} · il tuo turno ${r.code}</h2><span class="chip">${r.options.length} proposte</span></div><p class="muted small">Lezioni: ${r.lessons.map(l=>`${html(l.start)}–${html(l.end)} ${html(l.title)}`).join(' · ')}</p>${optsHTML(r,ri)}</div>`).join(''):'<div class="card"><p class="muted">Nessun conflitto tra i tuoi turni e le lezioni nei mesi importati.</p></div>'}`;
};

function importText(text){
  const st=state();const {people,count,bad}=parseCSV(text);
  if(!count){notify('Nessuna riga valida: servono le colonne nome, data (AAAA-MM-GG), sigla.');return;}
  for(const [n,p] of Object.entries(people))st.colleagues.people[n]=Object.assign(st.colleagues.people[n]||{},p);
  const me=detectSelf(st.colleagues.people,Object.fromEntries(Object.keys(data.shifts).map(d=>[d,myCode(data.shifts,d)])));
  if(me)st.colleagues.self=me;
  save();render();notify(`Importati ${count} turni di ${Object.keys(people).length} persone${bad.length?` · ${bad.length} righe ignorate`:''}.`);
}
document.addEventListener('click',ev=>{
  const t=ev.target.closest('[data-action^="swap-"]');if(!t)return;ev.stopPropagation();
  const a=t.dataset.action;
  if(a==='swap-import'){const f=document.getElementById('swap-file')?.files?.[0];if(f){f.text().then(importText);}else importText(document.getElementById('swap-csv')?.value);}
  if(a==='swap-clear'){if(confirm('Eliminare i turni dei colleghi da questo calendario? I tuoi turni non vengono toccati.')){state().colleagues={people:{},self:null};save();render();notify('Dati dei colleghi eliminati.');}}
  if(a==='swap-copy'){const o=cache[+t.dataset.r]?.options[+t.dataset.o];if(!o)return;const txt=message(o);
    (navigator.clipboard?.writeText(txt)||Promise.reject()).then(()=>notify('Messaggio copiato.'),()=>prompt('Copia il messaggio:',txt));}
},true);
document.addEventListener('change',ev=>{
  if(ev.target.id==='swap-buffer'){state().swapPrefs.buffer=Number(ev.target.value);save();render();}
  if(ev.target.id==='swap-rest'){state().swapPrefs.checkRest=ev.target.checked;save();render();}
  if(ev.target.id==='swap-electives'){state().swapPrefs.electives=ev.target.checked;save();render();}
},true);
})();
