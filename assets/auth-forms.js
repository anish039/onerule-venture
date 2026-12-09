/* OneRule Venture — login & register form behaviour (validation, password toggle, submit). */
(function () {
  'use strict';

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var EYE = '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a17.7 17.7 0 0 1-3.2 4.2M6.6 6.6A17.4 17.4 0 0 0 2 12s3.5 7 10 7a9.8 9.8 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

  var form = document.querySelector('[data-auth-form]');
  if (!form) return;
  var mode = form.getAttribute('data-auth-form'); // "login" | "register"
  var alertBox = form.querySelector('.or-alert');
  var submit = form.querySelector('button[type="submit"]');
  var submitLabel = submit.innerHTML;
  var next = new URLSearchParams(location.search).get('next') || '';

  // keep ?next= when switching between login and register
  if (next) document.querySelectorAll('[data-keep-next]').forEach(function (a) { a.href = a.getAttribute('href') + '?next=' + encodeURIComponent(next); });

  /* ---------- password visibility toggles ---------- */
  form.querySelectorAll('.or-toggle').forEach(function (btn) {
    var input = btn.parentElement.querySelector('input');
    btn.innerHTML = EYE;
    btn.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? EYE_OFF : EYE;
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      btn.setAttribute('aria-pressed', String(show));
      input.focus();
    });
  });

  /* ---------- field errors ---------- */
  function field(name) { return form.querySelector('[name="' + name + '"]'); }
  function setError(name, msg) {
    var input = field(name); if (!input) return;
    var wrap = input.closest('.or-field');
    wrap.classList.toggle('invalid', !!msg);
    wrap.querySelector('.or-err').textContent = msg || '';
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }
  function showAlert(msg, kind) {
    alertBox.textContent = msg || '';
    alertBox.className = 'or-alert' + (msg ? ' show ' + (kind || 'error') : '');
  }

  function validate() {
    var v = {}, e = {};
    ['name', 'email', 'password', 'confirmPassword'].forEach(function (n) { if (field(n)) v[n] = field(n).value; });
    var email = (v.email || '').trim();

    if (mode === 'register') {
      var name = (v.name || '').trim();
      if (name.length < 2) e.name = 'Please enter your full name (at least 2 characters).';
      else if (name.length > 80) e.name = 'Name must be 80 characters or fewer.';
    }
    if (!email) e.email = 'Please enter your email address.';
    else if (!EMAIL_RE.test(email)) e.email = 'Please enter a valid email address.';

    if (mode === 'register') {
      if (!v.password) e.password = 'Please create a password.';
      else if (v.password.length < 8) e.password = 'Password must be at least 8 characters.';
      else if (v.password.length > 128) e.password = 'Password must be 128 characters or fewer.';
      else if (!/[A-Za-z]/.test(v.password) || !/\d/.test(v.password)) e.password = 'Password must include at least one letter and one number.';
      if (!v.confirmPassword) e.confirmPassword = 'Please confirm your password.';
      else if (v.password !== v.confirmPassword) e.confirmPassword = 'Passwords do not match.';
    } else if (!v.password) {
      e.password = 'Please enter your password.';
    }
    return { values: v, errors: e };
  }

  // clear a field's error as soon as the user edits it
  form.querySelectorAll('input').forEach(function (input) {
    input.addEventListener('input', function () { setError(input.name, ''); showAlert(''); });
  });

  /* ---------- password strength meter (register) ---------- */
  var meter = form.querySelector('.or-strength');
  if (meter && field('password')) {
    var bars = meter.querySelectorAll('i');
    var colors = ['#d64545', '#e8a33d', '#62c1f0', '#1590d4'];
    field('password').addEventListener('input', function () {
      var p = this.value, s = 0;
      if (p.length >= 8) s++;
      if (/[A-Za-z]/.test(p) && /\d/.test(p)) s++;
      if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++;
      if (/[^A-Za-z0-9]/.test(p) || p.length >= 14) s++;
      bars.forEach(function (b, i) { b.style.background = p && i < s ? colors[s - 1] : '#e6eef6'; });
    });
  }

  /* ---------- submit ---------- */
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    showAlert('');
    var r = validate();
    ['name', 'email', 'password', 'confirmPassword'].forEach(function (n) { setError(n, r.errors[n]); });
    var firstBad = Object.keys(r.errors)[0];
    if (firstBad) { field(firstBad).focus(); return; }

    var payload = { email: r.values.email.trim(), password: r.values.password, next: next };
    if (mode === 'register') { payload.name = r.values.name.trim(); payload.confirmPassword = r.values.confirmPassword; }

    submit.disabled = true;
    submit.textContent = mode === 'register' ? 'Creating your account…' : 'Logging in…';

    fetch('/api/' + mode, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (r) {
        if (r.ok) {
          showAlert(mode === 'register' ? 'Account created! Taking you to your dashboard…' : 'Welcome back! Redirecting…', 'ok');
          window.location.replace(r.data.next || '/dashboard.html');
          return;
        }
        var f = r.data.fields || {};
        Object.keys(f).forEach(function (n) { setError(n, f[n]); });
        showAlert(r.data.error || 'Something went wrong. Please try again.');
        if (mode === 'login' && !Object.keys(f).length) { field('password').value = ''; field('password').focus(); }
        reset();
      })
      .catch(function () {
        showAlert('Could not reach the server. Please check your connection and try again.');
        reset();
      });

    function reset() { submit.disabled = false; submit.innerHTML = submitLabel; }
  });
})();
