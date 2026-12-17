
import { spawn } from 'node:child_process'; import fs from 'node:fs';
// Re-records tools/demo-snapshot.json from a running `npm run demo` (PORT 8801): node tools/capture-demo.mjs [out.json]
const base='http://127.0.0.1:8801', out=process.argv[2]||new URL('./demo-snapshot.json',import.meta.url).pathname;
const lg=await (await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'admin',password:'admin123'})})).json();
const ch=spawn('/root/.local/bin/chrome-nosandbox',['--headless=new','--remote-debugging-port=9334','--window-size=1440,900','about:blank'],{stdio:'ignore'});
await new Promise(r=>setTimeout(r,2500));
const tabs=await (await fetch('http://127.0.0.1:9334/json')).json();
const ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl); await new Promise(r=>ws.onopen=r);
let id=0; const pend=new Map(); const handlers=[];
ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend.has(m.id)){pend.get(m.id)(m.result||m.error);pend.delete(m.id);} else handlers.forEach(h=>h(m));};
const cdp=(method,params={})=>new Promise(r=>{const i=++id;pend.set(i,r);ws.send(JSON.stringify({id:i,method,params}));});
const ev=async x=>(await cdp('Runtime.evaluate',{expression:x,awaitPromise:true,returnByValue:true})).result?.value;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const snap={}; let writes=0;
handlers.push(async m=>{
  if(m.method==='Page.javascriptDialogOpening'){ cdp('Page.handleJavaScriptDialog',{accept:true,promptText:'demo'}); return; }
  if(m.method!=='Fetch.requestPaused') return;
  const p=m.params, u=new URL(p.request.url);
  if(p.responseStatusCode===undefined){
    if(p.request.method!=='GET'){ writes++; cdp('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,responseHeaders:[{name:'content-type',value:'application/json'}],body:Buffer.from('{"ok":true}').toString('base64')}); }
    else cdp('Fetch.continueRequest',{requestId:p.requestId});
  } else {
    const b=await cdp('Fetch.getResponseBody',{requestId:p.requestId});
    const ct=(p.responseHeaders.find(h=>h.name.toLowerCase()==='content-type')||{}).value||'';
    snap[u.pathname.replace(/^\/api/,'')+u.search]={s:p.responseStatusCode,t:ct,b:b.body,e:b.base64Encoded?1:0};
    cdp('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:p.responseStatusCode,responseHeaders:p.responseHeaders,body:b.body&&(b.base64Encoded?b.body:Buffer.from(b.body).toString('base64'))});
  }
});
await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Fetch.enable',{patterns:[{urlPattern:'*/api/*',requestStage:'Request'},{urlPattern:'*/api/*',requestStage:'Response'}]});
await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`try{sessionStorage.setItem('token',${JSON.stringify(lg.token)});sessionStorage.setItem('role',${JSON.stringify(lg.role)})}catch{}`});
const BAD=/حذف|ابطال|خروج|پاک|بستن|لغو|انصراف|ریست|بازیابی|خاموش|restore/;
const VIEWS=['dashboard','pos','orders','tables','menu','inventory','accounting','reports','crm','settings'];
const load=async()=>{await cdp('Page.navigate',{url:base+'/'}); await sleep(2200);};
const enter=async v=>{await ev(`document.querySelector('#sidebar button[data-view=${v}]')?.click()`); await sleep(1300);};
const labels=async()=>JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.view:not([hidden]) button, .view:not([hidden]) [role=tab], .view:not([hidden]) .tab, .view:not([hidden]) .chip, .view:not([hidden]) select option')].filter(e=>e.offsetParent!==null||e.tagName==='OPTION').map(e=>(e.textContent||'').trim()).filter(t=>t&&t.length<40))`));
const clickLabel=async t=>ev(`(()=>{const e=[...document.querySelectorAll('.view:not([hidden]) button, .view:not([hidden]) [role=tab], .view:not([hidden]) .tab, .view:not([hidden]) .chip')].find(e=>e.offsetParent!==null&&(e.textContent||'').trim()===${JSON.stringify(t)});if(e){e.click();return true}return false})()`);
await load();
for(const v of VIEWS){
  await enter(v);
  const l1=[...new Set(await labels())].filter(t=>!BAD.test(t)).slice(0,40);
  console.log(v,l1.length,Object.keys(snap).length);
  for(const a of l1){
    await enter(v); if(!(await clickLabel(a))) continue; await sleep(900);
    await ev(`document.querySelectorAll('.overlay [class*=close], .overlay button').forEach(()=>0)`);
    const l2=[...new Set(await labels())].filter(t=>!BAD.test(t)&&!l1.includes(t)).slice(0,25);
    for(const b of l2){ await enter(v); await clickLabel(a); await sleep(700); if(await clickLabel(b)) await sleep(700); }
  }
}

// detail pages the click-crawl does not reach
const get=async p=>{const r=await fetch(base+'/api'+p,{headers:{authorization:'Bearer '+lg.token}}); if(!r.ok) return null; const t=r.headers.get('content-type')||''; const buf=Buffer.from(await r.arrayBuffer()); snap[p]={s:200,t,b:buf.toString('base64'),e:1}; return buf.toString();};
for(let i=1;i<=12;i++) for(const p of [`/pos/invoices/${i}`,`/pos/invoices/${i}/receipt`,`/crm/customers/${i}`,`/menu/items/${i}`]) await get(p);
for(const s of ['open','settled','void','all']) for(const q of ['','&today=1']) await get(`/pos/invoices?status=${s}${q}`);
const vs=JSON.parse(await get('/accounting/vouchers/search?page=1&size=50')||'{"rows":[]}'); for(const v of vs.rows.slice(0,40)) await get(`/accounting/vouchers/${v.id}`);
const tl=JSON.parse(await get('/tables')||'[]'); for(const t of (Array.isArray(tl)?tl:tl.tables||[])) if(t.code) await get('/public/menu/'+t.code);
for(const k of Object.keys(snap)) if(/token=undefined|\/invoices\/demo$/.test(k)) delete snap[k];
fs.writeFileSync(out,JSON.stringify(snap));
console.log('keys',Object.keys(snap).length,'writes blocked',writes);
ws.close(); ch.kill(); process.exit(0);
