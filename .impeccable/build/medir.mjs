// Mide scroll y desbordes por pantalla. Uso: node medir.mjs <url> <ancho> <alto> <doc> <clave> <etiqueta1,etiqueta2,...>
const [base, w, h, doc, secret, labels] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tgt = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) pending.get(d.id)(d); };
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: +w < 700 });
await send('Page.navigate', { url: base }); await sleep(1800);
await ev(`fetch('/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({organizer:'demo',document:'${doc}',secret:'${secret}'})}).then(r=>r.status)`);
await send('Page.navigate', { url: base }); await sleep(1800);
const probe = `(()=>{
  const d=document.scrollingElement; const out={docScroll:d.scrollHeight-d.clientHeight, docX:d.scrollWidth-d.clientWidth, inner:window.innerHeight};
  const sc=[];
  for(const el of document.querySelectorAll('body *')){
    const cs=getComputedStyle(el);
    const oy=(cs.overflowY==='auto'||cs.overflowY==='scroll')&&el.scrollHeight>el.clientHeight+1;
    const ox=(cs.overflowX==='auto'||cs.overflowX==='scroll')&&el.scrollWidth>el.clientWidth+1;
    if(oy||ox) sc.push((el.className||el.tagName).toString().slice(0,30)+(oy?' Y+'+(el.scrollHeight-el.clientHeight):'')+(ox?' X+'+(el.scrollWidth-el.clientWidth):''));
  }
  out.internos=sc;
  const r=document.querySelector('.rail'); if(r){const b=r.getBoundingClientRect(); out.rail={top:Math.round(b.top),h:Math.round(b.height),sh:r.scrollHeight,ch:r.clientHeight}}
  const t=document.querySelector('.topbar'); if(t) out.topbarH=Math.round(t.getBoundingClientRect().height);
  return JSON.stringify(out)})()`;
console.log('inicio', await ev(probe));
for (const label of labels.split(',').filter(Boolean)) {
  const ok = await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(label)}));if(b){b.click();return true}return false})()`);
  await sleep(1300);
  console.log(label.padEnd(18), ok ? await ev(probe) : 'NO ENCONTRADO');
}
await fetch(`http://127.0.0.1:9333/json/close/${tgt.id}`).catch(() => {}); ws.close();
