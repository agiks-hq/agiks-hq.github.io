/* AGIKS site script. */

/* Email links: the address is assembled here so it is not sitting in the page source. */
(function () {
  var a = ['ryan', 'agiks.org'].join('@');
  var bodies = {
    inquiry: 'Name:\nOrganization:\nWhat can we help with?\nTell us about your project:\n',
    partner: 'Name:\nOrganization:\nEmail you will sign in with:\nTool you need:\nWhat it is for:\nWhen your project ends:\n',
    plan: 'Name:\nOrganization:\nTools or area you need:\nHow many people need sign-ins:\n',
    signin: 'Name:\nOrganization:\nTool you are trying to open:\n'
  };
  var links = document.querySelectorAll('a[data-mail]');
  for (var i = 0; i < links.length; i++) {
    var el = links[i];
    var body = bodies[el.getAttribute('data-body') || ''];
    el.href = 'mailto:' + a + '?subject=' + encodeURIComponent(el.getAttribute('data-mail')) +
      (body ? '&body=' + encodeURIComponent(body) : '');
    if (el.hasAttribute('data-show')) el.textContent = 'Email ' + a;
  }
  var addr = document.getElementById('addr');
  if (addr) addr.textContent = 'Opens your email app with a short template.';
})();

/* A stippled lidar transect: ground, canopy and water returns. Drawn, not real data. */
(function () {
  var canvas = document.getElementById('transect');
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');
  var lastW = 0;

  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function draw(force) {
    var box = canvas.parentElement.getBoundingClientRect();
    var W = Math.round(box.width), H = Math.round(box.height);
    if (!W || !H || (W === lastW && !force)) return;
    lastW = W;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var css = getComputedStyle(document.documentElement);
    var C = {
      ground: css.getPropertyValue('--ground-pt').trim(),
      canopy: css.getPropertyValue('--canopy-pt').trim(),
      hi: css.getPropertyValue('--canopy-hi-pt').trim(),
      water: css.getPropertyValue('--water-pt').trim()
    };

    var r = rng(20261219);
    function gauss() {
      var u = 0, v = 0;
      while (u === 0) u = r();
      while (v === 0) v = r();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }
    function dot(x, y, s, c) { ctx.fillStyle = c; ctx.fillRect(x, y, s, s); }

    var p0 = r() * 6.283, p1 = r() * 6.283, p2 = r() * 6.283;
    var pondL = 0.6, pondR = 0.76, waterY = H * 0.84;

    function ground(x) {
      var t = x / W;
      var y = H * 0.70
        + Math.sin(t * 6.283 * 0.9 + p0) * H * 0.07
        + Math.sin(t * 6.283 * 2.3 + p1) * H * 0.03
        + Math.sin(t * 6.283 * 5.1 + p2) * H * 0.012;
      var a = pondL - 0.05, b = pondR + 0.05;
      if (t > a && t < b) y += Math.pow(Math.sin((t - a) / (b - a) * Math.PI), 1.6) * H * 0.22;
      return Math.min(y, H - 2);
    }
    function canopyH(t) {
      return 0.30 + 0.10 * Math.sin(t * 6.283 * 1.3 + p1) + 0.05 * Math.sin(t * 6.283 * 3.7 + p2);
    }

    var x, gy, i, yy, n;
    for (x = 0; x < W; x += 1.5) {
      var g = ground(x);
      if (g > waterY) {
        if (r() < 0.10) dot(x, g + gauss() * 0.6, 1.3, C.ground);
        if (r() < 0.22) dot(x, waterY + gauss() * 0.4, 1.3, C.water);
      } else {
        dot(x, g + gauss() * 0.7, 1.4, C.ground);
        if (r() < 0.25) dot(x + r(), g + Math.abs(gauss()) * 1.4, 1.2, C.ground);
      }
    }

    x = 2 + r() * 6;
    while (x < W) {
      gy = ground(x);
      if (gy > waterY) { x += 5; continue; }
      if (gy > waterY - H * 0.035) {
        n = 8 + Math.floor(r() * 12);
        for (i = 0; i < n; i++) dot(x + gauss() * 4, gy - Math.abs(gauss()) * H * 0.05, 1.3, r() < 0.5 ? C.canopy : C.hi);
        x += 3 + r() * 4;
        continue;
      }
      var th = H * (canopyH(x / W) + r() * 0.12), top = gy - th;
      if (r() < 0.25) {
        var cw = 7 + r() * 7, cd = th * (0.5 + r() * 0.25);
        n = Math.round(cw * cd * 0.3);
        for (i = 0; i < n; i++) {
          var v = r(), dx = (r() * 2 - 1) * cw * (0.12 + 0.88 * v);
          dot(x + dx, top + v * cd + gauss() * 0.8, 1.3, v < 0.3 ? C.hi : C.canopy);
        }
        for (yy = top + cd; yy < gy; yy += 4) if (r() < 0.15) dot(x + gauss() * 0.4, yy, 1.1, C.canopy);
        x += cw * (0.9 + r() * 0.5);
      } else {
        var rx = 10 + r() * 12, ry = rx * (0.7 + r() * 0.4), cy = top + ry;
        n = Math.round(rx * ry * 0.9);
        for (i = 0; i < n; i++) {
          var ddx = (r() * 2 - 1) * rx;
          var half = ry * Math.sqrt(Math.max(0, 1 - (ddx / rx) * (ddx / rx)));
          var depth = Math.abs(gauss()) * ry * 0.8;
          yy = cy - half + depth;
          if (yy > cy + half * 0.85) continue;
          dot(x + ddx, yy, 1.35, depth < ry * 0.18 ? C.hi : C.canopy);
        }
        for (yy = cy + ry * 0.5; yy < gy; yy += 4) if (r() < 0.12) dot(x + gauss() * 0.6, yy, 1.1, C.canopy);
        for (i = 0; i < 3; i++) if (r() < 0.5) dot(x + gauss() * rx * 0.6, gy - Math.abs(gauss()) * 6, 1.2, C.canopy);
        x += rx * (0.8 + r() * 0.5);
      }
    }

    for (x = 0; x < W; x += 2.5) {
      gy = ground(x);
      if (gy > waterY - H * 0.035 || r() > 0.35) continue;
      dot(x, gy - 1 - Math.pow(r(), 2.2) * H * canopyH(x / W) * 0.75, 1.15, C.canopy);
    }
  }

  draw(true);
  if (window.ResizeObserver) {
    new ResizeObserver(function () { draw(false); }).observe(canvas.parentElement);
  } else {
    window.addEventListener('resize', function () { draw(false); });
  }
})();
