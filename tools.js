/* Free tools page: show the tools for one priority at a time. Without JavaScript every
   tool shows and the filter stays hidden. #conservation, #education and #community
   link straight to a filter. */
(function () {
  'use strict';
  var bar = document.querySelector('.chips');
  if (!bar) return;
  var chips = Array.prototype.slice.call(bar.querySelectorAll('.chip'));
  var tiles = Array.prototype.slice.call(document.querySelectorAll('.tile'));
  var count = document.querySelector('.count');
  var cats = chips.map(function (c) { return c.getAttribute('data-cat'); });

  function show(cat, remember) {
    if (cats.indexOf(cat) < 0) cat = 'all';
    chips.forEach(function (c) { c.setAttribute('aria-pressed', String(c.getAttribute('data-cat') === cat)); });
    var n = 0;
    tiles.forEach(function (t) {
      var on = cat === 'all' || t.getAttribute('data-cat') === cat;
      t.hidden = !on;
      if (on) n++;
    });
    count.textContent = n + (n === 1 ? ' tool' : ' tools');
    if (remember) {
      try { history.replaceState(null, '', cat === 'all' ? location.pathname + location.search : '#' + cat); } catch (e) { /* keep going */ }
    }
  }

  bar.hidden = false;
  bar.addEventListener('click', function (e) {
    var b = e.target.closest('.chip');
    if (b) show(b.getAttribute('data-cat'), true);
  });
  window.addEventListener('hashchange', function () { show(location.hash.slice(1)); });
  show(location.hash.slice(1));
})();
