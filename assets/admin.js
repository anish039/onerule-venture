/* OneRule Venture — admin page. Every value is inserted as text, never as HTML. */
(function () {
  'use strict';

  var data = null;
  var tab = 'enquiries';

  function $(sel) { return document.querySelector(sel); }
  function show(state) {
    document.querySelectorAll('[data-state]').forEach(function (el) { el.hidden = el.getAttribute('data-state') !== state; });
  }
  function el(tag, text, cls) {
    var n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function fmtDate(ms) {
    return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function api(path, opts) {
    return fetch(path, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opts || {}))
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, data: d }; }); });
  }
  function matches(text) {
    var q = ($('[data-search]').value || '').trim().toLowerCase();
    return !q || text.toLowerCase().indexOf(q) !== -1;
  }

  /* ---------------- stats ---------------- */
  function renderStats() {
    var weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    $('[data-stat="users"]').textContent = data.users.length;
    $('[data-stat="enquiries"]').textContent = data.enquiries.length;
    $('[data-stat="open"]').textContent = data.enquiries.filter(function (e) { return e.status === 'submitted' || e.status === 'under_review'; }).length;
    $('[data-stat="week"]').textContent = data.users.filter(function (u) { return u.createdAt >= weekAgo; }).length;
  }

  /* ---------------- enquiries table ---------------- */
  function statusSelect(e) {
    var wrap = el('div');
    var sel = el('select');
    sel.setAttribute('aria-label', 'Status of ' + e.referenceId);
    data.statuses.forEach(function (s) {
      var o = el('option', s.label); o.value = s.value; if (s.value === e.status) o.selected = true; sel.appendChild(o);
    });
    var note = el('span', '', 'ad-saved');
    sel.addEventListener('change', function () {
      var wanted = sel.value;
      sel.disabled = true; note.className = 'ad-saved'; note.textContent = 'Saving…';
      api('/api/admin/enquiries/' + encodeURIComponent(e.referenceId) + '/status', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: wanted }),
      }).then(function (r) {
        sel.disabled = false;
        if (r.status === 200 && r.data.status === wanted) {
          e.status = r.data.status; e.statusLabel = r.data.statusLabel; e.updatedAt = r.data.updatedAt;
          note.textContent = 'Saved'; renderStats();
        } else {
          sel.value = e.status; note.className = 'ad-saved err'; note.textContent = (r.data && r.data.error) || 'Not saved';
        }
      }).catch(function () {
        sel.disabled = false; sel.value = e.status; note.className = 'ad-saved err'; note.textContent = 'Not saved: no connection';
      });
    });
    wrap.appendChild(sel); wrap.appendChild(note);
    return wrap;
  }

  function renderEnquiries() {
    var body = $('[data-rows="enquiries"]');
    body.textContent = '';
    var rows = data.enquiries.filter(function (e) {
      return matches([e.referenceId, e.user.name, e.user.email, e.businessName, e.industry, e.stage, e.primaryObjective, e.location, e.statusLabel].join(' '));
    });
    if (!rows.length) {
      var tr = el('tr'); var td = el('td', data.enquiries.length ? 'No enquiries match your search.' : 'No enquiries yet.', 'ad-empty');
      td.colSpan = 9; tr.appendChild(td); body.appendChild(tr); return;
    }
    rows.forEach(function (e) {
      var tr = el('tr');
      tr.appendChild(el('td', fmtDate(e.submittedAt)));
      tr.appendChild(el('td', e.referenceId));
      var who = el('td', e.user.name); who.appendChild(el('small', e.user.email)); tr.appendChild(who);
      var co = el('td', e.businessName); if (e.location) co.appendChild(el('small', e.location)); tr.appendChild(co);
      tr.appendChild(el('td', e.industry || '—'));
      tr.appendChild(el('td', e.stage || '—'));
      tr.appendChild(el('td', e.primaryObjective || '—'));
      var st = el('td'); st.appendChild(statusSelect(e)); tr.appendChild(st);
      var act = el('td'); var b = el('button', 'View details'); b.type = 'button';
      b.addEventListener('click', function () { openDetail(e.referenceId); }); act.appendChild(b); tr.appendChild(act);
      body.appendChild(tr);
    });
  }

  /* ---------------- users table ---------------- */
  function renderUsers() {
    var body = $('[data-rows="users"]');
    body.textContent = '';
    var rows = data.users.filter(function (u) { return matches(u.name + ' ' + u.email); });
    if (!rows.length) {
      var tr = el('tr'); var td = el('td', data.users.length ? 'No users match your search.' : 'No registered users yet.', 'ad-empty');
      td.colSpan = 4; tr.appendChild(td); body.appendChild(tr); return;
    }
    rows.forEach(function (u) {
      var tr = el('tr');
      tr.appendChild(el('td', fmtDate(u.createdAt)));
      tr.appendChild(el('td', u.name));
      var em = el('td'); var a = el('a', u.email); a.href = 'mailto:' + u.email; a.style.color = 'var(--blue)'; em.appendChild(a); tr.appendChild(em);
      tr.appendChild(el('td', String(u.enquiries)));
      body.appendChild(tr);
    });
  }

  /* ---------------- enquiry detail ---------------- */
  function section(title, pairs) {
    var s = el('section', null, 'bd-section');
    var h = el('div', null, 'bd-section-head'); var t = el('div'); t.appendChild(el('h2', title)); h.appendChild(t); s.appendChild(h);
    var dl = el('dl', null, 'bd-dl');
    pairs.forEach(function (p) {
      dl.appendChild(el('dt', p[0]));
      var v = p[1];
      var dd = el('dd');
      if (Array.isArray(v)) {
        if (!v.length) { dd.textContent = 'Not provided'; dd.className = 'empty'; }
        else { var w = el('div', null, 'bd-tags'); v.forEach(function (x) { w.appendChild(el('span', x)); }); dd.appendChild(w); }
      } else if (v == null || v === '') { dd.textContent = 'Not provided'; dd.className = 'empty'; }
      else if (p[2] === 'link' && /^https?:\/\//i.test(v)) { var a = el('a', v); a.href = v; a.target = '_blank'; a.rel = 'noopener noreferrer'; dd.appendChild(a); }
      else if (p[2] === 'mail') { var m = el('a', v); m.href = 'mailto:' + v; dd.appendChild(m); }
      else dd.textContent = v;
      dl.appendChild(dd);
    });
    s.appendChild(dl);
    return s;
  }

  function openDetail(ref) {
    var box = $('[data-detail]');
    box.hidden = false; box.textContent = ''; box.appendChild(el('p', 'Loading enquiry…', 'ad-empty'));
    api('/api/admin/enquiries/' + encodeURIComponent(ref)).then(function (r) {
      box.textContent = '';
      if (r.status !== 200 || !r.data.enquiry) { box.appendChild(el('p', 'Could not load this enquiry.', 'ad-empty')); return; }
      var e = r.data.enquiry;
      box.appendChild(section('Enquiry ' + e.referenceId, [
        ['Status', e.statusLabel], ['Submitted', fmtDate(e.submittedAt)], ['Last updated', fmtDate(e.updatedAt)],
        ['Contact name', e.contact.name], ['Contact email', e.contact.email, 'mail'],
        ['Account', e.user.name + ' (' + e.user.email + '), registered ' + fmtDate(e.user.createdAt)],
      ]));
      box.appendChild(section('Business overview', [
        ['Business name', e.businessName], ['What they offer', e.offering], ['Industry', e.industry],
        ['Location', [e.city, e.state, e.country].filter(Boolean).join(', ')],
        ['Online presence', e.onlinePresence], ['Website / social link', e.onlineLink, 'link'],
      ]));
      box.appendChild(section('Stage and operations', [
        ['Business stage', e.stage], ['Operating for', e.operatingDuration], ['Customers', e.customerType],
        ['Market reach', e.marketReach], ['Paying customers', e.payingCustomers],
      ]));
      box.appendChild(section('Goals and challenges', [
        ['Objectives', e.objectives], ['Biggest challenge', e.challenge], ['Support wanted', e.support],
        ['Goals for the next 12 months', e.goals], ['Anything else', e.additionalInfo],
      ]));
      var close = el('button', 'Close details', 'or-btn or-btn-outline'); close.type = 'button';
      close.addEventListener('click', function () { box.hidden = true; box.textContent = ''; });
      box.appendChild(close);
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function () { box.textContent = ''; box.appendChild(el('p', 'Could not reach the server.', 'ad-empty')); });
  }

  /* ---------------- tabs, search, load ---------------- */
  function render() {
    renderStats();
    if (tab === 'enquiries') renderEnquiries(); else renderUsers();
  }
  document.querySelectorAll('[data-tab]').forEach(function (b) {
    b.addEventListener('click', function () {
      tab = b.getAttribute('data-tab');
      document.querySelectorAll('[data-tab]').forEach(function (x) { x.setAttribute('aria-selected', String(x === b)); });
      document.querySelectorAll('[data-panel]').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== tab; });
      render();
    });
  });
  $('[data-search]').addEventListener('input', render);

  api('/api/admin/overview').then(function (r) {
    if (r.status === 200 && r.data.users) { data = r.data; render(); show('ready'); return; }
    if (r.status === 401 || r.status === 404) { location.replace('/dashboard.html'); return; }
    show('error');
  }).catch(function () { show('error'); });
})();
