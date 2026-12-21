/* AGIKS contact page: a needs assessment for nonprofit, Tribal and community groups,
   or a consulting inquiry. Answers are sent straight to ryan@agiks.org through the
   AGIKS forms service (see _worker/). If that can't be reached, the visitor's own email
   app opens with the answers filled in instead. Nothing is stored on this site. */
(function () {
  'use strict';

  var ADDR = ['ryan', 'agiks.org'].join('@');
  var STARTED = Date.now();
  var forms = { needs: document.getElementById('needs'), consulting: document.getElementById('consulting') };
  var tabs = { needs: document.getElementById('tab-needs'), consulting: document.getElementById('tab-consulting') };
  var sent = document.getElementById('sent');
  var answers = document.getElementById('answers');
  var chooser = document.querySelector('.chooser');
  if (!forms.needs || !forms.consulting) return;
  var active = 'needs';

  function show(kind, focus) {
    active = kind;
    Object.keys(forms).forEach(function (k) {
      forms[k].hidden = k !== kind;
      tabs[k].setAttribute('aria-selected', String(k === kind));
      tabs[k].tabIndex = k === kind ? 0 : -1;
    });
    sent.hidden = true;
    chooser.hidden = false;
    if (focus) tabs[kind].focus();
  }

  function fromHash() { return location.hash === '#consulting' ? 'consulting' : 'needs'; }

  Object.keys(tabs).forEach(function (k) {
    tabs[k].addEventListener('click', function (e) {
      e.preventDefault();
      show(k);
      try { history.replaceState(null, '', '#' + k); } catch (err) { location.hash = k; }
    });
    tabs[k].addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      var next = k === 'needs' ? 'consulting' : 'needs';
      show(next, true);
      try { history.replaceState(null, '', '#' + next); } catch (err) { /* keep going */ }
    });
  });
  window.addEventListener('hashchange', function () { show(fromHash()); });

  /* Coming from a plan on the Consulting page: say which plan. */
  var plan = new URLSearchParams(location.search).get('plan');
  if (plan && /^[A-Za-z ]{2,40}$/.test(plan)) {
    var box = forms.consulting.querySelector('[name="Project"]');
    if (box && !box.value) box.value = "We're interested in the " + plan + ' plan.';
    var hosted = forms.consulting.querySelector('input[value="Maps, 3D models or a hosted tool"]');
    if (hosted) hosted.checked = true;
    show('consulting');
  } else {
    show(fromHash());
  }

  /* Answered questions, in the order asked, as [question, answer] pairs. */
  function fields(form) {
    var out = [], groups = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.name === 'website' || el.type === 'submit' || el.type === 'button') return;
      if (el.type === 'checkbox') {
        if (!(el.name in groups)) { groups[el.name] = []; out.push([el.name, groups[el.name]]); }
        if (el.checked) groups[el.name].push(el.value);
        return;
      }
      var v = (el.value || '').trim();
      if (v) out.push([el.name, v]);
    });
    return out.map(function (f) { return [f[0], Array.isArray(f[1]) ? f[1].join('; ') : f[1]]; })
      .filter(function (f) { return f[1]; });
  }

  function asText(form) {
    return fields(form).map(function (f) {
      return f[1].indexOf('\n') > -1 || f[1].length > 90 ? '\n' + f[0] + ':\n' + f[1] + '\n' : f[0] + ': ' + f[1];
    }).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  function problems(form) {
    var empty = [], badEmail = null;
    Array.prototype.forEach.call(form.querySelectorAll('[required]'), function (el) {
      var v = el.value.trim(), bad = !v;
      if (!bad && el.type === 'email' && !EMAIL.test(v)) { bad = true; badEmail = el; }
      else if (bad) empty.push(el);
      el.setAttribute('aria-invalid', String(bad));
    });
    if (empty.length) {
      var names = empty.map(function (el) { return el.name === 'Project' ? 'project details' : el.name.toLowerCase(); });
      return { el: empty[0], msg: 'Please add your ' + names.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.' };
    }
    if (badEmail) return { el: badEmail, msg: 'Please check your email address. It needs an @ and a domain, like name@example.org.' };
    return null;
  }

  function finish(form, mode) {
    sent.querySelector('[data-when="sent"]').hidden = mode !== 'sent';
    sent.querySelector('[data-when="mail"]').hidden = mode !== 'mail';
    chooser.hidden = true;
    form.hidden = true;
    sent.hidden = false;
    sent.focus();
  }

  /* Fallback: the visitor's own email app, with the answers filled in. */
  function byEmailApp(form, subject, text) {
    var href = 'mailto:' + ADDR + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(text);
    answers.value = 'To: ' + ADDR + '\nSubject: ' + subject + '\n\n' + text;
    finish(form, 'mail');
    /* Long answers can overflow an email link; then copying is the way. */
    if (href.length < 1900) window.location.href = href;
  }

  Object.keys(forms).forEach(function (k) {
    var form = forms[k], err = form.querySelector('.form-error'), btn = form.querySelector('button[type="submit"]');
    var label = btn.textContent;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (btn.disabled) return;
      var p = problems(form);
      if (p) { err.textContent = p.msg; err.hidden = false; p.el.focus(); return; }
      err.hidden = true;

      var org = (form.querySelector('[name="Organization"]').value || '').trim();
      var subject = form.getAttribute('data-subject') + (org ? ': ' + org : '');
      var text = asText(form);
      var endpoint = form.getAttribute('data-endpoint');
      if (!endpoint || !window.fetch) { byEmailApp(form, subject, text); return; }

      btn.disabled = true;
      btn.textContent = 'Sending…';
      var ctrl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 12000);
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: k,
          fields: fields(form),
          website: form.querySelector('[name="website"]').value,
          elapsed: Date.now() - STARTED
        }),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return r.ok && j.ok; });
      }).catch(function () { return false; }).then(function (ok) {
        clearTimeout(timer);
        btn.disabled = false;
        btn.textContent = label;
        if (ok) { form.reset(); finish(form, 'sent'); }
        else byEmailApp(form, subject, text);
      });
    });
  });

  document.getElementById('back-to-form').addEventListener('click', function () { show(active, true); });

  document.getElementById('copy-answers').addEventListener('click', function () {
    var b = this, l = b.textContent;
    function done() { b.textContent = 'Copied'; setTimeout(function () { b.textContent = l; }, 1800); }
    function legacy() {
      answers.focus(); answers.select();
      try { document.execCommand('copy'); done(); } catch (err) { /* the text stays selected to copy by hand */ }
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(answers.value).then(done, legacy);
    else legacy();
  });
})();
