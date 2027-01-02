// Release checks for the seven ISIONXXX apps. See README.md.
//   node ship.js [APP...]   APP: ISIONXXX JOURNAL MEDITATE TRAINING nutrition data-analytics rewire (default: all)
//   node ship.js --shared   only the shared files, compared between the seven (on main, once the other merges landed)
// Serves SITE (default ../../site, one folder per app laid out like GitHub Pages; site.sh makes it) on a free local
// port, drives Chromium through each app, writes out/<APP>.json and exits 1 if anything high-severity turns up.
// high = a crash, a missing file, a broken offline start or a layout break; medium and low are reported, not failed.
'use strict';
const {chromium}=require('playwright');const fs=require('fs'),path=require('path'),http=require('http');
const AXE=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const SITE=path.resolve(process.env.SITE||path.join(__dirname,'../../site')),OUT=path.join(__dirname,'out');
const GH=!!process.env.GITHUB_ACTIONS;
// sample: how each app loads its sample data (the shell has none of its own: it reads the others')
const APPS={ISIONXXX:{},JOURNAL:{sample:"document.querySelector('[data-a=sample]').click()"},MEDITATE:{sample:"document.querySelector('[data-a=sample]').click()"},
  TRAINING:{sample:"document.querySelector('[data-a=sample]').click()"},nutrition:{sample:"doAct('demo')"},'data-analytics':{sample:'sample()'},rewire:{sample:"document.querySelector('[data-a=sample]').click()"}};
const SHARED=['ui.js','ui.css','sync.js','db.js'];
// deliberate product choices, not bugs: zoom is turned off at the owner's request
const ACCEPTED=[/meta-viewport/];
// the CDN, fonts and video hosts are blocked so every run sees the same thing (the apps must start without them)
const EXT=/cdnjs|jsdelivr|fonts\.g|youtube|ytimg|googleapis|gstatic/;
const JUST=process.argv.includes('--shared'),only=process.argv.slice(2).filter(a=>a!=='--shared'),bad=only.filter(a=>!APPS[a]);
if(bad.length){console.error(`unknown app: ${bad.join(', ')} (one of ${Object.keys(APPS).join(' ')})`);process.exit(2)}

// a static server like GitHub Pages: a folder answers with its index.html, and without a trailing slash redirects
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json',
  '.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8'};
// no signal (the offline check): every connection is dropped. context.setOffline alone doesn't reach a service worker's
// own requests, so a file missing from its cache would still load from here and the check would pass anyway
let OFFLINE=false;
function serve(root){return new Promise(res=>{const s=http.createServer((q,r)=>{if(OFFLINE){q.socket.destroy();return}let u;try{u=decodeURIComponent(new URL(q.url,'http://x').pathname)}catch{r.writeHead(400);return r.end()}
  let f=path.join(root,u);if(f!==root&&!f.startsWith(root+path.sep)){r.writeHead(403);return r.end()}
  fs.stat(f,(e,st)=>{if(!e&&st.isDirectory()){if(!u.endsWith('/')){r.writeHead(301,{Location:u+'/'});return r.end()}f=path.join(f,'index.html')}
    fs.readFile(f,(e2,b)=>{if(e2){r.writeHead(404,{'content-type':'text/plain'});return r.end('not found')}
      r.writeHead(200,{'content-type':MIME[path.extname(f)]||'application/octet-stream','cache-control':'no-cache'});r.end(b)})})});
  s.listen(0,'127.0.0.1',()=>res(s))})}
// load, then the network goes quiet (blocked hosts fail at once), then ms more for the app's own timers
const settle=async(p,ms)=>{await p.waitForLoadState('load').catch(()=>{});await p.waitForLoadState('networkidle',{timeout:5000}).catch(()=>{});await p.waitForTimeout(ms)};

(async()=>{
  if(!fs.existsSync(SITE)){console.error(`no site at ${SITE}: run site.sh first, or set SITE`);process.exit(2)}
  fs.mkdirSync(OUT,{recursive:true});
  const srv=await serve(SITE),BASE=`http://127.0.0.1:${srv.address().port}/`;
  const b=JUST?null:await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{});
  const all=[],EDGES={};   // EDGES: each page's header, left and right, at 1440 px (the page width check, below)
  // the shared files must be byte-identical in every app (ARCHITECTURE.md: a copy that drifts is a bug)
  {const R={app:'shared files',issues:[],notes:[]};all.push(R);const have=Object.keys(APPS).filter(a=>fs.existsSync(path.join(SITE,a)));
    if(have.length<Object.keys(APPS).length)R.notes.push('not in the site: '+Object.keys(APPS).filter(a=>!have.includes(a)).join(', '));
    // each shared file's copies, grouped by content: [file, [[hash, apps], ...]] for the files that differ
    const hash=p=>fs.existsSync(p)?require('crypto').createHash('md5').update(fs.readFileSync(p)).digest('hex').slice(0,8):'missing';
    const differ=()=>SHARED.map(f=>{const by={};for(const a of have)(by[hash(path.join(SITE,a,f))]??=[]).push(a);return [f,Object.entries(by).sort((x,y)=>y[1].length-x[1].length)]}).filter(([,v])=>v.length>1);
    // the other apps' Content Security Policy problems (a cloned app, not this checkout): a change to it lands the same way
    const csp=()=>have.filter(a=>!fs.lstatSync(path.join(SITE,a)).isSymbolicLink()&&require('./csp.js').app(path.join(SITE,a),a).length);
    let d=differ(),c=csp();
    // on main, a change to the shared files (or to every page's policy) lands as seven merges a minute or so apart, and
    // the run of an early merge finds the apps not merged yet still on the old copy. So there the other apps' main is
    // fetched again every 2 minutes, up to 3 times, before it counts: a copy that still differs after that is real
    if((d.length||c.length)&&process.env.BRANCH==='main'){const wait=+(process.env.DRIFT_WAIT||120),tries=+(process.env.DRIFT_TRIES||3);
      for(let i=1;i<=tries&&(d.length||c.length);i++){console.log(`${d.length?'shared files differ':'another app\'s policy is out of date'} on main: fetching the other apps' main again in ${wait} s (${i} of ${tries})`);
        await new Promise(r=>setTimeout(r,wait*1000));
        for(const a of have){const dir=path.join(SITE,a);if(fs.lstatSync(dir).isSymbolicLink()||!fs.existsSync(path.join(dir,'.git')))continue;
          try{require('child_process').execSync(`git -C "${dir}" fetch -q origin main && git -C "${dir}" reset -q --hard FETCH_HEAD`,{stdio:'ignore'})}catch(e){console.log(`could not fetch ${a}: ${e.message.split('\n')[0]}`)}}
        d=differ();c=csp();if(!d.length&&!c.length)R.notes.push(`they matched once the other apps' merges landed (${i*wait} s)`)}}
    for(const [f,v] of d)R.issues.push({sev:'high',area:'drift',msg:`${f} differs: ${v.map(([k,a])=>`${a.join(', ')} (${k})`).join(' vs ')}`});
    // Settings › Appearance › Dark is the device's dark, copied: the two blocks in ui.css (and their Increase
    // Contrast forms) must hold the same colours (ARCHITECTURE.md, 2c)
    if(have.length){const css=fs.readFileSync(path.join(SITE,have[0],'ui.css'),'utf8'),get=re=>(css.match(re)||[])[1]?.trim();
      const pairs=[['dark',/@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme=light\]\)\{([^}]*)\}\}/,/\n:root\[data-theme=dark\]\{([^}]*)\}/],
        ['dark, Increase Contrast',/@media \(prefers-contrast:more\) and \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme=light\]\)\{([^}]*)\}\}/,/@media \(prefers-contrast:more\)\{:root\[data-theme=dark\]\{([^}]*)\}\}/]];
      for(const [n,a,b2] of pairs){const x=get(a),y=get(b2);if(!x||!y||x!==y)R.issues.push({sev:'high',area:'appearance',msg:`ui.css: the ${n} colours for a dark device and for Appearance › Dark ${x&&y?'differ':'are missing'}`})}}}
  for(const [app,cfg] of Object.entries(APPS)){if(JUST||only.length&&!only.includes(app))continue;
    const R={app,issues:[],notes:[]};all.push(R);const I=(sev,area,msg)=>{if(!ACCEPTED.some(x=>x.test(msg))&&!R.issues.some(i=>i.area===area&&i.msg===msg))R.issues.push({sev,area,msg})};
    const DIR=path.join(SITE,app);if(!fs.existsSync(DIR)){I('high','site',`${DIR} is missing`);continue}
    // every page's Content Security Policy: there, before any script, strict, and naming each inline script by the
    // fingerprint it has now (ARCHITECTURE.md 2v; node csp.js --fix brings them up to date)
    require('./csp.js').app(DIR,app).forEach(([f,x])=>I('high','csp',`${f}: ${x}`));
    const mk=async(w,sw)=>{const c=await b.newContext({viewport:{width:w,height:900},hasTouch:w<700,serviceWorkers:sw?'allow':'block'});await c.route(EXT,r=>r.abort());const p=await c.newPage();
      p._errs=[];p._bad=[];p.on('pageerror',e=>p._errs.push(e.message.slice(0,200)));
      p.on('console',m=>{if(m.type()==='error'&&!/net::ERR_FAILED|Failed to load resource/.test(m.text()))p._errs.push('console: '+m.text().slice(0,200))});
      p.on('response',r=>{if(r.status()>=400&&!EXT.test(r.url()))p._bad.push(r.status()+' '+r.url().replace(BASE,''))});p.on('dialog',d=>d.accept());return {c,p}};
    const loadSamples=async p=>{for(const [a,c2] of Object.entries(APPS)){if(!c2.sample)continue;await p.goto(BASE+a+'/');await settle(p,600);
      try{await p.evaluate(c2.sample)}catch(e){I('high','sample',`could not load ${a}'s sample: ${e.message.slice(0,100)}`)}await p.waitForTimeout(1200)}};
    const URL=BASE+app+'/';
    // 0. the shell carries ui.js's unit tests
    if(app==='ISIONXXX'&&fs.existsSync(path.join(DIR,'test/ui.test.html'))){const {c,p}=await mk(1440);await p.goto(URL+'test/ui.test.html');await settle(p,300);
      await p.waitForFunction(()=>window.UI_TEST,null,{timeout:5000}).catch(()=>{});   // the last tests wait for frames
      const u=await p.evaluate(()=>({r:window.UI_TEST,no:[...document.querySelectorAll('#out li.no')].map(li=>li.textContent.slice(0,160))}));
      if(!u.r)I('high','unit','ui.test.html did not finish');else{u.no.forEach(t=>I('high','unit',t));R.notes.push(`ui.js unit tests: ${u.r.pass} passed, ${u.r.fail} failed`)}
      p._errs.forEach(e=>I('high','unit',e));await c.close()}
    // 1. empty device, then sample data, at 390 and 1440 px: errors, failed requests, overflow, accessibility
    for(const w of [390,1440]){const {c,p}=await mk(w);
      await p.goto(URL);await p.evaluate(()=>localStorage.clear());await p.reload();await settle(p,1200);
      const st=async label=>{const o=await p.evaluate(()=>({sw:document.documentElement.scrollWidth,iw:innerWidth,txt:document.body.innerText.length}));
        if(o.sw>o.iw+1)I('high','layout',`${label} @${w}: horizontal overflow ${o.sw}px > ${o.iw}px`);if(o.txt<40)I('high','render',`${label} @${w}: page nearly empty (${o.txt} chars)`);
        await p.evaluate(AXE).catch(()=>{});   // not addScriptTag: the page's Content Security Policy refuses an inline script it doesn't know
        const ax=await p.evaluate(async()=>{try{return (await axe.run(document,{resultTypes:['violations']})).violations.map(v=>({id:v.id,impact:v.impact,n:v.nodes.length,t:v.nodes[0].target.join(' ').slice(0,80)}))}catch(e){return [{id:'axe-failed',impact:'?',n:0,t:e.message}]}});
        ax.forEach(v=>I(v.impact==='critical'||v.impact==='serious'?'medium':'low','a11y',`${label} @${w}: ${v.id} ×${v.n} (${v.impact}) e.g. ${v.t}`))};
      await st('empty');
      if(app==='ISIONXXX'){await loadSamples(p);await p.goto(URL+'#today');await settle(p,2000)}
      else if(cfg.sample){try{await p.evaluate(cfg.sample)}catch(e){I('high','sample',`sample loader failed: ${e.message.slice(0,120)}`)}await settle(p,1200)}
      await st('sample');
      if(w===1440)EDGES[app]=await p.evaluate(()=>{const r=document.querySelector('header.top')?.getBoundingClientRect();return r&&r.width?Math.round(r.left)+'–'+Math.round(r.right)+' px':'no header'});
      // opening the app with its data must not jump: nothing moves after the first frame (ui.css keeps the page hidden
      // until the app has drawn itself). CPU 4x slower, where a slow load shows it; timing varies, so it is reported, not failed
      if(w<700){await p.addInitScript(()=>{window.__cls=0;try{new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)window.__cls+=e.value}).observe({type:'layout-shift',buffered:true})}catch(e){}});
        const cdp=await c.newCDPSession(p);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
        await p.goto(app==='ISIONXXX'?URL+'#today':URL);await settle(p,1500);const cls=await p.evaluate(()=>window.__cls||0);
        await cdp.send('Emulation.setCPUThrottlingRate',{rate:1});
        if(cls>0.05)I('medium','layout',`@${w}: the page jumps while it opens (layout shift ${cls.toFixed(2)}; under 0.1 is good)`)}
      // a touch screen: no labelled control under 30 px (ui.css's touch rules aim for 44; Apple's guideline is 44 pt). What
      // counts is what a finger hits: a control can be drawn thinner and reach past its edges with an ::after
      if(w<700){const small=await p.evaluate(()=>[...document.querySelectorAll('button,a[href],select,input:not([type=checkbox]):not([type=radio]):not([type=hidden]),[role=button]')].filter(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e),a=getComputedStyle(e,'::after');
          const out=(x,y)=>a.content!=='none'&&a.position==='absolute'&&cs.position!=='static'?Math.max(0,-parseFloat(a[x])||0)+Math.max(0,-parseFloat(a[y])||0):0;
          return r.width>0&&r.height>0&&cs.visibility==='visible'&&!e.closest('svg')&&!(e.tagName==='A'&&cs.display==='inline')&&Math.min(r.width+out('left','right'),r.height+out('top','bottom'))<30})
          .map(e=>{const r=e.getBoundingClientRect();return `${(e.getAttribute('aria-label')||e.textContent||e.tagName).trim().replace(/\s+/g,' ').slice(0,28)} ${Math.round(r.width)}×${Math.round(r.height)}`}));
        if(small.length)I('medium','touch',`@${w}: ${small.length} control${small.length>1?'s':''} under 30 px on a touch screen, e.g. ${[...new Set(small)].slice(0,4).join('; ')}`)}
      // a tap must not redo the whole page. Counted in elements and pixels, not milliseconds, so any machine agrees:
      // - drawing the page again with nothing changed keeps every card's element (UI.paint; a running id or a time
      //   in the HTML would make each one look changed, and be replaced, every time)
      // - the page's background picture must not be sized to the whole document: then a card that changes height
      //   changes the picture, and the browser draws every pixel of the page again
      if(w<700&&cfg.sample){const same=await p.evaluate(()=>{if(typeof render!=='function'||!window.UI?.paint)return null;UI.paint.flush();
          const a=[...document.querySelectorAll('#app .card,#top>*>*')];render();return {n:a.length,gone:a.filter(e=>!e.isConnected).length}});
        if(!same)I('medium','perf','the page is not drawn with UI.paint: every tap replaces all of it');
        else if(same.gone)I('medium','perf',`drawing the page again with nothing changed replaced ${same.gone} of its ${same.n} cards (the same data must give the same HTML)`)}
      if(w<700){const bg=await p.evaluate(()=>{const split=v=>{const o=[];let d=0,c='';for(const ch of v){if(ch==='(')d++;if(ch===')')d--;if(ch===','&&!d){o.push(c.trim());c=''}else c+=ch}o.push(c.trim());return o};
          const cs=getComputedStyle(document.body),im=split(cs.backgroundImage),sz=split(cs.backgroundSize);return im.filter((x,i)=>/gradient|url/.test(x)&&/auto/.test(sz[i%sz.length])).length});
        if(bg)I('medium','perf',`@${w}: ${bg} of the page's background pictures stretch over the whole document, so a card changing height redraws every pixel`)}
      // with a mouse: moving it must not restyle the whole page each frame (what a root-level value every element
      // inherits did: the background glow's --gx/--gy, or a ::selection rule that also matched <html>)
      if(w>=1440){await p.mouse.move(5,5);await p.waitForTimeout(400);await b.startTracing(p,{categories:['devtools.timeline']});
        for(let i=0;i<8;i++){await p.mouse.move(20+i*150,300+(i%3)*80);await p.waitForTimeout(40)}await p.waitForTimeout(300);
        const T=JSON.parse(await b.stopTracing()).traceEvents,n=await p.evaluate(()=>document.querySelectorAll('*').length);
        const full=T.filter(e=>e.name==='UpdateLayoutTree'&&(e.args?.elementCount||0)>n*.5).length;
        if(full>=3)I('high','perf',`moving the mouse restyles the whole page: ${full} frames recomputed over half of its ${n} elements`)}
      // the sheets: Settings, opened from the page's ··· (TODAY's own button, an app's menu item), the confirm its red button
      // asks (then Cancel), what the Week button opens, and each page's long sheets (SHEETS below). Each opens in the middle
      // of a wide screen and from the bottom on a phone (a session over the whole screen: a phone, or a window under 600 px
      // tall), nothing in it reaches past its edges, and on a wide screen none is a narrow column more than 1.5 screens long
      // and none as narrow as a confirm scrolls.
      // What this has caught: TODAY's Settings scrolled sideways (a 400 px sheet around 440 px rows); NUTRITION's and LEARN's
      // confirm and weekly review opened in the top-left corner of a wide screen (the CSS reset that zeroes every margin had
      // taken the browser's centring from <dialog>); TODAY's insight sheet was 400 px wide and three screens long on a
      // computer; JOURNAL's Closed field and LEARN's Rosetta code ran past their sheets' edges (1fr columns don't shrink
      // below their content); NUTRITION's cook-along was a sheet with a gap at the top on a phone, not the whole screen
      {const sx=await p.evaluate(async(app)=>{const wait=ms=>new Promise(r=>setTimeout(r,ms)),out=[];
          const open=()=>[...document.querySelectorAll('dialog[open],.modal:not(.hidden)>.box')].pop();
          const shut=x=>{if(!x)return;if(x.tagName==='DIALOG')x.close();else if(typeof closeModal==='function')closeModal()};
          const seen=e=>{const s=getComputedStyle(e);return s.visibility!=='hidden'&&+s.opacity>.05&&!e.closest('[hidden],[inert],[aria-hidden=true]')};
          const at=(name,x)=>{const b=x.getBoundingClientRect(),wide=innerWidth>640,full=x.matches('.ss,.slp')&&(!wide||innerHeight<600);
            if(full?b.top>12||b.height<innerHeight-12:wide?Math.abs(b.left+b.right-innerWidth)>4||Math.abs(b.top+b.bottom-innerHeight)>4:Math.abs(b.bottom-innerHeight)>2)
              out.push(`${name} opens at ${Math.round(b.left)},${Math.round(b.top)} (${Math.round(b.width)}×${Math.round(b.height)} px), not ${full?'over the whole screen':wide?'in the middle of the window':'as a sheet from the bottom'}`);
            if(x.scrollWidth>x.clientWidth+1)out.push(`${name} scrolls sideways: ${x.scrollWidth} px of content in a ${x.clientWidth} px sheet`);
            // anything wider than the sheet (not inside a block that scrolls sideways on purpose, like code)
            let o=0,oe='';for(const e of x.querySelectorAll('*')){const r=e.getBoundingClientRect();if(r.width<1||!seen(e))continue;const d=Math.max(r.right-b.right,b.left-r.left);if(d<=o+1)continue;
              let q=e.parentElement,sc=false;while(q&&q!==x){const t=getComputedStyle(q);if(/(auto|scroll|hidden|clip)/.test(t.overflowX)&&q.scrollWidth>q.clientWidth+1){sc=true;break}q=q.parentElement}
              if(!sc){o=d;oe=e.tagName.toLowerCase()+(typeof e.className==='string'&&e.className?'.'+e.className.split(' ')[0]:'')}}
            if(o>1)out.push(`${name}: ${oe} reaches ${Math.round(o)} px past the sheet's edge`);
            if(innerWidth>=1024&&b.width<600){let sc=x,best=x.scrollHeight-x.clientHeight;
              x.querySelectorAll('*').forEach(e=>{const t=getComputedStyle(e);if(/(auto|scroll)/.test(t.overflowY)&&e.scrollHeight-e.clientHeight>best+4&&e.clientHeight>80){sc=e;best=e.scrollHeight-e.clientHeight}});
              if(sc.scrollHeight>1.5*sc.clientHeight)out.push(`${name} is ${Math.round(b.width)} px wide and ${(sc.scrollHeight/sc.clientHeight).toFixed(1)} screens long in a ${innerWidth} px window`);
              // a sheet as narrow as a confirm holds a sentence and two buttons: if it scrolls on a computer, its content
              // needed a wider sheet (TODAY's insight and Sleep were 400 px confirm-type sheets)
              else if(b.width<=440&&sc.scrollHeight>sc.clientHeight+8)out.push(`${name} is a ${Math.round(b.width)} px sheet that scrolls (${sc.scrollHeight} px in ${sc.clientHeight}) in a ${innerWidth} px window`)}};
          const o=document.querySelector('#today .tset')||[...document.querySelectorAll('button[data-more]')].find(b=>b.textContent.trim()==='Settings');
          if(!o)return ['no Settings button'];o.click();await wait(600);
          const d=[...document.querySelectorAll('dialog[open],.modal:not(.hidden)>.box')].find(x=>x.querySelector('.ui-set'));if(!d)return ['Settings did not open'];
          at('Settings',d);
          const red=d.querySelector('button.ui-danger:not([disabled])');
          if(red){const t=red.textContent.trim();red.click();await wait(600);const cf=[...document.querySelectorAll('dialog.ui-cf[open]')].pop();
            if(!cf)out.push(`Settings' ${t} did not ask first`);else{at(`${t}'s confirm`,cf);cf.querySelector('[data-cf=no]')?.click();await wait(400)}}
          shut(open());await wait(400);
          // the apps' Week button (under the calendar), by its label: TODAY's Your week rows (weekends) are data-act=week
          // too, and each opens an app's review in that app
          const wk=[...document.querySelectorAll('button[data-a=week],button[data-act=week]')].find(b=>b.textContent.trim()==='Week');
          if(wk){wk.click();await wait(700);const s=open();if(!s)out.push('the Week button opened nothing');else{at('the Week sheet',s);shut(s);await wait(300)}}
          // each page's long sheets, by the button that opens them (a ··· menu item opens hidden too). TODAY's insight and Sleep
          // need its own sample of check-ins, the one Settings › Sample data adds
          if(app==='ISIONXXX'&&typeof ciSample==='function'){ciSample();drawToday();await wait(500)}
          const SHEETS={ISIONXXX:[['an insight’s sheet','[data-ins]'],['Sleep','[data-ci=hist]']],JOURNAL:[['the trade form','button[data-a=add]']],
            MEDITATE:[['the session','button[data-a=go]']],TRAINING:[['the workout','button[data-a=go]']],nutrition:[['the cook-along','button[data-act=cook]']],
            'data-analytics':[['Rosetta','button[data-act=rosetta]']],rewire:[['Habits','button[data-a=habits]'],['the urge session','button[data-a=urge]']]}[app]||[];
          // an app's forms share one <dialog>, still open while the last one plays its closing animation: wait it out
          const gone=async()=>{for(let i=0;i<30&&document.querySelector('dialog[open],.modal:not(.hidden)>.box');i++)await wait(100)};
          for(const [name,sel] of SHEETS){const btn=document.querySelector(sel);if(!btn){out.push(`no button for ${name} (${sel})`);continue}
            await gone();const n0=document.querySelectorAll('dialog[open],.modal:not(.hidden)>.box').length;btn.click();await wait(700);
            const s=open();if(!s||document.querySelectorAll('dialog[open],.modal:not(.hidden)>.box').length<=n0){out.push(`${name} did not open`);continue}
            at(name,s);shut(s);await wait(400)}
          return out},app);
        sx.forEach(m=>I('high','layout',`@${w}: ${m}`))}
      p._errs.forEach(e=>I('high','js',`@${w}: ${e}`));[...new Set(p._bad)].forEach(u=>I('high','network',`@${w}: ${u}`));
      await c.close()}
    // 2. manifest, icons and the service worker's precache list point at files that exist
    const file=f=>path.join(DIR,f.replace(/^\.\//,'').split('?')[0]),html=fs.readFileSync(path.join(DIR,'index.html'),'utf8');
    // 2a. every colour comes from the palette in ui.css (ARCHITECTURE.md, decision 2c): a colour written into a page
    // has no dark form and drifts from the palette. Allowed: white and black (the browser's own chrome in the
    // theme-color tags, a candle's core, the stage behind a video)
    {const OWN=/(?<![&\w])#[0-9a-f]{6}\b|rgba?\(\s*\d[^)]*\)/gi,OWN3=/(?<![&\w])#[0-9a-f]{3}\b/gi,OK=/^#(fff|000|ffffff|000000)$/i;
      const own=(t,re)=>[...new Set((t.replace(/url\([^)]*\)/g,'').match(re)||[]).filter(c=>!OK.test(c)).map(c=>c.toLowerCase()))];
      const css=(html.match(/<style[^>]*>[\s\S]*?<\/style>/g)||[]).join('\n');
      const files=[['index.html',own(html,OWN).concat(own(css,OWN3))]];
      for(const f of ['sync.js','db.js','ui.js','personal/style.css','personal/site.js','personal/index.html','personal/affirmation/index.html'])if(fs.existsSync(path.join(DIR,f)))files.push([f,own(fs.readFileSync(path.join(DIR,f),'utf8'),OWN)]);
      for(const [f,bad] of files)if(bad.length)I('medium','colour',`${f} holds ${bad.length} colour${bad.length>1?'s':''} of its own, outside the palette in ui.css: ${bad.slice(0,6).join(' ')}`)}
    // 2b. Settings › Appearance (Auto, Light, Dark): each page's head sets it before the first paint, so a page set to
    // Light or Dark never flashes the device's appearance; and each app's Settings offers it (ARCHITECTURE.md, 2c)
    for(const f of ['index.html','personal/index.html','personal/affirmation/index.html'])if(fs.existsSync(path.join(DIR,f))){
      const h=fs.readFileSync(path.join(DIR,f),'utf8'),head=h.slice(0,h.indexOf('</head>'));
      if(!/localStorage\.getItem\('isx\.theme'\)[^<]*dataset\.theme/.test(head))I('high','appearance',`${f}: the head doesn't set Settings › Appearance before the first paint`)}
    if(app!=='ISIONXXX'&&!html.includes('UI.appearance()'))I('medium','appearance','Settings has no Appearance row (UI.appearance())');
    // 2b'. TODAY's check-ins are read through UI.checkins (ui.js, ARCHITECTURE.md 2q): every record rebuilt with its own
    // types. A page that parses isx.checkin.v1 itself can put a stored field (a restored backup's) into its HTML as it is
    // (TODAY names the key CIK; its one raw read is ciStore, the writer's, which keeps every record as stored)
    {const raw=(html.match(/(?:getItem|read|get)\(\s*(?:['"]isx\.checkin\.v1['"]|CIK)\s*\)/g)||[]).length,own=app==='ISIONXXX'?1:0;
      if(raw>own)I('high','data',`reads TODAY's check-ins (isx.checkin.v1) ${raw-own} time${raw-own>1?'s':''} without UI.checkins()`)}
    // 2b''. no tag the browser fetches from written out plainly in an inline script with a placeholder for its address:
    // now and then, as a page arrives, Chromium's preload scanner reads the middle of a long script as HTML and fetches
    // the placeholder as written (JOURNAL's pictures did, one open in twenty, a 404). Written \x3cimg, it isn't a tag to it
    {const n=[];for(const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g))
        for(const x of m[1].matchAll(/<(?:img|source|video|audio|input|link|script|track|embed)\b[^>]{0,200}?\b(?:src|srcset|href|poster)\s*=\s*["']?[^"'>\s]*\$\{/gi))n.push(x[0].slice(0,48));
      if(n.length)I('high','network',`an inline script writes ${n.length} tag${n.length>1?'s':''} with a \${…} address, which the preload scanner can fetch as written (write its < as \\x3c): ${n.slice(0,3).join(' · ')}`)}
    // 2c. no forced capitals (ARCHITECTURE.md, 2l: Apple's headers are title-style, never all caps)
    {const css=(html.match(/<style[^>]*>[\s\S]*?<\/style>/g)||[]).join('\n')+(app==='ISIONXXX'&&fs.existsSync(path.join(DIR,'ui.css'))?fs.readFileSync(path.join(DIR,'ui.css'),'utf8'):'');
      const n=(css.match(/text-transform:\s*uppercase/g)||[]).length;if(n)I('medium','type',`${n} rule${n>1?'s':''} set text in capitals (text-transform: uppercase)`)}
    const man=(html.match(/<link[^>]+rel=["']manifest["'][^>]*href=["']([^"']+)/)||html.match(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["']manifest/)||[])[1];
    if(!man)I('high','pwa','no <link rel="manifest">');else if(!fs.existsSync(file(man)))I('high','pwa',`manifest ${man} missing`);else{let M;try{M=JSON.parse(fs.readFileSync(file(man),'utf8'))}catch(e){I('high','pwa','manifest is not valid JSON')}
      if(M){['name','short_name','start_url','display','icons'].forEach(k=>{if(!M[k])I('medium','pwa',`manifest has no ${k}`)});
        const sizes=(M.icons||[]).map(i=>i.sizes);if(!sizes.some(s=>/192/.test(s))||!sizes.some(s=>/512/.test(s)))I('medium','pwa',`manifest icons lack 192/512 (${sizes})`);
        for(const ic of M.icons||[]){const f=file(ic.src);if(!fs.existsSync(f)){I('high','pwa',`icon ${ic.src} missing`);continue}
          if(/png$/.test(f)){const buf=fs.readFileSync(f),wd=buf.readUInt32BE(16),ht=buf.readUInt32BE(20);if(ic.sizes&&ic.sizes!=='any'&&ic.sizes!==`${wd}x${ht}`)I('medium','pwa',`icon ${ic.src} is ${wd}x${ht}, manifest says ${ic.sizes}`)}}
        if(!(M.icons||[]).some(i=>/maskable/.test(i.purpose||'')))R.notes.push('no maskable icon')}}
    const ati=(html.match(/<link[^>]+rel=["']apple-touch-icon["'][^>]*href=["']([^"']+)/)||[])[1];if(!ati)I('low','pwa','no apple-touch-icon link');else if(!fs.existsSync(file(ati)))I('high','pwa',`apple-touch-icon ${ati} missing`);
    const swsrc=fs.readFileSync(path.join(DIR,'sw.js'),'utf8'),list=(swsrc.match(/const (?:SHELL|ASSETS) *= *\[([^\]]*)\]/)||[])[1];
    if(!list)I('medium','pwa','could not find the precache list in sw.js');else for(const a of list.match(/'[^']+'/g).map(s=>s.slice(1,-1))){if(a!=='./'&&!fs.existsSync(file(a)))I('high','pwa',`sw.js precaches ${a}, which doesn't exist`)}
    if(man&&list&&!list.includes(man.replace(/^\.\//,'')))I('low','pwa',`manifest ${man} not in the precache list`);
    // 3. offline: the service worker installs, then the app starts with the network off
    {const {c,p}=await mk(390,true);await p.goto(URL);await settle(p,500);
      const ok=await p.evaluate(async()=>{if(!navigator.serviceWorker)return 'no sw api';try{await Promise.race([navigator.serviceWorker.ready,new Promise((_,j)=>setTimeout(()=>j('timeout'),10000))]);return 'ready'}catch(e){return 'not ready: '+e}});
      if(ok!=='ready')I('high','offline',`service worker ${ok}`);else{await p.reload();await settle(p,1000);await c.setOffline(true);OFFLINE=true;p._errs.length=0;
        try{await p.reload({timeout:15000});await p.waitForTimeout(1500);const t=await p.evaluate(()=>document.body.innerText.length);if(t<40)I('high','offline','offline reload shows a nearly empty page');p._errs.forEach(e=>I('high','offline',`offline: ${e}`))}catch(e){I('high','offline','offline reload failed: '+e.message.slice(0,120))}OFFLINE=false}
      await c.close()}
    // 4. corrupted saved data: each key as broken JSON and as a wrong-typed value; the app must still start
    {const {c,p}=await mk(1440);await p.goto(URL);await p.evaluate(()=>localStorage.clear());
      if(app==='ISIONXXX')await loadSamples(p);else{await p.reload();await settle(p,600);if(cfg.sample){try{await p.evaluate(cfg.sample)}catch(e){}await settle(p,1000)}}
      await p.goto(URL);await settle(p,600);
      const snap=await p.evaluate(()=>Object.fromEntries(Object.keys(localStorage).map(k=>[k,localStorage.getItem(k)])));
      for(const k of Object.keys(snap)){if(/sync\.cfg|^isx\.plan\./.test(k))continue;
        for(const v of ['{"broken','42']){await p.evaluate(([k,v,s])=>{for(const x in s)localStorage.setItem(x,s[x]);localStorage.setItem(k,v)},[k,v,snap]);p._errs.length=0;
          await p.reload();await settle(p,app==='ISIONXXX'?1500:700);const t=await p.evaluate(()=>document.body.innerText.length);
          if(p._errs.length||t<40)I('high','robust',`${k} = ${v}: ${p._errs.length?p._errs[0]:'page nearly empty'}`)}}
      await c.close()}
    fs.writeFileSync(path.join(OUT,app+'.json'),JSON.stringify(R,null,1));
  }
  // TODAY and the apps are one width: at 1440 px every page's header has the same edges, or switching pages from the
  // bar at the bottom moves the page under you (TODAY's column once stopped at 1120 px, the apps' at 1408 px)
  {const by={};for(const [a,e] of Object.entries(EDGES))(by[e]??=[]).push(a);const g=Object.entries(by).sort((x,y)=>y[1].length-x[1].length);
    if(g.length>1)all.push({app:'page width',issues:[{sev:'high',area:'layout',msg:`at 1440 px the pages don't line up: ${g.map(([e,a])=>`${a.join(', ')} ${e}`).join(' vs ')}; switching pages from the bar at the bottom moves the page`}],notes:[]});
    else if(g.length>0&&g[0][1].length>1)all.push({app:'page width',issues:[],notes:[`${g[0][1].length} pages line up at 1440 px (${g[0][0]})`]})}
  await b?.close();srv.close();
  // report: a line per app, every issue under it; on GitHub, annotations and a job summary too
  const n=(R,s)=>R.issues.filter(i=>i.sev===s).length,line=R=>`${R.app}: ${n(R,'high')} high, ${n(R,'medium')} medium, ${n(R,'low')} low${R.notes.length?' · '+R.notes.join('; '):''}`;
  const esc=s=>s.replace(/%/g,'%25').replace(/\r/g,'%0D').replace(/\n/g,'%0A');
  for(const R of all){console.log(line(R));for(const i of R.issues){console.log(`  ${i.sev.padEnd(6)} ${i.area.padEnd(8)} ${i.msg}`);
    if(GH&&i.sev!=='low')console.log(`::${i.sev==='high'?'error':'warning'} title=${esc(R.app+' · '+i.area)}::${esc(i.msg)}`)}}
  if(!JUST&&process.env.GITHUB_STEP_SUMMARY){const md=['## Release check','','| App | High | Medium | Low | Notes |','|---|---|---|---|---|',...all.map(R=>`| ${R.app} | ${n(R,'high')||'0 ✓'} | ${n(R,'medium')} | ${n(R,'low')} | ${R.notes.join('; ')} |`),'',
      ...all.filter(R=>R.issues.length).flatMap(R=>[`### ${R.app}`,'',...R.issues.map(i=>`- **${i.sev}** · ${i.area} · ${i.msg.replace(/[|<>]/g,c=>({'|':'\\|','<':'&lt;','>':'&gt;'})[c])}`),''])].join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,md+'\n')}
  const high=all.reduce((s,R)=>s+n(R,'high'),0);
  console.log(high?`\nFAIL: ${high} high-severity issue${high>1?'s':''}`:'\nPASS: no high-severity issues');process.exitCode=high?1:0;
})().catch(e=>{console.error(e);process.exit(2)});
