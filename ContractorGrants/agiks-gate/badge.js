/* AGIKS Gate: small "signed in" badge with Sign out, added to decrypted pages.
   Shrinks to a lock icon after a few seconds so it stays out of the way of map controls.
   AGIKS. All rights reserved. */
(function () {
  'use strict';
  var me = document.currentScript;
  if (!me || window.__agiksGateBadge) return;
  window.__agiksGateBadge = true;
  var pos = (me.getAttribute('data-pos') || 'top-center').split('-');
  var id = me.getAttribute('data-id') || '';
  var notice = me.getAttribute('data-notice') || '';
  var ROOT = new URL('../', me.src).href;

  function signOut() {
    var done = function () {
      try { if (navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'agiks-gate:refresh' }); } catch (e) { /* none */ }
      location.reload();
    };
    var req = indexedDB.open('agiks-gate', 1);
    req.onupgradeneeded = function () { req.result.createObjectStore('sessions'); };
    req.onerror = done;
    req.onsuccess = function () {
      var db = req.result, tx = db.transaction('sessions', 'readwrite');
      tx.objectStore('sessions').delete(ROOT);
      tx.oncomplete = tx.onerror = tx.onabort = function () { db.close(); done(); };
    };
  }

  function mount() {
    var host = document.createElement('div');
    host.setAttribute('data-agiks-gate', 'badge');
    host.style.cssText = 'position:fixed;z-index:2147483000;' +
      (pos[0] === 'bottom' ? 'bottom:8px;' : 'top:8px;') +
      (pos[1] === 'left' ? 'left:8px;' : pos[1] === 'right' ? 'right:8px;' : 'left:50%;transform:translateX(-50%);');
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.innerHTML =
      '<style>' +
      '.b{display:flex;align-items:center;gap:8px;font:12px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;' +
      'background:rgba(22,27,24,.82);color:#fff;border-radius:999px;padding:5px 6px 5px 10px;box-shadow:0 2px 10px rgba(0,0,0,.25);' +
      '-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);white-space:nowrap}' +
      'svg{flex:none}b{font-weight:600}' +
      'button{font:inherit;color:#fff;background:rgba(255,255,255,.14);border:0;border-radius:999px;padding:4px 9px;cursor:pointer}' +
      'button:hover{background:rgba(255,255,255,.26)}button.x{background:none;padding:2px 6px;opacity:.7}' +
      '.b.c{padding:6px;cursor:pointer;opacity:.7}.b.c:hover{opacity:1}.b.c span,.b.c button{display:none}' +
      '@media print{.b{box-shadow:none}}' +
      '</style>' +
      '<div class="b" role="status" tabindex="0"><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm-3 8V7a3 3 0 0 1 6 0v3H9z"/></svg>' +
      '<span>Restricted · <b></b></span><button type="button" class="o">Sign out</button><button type="button" class="x" aria-label="Collapse">×</button></div>';
    var box = root.querySelector('.b');
    root.querySelector('b').textContent = id;
    box.title = 'Signed in as ' + id + (notice ? '. ' + notice : '');
    box.setAttribute('aria-label', 'Restricted deliverable, signed in as ' + id);
    root.querySelector('.o').addEventListener('click', function (e) { e.stopPropagation(); signOut(); });
    var timer = null;
    function collapse() { box.classList.add('c'); }
    function expand() { clearTimeout(timer); box.classList.remove('c'); }
    root.querySelector('.x').addEventListener('click', function (e) { e.stopPropagation(); clearTimeout(timer); collapse(); });
    box.addEventListener('click', function () { if (box.classList.contains('c')) { expand(); timer = setTimeout(collapse, 6000); } });
    box.addEventListener('keydown', function (e) { if (e.key === 'Enter' && box.classList.contains('c')) expand(); });
    box.addEventListener('mouseenter', expand);
    box.addEventListener('mouseleave', function () { clearTimeout(timer); timer = setTimeout(collapse, 2500); });
    timer = setTimeout(collapse, 4000);
    document.body.appendChild(host);
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
