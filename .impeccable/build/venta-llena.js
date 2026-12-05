(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  [...document.querySelectorAll('nav button')].find((b) => b.textContent.trim().startsWith('Venta'))?.click();
  await wait(900);
  const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const click = (label) => document.querySelector(`button[aria-label="${label}"]`)?.click();
  click('Agregar una General'); click('Agregar una General'); click('Agregar una VIP');
  await wait(400);
  const find = (t) => [...document.querySelectorAll('input')].find((i) => i.closest('label')?.textContent.trim().startsWith(t));
  set(find('Nombre y apellido'), 'Marcos Ayala'); set(find('Documento'), '4318275');
  await wait(300);
  const rec = [...document.querySelectorAll('input')].find((i) => i.closest('label')?.textContent.includes('Recibido')); if (rec) set(rec, '500000');
  await wait(300);
})()
