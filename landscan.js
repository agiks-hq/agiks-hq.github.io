/* AGIKS home: an island drawn from its lidar point cloud (Cuttyhunk Island, Gosnold, MA).
   The PNG named in data-src holds one cell per pixel (data-cell metres, default 2), north up:
   red = height of the top return (0.2 m steps from -1 m, 0 = no return),
   green = that return's height above ground (0.2 m steps), blue = land cover class.
   Every cell becomes a point; ground points are added under trees from the
   height above ground. Source: the AGIKS-psi model of the island. */
(function () {
  'use strict';

  var fig = document.getElementById('island');
  if (!fig) return;
  var canvas = fig.querySelector('canvas');
  var arrow = fig.querySelector('.north');
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function still() { fig.classList.add('is-static'); }

  var gl = null;
  try {
    gl = canvas.getContext('webgl', { antialias: false, alpha: true, depth: true, powerPreference: 'low-power' });
  } catch (e) { gl = null; }
  if (!gl) { still(); return; }

  var CELL = +fig.getAttribute('data-cell') || 2, EXAG = 2.2;

  /* Land cover colors, by class code. Drawn from the AGIKS emblem. */
  var PAL = {
    1: [0x3F, 0x7C, 0xB4],  /* water */
    2: [0xE2, 0xB2, 0x64],  /* beach and bare ground */
    3: [0xF3, 0xE9, 0xD6],  /* rock and structures */
    4: [0x8F, 0xC2, 0xB4],  /* salt marsh, wet meadow */
    5: [0xCD, 0xBB, 0x78],  /* grass */
    6: [0x9C, 0xB0, 0x7C],  /* shrub and vine thicket */
    7: [0x5A, 0xA3, 0x96],  /* broadleaf trees */
    8: [0x2F, 0x7D, 0x86],  /* evergreen trees */
    9: [0xD9, 0x70, 0x4A],  /* dead or dying trees */
    10: [0x8C, 0x6A, 0x3E]  /* ground under woody cover */
  };
  var BG = [0x0F / 255, 0x1E / 255, 0x35 / 255];

  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---- shaders ---- */
  var VS = [
    'attribute vec3 aPos;',
    'attribute vec4 aCol;',            /* rgb = class color, a = height above ground / 25.5 m */
    'uniform mat4 uMVP;',
    'uniform vec3 uBg;',
    'uniform vec2 uDepth;',
    'uniform float uSize;',
    'uniform vec2 uScanDir;',
    'uniform vec2 uScanRange;',
    'uniform float uScan;',
    'varying vec3 vCol;',
    'void main() {',
    '  float s = (dot(aPos.xy, uScanDir) - uScanRange.x) / (uScanRange.y - uScanRange.x);',
    '  float behind = uScan - s;',
    '  if (behind < 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); gl_PointSize = 0.0; vCol = vec3(0.0); return; }',
    '  vec4 p = uMVP * vec4(aPos, 1.0);',
    '  gl_Position = p;',
    '  vec3 c = aCol.rgb;',
    '  float lift = clamp(aCol.a * 25.5 / 18.0, 0.0, 1.0);',
    '  c = mix(c, min(c * 1.28 + 0.05, vec3(1.0)), lift * 0.65);',
    '  float fog = clamp((p.w - uDepth.x) / (uDepth.y - uDepth.x), 0.0, 1.0);',
    '  c = mix(c, uBg, fog * 0.6);',
    '  float glow = exp(-behind * 26.0) * step(uScan, 1.2);',
    '  c = mix(c, vec3(1.0, 0.94, 0.8), glow * 0.8);',
    '  vCol = c;',
    '  gl_PointSize = clamp(uSize / p.w, 1.0, 7.0) * (1.0 + glow * 0.9);',
    '}'
  ].join('\n');

  var FS = [
    'precision mediump float;',
    'varying vec3 vCol;',
    'void main() {',
    '  vec2 q = gl_PointCoord - 0.5;',
    '  if (dot(q, q) > 0.25) discard;',
    '  gl_FragColor = vec4(vCol, 1.0);',
    '}'
  ].join('\n');

  function shader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  var prog, loc = {}, nPts = 0, scanRange = [0, 1];
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { still(); return; }
  ['aPos', 'aCol'].forEach(function (n) { loc[n] = gl.getAttribLocation(prog, n); });
  ['uMVP', 'uBg', 'uDepth', 'uSize', 'uScanDir', 'uScanRange', 'uScan'].forEach(function (n) { loc[n] = gl.getUniformLocation(prog, n); });

  /* ---- small matrix kit (column-major) ---- */
  function perspective(fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  function lookAt(e, t, u) {
    var zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2], l = Math.hypot(zx, zy, zz);
    zx /= l; zy /= l; zz /= l;
    var xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx;
    l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    var yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1];
  }
  function mul(a, b) {
    var o = new Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }

  /* ---- view state ---- */
  var wideMQ = window.matchMedia ? window.matchMedia('(min-width: 56rem)') : { matches: true };
  /* Long side across the frame on wide screens; corner to corner when stacked on a phone. */
  function num(name, dflt) { var v = parseFloat(fig.getAttribute(name)); return isFinite(v) ? v : dflt; }
  var AZ0 = wideMQ.matches ? num('data-az', 2.0) : num('data-az-narrow', 1.2);
  var PITCH0 = wideMQ.matches ? num('data-pitch', 0.7) : num('data-pitch-narrow', 0.78);
  var view = { az: AZ0, pitch: PITCH0, vAz: 0, vPitch: 0 };
  var scan = reduce ? 2 : -0.02, scanStart = 0, SCAN_MS = 2300;
  var dragging = false, lastX = 0, lastY = 0, raf = 0, ready = false;
  var W = 1, H = 1, dpr = 1;
  var fit = null, ext = null;

  function sizeCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (w !== canvas.width || h !== canvas.height) { canvas.width = w; canvas.height = h; }
    if (w !== W || h !== H) fit = null;
    W = w; H = h;
  }

  var FOVY = 0.5, TARGET = [0, 0, 6 * EXAG];
  function matrices(D, sx, sy, az, pitch) {
    var cp = Math.cos(pitch);
    var eye = [TARGET[0] + D * cp * Math.sin(az), TARGET[1] + D * cp * Math.cos(az), TARGET[2] + D * Math.sin(pitch)];
    var P = perspective(FOVY, W / H, D * 0.2, D * 3);
    P[8] -= sx;                                   /* slide the picture across the frame without turning it */
    P[9] -= sy;
    var V = lookAt(eye, TARGET, [0, 0, 1]);
    return { mvp: mul(P, V), V: V, D: D };
  }

  /* Points on the island's outline, used to fit it into the free part of the frame. */
  function outline() {
    var pts = [], step = 3;
    for (var k = 0; k < 32; k++) {
      var a = k / 32 * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a), best = -Infinity, bi = 0;
      for (var i = 0; i < nPts; i += step) {
        var v = pos[3 * i] * dx + pos[3 * i + 1] * dy;
        if (v > best) { best = v; bi = i; }
      }
      pts.push(bi);
    }
    return pts;
  }
  function bbox(D, sx, sy) {
    var m = matrices(D, sx, sy, AZ0, PITCH0).mvp, b = [Infinity, -Infinity, Infinity, -Infinity];
    for (var k = 0; k < ext.length; k++) {
      var i = ext[k], x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
      for (var lift = 0; lift < 2; lift++) {
        var zz = z + lift * 30 * EXAG;          /* allow for the canopy above the outline */
        var cx = m[0] * x + m[4] * y + m[8] * zz + m[12], cy = m[1] * x + m[5] * y + m[9] * zz + m[13], cw = m[3] * x + m[7] * y + m[11] * zz + m[15];
        var nx = cx / cw, ny = cy / cw;
        if (nx < b[0]) b[0] = nx; if (nx > b[1]) b[1] = nx; if (ny < b[2]) b[2] = ny; if (ny > b[3]) b[3] = ny;
      }
    }
    return b;
  }
  /* The free part of the frame: right of the words and above the caption on wide screens. */
  function region() {
    var cw = canvas.clientWidth, ch = canvas.clientHeight, r = canvas.getBoundingClientRect();
    var x0 = 16, x1 = cw - 16, y0 = 12, y1 = ch - 12;
    if (wideMQ.matches) {
      var nav = document.querySelector('.site-nav'), lede = document.querySelector('.hero .lede'), cap = fig.querySelector('.island-cap');
      if (nav) y0 = Math.max(y0, nav.getBoundingClientRect().bottom - r.top + 16);
      if (lede) x0 = Math.max(cw * 0.3, lede.getBoundingClientRect().right - r.left + 32);
      if (cap) y1 = Math.min(y1, cap.getBoundingClientRect().top - r.top - 28);
      x1 = cw - Math.max(24, cw * 0.035);
    }
    return [x0 / cw * 2 - 1, x1 / cw * 2 - 1, 1 - y1 / ch * 2, 1 - y0 / ch * 2];
  }
  function toNdc(rect, r, pad) {
    var cw = canvas.clientWidth, ch = canvas.clientHeight;
    return [(rect.left - r.left - pad) / cw * 2 - 1, (rect.right - r.left + pad) / cw * 2 - 1,
      1 - (rect.bottom - r.top + pad) / ch * 2, 1 - (rect.top - r.top - pad) / ch * 2];
  }
  /* projected outline points, in NDC */
  function outlineNdc(D, sx, sy) {
    var m = matrices(D, sx, sy, AZ0, PITCH0).mvp, out = [];
    for (var k = 0; k < ext.length; k++) {
      var i = ext[k], x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
      var cw = m[3] * x + m[7] * y + m[11] * z + m[15];
      out.push([(m[0] * x + m[4] * y + m[8] * z + m[12]) / cw, (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw]);
    }
    return out;
  }
  function computeFit() {
    if (!ext) ext = outline();
    var g = region(), D = 2500, sx = 0, sy = 0, b, s, it;
    for (it = 0; it < 5; it++) {
      b = bbox(D, sx, sy);
      s = Math.max((b[1] - b[0]) / (g[1] - g[0]), (b[3] - b[2]) / (g[3] - g[2]));
      D *= s;
      b = bbox(D, sx, sy);
      sx += (g[0] + g[1]) / 2 - (b[0] + b[1]) / 2;
      sy += (g[2] + g[3]) / 2 - (b[2] + b[3]) / 2;
    }
    /* Keep the island's tail off the wordmark: lift it, and shrink it if lifting runs out of room. */
    var mark = wideMQ.matches && document.querySelector('.hero .mark');
    if (mark) {
      var r = canvas.getBoundingClientRect(), mk = toNdc(mark.getBoundingClientRect(), r, 14), D0 = D;
      for (it = 0; it < 12; it++) {
        var pts = outlineNdc(D, sx, sy), need = 0;
        for (var k = 0; k < pts.length; k++) {
          var p = pts[k];
          if (p[0] > mk[0] && p[0] < mk[1] && p[1] < mk[3] && p[1] > mk[2]) need = Math.max(need, mk[3] - p[1]);
        }
        if (!need) break;
        sy += need;
        b = bbox(D, sx, sy);
        if (b[3] > g[3]) {
          if (D > D0 * 1.18) { sy -= b[3] - g[3]; break; }   /* out of room: let the tail pass behind the letters */
          D *= 1 + Math.min(0.06, (b[3] - g[3]) / (b[3] - b[2]));
          b = bbox(D, sx, sy); sy -= Math.max(0, b[3] - g[3]); sx += g[1] - b[1];
        }
      }
    }
    fit = { D: D, sx: sx, sy: sy };
  }

  function frame(now) {
    raf = 0;
    var more = false;
    if (scan < 1.2) {
      if (!scanStart) scanStart = now;
      var t = Math.min(1, (now - scanStart) / SCAN_MS);
      scan = -0.02 + 1.24 * (t * t * (3 - 2 * t));   /* one steady pass, like a survey flight */
      if (t < 1) more = true; else scan = 2;
    }
    if (!dragging && (Math.abs(view.vAz) > 1e-4 || Math.abs(view.vPitch) > 1e-4)) {
      view.az += view.vAz; view.pitch = clampPitch(view.pitch + view.vPitch);
      view.vAz *= 0.9; view.vPitch *= 0.9; more = true;
    }
    draw();
    if (more) request();
  }
  function request() { if (!raf) raf = requestAnimationFrame(frame); }

  function clampPitch(p) { return Math.max(0.2, Math.min(1.25, p)); }

  function draw() {
    if (!ready) return;
    sizeCanvas();
    if (!fit) computeFit();
    var m = matrices(fit.D, fit.sx, fit.sy, view.az, view.pitch);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(prog);
    gl.uniformMatrix4fv(loc.uMVP, false, new Float32Array(m.mvp));
    gl.uniform3fv(loc.uBg, BG);
    gl.uniform2f(loc.uDepth, m.D - 650, m.D + 650);
    /* each point covers a little more ground than its cell, so the island reads as solid at any size */
    gl.uniform1f(loc.uSize, CELL * 1.3 * (H / 2) / Math.tan(FOVY / 2));
    /* sweep from screen left to screen right, along the camera's right vector */
    var rx = m.V[0], ry = m.V[4], rl = Math.hypot(rx, ry) || 1;
    rx /= rl; ry /= rl;
    if (scanDir[0] === null) { scanDir = [rx, ry]; scanRange = rangeAlong(rx, ry); }
    gl.uniform2f(loc.uScanDir, scanDir[0], scanDir[1]);
    gl.uniform2f(loc.uScanRange, scanRange[0], scanRange[1]);
    gl.uniform1f(loc.uScan, scan < 1.2 ? scan : 1e6);
    gl.drawArrays(gl.POINTS, 0, nPts);
    if (arrow) {
      /* screen direction of north: how the view matrix maps world y */
      var ang = Math.atan2(m.V[4], m.V[5]) * 180 / Math.PI;
      arrow.style.transform = 'rotate(' + ang.toFixed(1) + 'deg)';
    }
  }

  var scanDir = [null, null], pos = null;
  function rangeAlong(dx, dy) {
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < nPts; i++) {
      var v = pos[3 * i] * dx + pos[3 * i + 1] * dy;
      if (v < lo) lo = v; if (v > hi) hi = v;
    }
    return [lo, hi];
  }

  /* ---- data ---- */
  function pixels(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return r.blob();
    }).then(function (blob) {
      var viaBitmap = window.createImageBitmap
        ? createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).catch(function () { return createImageBitmap(blob); })
        : Promise.reject(new Error('no bitmap'));
      return viaBitmap.catch(function () {
        return new Promise(function (res, rej) {
          var im = new Image();
          im.onload = function () { res(im); };
          im.onerror = rej;
          im.src = URL.createObjectURL(blob);
        });
      });
    }).then(function (img) {
      var c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      var x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0);
      return x.getImageData(0, 0, img.width, img.height);
    });
  }

  function build(img) {
    var w = img.width, h = img.height, d = img.data, r = rng(20221212);
    var cap = w * h * 3, n = 0;
    var cells = 0;
    for (var k = 0; k < w * h; k++) if (d[4 * k]) cells++;
    cap = Math.ceil(cells * 1.9);
    pos = new Float32Array(cap * 3);
    var col = new Uint8Array(cap * 4);
    var ox = w * CELL / 2, oy = h * CELL / 2;
    function put(x, y, z, c, hag, dim) {
      if (n >= cap) return;
      pos[3 * n] = x; pos[3 * n + 1] = y; pos[3 * n + 2] = z * EXAG;
      col[4 * n] = c[0] * dim; col[4 * n + 1] = c[1] * dim; col[4 * n + 2] = c[2] * dim;
      col[4 * n + 3] = Math.min(255, Math.round(hag * 10));
      n++;
    }
    for (var row = 0; row < h; row++) {
      for (var cx = 0; cx < w; cx++) {
        var i = 4 * (row * w + cx), zr = d[i];
        if (!zr) continue;
        var hag = d[i + 1] * 0.2, cls = d[i + 2], z = zr * 0.2 - 1;
        if (cls === 1 && r() < 0.55) continue;     /* thin the wave-washed shoreline */
        var c = PAL[cls] || PAL[2];
        var x = (cx + r()) * CELL - ox, y = (h - 1 - row + r()) * CELL - oy;
        put(x, y, z, c, hag, 1);
        if (hag > 2.5 && r() < 0.5) put(x + (r() - 0.5) * CELL, y + (r() - 0.5) * CELL, z - hag, PAL[10], 0, 1);
        if (hag > 7 && r() < 0.2) {
          var f = 0.3 + r() * 0.45;
          put(x + (r() - 0.5) * CELL, y + (r() - 0.5) * CELL, z - hag * f, c, hag * (1 - f), 0.72);
        }
      }
    }
    nPts = n;
    var pb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, pos.subarray(0, 3 * n), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc.aPos);
    gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
    var cb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cb);
    gl.bufferData(gl.ARRAY_BUFFER, col.subarray(0, 4 * n), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc.aCol);
    gl.vertexAttribPointer(loc.aCol, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    ready = true;
    fig.classList.add('is-live');
    request();
  }

  /* ---- input: drag or arrow keys to turn the island ---- */
  canvas.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    view.vAz = 0; view.vPitch = 0;
    canvas.setPointerCapture(e.pointerId);
    fig.classList.add('is-dragging');
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    var a = -dx * 0.006, p = dy * 0.004;
    view.az += a; view.pitch = clampPitch(view.pitch + p);
    view.vAz = reduce ? 0 : a; view.vPitch = reduce ? 0 : p;
    request();
  });
  function endDrag(e) {
    if (!dragging) return;
    dragging = false;
    fig.classList.remove('is-dragging');
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* already released */ }
    request();
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowLeft') view.az += 0.14;
    else if (k === 'ArrowRight') view.az -= 0.14;
    else if (k === 'ArrowUp') view.pitch = clampPitch(view.pitch + 0.07);
    else if (k === 'ArrowDown') view.pitch = clampPitch(view.pitch - 0.07);
    else return;
    e.preventDefault();
    request();
  });

  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); ready = false; still(); });

  if (window.ResizeObserver) new ResizeObserver(function () { request(); }).observe(canvas);
  else window.addEventListener('resize', request);

  /* Start the scan when the hero is on screen, so it is seen. */
  function go() {
    pixels(fig.getAttribute('data-src')).then(build).catch(function () { still(); });
  }
  if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (es) {
      if (es.some(function (en) { return en.isIntersecting; })) { io.disconnect(); go(); }
    });
    io.observe(fig);
  } else {
    go();
  }
})();
