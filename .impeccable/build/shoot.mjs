// Capturas del panel y de la puerta con el Chrome de Windows (depuración remota en :9333). Se ejecuta con el Node de Windows.
// Uso: node shoot.mjs <urlBase> <carpetaSalida> <ancho> <alto> <claro|oscuro> <documento> <clave> <etiqueta1,etiqueta2,...> [prefijo]
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
const [base, out, w, h, scheme, doc, secret, labels = '', prefix = 'shot', actions = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tgt = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) pending.get(d.id)(d);
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${out}/${prefix}-${name}.png`, Buffer.from(r.result.data, 'base64'));
};
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: +w < 700 });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme === 'oscuro' ? 'dark' : 'light' }] });
await send('Page.navigate', { url: base });
await sleep(1800);
if (doc) {
  await ev(`fetch('/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({organizer:'demo',document:'${doc}',secret:'${secret}'})}).then(r=>r.status)`);
  await send('Page.navigate', { url: base });
  await sleep(1800);
}
if (actions) { await ev(readFileSync(actions, 'utf8')); await sleep(1000); }
await shot('inicio');
for (const label of labels.split(',').filter(Boolean)) {
  const ok = await ev(`(()=>{const b=[...document.querySelectorAll('nav button, button')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(label)}));if(b){b.click();return true}return false})()`);
  await sleep(1200);
  await shot(label.toLowerCase().replace(/[^a-z0-9]+/g, '-') + (ok ? '' : '-NO-ENCONTRADO'));
}
await fetch(`http://127.0.0.1:9333/json/close/${tgt.id}`).catch(() => {});
ws.close();
console.log('ok');
