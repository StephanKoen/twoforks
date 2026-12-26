'use strict';
const $=i=>document.getElementById(i), V=['door','book','add','find','snap','web','settings','recipe','edit'];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const store={get(k){try{return localStorage.getItem('ck-'+k)}catch{return null}},set(k,v){try{localStorage.setItem('ck-'+k,v)}catch{}}};
let ask=true,rev='',door='login',joinToken='',lastInvite='',dic=null,listening=false,all=[],loaded=false,cur=null,draft=null,before=null,view='book',count=null,busy=new Set(),me=null,delId=null,msgT;
const say=(t,ms=4000)=>{$('msg').textContent=t;$('msg').hidden=false;clearTimeout(msgT);msgT=setTimeout(()=>$('msg').hidden=true,ms)};
$('msg').onclick=()=>$('msg').hidden=true;
const day=d=>{const x=new Date(d);return isNaN(x)?'':x.toLocaleDateString('en-ZA',{day:'numeric',month:'short',year:'numeric'})};
const go=h=>{h=h==='book'?'':h;if(location.hash.slice(1)===h)route();else location.hash=h};
const find=id=>id==='new'?draft:all.find(r=>r.id===id);
const arr=x=>Array.isArray(x)?x:[];
const why=e=>e?.message||'That did not work. Check your connection and try again.';

// Every request to the server goes through here.
async function api(path,method='GET',body){
  if(method!=='GET')$('msg').hidden=true; // a new action clears the last message
  let x;
  try{x=await fetch('/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body&&JSON.stringify(body)})}
  catch{throw{code:'offline',message:'No connection right now. Nothing was lost, so try again when you are back online.'}}
  const d=await x.json().catch(()=>({}));
  if(x.ok)return d;
  if(x.status===401&&me){me=null;door='login';route()}
  throw{code:x.status,message:d.error||'That did not work. Try again in a moment.'};
}
let cookList={people:[],extra:['Jack']},addCook='',editCook='',kind='dish',upMsg='',boxId='';
const names=()=>[...new Set([...cookList.people,me,...cookList.extra])].filter(Boolean);
// Drawn avatars go here by lower-case name, as files in /avatars. Until then each cook gets an initial.
const AVATARS={stephan:'/avatars/stephan-5.svg',jack:'/avatars/jack-2.svg',meg:'/avatars/meg-2.svg'};
const avatar=n=>{const c=['#2F4F86','#C8341C','#3F6B5C','#9A5B12','#6B3F73'],i=Math.max(0,names().indexOf(n)),f=AVATARS[String(n).toLowerCase()];return `<span class="av" aria-hidden="true" style="background:${c[i%5]}">${f?`<img src="${f}" alt="">`:esc(String(n||'?')[0].toUpperCase())}</span>`};
const drawWho=(el,on)=>{$(el).innerHTML=names().map(n=>`<button type="button" data-cook="${esc(n)}" aria-pressed="${n===on}">${avatar(n)}${esc(n)}</button>`).join('')};
// Stand-in pictures for the two starting recipes, used until someone adds a real photo.
const STOCK={'stephans-focaccia':'/stock/focaccia.jpg','fourteen-incher':'/stock/pizza.jpg'};
const cover=r=>{const p=arr(r.photos);return p.find(x=>x.id===r.cover)||p.find(x=>x.kind==='dish')||(STOCK[r.id]?{stock:STOCK[r.id]}:null)};
const img=(p,t)=>p.stock||'/api/photos/'+encodeURIComponent(p.id)+(t?'?t=1':'');
const setAll=l=>{all=l;store.set('book',JSON.stringify(l))};
const keep=r=>{const i=all.findIndex(x=>x.id===r.id);setAll(i<0?[...all,r]:all.map(x=>x.id===r.id?r:x));rev='';return r};
let pulling=null;
const pull=()=>pulling||=(async()=>{
  try{const d=await api('recipes?rev='+encodeURIComponent(rev));$('off').hidden=true;if(d.cooks)cookList=d.cooks;
    if(d.recipes){setAll(d.recipes);rev=d.rev;loaded=true;if(view==='edit'){if($('edit').dataset.filled!==cur)fillEdit()}else draw()}else if(!loaded){loaded=true;draw()}
  }catch(e){if(e.code==='offline'){$('off').hidden=!loaded;if(!loaded)$('state').textContent='No connection. The recipes will load when you are back online.'}else if(!loaded)$('state').textContent=why(e)}
  finally{pulling=null}
})();

function route(){
  const h=location.hash.slice(1);
  if(!me){view='door';V.forEach(v=>$(v).hidden=v!=='door');drawDoor();return}
  view=['add','find','snap','web','settings'].includes(h)?h:h==='new'?'edit':h.startsWith('r-')?'recipe':h.startsWith('e-')?'edit':'book';
  const id=h==='new'?'new':/^[re]-/.test(h)?h.slice(2):null;
  if(id!==cur){count=null;delId=null}
  cur=id;V.forEach(v=>$(v).hidden=v!==view);
  if(view!=='add')stopTalk();
  if(view==='edit')fillEdit();else draw();
  if(view==='settings')drawSettings();
  if(view==='snap')drawSnaps();
  if(view==='add'){addCook=me;drawWho('a-who',addCook)}
  scrollTo(0,0);
}
addEventListener('hashchange',route);

function draw(){
  if(view==='book')drawBook();
  if(view==='recipe'&&document.activeElement?.id!=='tweak')drawRecipe();
}
// Everything worth searching in a recipe, without accents or capitals.
const plain=t=>String(t??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const haystack=r=>plain([r.title,r.tagline,r.story,r.raw,r.by,r.makes?.unit,...arr(r.tags),...arr(r.ingredients).map(i=>i?.name),...arr(r.steps),...arr(r.notes).map(x=>x?.text),...arr(r.photos).map(x=>x?.caption)].join(' '));
function drawBook(){
  const q=plain($('q').value).trim(),words=q.split(/\s+/).filter(Boolean).map(w=>w.length>3?w.replace(/s$/,''):w);
  const hit=all.filter(r=>{const h=words.length?haystack(r):'';return words.every(w=>h.includes(w))}).reverse();
  const n0={};for(const r of all)for(const t of arr(r.tags))n0[t]=(n0[t]||0)+1;
  $('tags').innerHTML=Object.keys(n0).sort((a,b)=>n0[b]-n0[a]||a.localeCompare(b)).slice(0,14).map(t=>`<button data-tag="${esc(t)}" aria-pressed="${plain(t)===q}">${esc(t)}</button>`).join('');
  if(loaded){$('state').hidden=hit.length>0;$('state').textContent=q?'Nothing in the book matches that.':"The first chapter hasn't been cooked yet."}
  $('list').innerHTML=hit.map(r=>`<button class="card ${r.status==='raw'?'raw':''}" data-go="r-${esc(r.id)}"><i class="pic ${cover(r)?'has':'p'+all.indexOf(r)%4}" data-n="${kan(all.indexOf(r)+1)}" style="--fs:${[46,46,38,28][kan(all.indexOf(r)+1).length]||22}px" aria-hidden="true">${cover(r)?`<img loading="lazy" alt="" src="${esc(img(cover(r),1))}">`:''}</i><b>${esc(r.title)}</b><span>${r.status==='raw'?'Waiting to be written up<br>':''}</span><span class="cook">${avatar(r.by)}${esc(r.by)}, ${esc(day(r.created))}</span></button>`).join('');
  const typed=$('q').value.trim();$('online').hidden=typed.length<2;$('online').textContent=`Search the internet for “${typed}”`;
  const seen=+store.get('seen')||0,n=me?all.filter(r=>(r.addedBy||r.by)!==me&&r.created>seen).pop():null;
  $('news').hidden=!n||!seen;if(n){$('news').textContent=`Plot twist: ${n.addedBy||n.by} added ${n.title}`;$('news').dataset.go='r-'+n.id}
  if(loaded&&!seen)store.set('seen',Date.now());
}
const kan=n=>{const d='〇一二三四五六七八九';if(n>99)return String(n);const t=n/10|0,o=n%10;return(t?(t>1?d[t]:'')+'十':'')+(o?d[o]:'')};
const num=v=>v>=100?String(Math.round(v)):String(+v.toFixed(v<10?2:0));
const link=u=>/^https?:\/\/[^\s]+$/i.test(u||'')?u:'';
const host=u=>{try{return new URL(u).hostname.replace(/^www\./,'')}catch{return 'the website'}};
function drawRecipe(){
  const r=find(cur),el=$('recipe'),back='<div><button class="text" data-go="book">‹ Back to the book</button></div>';
  if(!r){el.innerHTML=back+`<p class="it">${loaded?'That page has been torn out.':'Opening the book…'}</p>`;return}
  if((r.addedBy||r.by)!==me&&r.created>(+store.get('seen')||0))store.set('seen',r.created);
  const base=+r.makes?.n||0,n=count??base,k=base?n/base:1,raw=r.status==='raw',b=busy.has(r.id);
  el.innerHTML=back+`<article>
  <header class="stack" style="gap:10px"><p class="small">Frame ${String(all.indexOf(r)+1).padStart(3,'0')}. Created ${esc(day(r.created))} by ${esc(r.by)}</p><div class="row big">${avatar(r.by)}<span class="small">Cooked by ${esc(r.by)}</span></div><h1>${esc(r.title)}</h1>${r.tagline?`<p class="it">${esc(r.tagline)}</p>`:''}${link(r.source)?`<p class="small">Based on a recipe from <a style="color:#A12812" href="${esc(link(r.source))}">${esc(host(r.source))}</a></p>`:''}</header>
  ${cover(r)?.stock?`<div><img class="stock" alt="" src="${esc(cover(r).stock)}"><p class="small" style="margin:8px 0">A stand-in picture until you add your own.</p><button class="plain" data-add="dish" ${upMsg?'disabled':''}>${upMsg?esc(upMsg):'Add our photo'}</button></div>`:cover(r)?`<button class="cover" data-photo="${esc(cover(r).id)}" aria-label="Open the main photo"><img alt="${esc(cover(r).caption||r.title)}" src="${esc(img(cover(r)))}"></button>`:`<button class="cover none" data-add="dish">${upMsg&&kind==='dish'?esc(upMsg):'Add a photo of the finished dish'}</button>`}
  ${arr(r.tags).length?`<div class="tags">${arr(r.tags).map(t=>`<button data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>`:''}
  ${raw?`<div class="stack"><h2>In ${esc(r.by)}'s own words</h2><p class="words">${esc(r.raw)}</p>${b?'<p class="it">Writing it up. This can take a minute…</p>':'<div><button class="go" data-do="write">Write it up</button></div>'}</div>`:`
  ${r.story?`<p class="tale">${esc(r.story)}</p>`:''}
  ${arr(r.missing).length?`<div class="miss"><b>Still to fill in</b><br>${arr(r.missing).map(esc).join('<br>')}</div>`:''}
  <div class="cols"><div><h2>Weigh out</h2>${base?`<div class="scale"><span>Makes ${esc(num(n))} ${esc(r.makes.unit||'')}</span><span class="row" style="gap:6px;flex-wrap:nowrap"><button data-do="less" aria-label="Make less">−</button><button class="go" data-do="more" aria-label="Make more">+</button></span></div>`:''}
  <ul class="ing">${arr(r.ingredients).map(i=>`<li><span>${esc(i?.name)}</span><b>${+i?.qty?esc(num(i.qty*k)):''} ${esc(i?.unit||'')}</b></li>`).join('')}</ul></div>
  <div><h2>The tale</h2><ol class="steps">${arr(r.steps).map(s=>`<li>${esc(s)}</li>`).join('')}</ol></div></div>
  ${r.raw?`<details><summary>In ${esc(r.by)}'s own words</summary><p class="words">${esc(r.raw)}</p></details>`:''}`}
  <div><h2>Memories</h2>${arr(r.photos).length?`<div class="album">${arr(r.photos).map(p=>`<button data-photo="${esc(p.id)}"><img loading="lazy" alt="" src="${esc(img(p,1))}">${esc(p.caption||(p.kind==='us'?'Us making it':'The finished dish'))}</button>`).join('')}</div>`:'<p class="small" style="margin:8px 0 12px">The food, the mess and the people who made it.</p>'}
  ${upMsg?`<p class="it" style="margin-bottom:10px">${esc(upMsg)}</p>`:''}<div class="row"><button class="plain" data-add="us" ${upMsg?'disabled':''}>Add photos of us</button><button class="plain" data-add="dish" ${upMsg?'disabled':''}>Add photos of the food</button></div></div>
  <div><h2>Tweaks along the way</h2><ul class="notes">${arr(r.notes).map(t=>`<li>${esc(t?.text)} <span class="small">${esc(t?.by)}, ${esc(day(t?.at))}</span></li>`).join('')}</ul>
  <textarea id="tweak" rows="2" aria-label="Add a tweak" placeholder="Next time, more garlic…"></textarea><div class="row" style="margin-top:10px"><button class="plain" data-do="tweak">Add tweak</button></div></div>
  <div class="row"><button class="plain" data-go="e-${esc(r.id)}">Edit</button>${delId===r.id?'<button class="go" data-do="del">Yes, delete it for both of us</button><button class="plain" data-do="keep">Keep it</button>':'<button class="plain" data-do="askdel">Delete</button>'}</div>
  </article>`;
}

async function writeUp(id){
  if(busy.has(id))return;
  busy.add(id);draw();
  try{keep(await api('recipes/'+id+'/write','POST',{}));say('Written up and in the book.')}
  catch(e){say(e.code===429||e.code===503?'Your words are saved. '+why(e):'Your words are saved, but the write-up did not work. Tap “Write it up” to try again.',9000)}
  finally{busy.delete(id);draw()}
}
const newId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8).padEnd(6,'0');
let addId=null;
async function save(){
  if(!$('say').value.trim())return say('Say or type something first.');
  $('save').disabled=true;await stopTalk();
  try{
    // The same id is reused on a retry, so a bad connection cannot save it twice.
    const r=keep(await api('recipes','POST',{id:addId||=newId(),raw:$('say').value.trim().slice(0,60000),by:addCook||me}));
    addId=null;$('say').value=base='';store.set('draft','');say('Saved to the book.');go('r-'+r.id);writeUp(r.id);
  }catch(e){say(why(e))}finally{$('save').disabled=false}
}

/* talking */
let base='';
// Android and computer browsers can listen by themselves. iPhones use the keyboard's microphone, which works better there.
const Rec=window.SpeechRecognition||window.webkitSpeechRecognition,apple=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const quiet='Tap and talk. Tap again when you are done.';
function talkUi(){$('mic').classList.toggle('on',listening);if(dic)$('hint').textContent=listening?'Listening. Tap again when you are done.':quiet}
if(Rec&&!apple){
  dic=new Rec();dic.continuous=true;dic.interimResults=true;dic.lang='en-ZA';
  dic.onresult=e=>{let f='',p='';for(const x of e.results)x.isFinal?f+=x[0].transcript+' ':p+=x[0].transcript;$('say').value=(base+' '+f+p).replace(/ +/g,' ').trim();store.set('draft',$('say').value)};
  dic.onend=()=>{listening=false;base=$('say').value;talkUi();dic?.done?.()};
  dic.onerror=e=>{if(['not-allowed','service-not-allowed','audio-capture','language-not-supported'].includes(e.error)){dic=null;listening=false;talkUi();$('hint').textContent="Tap here, then tap the microphone on your keyboard and talk.";$('say').focus()}};
  talkUi();
}
function stopTalk(){return new Promise(ok=>{if(!dic||!listening)return ok();dic.done=ok;dic.stop();setTimeout(ok,1500)})}
$('mic').onclick=()=>{
  if(!dic)return $('say').focus();
  if(listening)return stopTalk();
  base=$('say').value;try{dic.start();listening=true;talkUi()}catch{}
};
$('say').oninput=()=>{base=$('say').value;store.set('draft',base)};


/* editing */
const put=r=>{
  $('e-title').value=r.title||'';$('e-tags').value=arr(r.tags).join(', ');$('e-tag').value=r.tagline||'';$('e-story').value=r.story||(r.status==='raw'?r.raw:'');$('e-n').value=r.makes?.n||'';$('e-unit').value=r.makes?.unit||'';
  $('e-ing').value=arr(r.ingredients).map(i=>[i.qty||'',i.unit,i.name].filter(Boolean).join(' ')).join('\n');$('e-steps').value=arr(r.steps).join('\n');
  $('e-miss').hidden=!arr(r.missing).length;$('e-miss').textContent=arr(r.missing).length?'Worth checking: '+r.missing.join(' '):'';
};
const read=()=>({title:$('e-title').value.trim(),tags:$('e-tags').value.split(',').map(t=>t.trim()).filter(Boolean),tagline:$('e-tag').value.trim(),story:$('e-story').value.trim(),makes:{n:parseFloat($('e-n').value.replace(',','.'))||0,unit:$('e-unit').value.trim()},ingredients:lines('e-ing').map(parse),steps:lines('e-steps')});
const keepDraft=()=>{if(cur==='new'&&draft){draft={...draft,...read()};store.set('web',JSON.stringify(draft))}};
function fillEdit(){
  const r=find(cur),fresh=cur==='new';if(!r){if(loaded||fresh)go(fresh?'web':'book');return}
  put(r);before=null;editCook=r.by||me;drawWho('e-who',editCook);$('e-undo').hidden=true;$('e-ask').value='';$('e-askbox').hidden=!ask;
  $('e-head').textContent=fresh?'Make it yours':'Fix it up';$('e-save').textContent=fresh?'Save to the book':'Save changes';$('cancel').textContent=fresh?'‹ Back, without saving':'‹ Leave it as it was';
  const pg=fresh&&r.from==='snap'?snaps:[];$('e-pages').hidden=!pg.length;$('e-pages').lastElementChild.innerHTML=pg.map((p,i)=>`<img alt="Page ${i+1} of your photos" src="data:image/jpeg;base64,${p}">`).join('');
  $('edit').dataset.filled=cur;
}
$('edit').addEventListener('input',keepDraft);
$('e-change').onclick=async()=>{
  const want=$('e-ask').value.trim(),id=cur;if(!want)return say('Say or type what to change first.');
  const was=read(),bt=$('e-change');bt.disabled=true;bt.textContent='Changing it…';
  try{
    const a=await api('change','POST',{recipe:was,want});
    if(cur!==id||view!=='edit')return;
    before=was;put(a);$('e-ask').value='';$('e-undo').hidden=false;keepDraft();say('Changed. Check it over, then save.');
  }catch(e){say(['offline',429,503].includes(e.code)?why(e):'That change did not work. Try saying it another way.')}
  finally{bt.disabled=false;bt.textContent='Change it'}
};
$('e-undo').onclick=()=>{if(before){put(before);before=null;$('e-undo').hidden=true;keepDraft();say('Back to how it was.')}};

/* searching the internet */
let hits=[],order='best';
const score=h=>h.stars?(h.stars*h.count+4.2*25)/(h.count+25):0;
const stars=n=>`<span class="stars" aria-hidden="true">★★★★★<i style="width:${n/5*100}%">★★★★★</i></span>`;
const mins=m=>m>=1440?Math.round(m/1440)+(m<2160?' day':' days'):m>=60?Math.floor(m/60)+' h'+(m%60?' '+m%60+' min':''):m+' min';
function drawHits(){
  document.querySelectorAll('[data-sort]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.sort===order));
  $('f-sort').hidden=$('f-note').hidden=!hits.length;
  const l=order==='best'?[...hits].sort((a,b)=>score(b)-score(a)):hits;
  $('f-list').innerHTML=l.map(h=>{const mine=all.find(r=>r.source&&r.source===h.url);return `<article class="hit"><p class="small">${esc(host(h.url))}</p><h2>${esc(h.title||host(h.url))}</h2>
  ${h.stars?`<div class="row">${stars(h.stars)}<b>${esc(h.stars.toFixed(1))}</b><span class="small">${esc(h.count.toLocaleString('en-ZA'))} ${h.count===1?'rating':'ratings'}</span></div>`:`<p class="small">${h.readable?'No ratings on this website':'Could not check the rating'}</p>`}
  ${h.minutes||h.makes?`<p class="small">${[h.minutes?mins(h.minutes):'',h.makes?'Makes '+h.makes:''].filter(Boolean).map(esc).join(', ')}</p>`:''}
  <div class="row">${mine?`<button class="plain" data-go="r-${esc(mine.id)}">Already in the book</button>`:`<button class="go" data-import="${esc(h.url)}">Import</button>`}<a href="${esc(link(h.url))}" target="_blank" rel="noopener noreferrer">Look at the website</a></div></article>`}).join('');
}
async function findOnline(){
  const q=$('f-q').value.trim(),bt=$('f-go');if(q.length<2)return say('Type what you feel like cooking.');if(bt.disabled)return;
  bt.disabled=true;hits=[];drawHits();$('f-q').blur();$('f-state').hidden=false;$('f-state').textContent='Searching and checking the ratings. This can take half a minute…';
  try{hits=(await api('find','POST',{q})).results.filter(h=>link(h.url));$('f-state').hidden=hits.length>0;$('f-state').textContent='Nothing came up for that. Try fewer or different words.'}
  catch(e){$('f-state').textContent=e.code===502||e.code===500||e.code===504?'The search did not work this time. Try again in a moment.':why(e)}
  finally{bt.disabled=false;drawHits()}
}
$('f-form').onsubmit=e=>{e.preventDefault();findOnline()};
$('online').onclick=()=>{$('f-q').value=$('q').value.trim();go('find');findOnline()};

/* from a website */
function rough(t){
  const L=t.split('\n').map(x=>x.replace(/^[\s•*▢☐·-]+/,'').trim()).filter(Boolean);
  const I=L.findIndex(x=>/^ingredients\b/i.test(x)&&x.length<40),M=L.findIndex(x=>/^(method|instructions|directions|steps|preparation)\b/i.test(x)&&x.length<40);
  const isIng=x=>/^[\d½¼¾⅓⅔⅛]/.test(x)&&!/^\d+[.)]\s/.test(x)&&x.length<90;
  const ing=I>=0?L.slice(I+1,M>I?M:undefined).filter(x=>M>I||isIng(x)):L.filter(isIng);
  const st=(M>=0?L.slice(M+1,I>M?I:undefined):L.filter((x,i)=>i>0&&i!==I&&!ing.includes(x))).map(x=>x.replace(/^(step\s*)?\d+[.):]?\s+/i,'')).filter(x=>x.length>3);
  return{title:L[0]&&I!==0&&!isIng(L[0])?L[0].slice(0,90):'',tagline:'',story:'',makes:{n:0,unit:'servings'},ingredients:ing.map(parse),steps:st,missing:['Check the ingredients and steps, since they were sorted automatically.']};
}
$('w-go').onclick=async()=>{
  const typed=$('w-url').value.trim(),text=$('w-text').value.trim().slice(0,60000),bt=$('w-go');
  const url=typed&&link(/^https?:/i.test(typed)?typed:'https://'+typed);
  if(!url&&!text)return say(typed?'That link does not look right.':'Add a link or paste the recipe first.');
  const paste='Could not read that website. Copy the recipe text from it and paste it in the box.';
  bt.disabled=true;bt.textContent='Bringing it in. This can take a minute…';
  try{
    const got=await api('import','POST',{url,text});
    if(got.notfound){say(text?'There does not seem to be a recipe in that text.':paste,9000);$('w-text').focus();return}
    const a=got.rough?rough(got.rough):got;
    draft={...a,source:url||'',id:'new'};store.set('web',JSON.stringify(draft));
    if(view==='web')go('new');else say('Your website recipe is ready. Open Add a recipe to find it.');
  }catch(e){say(why(e))}finally{bt.disabled=false;bt.textContent='Bring it in'}
};

/* from a photo of a recipe: the photos stay on this phone and are only sent to be read */
let snaps=[],reading=false;
function drawSnaps(){
  $('s-pages').innerHTML=snaps.map((p,i)=>`<div><img alt="Page ${i+1}" src="data:image/jpeg;base64,${p}"><button class="text" data-unsnap="${i}" ${reading?'disabled':''}>Remove</button></div>`).join('');
  $('s-cam').disabled=$('s-pick').disabled=reading||snaps.length>3;$('s-cam').textContent=snaps.length?'Take another':'Take a photo';
  $('s-read').disabled=reading||!snaps.length;$('s-read').textContent=reading?'Reading it. This can take a minute…':'Read the recipe';
}
$('s-cam').onclick=()=>$('s-shot').click();$('s-pick').onclick=()=>$('s-file').click();
$('s-shot').onchange=$('s-file').onchange=async e=>{
  const files=[...e.target.files],room=4-snaps.length;e.target.value='';let bad=files.length>room?'Only 4 photos fit, so the rest were left out.':'';
  for(const f of files.slice(0,room))try{
    const bm=await createImageBitmap(f);
    // Four photos have to fit in one request, so each gets a quarter of it.
    let p='';for(const[m,q]of[[1800,.82],[1600,.7],[1300,.6],[1000,.5]]){p=await shrink(bm,m,q);if(p.length<1e6)break}
    bm.close?.();snaps.push(p);
  }catch{bad='This phone could not read that photo. Try a JPEG or PNG.'}
  drawSnaps();if(bad)say(bad,9000);
};
$('s-pages').onclick=e=>{const b=e.target.closest('[data-unsnap]');if(b&&!reading){snaps.splice(+b.dataset.unsnap,1);drawSnaps()}};
$('s-read').onclick=async()=>{
  if(reading||!snaps.length)return;reading=true;drawSnaps();
  try{
    const got=await api('snap','POST',{photos:snaps});
    if(got.notfound)return say('No written recipe in that photo. Try a closer, sharper one.',9000);
    draft={...got,source:'',from:'snap',id:'new'};store.set('web',JSON.stringify(draft));
    if(view==='snap')go('new');else say('Your recipe is ready. Open Add a recipe, then Photo of a recipe.',9000);
  }catch(e){say([502,500,504].includes(e.code)?'The photo could not be read this time. It is still here, so try again.':why(e),9000)}
  finally{reading=false;drawSnaps()}
};
const lines=i=>$(i).value.split('\n').map(s=>s.trim()).filter(Boolean);
const FR={'½':.5,'¼':.25,'¾':.75,'⅓':1/3,'⅔':2/3,'⅛':.125};
const parse=l=>{
  l=l.replace(/^(\d+)?\s*([½¼¾⅓⅔⅛])/,(m,w,f)=>String(+((+w||0)+FR[f]).toFixed(3))).replace(/^(?:(\d+)\s+)?(\d+)\/([1-9]\d*)/,(m,w,x,y)=>String(+((+w||0)+x/y).toFixed(3)));
  const m=l.match(/^(\d+(?:[.,]\d+)?)(?!\s*[-–\/]|[\d.,])\s*(?:(kg|g|ml|l|tsp|tbsp|cups?|oz|lb|pinch(?:es)?)\b)?\s*(.+)$/i);return m?{qty:+m[1].replace(',','.'),unit:m[2]||'',name:m[3]}:{qty:0,unit:'',name:l}};
$('e-save').onclick=async()=>{
  const r=find(cur),fresh=cur==='new';if(!r)return;
  const f=read(),id=fresh?(r.nid||=newId()):r.id;
  if(!f.title)return say('Give it a name first.');
  $('e-save').disabled=true;
  try{
    keep(await api(fresh?'recipes':'recipes/'+id,fresh?'POST':'PATCH',fresh?{...f,id,source:r.source||'',by:editCook||me}:{...f,by:editCook}));
    if(fresh){if(r.from==='snap')snaps=[];draft=null;store.set('web','');$('w-url').value=$('w-text').value=''}
    count=null;say(fresh?'Saved to the book.':'Changes saved.');go('r-'+id)}catch(e){say(why(e))}finally{$('e-save').disabled=false}
};
$('cancel').onclick=()=>go(cur==='new'?(draft?.from==='snap'?'snap':'web'):'r-'+cur);

/* clicks */
document.addEventListener('click',async e=>{
  const w=e.target.closest('[data-cook]');
  if(w){const add=w.closest('#a-who');if(add)addCook=w.dataset.cook;else editCook=w.dataset.cook;drawWho(add?'a-who':'e-who',w.dataset.cook);if(!add&&cur==='new'&&draft){draft.by=editCook;keepDraft()}return}
  const tg=e.target.closest('[data-tag]');if(tg){$('q').value=view==='book'&&plain($('q').value).trim()===plain(tg.dataset.tag)?'':tg.dataset.tag;if(view==='book')drawBook();else go('book');return}
  const im=e.target.closest('[data-import]');if(im){$('w-url').value=im.dataset.import;$('w-text').value='';go('web');$('w-go').click();return}
  const so=e.target.closest('[data-sort]');if(so){order=so.dataset.sort;return drawHits()}
  const ad=e.target.closest('[data-add]');if(ad){if(!upMsg){kind=ad.dataset.add;$('file').click()}return}
  const ph=e.target.closest('[data-photo]');if(ph)return openBox(ph.dataset.photo);
  const rc=e.target.closest('[data-uncook]');if(rc)return setCooks({name:rc.dataset.uncook,remove:true});
  const t=e.target.closest('[data-go],[data-do]');if(!t)return;
  if(t.dataset.go)return go(t.dataset.go);
  const r=find(cur),d=t.dataset.do;if(!r)return;
  if(d==='less'||d==='more'){const n=count??+r.makes.n;count=Math.max(1,n+(d==='more'?1:-1));return drawRecipe()}
  if(d==='write')return writeUp(r.id);
  if(d==='askdel'||d==='keep'){delId=d==='askdel'?r.id:null;return drawRecipe()}
  t.disabled=true;
  try{
    if(d==='del'){await api('recipes/'+r.id,'DELETE');setAll(all.filter(x=>x.id!==r.id));rev='';say('Deleted.');go('book')}
    if(d==='tweak'){const x=$('tweak').value.trim();if(!x)return say('Say or type the tweak first.');
      keep(await api('recipes/'+r.id+'/notes','POST',{text:x}));$('tweak').value='';$('tweak').blur();drawRecipe();say('Tweak added.')}
  }catch(x){say(why(x))}finally{t.disabled=false}
});
$('save').onclick=save;$('q').oninput=drawBook;

/* photos: made smaller on the phone first, which also strips the location stored inside them */
async function shrink(bm,max,q){
  const k=Math.min(1,max/Math.max(bm.width,bm.height)),c=document.createElement('canvas');c.width=Math.round(bm.width*k);c.height=Math.round(bm.height*k);
  const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(bm,0,0,c.width,c.height);
  return c.toDataURL('image/jpeg',q).split(',')[1];
}
$('file').onchange=async()=>{
  const files=[...$('file').files].slice(0,20),id=cur,k=kind;$('file').value='';if(!files.length||!find(id))return;
  let done=0,bad='';
  for(const[i,f]of files.entries()){
    upMsg=`Adding photo ${i+1} of ${files.length}…`;if(view==='recipe')drawRecipe();
    try{const bm=await createImageBitmap(f).catch(()=>{throw{message:'This phone could not read that photo. Try a JPEG or PNG.'}});
      let full=await shrink(bm,1600,.82);if(full.length>3.4e6)full=await shrink(bm,1200,.7);
      keep(await api('recipes/'+id+'/photos','POST',{kind:k,full,thumb:await shrink(bm,480,.75)}));bm.close?.();done++}
    catch(e){bad=why(e);if(e?.code==='offline'||e?.code===507)break}
  }
  upMsg='';draw();say(bad?(done?done+' added. ':'')+bad:done>1?done+' photos added.':'Photo added.',bad?9000:4000);
};
const boxPhoto=()=>arr(find(cur)?.photos).find(p=>p.id===boxId);
function openBox(id){
  boxId=id;const p=boxPhoto(),r=find(cur);if(!p)return;
  $('b-img').src=img(p);$('b-img').alt=p.caption||'';$('b-cap').value=p.caption||'';$('b-by').textContent='Added by '+p.by+', '+day(p.at);
  $('b-cover').hidden=cover(r)?.id===p.id;$('b-del').textContent='Delete';$('box').showModal();
}
const boxDo=async f=>{try{keep(await f());draw();return true}catch(e){$('box').close();say(why(e))}};
$('b-close').onclick=async()=>{const p=boxPhoto(),c=$('b-cap').value.trim();if(p&&c!==(p.caption||'')&&!(await boxDo(()=>api('photos/'+p.id,'PATCH',{caption:c}))))return;$('box').close()};
$('b-cover').onclick=async()=>{if(await boxDo(()=>api('recipes/'+cur+'/cover','POST',{photo:boxId}))){$('box').close();say('That is the main photo now.')}};
$('b-del').onclick=async()=>{
  if($('b-del').textContent==='Delete'){$('b-del').textContent='Yes, delete it for good';return}
  if(await boxDo(()=>api('photos/'+boxId,'DELETE'))){$('box').close();say('Photo deleted.')}
};

/* the front door */
function drawDoor(){
  const m=door==='setup'?['Set up the book. This happens once.','Open the book']:door==='join'?['You are invited. Choose a password and the book is yours too.','Join the book']:['Sign in to open the book.','Sign in'];
  $('d-text').textContent=m[0];$('d-go').textContent=m[1];$('d-codebox').hidden=door!=='setup';$('d-namebox').hidden=door==='join';
  $('d-pw').autocomplete=door==='login'?'current-password':'new-password';if(door==='setup'&&!$('d-name').value)$('d-name').value='Stephan';
}
$('d-form').onsubmit=async e=>{
  e.preventDefault();$('d-go').disabled=true;
  try{
    const d=await api(door,'POST',{name:$('d-name').value,password:$('d-pw').value,code:$('d-code').value,token:joinToken});
    $('d-pw').value=$('d-code').value='';joinToken='';enter(d.me);
  }catch(x){say(why(x),9000);if(x.code===410){door='login';drawDoor()}}finally{$('d-go').disabled=false}
};
function enter(name){
  me=name;store.set('me',me);if(/^#j-/.test(location.hash))history.replaceState(null,'','/');
  $('say').value=base=store.get('draft')||'';try{draft=JSON.parse(store.get('web')||'null')}catch{}
  const p=new URLSearchParams(location.search);
  if(p.has('url')||p.has('text')||p.has('title')){ // something shared to the app from another app
    const t=[p.get('title'),p.get('text')].filter(Boolean).join('\n'),u=p.get('url')||t.match(/https?:\/\/\S+/)?.[0]||'',rest=t.replace(u,'').trim();
    $('w-url').value=u;$('w-text').value=rest.length>150?rest:'';history.replaceState(null,'','/#web');
  }
  route();pull();
}

/* settings */
const subNow=async()=>(await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription()??null;
const setCooks=async b=>{try{cookList=await api('cooks','POST',b);$('s-cook').value='';drawCooks()}catch(e){say(why(e))}};
const drawCooks=()=>{$('s-cooks').innerHTML=cookList.extra.map(n=>`<span class="row" style="gap:8px">${avatar(n)}${esc(n)} <button class="text" data-uncook="${esc(n)}">Remove</button></span>`).join('')||'<span class="small">Nobody yet.</span>'};
$('s-addcook').onclick=()=>$('s-cook').value.trim()&&setCooks({name:$('s-cook').value.trim()});
async function drawSettings(){
  drawCooks();
  $('s-who').textContent='Signed in as '+me+'.';
  const bt=$('s-push'),t=$('s-note');bt.hidden=true;
  if(!('PushManager'in window)||!('Notification'in window)){t.textContent=apple?'On an iPhone, add the app to your Home Screen first. Then open it from there and come back to this page.':'This browser cannot show notifications.';return}
  if(Notification.permission==='denied'){t.textContent="Notifications are blocked for this app in your phone's settings.";return}
  const on=await subNow().catch(()=>null);bt.hidden=false;bt.dataset.on=on?'1':'';
  t.textContent=on?'This phone tells you when the other person adds a recipe.':'Get told when the other person adds a recipe.';bt.textContent=on?'Turn off on this phone':'Turn on for this phone';
}
$('s-push').onclick=async()=>{
  const bt=$('s-push');bt.disabled=true;
  try{
    if(bt.dataset.on){const x=await subNow();if(x){await api('push','POST',{off:true,sub:{endpoint:x.endpoint}});await x.unsubscribe()}}
    else if(await Notification.requestPermission()==='granted'){
      const{key}=await api('push'),w=await navigator.serviceWorker.ready;
      const raw=Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
      await api('push','POST',{sub:(await w.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:raw})).toJSON()});say('Notifications are on.');
    }
  }catch(e){say(e?.code&&e.message&&typeof e.code!=='number'||e?.code>=400?why(e):'Notifications could not be turned on for this phone.')}
  finally{bt.disabled=false;drawSettings()}
};
$('s-invite').onclick=async()=>{
  try{const d=await api('invite','POST',{name:$('s-name').value.trim()});lastInvite=location.origin+'/#j-'+d.token;$('s-link').value=lastInvite;$('s-linkbox').hidden=false;$('s-copy').textContent='Copy the link for '+d.name}catch(e){say(why(e))}
};
$('s-copy').onclick=async()=>{try{await navigator.clipboard.writeText(lastInvite);say('Copied. Send it privately, since whoever opens it first gets in.')}catch{$('s-link').focus();$('s-link').select();say('Press and hold the link to copy it.')}};
$('s-save').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(all,null,2)],{type:'application/json'}));a.download='two-forks-recipes.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)};
$('s-out').onclick=async()=>{
  try{const x=await subNow().catch(()=>null);if(x){await api('push','POST',{off:true,sub:{endpoint:x.endpoint}});await x.unsubscribe()}
    await api('logout','POST',{});await window.caches?.delete('twoforks-photos').catch(()=>{});for(const k of['book','me','draft','web'])localStorage.removeItem('ck-'+k);location.href='/'}catch(e){say(why(e))}
};

/* start */
navigator.serviceWorker?.register('/sw.js').catch(()=>{});
navigator.serviceWorker?.addEventListener('message',e=>{if(e.data?.go&&me){go(e.data.go);pull()}});
addEventListener('online',()=>me&&pull());
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&me)pull()});
setInterval(()=>{if(!document.hidden&&me)pull()},20000);
(async()=>{
  const inv=location.hash.match(/^#j-([\w-]+)$/);
  if(inv){door='join';joinToken=inv[1];route();return}
  const last=store.get('me');
  if(last){try{all=JSON.parse(store.get('book')||'[]');loaded=all.length>0}catch{all=[]}enter(last)} // show the saved copy at once, even offline
  try{const d=await api('me');if(d.state==='ok'){if(d.me!==me)enter(d.me)}else{me=null;door=d.state;route()}}
  catch(e){if(!last){route();$('d-text').textContent=why(e)}}
})();
