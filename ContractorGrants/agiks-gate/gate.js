/* AGIKS Gate login page logic. AGIKS. All rights reserved. */
(function () {
  'use strict';
  var G = window.AGIKSGate;
  var $ = function (id) { return document.getElementById(id); };
  var cfg = JSON.parse($('agiks-gate-config').textContent);
  var ROOT = new URL(cfg.root, location.href).href;
  var HERE = location.href.split('#')[0];
  var PANELS = ['ag-loading', 'ag-login', 'ag-scope', 'ag-unsupported'];
  var swCapable = 'serviceWorker' in navigator && window.isSecureContext;
  function noop() {}

  function show(id) {
    PANELS.forEach(function (p) { $(p).hidden = p !== id; });
    $('ag-request').hidden = id === 'ag-scope' || id === 'ag-loading';
  }
  function mailto(id) {
    var first = (cfg.contact.name || '').split(' ')[0];
    var body = [
      first ? 'Hi ' + first + ',' : 'Hi,', '',
      id ? "I'm signed in as " + id + ' and need access to ' + cfg.title + ':' : "I'd like access to " + cfg.title + ':',
      HERE, '', 'Name:', 'Organization:', 'Role:', "How I'll use it:", '', 'Thanks,'
    ].join('\r\n');
    return 'mailto:' + cfg.contact.email + '?subject=' + encodeURIComponent('Access request: ' + cfg.title) + '&body=' + encodeURIComponent(body);
  }
  function copy(text, btn) {
    var label = btn.textContent;
    var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = label; }, 1600); };
    var legacy = function () {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) { /* nothing else to try */ }
      ta.remove(); done();
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, legacy);
    else legacy();
  }
  function tellSW() {
    try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'agiks-gate:refresh' }); }
    catch (e) { /* no worker yet */ }
  }
  // Registers the service worker that decrypts this deliverable; resolves true once it's active.
  // Started as soon as the page loads, so a browser that blocks workers is caught before sign-in.
  var swP = null;
  function ensureSW() {
    if (swP) return swP;
    if (!swCapable) return (swP = Promise.resolve(false));
    swP = navigator.serviceWorker.register(ROOT + 'agiks-gate-sw.js', { scope: ROOT, updateViaCache: 'none' })
      .then(function (reg) {
        var w = reg && (reg.installing || reg.waiting || reg.active);
        if (!w) return false; // registration silently refused
        if (reg.active && reg.active.state === 'activated') return true;
        return new Promise(function (resolve) {
          var t = setTimeout(function () { resolve(!!reg.active); }, 10000);
          function check() {
            if (reg.active && reg.active.state === 'activated') { clearTimeout(t); resolve(true); }
            else if (w.state === 'redundant' && !reg.active) { clearTimeout(t); resolve(false); }
          }
          w.addEventListener('statechange', check);
          check();
        });
      })
      .catch(function () { return false; });
    return swP;
  }
  // At most two automatic reloads per page per 20 s, so a broken state can't loop.
  function reloadOK() {
    var k = 'agiks-gate:reload:' + location.pathname, now = Date.now(), v = [];
    try { v = JSON.parse(sessionStorage.getItem(k) || '[]').filter(function (t) { return now - t < 20000; }); } catch (e) { v = []; }
    if (v.length >= 2) return false;
    v.push(now);
    try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { return false; }
    return true;
  }

  // Invite links: #id=<access ID>&for=<partner name> fills in the access ID and shows "Prepared for <name>".
  // A fragment never leaves the browser, so partner names stay out of the repo and out of server logs.
  var INVITE = (function () {
    var out = {}, h = location.hash.replace(/^#/, '');
    if (!h) return out;
    try { new URLSearchParams(h).forEach(function (v, k) { out[k] = v; }); } catch (e) { return {}; }
    return out;
  })();
  (function preparedFor(name) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!name) return;
    var box = document.querySelector('.ag-partner');
    if (!box) {
      var body = document.querySelector('.ag-body');
      box = document.createElement('div');
      box.className = 'ag-partner';
      body.insertBefore(box, body.firstChild);
    }
    box.textContent = '';
    var p = document.createElement('p'), lead = document.createElement('span'), nm = document.createElement('span');
    p.className = 'ag-partner-text'; lead.className = 'ag-partner-lead'; nm.className = 'ag-partner-name';
    lead.textContent = 'Prepared for'; nm.textContent = name;
    p.appendChild(lead); p.appendChild(document.createTextNode(' ')); p.appendChild(nm); box.appendChild(p);
  })(INVITE['for']);

  function showLogin(note, prefill) {
    $('ag-note').textContent = note || '';
    $('ag-note').hidden = !note;
    $('ag-error').hidden = true;
    if (!prefill && INVITE.id) prefill = G.normId(INVITE.id).slice(0, 64);
    if (prefill && !$('ag-id').value) $('ag-id').value = prefill;
    show('ag-login');
    try { ($('ag-id').value ? $('ag-pw') : $('ag-id')).focus(); } catch (e) { /* not focusable yet */ }
  }
  function showScope(s) {
    $('ag-scope-id').textContent = s.id;
    $('ag-scope-request').href = mailto(s.id);
    show('ag-scope');
  }
  function unsupported(why) {
    if (why === 'insecure') $('ag-unsupported-why').textContent = 'This page has to be opened over https.';
    show('ag-unsupported');
  }
  function error(msg) {
    $('ag-error').textContent = msg;
    $('ag-error').hidden = false;
  }

  $('ag-request-btn').href = mailto();
  $('ag-mail').href = mailto();
  $('ag-copy').addEventListener('click', function () { copy(cfg.contact.email, this); });
  $('ag-newtab').href = HERE;
  $('ag-copylink').addEventListener('click', function () { copy(HERE, this); });
  $('ag-show').addEventListener('click', function () {
    var pw = $('ag-pw'), on = pw.type === 'password';
    pw.type = on ? 'text' : 'password';
    this.textContent = on ? 'Hide' : 'Show';
    this.setAttribute('aria-pressed', String(on));
  });
  $('ag-switch').addEventListener('click', function () {
    G.delSession(ROOT).catch(noop).then(function () { tellSW(); $('ag-id').value = ''; showLogin(''); });
  });

  $('ag-login').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var id = $('ag-id').value, pw = $('ag-pw').value, btn = $('ag-submit');
    if (!G.normId(id) || !G.normPw(pw)) return error('Enter your access ID and password.');
    btn.disabled = true;
    btn.textContent = 'Unlocking…';
    $('ag-error').hidden = true;
    try {
      var kr = await G.fetchKeyring(ROOT);
      var scopes = await G.unlock(kr, cfg.site, id, pw);
      var m = await G.loadManifests(ROOT, kr, cfg.site, scopes);
      var now = Date.now();
      var rem = $('ag-remember');
      var keep = !!(rem && rem.checked) && cfg.rememberDays > 0;
      var s = {
        v: 1, site: cfg.site, id: G.normId(id), build: kr.build, keys: m.keys, map: m.map, created: now,
        expires: now + (keep ? cfg.rememberDays * 864e5 : cfg.sessionHours * 36e5),
        ui: { badge: cfg.badge, notice: cfg.notice, pageOnly: cfg.pageOnlyData === true }
      };
      await G.putSession(ROOT, s);
      tellSW();
      if (!G.lookup(m.map, cfg.page)) {
        btn.disabled = false; btn.textContent = 'Sign in';
        return showScope(s);
      }
      if (!(await ensureSW())) return unsupported('sw');
      tellSW();
      reloadOK();
      location.reload();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = 'Sign in';
      var code = (e && e.code) || '';
      if (code === 'BAD_LOGIN') error("That access ID and password don't match.");
      else if (code === 'NETWORK' || code === 'KEYRING') error("Couldn't load the access list. Check your connection and try again.");
      else if (/^HTTP_404/.test(code)) error("This deliverable is mid-update. Try again in a few minutes.");
      else error('Something went wrong (' + (code || (e && e.name) || 'error') + '). Try again, or email ' + cfg.contact.email + '.');
      try { $('ag-pw').select(); } catch (x) { /* ignore */ }
    }
  });

  async function start() {
    if (!G || !window.crypto || !crypto.subtle || !window.isSecureContext) return unsupported('insecure');
    if (!swCapable) return unsupported('sw');
    var s = null, kr = null, note = '', prev = '';
    try { s = await G.getSession(ROOT); } catch (e) { return unsupported('storage'); }
    try { kr = await G.fetchKeyring(ROOT); } catch (e) { kr = null; }
    if (s) {
      var stale = !!s.stale || !!(kr && kr.build !== s.build);
      if (stale || !s.expires || s.expires < Date.now()) {
        note = stale ? 'This deliverable was updated. Please sign in again.' : 'Your session ended. Please sign in again.';
        prev = s.id;
        await G.delSession(ROOT).catch(noop);
        s = null;
      }
    }
    if (!s) {
      showLogin(note, prev);
      ensureSW().then(function (ok) { if (!ok) unsupported('sw'); });
      return;
    }
    if (!G.lookup(s.map, cfg.page)) return showScope(s);
    // Signed in and this page is in scope, but the login page is showing: the service worker
    // isn't serving this tab yet (first visit since signing in elsewhere, or a hard refresh).
    if (!(await ensureSW())) return unsupported('sw');
    if (reloadOK()) { tellSW(); location.reload(); return; }
    await G.delSession(ROOT).catch(noop);
    showLogin('Something went wrong opening this page. Please sign in again.', s.id);
  }
  start();
})();
