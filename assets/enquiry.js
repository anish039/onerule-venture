/* OneRule Venture — enquiry confirmation + read-only view. All values are rendered as text. */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var ref = params.get('ref') || '';
  var justSubmitted = params.get('submitted') === '1';

  function show(state) {
    document.querySelectorAll('[data-state]').forEach(function (el) { el.hidden = el.getAttribute('data-state') !== state; });
  }
  function fmtDate(ms) {
    return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function set(key, value) {
    document.querySelectorAll('[data-e="' + key + '"]').forEach(function (el) {
      el.textContent = '';
      el.classList.remove('empty');
      if (Array.isArray(value)) {
        if (!value.length) { el.textContent = 'Not provided'; el.classList.add('empty'); return; }
        var wrap = document.createElement('div'); wrap.className = 'bd-tags';
        value.forEach(function (v) { var s = document.createElement('span'); s.textContent = v; wrap.appendChild(s); });
        el.appendChild(wrap);
      } else if (value == null || value === '') {
        el.textContent = 'Not provided'; el.classList.add('empty');
      } else {
        el.textContent = value;
      }
    });
  }

  if (!ref) { show('error'); return; }

  fetch('/api/enquiries/' + encodeURIComponent(ref), { credentials: 'same-origin', cache: 'no-store' })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, data: d }; }); })
    .then(function (r) {
      if (r.status === 401) { location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search)); return; }
      if (r.status !== 200 || !r.data.enquiry) {
        if (r.status !== 404) document.querySelector('[data-error-text]').textContent = 'We could not load your enquiry right now. Please try again shortly.';
        show('error');
        return;
      }
      var e = r.data.enquiry;
      set('referenceId', e.referenceId);
      set('submittedDate', fmtDate(e.submittedAt));
      set('statusLabel', e.statusLabel);
      set('businessName', e.businessName);
      set('offering', e.offering);
      set('industry', e.industry);
      set('location', [e.city, e.state, e.country].filter(Boolean).join(', '));
      set('onlinePresence', e.onlinePresence);
      set('stage', e.stage);
      set('operatingDuration', e.operatingDuration);
      set('customerType', e.customerType);
      set('marketReach', e.marketReach);
      set('payingCustomers', e.payingCustomers);
      set('objectives', e.objectives);
      set('challenge', e.challenge);
      set('support', e.support);
      set('goals', e.goals);
      set('additionalInfo', e.additionalInfo);
      set('contactName', e.contact.name);
      set('contactEmail', e.contact.email);

      // Link: only http(s) URLs (validated on the server) become clickable.
      var linkEl = document.querySelector('[data-e="onlineLink"]');
      if (e.onlineLink && /^https?:\/\//i.test(e.onlineLink)) {
        linkEl.textContent = ''; linkEl.classList.remove('empty');
        var a = document.createElement('a'); a.href = e.onlineLink; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = e.onlineLink;
        linkEl.appendChild(a);
      } else set('onlineLink', null);

      document.querySelector('[data-thanks]').hidden = !justSubmitted;
      document.querySelector('[data-viewhead]').hidden = justSubmitted;
      document.title = (justSubmitted ? 'Thank you' : 'Enquiry ' + e.referenceId) + ' | OneRule Venture';
      show('ready');
    })
    .catch(function () {
      document.querySelector('[data-error-text]').textContent = 'We could not reach the server. Please check your connection and try again.';
      show('error');
    });
})();
