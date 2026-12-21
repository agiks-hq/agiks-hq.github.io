/* AGIKS Gate runtime core: shared by the login page, the service worker and the badge.
   AGIKS. All rights reserved.

   Crypto (all in the browser, nothing sent anywhere):
   - password -> PBKDF2-SHA256 (per-partner salt, 600k iterations) -> X25519 private key
   - X25519 with the build's ephemeral key -> HKDF-SHA256 -> key that opens the partner's
     slot in keyring.json -> per-scope AES-256-GCM content keys
   - each protected file is AES-256-GCM encrypted (gzip first for text) under its scope key */
(function (root) {
  'use strict';
  var subtle = root.crypto && root.crypto.subtle;
  var te = new TextEncoder();
  var td = new TextDecoder();
  var V = 'agiks-gate/v1';

  /* ---------- bytes ---------- */
  function b64d(s) {
    var bin = atob(s), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function b64e(u) {
    var s = '';
    for (var i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function hex(u) {
    var s = '';
    for (var i = 0; i < u.length; i++) s += (u[i] < 16 ? '0' : '') + u[i].toString(16);
    return s;
  }
  function cat(a, b) {
    var u = new Uint8Array(a.length + b.length);
    u.set(a, 0); u.set(b, a.length);
    return u;
  }
  function fail(code, cause) {
    var e = new Error(code);
    e.code = code;
    if (cause) e.cause = cause;
    return e;
  }

  /* ---------- normalisation (must match agiks-gate.mjs) ---------- */
  function normId(s) { return String(s || '').trim().toLowerCase(); }
  // Passwords ignore case, spaces and dashes so "K7MQ 9XTP..." and "k7mq-9xtp-..." both work.
  function normPw(s) { return String(s || '').normalize('NFC').toLowerCase().replace(/[\s \-‐-―]+/g, ''); }

  /* ---------- primitives ---------- */
  async function sha256hex(str) {
    return hex(new Uint8Array(await subtle.digest('SHA-256', te.encode(str))));
  }
  function idHash(site, id) { return sha256hex(V + '/id/' + site + '/' + normId(id)); }

  async function pbkdf2(pw, salt, iter) {
    var k = await subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iter }, k, 256));
  }
  async function hkdf(ikm, salt, info) {
    var k = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt, info: te.encode(info) }, k, 256));
  }
  function aesKey(raw) { return subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']); }
  async function gcmOpen(key, iv, data, aad) {
    if (key instanceof Uint8Array) key = await aesKey(key);
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: iv, additionalData: te.encode(aad), tagLength: 128 }, key, data));
  }
  async function gunzip(u) {
    var stream = new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* ---------- X25519: native WebCrypto when available, else a TweetNaCl port (public domain) ---------- */
  var PKCS8_X25519 = new Uint8Array([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20]);
  var nativeX = null;

  function gf(init) {
    var r = new Float64Array(16);
    if (init) for (var i = 0; i < init.length; i++) r[i] = init[i];
    return r;
  }
  var _121665 = gf([0xdb41, 1]);
  function car25519(o) {
    var v, c = 1;
    for (var i = 0; i < 16; i++) {
      v = o[i] + c + 65535;
      c = Math.floor(v / 65536);
      o[i] = v - c * 65536;
    }
    o[0] += c - 1 + 37 * (c - 1);
  }
  function sel25519(p, q, b) {
    var t, c = ~(b - 1);
    for (var i = 0; i < 16; i++) {
      t = c & (p[i] ^ q[i]);
      p[i] ^= t;
      q[i] ^= t;
    }
  }
  function pack25519(o, n) {
    var i, j, b, m = gf(), t = gf();
    for (i = 0; i < 16; i++) t[i] = n[i];
    car25519(t); car25519(t); car25519(t);
    for (j = 0; j < 2; j++) {
      m[0] = t[0] - 0xffed;
      for (i = 1; i < 15; i++) {
        m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1);
        m[i - 1] &= 0xffff;
      }
      m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
      b = (m[15] >> 16) & 1;
      m[14] &= 0xffff;
      sel25519(t, m, 1 - b);
    }
    for (i = 0; i < 16; i++) {
      o[2 * i] = t[i] & 0xff;
      o[2 * i + 1] = t[i] >> 8;
    }
  }
  function unpack25519(o, n) {
    for (var i = 0; i < 16; i++) o[i] = n[2 * i] + (n[2 * i + 1] << 8);
    o[15] &= 0x7fff;
  }
  function A(o, a, b) { for (var i = 0; i < 16; i++) o[i] = a[i] + b[i]; }
  function Z(o, a, b) { for (var i = 0; i < 16; i++) o[i] = a[i] - b[i]; }
  function M(o, a, b) {
    var i, j, t = new Float64Array(31);
    for (i = 0; i < 16; i++) for (j = 0; j < 16; j++) t[i + j] += a[i] * b[j];
    for (i = 0; i < 15; i++) t[i] += 38 * t[i + 16];
    for (i = 0; i < 16; i++) o[i] = t[i];
    car25519(o); car25519(o);
  }
  function S(o, a) { M(o, a, a); }
  function inv25519(o, inp) {
    var c = gf(), a;
    for (a = 0; a < 16; a++) c[a] = inp[a];
    for (a = 253; a >= 0; a--) {
      S(c, c);
      if (a !== 2 && a !== 4) M(c, c, inp);
    }
    for (a = 0; a < 16; a++) o[a] = c[a];
  }
  function scalarmult(q, n, p) {
    var z = new Uint8Array(32), x = new Float64Array(80), r, i;
    var a = gf(), b = gf(), c = gf(), d = gf(), e = gf(), f = gf();
    for (i = 0; i < 31; i++) z[i] = n[i];
    z[31] = (n[31] & 127) | 64;
    z[0] &= 248;
    unpack25519(x, p);
    for (i = 0; i < 16; i++) { b[i] = x[i]; d[i] = a[i] = c[i] = 0; }
    a[0] = d[0] = 1;
    for (i = 254; i >= 0; --i) {
      r = (z[i >>> 3] >>> (i & 7)) & 1;
      sel25519(a, b, r); sel25519(c, d, r);
      A(e, a, c); Z(a, a, c); A(c, b, d); Z(b, b, d);
      S(d, e); S(f, a); M(a, c, a); M(c, b, e);
      A(e, a, c); Z(a, a, c); S(b, a); Z(c, d, f);
      M(a, c, _121665); A(a, a, d); M(c, c, a); M(a, d, f); M(d, b, x); S(b, e);
      sel25519(a, b, r); sel25519(c, d, r);
    }
    for (i = 0; i < 16; i++) { x[i + 16] = a[i]; x[i + 32] = c[i]; x[i + 48] = b[i]; x[i + 64] = d[i]; }
    var x32 = x.subarray(32), x16 = x.subarray(16);
    inv25519(x32, x32);
    M(x16, x16, x32);
    pack25519(q, x16);
  }
  function x25519js(scalar, point) {
    var q = new Uint8Array(32);
    scalarmult(q, scalar, point);
    return q;
  }
  async function x25519(scalar, point) {
    if (nativeX !== false && !root.__AGIKS_GATE_FORCE_JS_X25519__) {
      try {
        var priv = await subtle.importKey('pkcs8', cat(PKCS8_X25519, scalar), { name: 'X25519' }, false, ['deriveBits']);
        var pub = await subtle.importKey('raw', point, { name: 'X25519' }, true, []);
        var bits = new Uint8Array(await subtle.deriveBits({ name: 'X25519', public: pub }, priv, 256));
        nativeX = true;
        return bits;
      } catch (e) {
        if (nativeX === true) throw e;
        nativeX = false;
      }
    }
    return x25519js(scalar, point);
  }

  /* ---------- network ---------- */
  async function fetchBytes(url, init) {
    var r;
    try { r = await fetch(url, init || {}); } catch (e) { throw fail('NETWORK', e); }
    if (!r.ok) throw fail('HTTP_' + r.status);
    return new Uint8Array(await r.arrayBuffer());
  }
  async function fetchKeyring(rootURL) {
    var r;
    try { r = await fetch(rootURL + 'agiks-gate/keyring.json', { cache: 'no-cache' }); } catch (e) { throw fail('NETWORK', e); }
    if (!r.ok) throw fail('KEYRING');
    var kr = await r.json();
    if (!kr || kr.v !== 1) throw fail('KEYRING');
    return kr;
  }

  /* ---------- unlocking ---------- */
  // Returns the scope keys this partner holds: [{k: base64 key, m: manifest blob path}].
  async function unlock(kr, site, id, pw) {
    if (!kr || kr.v !== 1 || kr.site !== site) throw fail('KEYRING');
    var h = await idHash(site, id);
    var e = kr.partners && kr.partners[h];
    if (!e) throw fail('BAD_LOGIN');
    var seed = await pbkdf2(normPw(pw), b64d(e.salt), e.iter);
    var epk = b64d(e.epk);
    var kek = await hkdf(await x25519(seed, epk), epk, V + '/kek/' + site);
    var pt;
    try { pt = await gcmOpen(kek, b64d(e.iv), b64d(e.ct), V + '/partner/' + site + '/' + kr.build + '/' + h); }
    catch (x) { throw fail('BAD_LOGIN'); }
    return JSON.parse(td.decode(pt)).s;
  }
  // Opens each scope's manifest; returns {keys: {sid: Uint8Array}, map: {path: {b, t, z, n, s}}}.
  async function loadManifests(rootURL, kr, site, scopes) {
    var keys = {}, map = {};
    for (var i = 0; i < scopes.length; i++) {
      var raw = b64d(scopes[i].k), sid = scopes[i].m;
      keys[sid] = raw;
      var buf = await fetchBytes(rootURL + 'agiks-gate/' + sid);
      var pt = await gcmOpen(raw, buf.subarray(0, 12), buf.subarray(12), V + '/manifest/' + site + '/' + kr.build);
      var m = JSON.parse(td.decode(await gunzip(pt)));
      for (var p in m) { m[p].s = sid; map[p] = m[p]; }
    }
    return { keys: keys, map: map };
  }
  async function openFile(rootURL, site, build, rel, ent, key) {
    var buf = await fetchBytes(rootURL + 'agiks-gate/' + ent.b);
    var pt;
    try { pt = await gcmOpen(key, buf.subarray(0, 12), buf.subarray(12), V + '/file/' + site + '/' + build + '/' + rel); }
    catch (e) { throw fail('DECRYPT', e); }
    return ent.z ? gunzip(pt) : pt;
  }
  // Maps a URL path (relative to the site root) to a manifest entry, the way GitHub Pages resolves paths.
  function lookup(map, rel) {
    if (!map) return null;
    if (rel === '' || rel.charAt(rel.length - 1) === '/') rel += 'index.html';
    if (map[rel]) return { path: rel, ent: map[rel] };
    if (!/\.[^\/]*$/.test(rel)) {
      if (map[rel + '/index.html']) return { redirect: true };
      if (map[rel + '.html']) return { path: rel + '.html', ent: map[rel + '.html'] };
    }
    return null;
  }
  function badgeTag(rootURL, s) {
    var pos = (s.ui && s.ui.badge) || 'top-center';
    if (pos === 'none') return '';
    var esc = function (x) { return String(x).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
    return '<script src="' + esc(rootURL + 'agiks-gate/badge.js') + '" data-pos="' + esc(pos) + '" data-id="' + esc(s.id) +
      '" data-notice="' + esc((s.ui && s.ui.notice) || '') + '" defer></script>';
  }
  function injectBadge(bytes, rootURL, s) {
    var tag = badgeTag(rootURL, s);
    if (!tag) return bytes;
    var html;
    try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { return bytes; }
    var i = html.toLowerCase().lastIndexOf('</body>');
    html = i >= 0 ? html.slice(0, i) + tag + html.slice(i) : html + tag;
    return te.encode(html);
  }

  /* ---------- session store (IndexedDB, one record per deliverable) ---------- */
  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('agiks-gate', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('sessions'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
      r.onblocked = function () { rej(fail('IDB_BLOCKED')); };
    });
  }
  async function idbOp(mode, fn) {
    var db = await idb();
    return new Promise(function (res, rej) {
      var tx = db.transaction('sessions', mode), out, req = fn(tx.objectStore('sessions'));
      req.onsuccess = function () { out = req.result; };
      tx.oncomplete = function () { db.close(); res(out); };
      tx.onerror = tx.onabort = function () { db.close(); rej(tx.error); };
    });
  }
  function getSession(rootURL) { return idbOp('readonly', function (st) { return st.get(rootURL); }); }
  function putSession(rootURL, s) { return idbOp('readwrite', function (st) { return st.put(s, rootURL); }); }
  function delSession(rootURL) { return idbOp('readwrite', function (st) { return st.delete(rootURL); }); }

  root.AGIKSGate = {
    version: '1.0.0',
    b64d: b64d, b64e: b64e, hex: hex, normId: normId, normPw: normPw, idHash: idHash,
    pbkdf2: pbkdf2, hkdf: hkdf, aesKey: aesKey, gcmOpen: gcmOpen, gunzip: gunzip,
    x25519: x25519, x25519js: x25519js,
    fetchKeyring: fetchKeyring, unlock: unlock, loadManifests: loadManifests, openFile: openFile,
    lookup: lookup, injectBadge: injectBadge,
    getSession: getSession, putSession: putSession, delSession: delSession
  };
})(typeof self !== 'undefined' ? self : globalThis);
