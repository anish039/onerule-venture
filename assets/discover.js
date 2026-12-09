/* OneRule Venture — Business Discovery form: validation, progress, single submission. */
(function () {
  'use strict';

  var form = document.getElementById('discovery-form');
  if (!form) return;
  var submitBtn = form.querySelector('button[type="submit"]');
  var submitLabel = submitBtn.innerHTML;
  var alertBox = form.querySelector('.bd-submit .or-alert');
  var submitting = false;

  // If this account already has an enquiry, show it instead (server also enforces this).
  fetch('/api/enquiries', { credentials: 'same-origin', cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (d && !d.canSubmitNew && d.enquiries.length) window.location.replace('/enquiry.html?ref=' + encodeURIComponent(d.enquiries[0].referenceId));
    })
    .catch(function () {});

  /* ---------- helpers ---------- */
  function el(name) { return form.elements[name]; }
  function val(name) {
    var e = el(name);
    if (!e) return '';
    if (e instanceof RadioNodeList || (e.length && e[0] && e[0].type === 'radio')) {
      var c = form.querySelector('input[name="' + name + '"]:checked');
      return c ? c.value : '';
    }
    return e.value;
  }
  function checked(name) {
    return Array.prototype.map.call(form.querySelectorAll('input[name="' + name + '"]:checked'), function (i) { return i.value; });
  }
  function wrap(name) { return form.querySelector('[data-field="' + name + '"]'); }
  function setError(name, msg) {
    var w = wrap(name); if (!w) return;
    w.classList.toggle('invalid', !!msg);
    var e = w.querySelector('.or-err'); if (e) e.textContent = msg || '';
    w.querySelectorAll('input,select,textarea').forEach(function (i) { if (i.type !== 'radio' && i.type !== 'checkbox') i.setAttribute('aria-invalid', msg ? 'true' : 'false'); });
  }
  function showAlert(msg, kind, html) {
    if (html) alertBox.innerHTML = html; else alertBox.textContent = msg || '';
    alertBox.className = 'or-alert' + (msg || html ? ' show ' + (kind || 'error') : '');
  }

  /* ---------- website link field only when "Yes" ---------- */
  function syncLink() {
    var yes = val('onlinePresence') === 'Yes';
    wrap('onlineLink').classList.toggle('bd-hidden', !yes);
    if (!yes) setError('onlineLink', '');
  }
  form.querySelectorAll('input[name="onlinePresence"]').forEach(function (r) { r.addEventListener('change', syncLink); });
  syncLink();

  /* ---------- validation (mirrors the server) ---------- */
  var REQUIRED = {
    businessName: 'Please enter your business or startup name.',
    offering: 'Please describe the product or service your business offers.',
    industry: 'Please select your industry.',
    city: 'Please enter your city.',
    state: 'Please enter your state.',
    country: 'Please enter your country.',
    stage: 'Please select your current business stage.'
  };
  function validate() {
    var errors = {};
    Object.keys(REQUIRED).forEach(function (k) { if (!String(val(k)).trim()) errors[k] = REQUIRED[k]; });
    if (val('onlinePresence') === 'Yes') {
      var link = val('onlineLink').trim();
      if (link) {
        try {
          var u = new URL(/^https?:\/\//i.test(link) ? link : 'https://' + link);
          if (u.hostname.indexOf('.') < 0) throw 0;
        } catch (e) { errors.onlineLink = 'Please enter a valid website or social media link (e.g. www.yourbusiness.com).'; }
      }
    }
    return errors;
  }
  var ALL_FIELDS = ['businessName', 'offering', 'industry', 'city', 'state', 'country', 'onlinePresence', 'onlineLink', 'stage', 'operatingDuration', 'customerType', 'marketReach', 'payingCustomers', 'objectives', 'challenge', 'support', 'goals', 'additionalInfo'];

  /* ---------- progress indicator ---------- */
  var SECTION_FIELDS = {
    a: ['businessName', 'offering', 'industry', 'city', 'state', 'country', 'onlinePresence'],
    b: ['stage', 'operatingDuration', 'customerType', 'marketReach', 'payingCustomers'],
    c: ['objectives', 'challenge', 'support'],
    d: ['goals']
  };
  function answered(name) { return name === 'objectives' || name === 'support' ? checked(name).length > 0 : String(val(name)).trim() !== ''; }
  function updateProgress() {
    var total = 0, done = 0;
    Object.keys(SECTION_FIELDS).forEach(function (s) {
      var f = SECTION_FIELDS[s], n = f.filter(answered).length;
      total += f.length; done += n;
      var li = document.querySelector('[data-step="' + s + '"]');
      var hasErr = !!document.querySelector('[data-section="' + s + '"] .or-field.invalid');
      li.classList.toggle('done', n === f.length && !hasErr);
      li.classList.toggle('error', hasErr);
    });
    var pct = Math.round((done / total) * 100);
    document.querySelector('[data-progress-pct]').textContent = pct;
    document.querySelector('[data-progress-bar]').style.width = pct + '%';
  }
  form.addEventListener('input', function (e) { if (e.target.name) setError(e.target.name, ''); showAlert(''); updateProgress(); });
  form.addEventListener('change', function (e) { if (e.target.name) setError(e.target.name, ''); updateProgress(); });
  updateProgress();

  /* ---------- submit ---------- */
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (submitting) return; // ignore repeated clicks / Enter presses
    showAlert('');
    ALL_FIELDS.forEach(function (k) { setError(k, ''); });

    var errors = validate();
    var keys = Object.keys(errors);
    if (keys.length) {
      keys.forEach(function (k) { setError(k, errors[k]); });
      updateProgress();
      showAlert('Please complete the highlighted fields (' + keys.length + ').');
      var first = wrap(keys[0]);
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      var input = first.querySelector('input,select,textarea'); if (input) setTimeout(function () { input.focus({ preventScroll: true }); }, 350);
      return;
    }

    var payload = {};
    ALL_FIELDS.forEach(function (k) { payload[k] = k === 'objectives' || k === 'support' ? checked(k) : String(val(k)); });

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Submitting your information…';

    fetch('/api/enquiries', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (d) { return { status: res.status, data: d }; }); })
      .then(function (r) {
        if (r.status === 201 && r.data.enquiry && r.data.enquiry.referenceId) {
          // Saved and confirmed by the database — go to the confirmation screen.
          window.location.replace('/enquiry.html?ref=' + encodeURIComponent(r.data.enquiry.referenceId) + '&submitted=1');
          return;
        }
        if (r.status === 401) { window.location.replace('/login.html?next=' + encodeURIComponent('/discover.html')); return; }
        if (r.status === 409 && r.data.referenceId) {
          showAlert(null, 'error', 'You have already submitted your business information. <a href="/enquiry.html?ref=' + encodeURIComponent(r.data.referenceId) + '">View your enquiry</a>.');
          return fail(true);
        }
        var f = r.data.fields || {};
        Object.keys(f).forEach(function (k) { setError(k, f[k]); });
        updateProgress();
        showAlert(r.data.error || 'We could not save your information. Please try again.');
        var firstBad = Object.keys(f)[0];
        if (firstBad && wrap(firstBad)) wrap(firstBad).scrollIntoView({ behavior: 'smooth', block: 'center' });
        fail();
      })
      .catch(function () {
        showAlert('We could not reach the server, so your information was not saved. Please check your connection and try again.');
        fail();
      });

    function fail(keepDisabled) {
      submitting = !!keepDisabled;
      submitBtn.disabled = !!keepDisabled;
      submitBtn.innerHTML = submitLabel;
    }
  });
})();
