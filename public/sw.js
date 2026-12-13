// The worker contains its own fallback. Never persist account data or camp schedules.
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || /^\/(api|auth|admin)(\/|$)/.test(url.pathname)) return;

  event.respondWith(fetch(request).catch(() => new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#1B4332">
<title>Connection lost | CampFit</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fefcf3;color:#1b4332;font:1.1rem/1.5 system-ui}
main{max-width:25rem;padding:1.5rem}h1{line-height:1.15}button{font:inherit;background:#1b4332;color:white;padding:.75rem 1.5rem;border:none;border-radius:1rem}
</style>
<main><strong>CampFit</strong>
<h1>We couldn’t connect</h1>
<p>Reconnect to check current dates, prices and saved camps.</p>
<button onclick="location.reload()">Try again</button>
</main></html>`, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  })));
});
