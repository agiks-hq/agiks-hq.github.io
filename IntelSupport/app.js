/* AGIKS Intelligence Support (agiks.org/IntelSupport/): a needs assessment for federal
   contractors, made easy for people who don't live online. One short page at a time.
   Answers go straight to ryan@agiks.org through the AGIKS forms service (forms.agiks.org),
   which only takes messages sent from agiks.org pages. Until they're sent, answers are kept in
   this browser so a visitor can stop and come back. Nothing is stored on the site.
   A link can name the company it was prepared for: ?for=Company+Name */
(function () {
  'use strict';

  var ADDR = ['ryan', 'agiks.org'].join('@');
  var ENDPOINT = 'https://forms.agiks.org/';
  var FORM = 'Intelligence Support needs assessment';
  var PAGE = 'agiks.org/IntelSupport';
  var KEY = 'agiks-intelsupport-v1';
  var KEEP_DAYS = 90;
  var STARTED = Date.now();
  var MIN_WAIT = 3500;    /* the forms service quietly drops anything sent within 3 seconds of opening */
  var MAX_VALUE = 4800;   /* it keeps 5,000 characters per answer */
  var MAX_BODY = 30000;   /* and 32 KB per message */
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function $(id) { return document.getElementById(id); }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function store(fn) { try { return fn(window.localStorage); } catch (e) { return null; } }
  function make(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  var form = $('intel'), callback = $('callback');
  if (!form || !callback) return;
  var steps = [].slice.call(form.querySelectorAll('.step'));
  var pages = { welcome: $('p-welcome'), callback: $('p-callback'), done: $('p-done'), failed: $('p-failed') };
  var progress = $('progress'), progressText = $('progress-text'), progressBar = $('progress-bar');
  var review = $('review'), copyBox = $('copy'), answersBox = $('answers'), mailLink = $('mail-answers');
  var sendBtn = form.querySelector('button[type="submit"]');
  var current = -1, resumeStep = 0, busy = false, saveTimer = 0, reviewTimer = 0;
  var preparedFor = '';
  var last = null;

  /* ---------- Email address: put together here so it isn't sitting in the page source ---------- */

  each(document.querySelectorAll('[data-addr]'), function (el) { el.textContent = ADDR; });
  each(document.querySelectorAll('a[data-mail]'), function (a) {
    a.href = 'mailto:' + ADDR + '?subject=' + encodeURIComponent('Intelligence Support question');
  });

  /* ---------- Who the link was prepared for ---------- */

  try { preparedFor = new URLSearchParams(location.search).get('for') || ''; } catch (e) { preparedFor = ''; }
  preparedFor = preparedFor.replace(/[^\w &.,'()\-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (preparedFor) {
    $('for-name').textContent = preparedFor;
    $('for-line').hidden = false;
    document.title = 'Intelligence Support for ' + preparedFor + ' | AGIKS';
  }

  /* ---------- Answers ---------- */

  /* A page's answered questions, in the order asked: [question, text] or [question, [choices]].
     A lone checkbox reads as text, not a one-item list. */
  function answered(scope) {
    var out = [], groups = {}, boxes = {};
    each(scope.querySelectorAll('input, textarea'), function (el) {
      if (!el.name || el.name === 'website') return;
      if (el.type === 'checkbox') {
        if (!groups[el.name]) { groups[el.name] = []; boxes[el.name] = 0; out.push([el.name, groups[el.name]]); }
        boxes[el.name]++;
        if (el.checked) groups[el.name].push(el.value);
        return;
      }
      if (el.type === 'radio') { if (el.checked) out.push([el.name, el.value]); return; }
      var v = (el.value || '').trim();
      if (v) out.push([el.name, v]);
    });
    return out.filter(function (f) { return f[1].length; }).map(function (f) {
      return Array.isArray(f[1]) && boxes[f[0]] === 1 ? [f[0], f[1][0]] : f;
    });
  }
  function sections() {
    return steps.map(function (step, i) {
      return { title: step.getAttribute('data-title'), step: i, list: answered(step) };
    });
  }

  function entry(q, a) {
    if (Array.isArray(a)) return q + ':\n' + a.map(function (x) { return '- ' + x; }).join('\n');
    return a.indexOf('\n') > -1 || a.length > 90 ? q + ':\n' + a : q + ': ' + a;
  }
  function block(list) {
    return list.map(function (f) {
      var e = entry(f[0], f[1]);
      return e.indexOf('\n') > -1 ? '\n' + e + '\n' : e;
    }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  /* Text split at line breaks into pieces no longer than max. */
  function pieces(text, max) {
    var out = [], cur = '';
    text.split('\n').forEach(function (line) {
      while (line.length > max) {
        if (cur) { out.push(cur); cur = ''; }
        out.push(line.slice(0, max));
        line = line.slice(max);
      }
      var next = cur ? cur + '\n' + line : line;
      if (next.length > max) { out.push(cur); cur = line; } else cur = next;
    });
    if (cur) out.push(cur);
    return out;
  }
  function head(label) {
    var fields = [['Form', label + ' (' + PAGE + ')']];
    if (preparedFor) fields.push(['Link prepared for', preparedFor]);
    return fields;
  }
  /* What the forms service gets: contact details one by one (it checks Name, Organization and
     Email), then one field per page, headed in capitals so pages stand out in a plain email. */
  function payloadFields(secs) {
    var fields = head(FORM);
    secs[0].list.forEach(function (f) { fields.push([f[0], f[1]]); });
    secs.slice(1).forEach(function (s) {
      if (!s.list.length) return;
      pieces(block(s.list), MAX_VALUE).forEach(function (p, j) {
        fields.push([s.title.toUpperCase() + (j ? ' (CONTINUED)' : ''), p]);
      });
    });
    return fields;
  }
  /* The same text the email carries, for copying, emailing or saving. */
  function asText(fields) {
    return fields.map(function (f) {
      return f[1].indexOf('\n') > -1 || f[1].length > 90 ? '\n' + f[0] + ':\n' + f[1] + '\n' : f[0] + ': ' + f[1];
    }).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  /* ---------- Kept in this browser until sent ---------- */

  function snapshot() {
    var v = {};
    each(form.elements, function (el) {
      if (!el.name || el.name === 'website') return;
      if (el.type === 'checkbox') {
        v[el.name] = v[el.name] || [];
        if (el.checked) v[el.name].push(el.value);
      } else if (el.type === 'radio') {
        if (!(el.name in v)) v[el.name] = '';
        if (el.checked) v[el.name] = el.value;
      } else v[el.name] = el.value;
    });
    return v;
  }
  function restore(v) {
    var any = false;
    each(form.elements, function (el) {
      if (!el.name || el.name === 'website' || !(el.name in v)) return;
      if (el.type === 'checkbox') el.checked = Array.isArray(v[el.name]) && v[el.name].indexOf(el.value) > -1;
      else if (el.type === 'radio') el.checked = v[el.name] === el.value;
      else if (typeof v[el.name] === 'string') el.value = v[el.name];
      if ((el.type === 'checkbox' || el.type === 'radio') ? el.checked : el.value) any = true;
    });
    return any;
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      store(function (s) { s.setItem(KEY, JSON.stringify({ v: snapshot(), s: resumeStep, t: Date.now() })); });
    }, 300);
  }
  function forget() {
    clearTimeout(saveTimer);
    store(function (s) { s.removeItem(KEY); });
  }

  /* Ticked boxes get a filled background, so it's clear what's chosen. */
  function paint(scope) {
    each(scope.querySelectorAll('.opt'), function (opt) {
      var input = opt.querySelector('input');
      opt.classList.toggle('is-on', !!(input && input.checked));
    });
  }

  /* ---------- Moving between pages ---------- */

  function show(which, i, focus) {
    pages.welcome.hidden = which !== 'welcome';
    pages.callback.hidden = which !== 'callback';
    pages.done.hidden = which !== 'done';
    pages.failed.hidden = which !== 'failed';
    form.hidden = which !== 'step';
    progress.hidden = which !== 'step';
    var target = pages[which];
    if (which === 'step') {
      current = resumeStep = Math.max(0, Math.min(steps.length - 1, i || 0));
      steps.forEach(function (s, k) { s.hidden = k !== current; });
      progressText.textContent = 'Step ' + (current + 1) + ' of ' + steps.length;
      progressBar.style.width = Math.round((current + 1) / steps.length * 100) + '%';
      if (steps[current].classList.contains('is-last')) showReview();
      target = steps[current];
      save();
    } else {
      current = -1;
    }
    if (focus) {
      window.scrollTo(0, 0);
      var h = target.querySelector('h1, h2');
      if (h) h.focus({ preventScroll: true });
    }
  }

  /* ---------- Required answers ---------- */

  function problem(scope) {
    var missing = [], badEmail = null;
    each(scope.querySelectorAll('[required]'), function (el) {
      var miss = el.type === 'checkbox' ? !el.checked : !el.value.trim();
      var bad = !miss && el.type === 'email' && !EMAIL.test(el.value.trim());
      el.setAttribute('aria-invalid', String(miss || bad));
      if (el.type === 'checkbox') el.closest('.opt').setAttribute('data-invalid', String(miss));
      if (miss) missing.push(el);
      else if (bad && !badEmail) badEmail = el;
    });
    if (missing.length) {
      if (missing[0].type === 'checkbox') {
        return { el: missing[0], msg: 'Please tick the box at the bottom to confirm nothing in your answers is classified or controlled.' };
      }
      var needs = missing.map(function (el) { return el.getAttribute('data-need'); });
      return { el: missing[0], msg: 'Please add ' + needs.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.' };
    }
    if (badEmail) return { el: badEmail, msg: 'Please check the email address. It needs an @ and an ending, like name@company.com.' };
    return null;
  }
  function showError(scope, msg) {
    var err = scope.querySelector('.error');
    err.textContent = msg || '';
    err.hidden = !msg;
  }
  function fixed(el) {
    if (el.getAttribute('aria-invalid') !== 'true') return;
    var v = (el.value || '').trim();
    var ok = el.type === 'checkbox' ? el.checked : v && (el.type !== 'email' || EMAIL.test(v));
    if (ok) {
      el.setAttribute('aria-invalid', 'false');
      if (el.type === 'checkbox') el.closest('.opt').setAttribute('data-invalid', 'false');
    }
  }

  /* ---------- Review ---------- */

  function renderReview(box, secs, editable) {
    box.textContent = '';
    secs.forEach(function (s) {
      if (editable && s.step === current) return;
      var sec = make('div', 'review-sec'), top = make('div', 'review-head');
      top.appendChild(make('h4', null, s.title));
      if (editable) {
        var edit = make('button', 'linkbtn', 'Change');
        edit.type = 'button';
        edit.setAttribute('aria-label', 'Change ' + s.title.toLowerCase());
        edit.addEventListener('click', function () { show('step', s.step, true); });
        top.appendChild(edit);
      }
      sec.appendChild(top);
      if (!s.list.length) {
        sec.appendChild(make('p', 'empty', 'Nothing filled in.'));
      } else {
        var dl = make('dl');
        s.list.forEach(function (f) {
          dl.appendChild(make('dt', null, f[0]));
          var dd = make('dd');
          if (Array.isArray(f[1])) {
            var ul = make('ul');
            f[1].forEach(function (x) { ul.appendChild(make('li', null, x)); });
            dd.appendChild(ul);
          } else dd.textContent = f[1];
          dl.appendChild(dd);
        });
        sec.appendChild(dl);
      }
      box.appendChild(sec);
    });
  }
  function showReview() { renderReview(review, sections(), true); }

  /* ---------- Sending ---------- */

  function post(kind, body) {
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 15000);
    return fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: kind, fields: body.fields, website: body.website, elapsed: Date.now() - STARTED }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok && j.ok === true, status: r.status }; });
    }).catch(function () {
      return { ok: false, status: 0 };
    }).then(function (res) {
      clearTimeout(timer);
      return res;
    });
  }
  /* The forms service learned the "intel" kind after the contact page's two. If the copy running
     at forms.agiks.org doesn't know it yet, it answers 400 and sends nothing, so the message
     goes again as a consulting inquiry. */
  function deliver(body) {
    return post('intel', body).then(function (r) {
      return r.ok || r.status !== 400 ? r : post('consulting', body);
    });
  }

  function send(btn) {
    if (!window.fetch || JSON.stringify(last.body).length > MAX_BODY) { failed(); return; }
    busy = true;
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Sending…';
    setTimeout(function () {
      deliver(last.body).then(function (r) {
        busy = false;
        btn.disabled = false;
        btn.textContent = label;
        if (r.ok) succeeded(); else failed();
      });
    }, Math.max(0, MIN_WAIT - (Date.now() - STARTED)));
  }

  function succeeded() {
    var assessment = last.kind === 'assessment';
    if (assessment) {
      renderReview(copyBox, last.sections, false);
      forget();
      form.reset();
      paint(form);
      if (preparedFor) form.elements.Organization.value = preparedFor;
      $('start').textContent = 'Start';
      $('resume-note').hidden = true;
      resumeStep = 0;
      var how = { 'Phone call': ' by phone', 'Video call': ' to set up a video call', 'Email': ' by email' }[last.method] || '';
      $('done-text').textContent = 'Ryan Healey at AGIKS has your answers and will get back to you' + how + '.';
    } else {
      callback.reset();
      if (preparedFor) callback.elements.Organization.value = preparedFor;
      $('done-text').textContent = 'Ryan Healey at AGIKS will call you to go through the questions together.';
    }
    $('done-copy').hidden = !assessment;
    show('done', 0, true);
  }
  /* Answers stay saved here; the visitor can try again, email them, copy or save them. */
  function failed() {
    answersBox.value = 'To: ' + ADDR + '\nSubject: ' + last.subject + '\n\n' + last.text;
    var href = 'mailto:' + ADDR + '?subject=' + encodeURIComponent(last.subject) + '&body=' + encodeURIComponent(last.text);
    /* Long answers overflow an email link, so then the visitor pastes them in. */
    if (href.length > 1900) {
      href = 'mailto:' + ADDR + '?subject=' + encodeURIComponent(last.subject) + '&body=' + encodeURIComponent('(Paste your answers here.)\n');
    }
    mailLink.href = href;
    show('failed', 0, true);
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    for (var k = 0; k < steps.length; k++) {
      var p = problem(steps[k]);
      if (p) { show('step', k, true); showError(steps[k], p.msg); p.el.focus(); return; }
      showError(steps[k], '');
    }
    var secs = sections();
    var fields = payloadFields(secs);
    var org = form.elements.Organization.value.trim();
    var method = form.querySelector('[name="Follow up by"]:checked');
    last = {
      kind: 'assessment', sections: secs, org: org, method: method ? method.value : '',
      subject: FORM + ': ' + org, text: asText(fields),
      body: { fields: fields, website: form.elements.website.value }
    };
    send(sendBtn);
  });

  callback.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var p = problem(callback);
    if (p) { showError(callback, p.msg); p.el.focus(); return; }
    showError(callback, '');
    var fields = head('Call-back request, ' + FORM).concat(answered(callback));
    fields.push(['Request', 'Please call to go through the needs assessment together.']);
    var org = callback.elements.Organization.value.trim();
    last = {
      kind: 'callback', sections: [], org: org, method: 'Phone call',
      subject: 'Call-back request: ' + org, text: asText(fields),
      body: { fields: fields, website: callback.elements.website.value }
    };
    send(callback.querySelector('button[type="submit"]'));
  });

  /* ---------- Buttons ---------- */

  $('start').addEventListener('click', function () { show('step', resumeStep, true); });
  $('callback-open').addEventListener('click', function () { show('callback', 0, true); });
  each(document.querySelectorAll('[data-home]'), function (b) {
    b.addEventListener('click', function () { show('welcome', 0, true); });
  });
  each(form.querySelectorAll('[data-next]'), function (b) {
    b.addEventListener('click', function () {
      var p = problem(steps[current]);
      if (p) { showError(steps[current], p.msg); p.el.focus(); return; }
      showError(steps[current], '');
      show('step', current + 1, true);
    });
  });
  each(form.querySelectorAll('[data-back]'), function (b) {
    b.addEventListener('click', function () { show('step', current - 1, true); });
  });
  $('try-again').addEventListener('click', function () { if (!busy && last) send(this); });
  $('back-to-answers').addEventListener('click', function () {
    if (last && last.kind === 'callback') show('callback', 0, true); else show('step', resumeStep, true);
  });

  $('start-over').addEventListener('click', function () {
    if (!window.confirm('Clear all your answers and start over?')) return;
    forget();
    form.reset();
    if (preparedFor) form.elements.Organization.value = preparedFor;
    each(form.querySelectorAll('[aria-invalid]'), function (el) { el.removeAttribute('aria-invalid'); });
    steps.forEach(function (s) { showError(s, ''); });
    paint(form);
    resumeStep = 0;
    $('start').textContent = 'Start';
    $('resume-note').hidden = true;
    $('start').focus();
  });

  /* Printing: the questions from the first page, or a copy of the answers after sending. */
  function printAs(cls) {
    document.body.classList.add(cls);
    window.print();
    setTimeout(function () { document.body.classList.remove(cls); }, 500);
  }
  $('print-questions').addEventListener('click', function () { printAs('print-questions'); });
  each(document.querySelectorAll('[data-print-copy]'), function (b) {
    b.addEventListener('click', function () { printAs('print-copy-mode'); });
  });

  $('copy-answers').addEventListener('click', function () {
    var b = this, label = b.textContent;
    function done() { b.textContent = 'Copied'; setTimeout(function () { b.textContent = label; }, 2000); }
    function legacy() {
      answersBox.focus();
      answersBox.select();
      try { document.execCommand('copy'); done(); } catch (err) { /* the text stays selected to copy by hand */ }
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(answersBox.value).then(done, legacy);
    else legacy();
  });

  function download() {
    if (!last) return;
    var stamp = new Date().toISOString().slice(0, 10);
    var slug = (last.org || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'answers';
    var text = 'AGIKS ' + FORM + '\n' + (last.org ? last.org + '\n' : '') + stamp + '\n\n' + last.text;
    var url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    var a = make('a');
    a.href = url;
    a.download = 'AGIKS-needs-assessment-' + slug + '-' + stamp + '.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  each(document.querySelectorAll('[data-download]'), function (b) { b.addEventListener('click', download); });

  /* ---------- Typing ---------- */

  /* Enter in a one-line box moves to the next box instead of sending anything. */
  function enterMovesOn(scope) {
    scope.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || /^(checkbox|radio)$/.test(e.target.type)) return;
      e.preventDefault();
      var page = e.target.closest('.page') || scope;
      var boxes = [].slice.call(page.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], textarea'))
        .filter(function (el) { return el.name !== 'website'; });
      var k = boxes.indexOf(e.target);
      if (k > -1 && boxes[k + 1]) boxes[k + 1].focus();
    });
  }
  enterMovesOn(form);
  enterMovesOn(callback);

  function changed(e) {
    var el = e.target;
    if (el && el.name) fixed(el);
    if (el && (el.type === 'checkbox' || el.type === 'radio')) paint(el.form || document);
    var scope = el && el.form === callback ? callback : (current > -1 ? steps[current] : null);
    if (scope) {
      var err = scope.querySelector('.error');
      if (err && !err.hidden && !problem(scope)) showError(scope, '');
    }
    if (el && el.form === form) {
      save();
      if (current > -1 && steps[current].classList.contains('is-last')) {
        clearTimeout(reviewTimer);
        reviewTimer = setTimeout(showReview, 250);
      }
    }
  }
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);
  callback.addEventListener('input', changed);
  callback.addEventListener('change', changed);

  /* ---------- Start: pick up a saved draft if there is one ---------- */

  var saved = store(function (s) { return JSON.parse(s.getItem(KEY) || 'null'); });
  if (saved && saved.v && Date.now() - (saved.t || 0) < KEEP_DAYS * 864e5 && restore(saved.v)) {
    resumeStep = Math.max(0, Math.min(steps.length - 1, saved.s | 0));
    $('start').textContent = 'Continue where you left off';
    $('resume-note').hidden = false;
  }
  if (preparedFor) {
    if (!form.elements.Organization.value) form.elements.Organization.value = preparedFor;
    callback.elements.Organization.value = preparedFor;
  }
  paint(form);
  show('welcome', 0, false);
})();
