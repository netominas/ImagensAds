// Only handle document navigations. Reports, API responses and credentials are never cached.
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.mode !== 'navigate' || event.request.method !== 'GET' ||
      url.origin !== self.location.origin || !url.pathname.startsWith('/apps/roi/')) return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AK ROI · Sem conexão</title><main><h1>Sem conexão</h1><p>Conecte-se à internet para consultar o relatório.</p><a href="">Tentar novamente</a></main></html>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}}
  )));
});
