/* AGIKS Gate service worker: decrypts protected files for a signed-in partner, inside this site only.
   AGIKS. All rights reserved. */
'use strict';
importScripts('agiks-gate/core.js');
var G = self.AGIKSGate;
var ROOT = self.registration.scope;
var ROOT_PATH = new URL(ROOT).pathname;
var mem = { state: 'unknown', sess: null, keys: {} };
var loading = null;

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'agiks-gate:refresh') mem = { state: 'unknown', sess: null, keys: {} };
});

function current(force) {
  if (!force && mem.state !== 'unknown') return Promise.resolve(mem.sess);
  if (!force && loading) return loading;
  loading = (async function () {
    var s = null;
    try { s = await G.getSession(ROOT); } catch (e) { s = null; }
    if (s && (s.stale || !s.expires || s.expires < Date.now())) s = null;
    mem = { state: s ? 'on' : 'none', sess: s, keys: {} };
    return s;
  })();
  var p = loading;
  p.then(function () { if (loading === p) loading = null; }, function () { if (loading === p) loading = null; });
  return p;
}

// The deliverable was rebuilt (new keys) or the session is otherwise unusable: let the login page say so.
async function markStale(s) {
  try { s.stale = true; await G.putSession(ROOT, s); } catch (e) { /* storage gone */ }
  mem = { state: 'none', sess: null, keys: {} };
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET' && req.method !== 'HEAD') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.indexOf(ROOT_PATH) !== 0) return;
  var rel;
  try { rel = decodeURIComponent(url.pathname.slice(ROOT_PATH.length)); } catch (e) { return; }
  if (rel === 'agiks-gate-sw.js' || rel.indexOf('agiks-gate/') === 0) return;
  var nav = req.mode === 'navigate';
  if (!nav && mem.state === 'none') return;
  event.respondWith(serve(req, url, rel, nav));
});

async function serve(req, url, rel, nav) {
  var s = await current(nav);
  if (!s) return fetch(req);
  if (nav) {
    try {
      var kr = await G.fetchKeyring(ROOT);
      if (kr.build !== s.build) { await markStale(s); return fetch(req); }
    } catch (e) { /* offline or keyring unreachable: keep the session */ }
  }
  var hit = G.lookup(s.map, rel);
  if (!hit) return fetch(req);
  if (hit.redirect) {
    var to = new URL(url.href);
    to.pathname += '/';
    return Response.redirect(to.href, 301);
  }
  // pageOnlyData: a data file typed into the address bar (or opened in a new tab) is refused; the site's
  // own pages still load it. A speed bump against casual saving, not a lock: page scripts can still read it.
  if (nav && s.ui && s.ui.pageOnly && !/^text\/html/i.test(hit.ent.t)) return pageOnly();
  try {
    var sid = hit.ent.s;
    var key = mem.keys[sid] || (mem.keys[sid] = await G.aesKey(s.keys[sid]));
    var body = await G.openFile(ROOT, s.site, s.build, hit.path, hit.ent, key);
    if (/^text\/html/i.test(hit.ent.t)) body = G.injectBadge(body, ROOT, s);
    return new Response(req.method === 'HEAD' ? null : body, {
      status: 200,
      headers: { 'Content-Type': hit.ent.t, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
    });
  } catch (e) {
    var code = (e && e.code) || '';
    if (code === 'HTTP_404' || code === 'DECRYPT') await markStale(s);
    if (nav) return fetch(req);
    return new Response('', { status: code === 'NETWORK' ? 503 : 404, statusText: 'AGIKS Gate ' + (code || 'error') });
  }
}

function pageOnly() {
  var html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex, nofollow"><title>Not available</title>' +
    '<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:12vh 24px;color:#1e2a30;background:#f6f7f6}' +
    'main{max-width:34rem;margin:auto}h1{font-size:22px;margin:0 0 8px}a{color:inherit}' +
    '@media (prefers-color-scheme:dark){body{color:#e4eaed;background:#11181d}}</style></head><body><main>' +
    '<h1>This file opens only inside the map</h1><p>Data files from this site aren\'t available on their own. ' +
    '<a href="' + ROOT + '">Open the map</a>.</p></main></body></html>';
  return new Response(html, {
    status: 403,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
  });
}
