/* AGIKS Intelligence Support (agiks.org/intel): a needs assessment for federal contractors.
   Six steps. Answers go straight to ryan@agiks.org through the AGIKS forms service (see
   _worker/). Until they're sent, answers are kept in this browser so a visitor can come back to
   them; nothing is stored on this site. If the forms service can't be reached, the visitor
   copies, downloads or emails the answers instead. */
(function () {
  'use strict';

  var ADDR = ['ryan', 'agiks.org'].join('@');
  var FORM = 'Intelligence Support needs assessment';
  var KEY = 'agiks-intel-v1';
  var KEEP_DAYS = 60;
  var STARTED = Date.now();
  var MIN_WAIT = 3500;    /* the forms service quietly drops anything sent within 3 seconds of opening */
  var MAX_VALUE = 4800;   /* it keeps 5,000 characters per answer */
  var MAX_BODY = 30000;   /* and 32 KB per message */
  var TOP = ['Name', 'Organization', 'Email', 'Phone', 'Role'];
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  var form = document.getElementById('intel');
  if (!form) return;
  var steps = [].slice.call(form.querySelectorAll('.step'));
  var stepper = document.getElementById('stepper');
  var tabs = [].slice.call(stepper.querySelectorAll('[data-go]'));
  var count = document.getElementById('step-count');
  var resume = document.getElementById('resume');
  var review = document.getElementById('review');
  var sent = document.getElementById('sent');
  var answers = document.getElementById('answers');
  var mailLink = document.getElementById('mail-answers');
  var submitBtn = form.querySelector('button[type="submit"]');
  var current = 0, busy = false, saveTimer = 0, reviewTimer = 0;
  var last = { text: '', org: '', subject: FORM };

  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function store(fn) { try { return fn(window.localStorage); } catch (e) { return null; } }
  function make(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function isReview() { return steps[current].classList.contains('is-review'); }

  /* ---------- Answers ---------- */

  /* A step's answered questions, in the order asked: [question, text] or [question, [choices]].
     A lone checkbox reads as text, not a one-item list. */
  function answered(step) {
    var out = [], groups = {}, boxes = {};
    each(step.querySelectorAll('input, select, textarea'), function (el) {
      if (!el.name || el.name === 'website') return;
      if (el.type === 'checkbox') {
        if (!groups[el.name]) { groups[el.name] = []; boxes[el.name] = 0; out.push([el.name, groups[el.name]]); }
        boxes[el.name]++;
        if (el.checked) groups[el.name].push(el.value);
        return;
      }
      var v = (el.value || '').trim();
      if (v) out.push([el.name, v]);
    });
    return out.filter(function (f) { return f[1].length; }).map(function (f) {
      return Array.isArray(f[1]) && boxes[f[0]] === 1 ? [f[0], f[1][0]] : f;
    });
  }

  /* Grouped the way the email reads: contact first, then one block per section. */
  function sections() {
    var out = [];
    steps.forEach(function (step, i) {
      var list = answered(step);
      if (i === 0) {
        out.push({ title: 'Contact', step: 0, list: list.filter(function (f) { return TOP.indexOf(f[0]) > -1; }) });
        list = list.filter(function (f) { return TOP.indexOf(f[0]) < 0; });
      }
      out.push({ title: step.getAttribute('data-title'), step: i, list: list });
    });
    return out;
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

  /* What the forms service gets: the contact fields it checks, then one field per section,
     headed in capitals so sections stand out from questions in a plain-text email. */
  function payloadFields() {
    var secs = sections(), fields = [['Form', FORM + ' (agiks.org/intel)']];
    secs[0].list.forEach(function (f) { fields.push([f[0], f[1]]); });
    secs.slice(1).forEach(function (s) {
      if (!s.list.length) return;
      pieces(block(s.list), MAX_VALUE).forEach(function (p, j) {
        fields.push([s.title.toUpperCase() + (j ? ' (CONTINUED)' : ''), p]);
      });
    });
    return fields;
  }

  /* The same text the email carries, for copying, emailing or downloading. */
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
      } else v[el.name] = el.value;
    });
    return v;
  }
  function restore(v) {
    var any = false;
    each(form.elements, function (el) {
      if (!el.name || el.name === 'website' || !(el.name in v)) return;
      if (el.type === 'checkbox') el.checked = Array.isArray(v[el.name]) && v[el.name].indexOf(el.value) > -1;
      else if (typeof v[el.name] === 'string') el.value = v[el.name];
      if (el.type === 'checkbox' ? el.checked : el.value) any = true;
    });
    return any;
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      store(function (s) { s.setItem(KEY, JSON.stringify({ v: snapshot(), s: current, t: Date.now() })); });
    }, 300);
  }
  function forget() {
    clearTimeout(saveTimer);
    store(function (s) { s.removeItem(KEY); });
  }

  /* ---------- Moving between steps ---------- */

  function go(i, focus) {
    current = Math.max(0, Math.min(steps.length - 1, i));
    steps.forEach(function (s, k) { s.hidden = k !== current; });
    tabs.forEach(function (t, k) {
      if (k === current) t.setAttribute('aria-current', 'step');
      else t.removeAttribute('aria-current');
      t.classList.toggle('is-done', k !== current && answered(steps[k]).length > 0);
    });
    var h = steps[current].querySelector('h2');
    count.textContent = 'Step ' + (current + 1) + ' of ' + steps.length;
    if (isReview()) showReview();
    if (focus) {
      stepper.scrollIntoView({ block: 'start' });
      h.focus({ preventScroll: true });
    }
    save();
  }

  /* ---------- Required answers ---------- */

  function problem(step) {
    var missing = [], badEmail = null;
    each(step.querySelectorAll('[required]'), function (el) {
      var miss = el.type === 'checkbox' ? !el.checked : !el.value.trim();
      var bad = !miss && el.type === 'email' && !EMAIL.test(el.value.trim());
      el.setAttribute('aria-invalid', String(miss || bad));
      if (miss) missing.push(el);
      else if (bad && !badEmail) badEmail = el;
    });
    if (missing.length) {
      if (missing[0].type === 'checkbox') {
        return { el: missing[0], msg: 'Please tick the CUI check to confirm your answers hold no CUI, classified or export-controlled information.' };
      }
      var needs = missing.map(function (el) { return el.getAttribute('data-need'); });
      return { el: missing[0], msg: 'Please add ' + needs.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.' };
    }
    if (badEmail) return { el: badEmail, msg: 'Please check your email address. It needs an @ and a domain, like name@example.com.' };
    return null;
  }
  function showError(step, msg) {
    var err = step.querySelector('.form-error');
    err.textContent = msg || '';
    err.hidden = !msg;
  }
  function fixed(el) {
    if (el.getAttribute('aria-invalid') !== 'true') return;
    var v = (el.value || '').trim();
    var ok = el.type === 'checkbox' ? el.checked : v && (el.type !== 'email' || EMAIL.test(v));
    if (ok) el.setAttribute('aria-invalid', 'false');
  }

  /* ---------- Review ---------- */

  function showReview() {
    review.textContent = '';
    sections().forEach(function (s) {
      var sec = make('div', 'review-sec'), head = make('div', 'review-head');
      head.appendChild(make('h3', null, s.title));
      if (s.step !== current) {
        var edit = make('button', 'linkish', 'Edit');
        edit.type = 'button';
        edit.setAttribute('aria-label', 'Edit ' + s.title.toLowerCase());
        edit.addEventListener('click', function () { go(s.step, true); });
        head.appendChild(edit);
      }
      sec.appendChild(head);
      if (!s.list.length) {
        sec.appendChild(make('p', 'empty', 'Nothing yet.'));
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
      review.appendChild(sec);
    });
  }

  /* ---------- Sending ---------- */

  function post(kind, body) {
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 15000);
    return fetch(form.getAttribute('data-endpoint'), {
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
     at forms.agiks.org doesn't know it yet, it answers 400 and sends nothing, so the assessment
     goes again as a consulting inquiry. */
  function deliver(body) {
    return post('intel', body).then(function (r) {
      return r.ok || r.status !== 400 ? r : post('consulting', body);
    });
  }

  function finish(mode) {
    sent.querySelector('[data-when="sent"]').hidden = mode !== 'sent';
    sent.querySelector('[data-when="mail"]').hidden = mode !== 'mail';
    form.hidden = true;
    stepper.hidden = true;
    resume.hidden = true;
    sent.hidden = false;
    sent.focus();
  }
  function succeeded() {
    forget();
    form.reset();
    finish('sent');
  }
  /* Kept in this browser; the visitor emails, copies or downloads the answers instead. */
  function failed() {
    answers.value = 'To: ' + ADDR + '\nSubject: ' + last.subject + '\n\n' + last.text;
    var href = 'mailto:' + ADDR + '?subject=' + encodeURIComponent(last.subject) + '&body=' + encodeURIComponent(last.text);
    /* Long answers overflow an email link, so then the visitor pastes them in. */
    if (href.length > 1900) {
      href = 'mailto:' + ADDR + '?subject=' + encodeURIComponent(last.subject) + '&body=' + encodeURIComponent('(Paste your answers here.)\n');
    }
    mailLink.href = href;
    finish('mail');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    for (var k = 0; k < steps.length; k++) {
      var p = problem(steps[k]);
      if (p) { go(k, true); showError(steps[k], p.msg); p.el.focus(); return; }
      showError(steps[k], '');
    }

    var fields = payloadFields();
    var org = (form.elements.Organization.value || '').trim();
    last = { text: asText(fields), org: org, subject: FORM + ': ' + org };
    var body = { fields: fields, website: form.elements.website.value };
    if (!window.fetch || JSON.stringify(body).length > MAX_BODY) { failed(); return; }

    busy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending…';
    setTimeout(function () {
      deliver(body).then(function (r) {
        busy = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Send to AGIKS';
        if (r.ok) succeeded(); else failed();
      });
    }, Math.max(0, MIN_WAIT - (Date.now() - STARTED)));
  });

  /* ---------- Buttons ---------- */

  each(form.querySelectorAll('[data-next]'), function (b) {
    b.addEventListener('click', function () {
      var p = problem(steps[current]);
      if (p) { showError(steps[current], p.msg); p.el.focus(); return; }
      showError(steps[current], '');
      go(current + 1, true);
    });
  });
  each(form.querySelectorAll('[data-back]'), function (b) {
    b.addEventListener('click', function () { go(current - 1, true); });
  });
  tabs.forEach(function (t, k) { t.addEventListener('click', function () { go(k, true); }); });

  /* Enter in a one-line box moves to the next step rather than sending the whole form. */
  form.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.target.type === 'checkbox') return;
    e.preventDefault();
    var next = steps[current].querySelector('[data-next]');
    if (next) next.click();
  });

  function changed(e) {
    if (e.target && e.target.name) fixed(e.target);
    save();
    if (isReview()) { clearTimeout(reviewTimer); reviewTimer = setTimeout(showReview, 250); }
  }
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);

  document.getElementById('print').addEventListener('click', function () { showReview(); window.print(); });

  document.getElementById('start-over').addEventListener('click', function () {
    if (!window.confirm('Clear every answer and start over?')) return;
    forget();
    form.reset();
    each(form.querySelectorAll('[aria-invalid]'), function (el) { el.removeAttribute('aria-invalid'); });
    steps.forEach(function (s) { showError(s, ''); });
    resume.hidden = true;
    go(0, true);
  });

  document.getElementById('back-to-form').addEventListener('click', function () {
    sent.hidden = true;
    form.hidden = false;
    stepper.hidden = false;
    go(current, true);
  });

  document.getElementById('copy-answers').addEventListener('click', function () {
    var b = this, label = b.textContent;
    function done() { b.textContent = 'Copied'; setTimeout(function () { b.textContent = label; }, 1800); }
    function legacy() {
      answers.focus();
      answers.select();
      try { document.execCommand('copy'); done(); } catch (err) { /* the text stays selected to copy by hand */ }
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(answers.value).then(done, legacy);
    else legacy();
  });

  function download() {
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

  /* ---------- Start: pick up a saved draft if there is one ---------- */

  var saved = store(function (s) { return JSON.parse(s.getItem(KEY) || 'null'); });
  var start = 0;
  if (saved && saved.v && Date.now() - (saved.t || 0) < KEEP_DAYS * 864e5 && restore(saved.v)) {
    resume.hidden = false;
    start = saved.s | 0;
  }
  go(start, false);
})();
