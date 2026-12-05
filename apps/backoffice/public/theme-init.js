// Aplica el tema guardado antes de pintar la página, para no mostrar un destello del tema equivocado.
// Va en archivo propio porque la política de contenido (CSP) no permite scripts en línea.
try {
  const t = localStorage.getItem('acceso-theme');
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
} catch (e) {}
