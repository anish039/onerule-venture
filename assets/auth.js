/* OneRule Venture — session-aware header (login link / profile dropdown).
   Looks for an element with [data-auth-slot] and asks the server who is logged in. */
(function () {
  'use strict';

  var ICON = {
    user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/></svg>',
    chev: '<svg class="or-chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
    account: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/></svg>',
    dash: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
    logout: '<svg viewBox="0 0 24 24"><path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3"/></svg>'
  };

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    var s = (parts[0] || '?').charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : '');
    return s.toUpperCase();
  }

  function logout() {
    return fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .catch(function () {})
      .then(function () { window.location.replace('/'); });
  }

  function renderGuest(slot) {
    var next = /\/(dashboard|account)/.test(location.pathname) ? '?next=' + encodeURIComponent(location.pathname) : '';
    slot.innerHTML = '<a class="or-login" title="Log in / Sign up" href="/login.html' + next + '">' + ICON.user + '<span class="or-login-text">Log in / Sign up</span></a>';
  }

  function renderUser(slot, user) {
    slot.innerHTML =
      '<button type="button" class="or-user" aria-label="Account menu" aria-haspopup="menu" aria-expanded="false" aria-controls="or-user-menu">' +
        '<span class="or-avatar" aria-hidden="true"></span><span class="or-name"></span>' + ICON.chev +
      '</button>' +
      '<div class="or-menu" id="or-user-menu" role="menu">' +
        '<div class="or-menu-head"><b></b><span></span></div>' +
        '<a role="menuitem" href="/account.html">' + ICON.account + 'My Account</a>' +
        '<a role="menuitem" href="/dashboard.html">' + ICON.dash + 'Dashboard</a>' +
        '<hr>' +
        '<button role="menuitem" type="button" class="or-logout">' + ICON.logout + 'Logout</button>' +
      '</div>';

    // user-provided values are inserted as text only (never as HTML)
    slot.querySelector('.or-avatar').textContent = initials(user.name);
    slot.querySelector('.or-name').textContent = user.name;
    slot.querySelector('.or-menu-head b').textContent = user.name;
    slot.querySelector('.or-menu-head span').textContent = user.email;

    var btn = slot.querySelector('.or-user');
    var menu = slot.querySelector('.or-menu');
    function setOpen(open) {
      menu.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', String(open));
    }
    btn.addEventListener('click', function (e) { e.stopPropagation(); setOpen(!menu.classList.contains('open')); });
    document.addEventListener('click', function (e) { if (!slot.contains(e.target)) setOpen(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && menu.classList.contains('open')) { setOpen(false); btn.focus(); } });
    slot.querySelector('.or-logout').addEventListener('click', logout);
  }

  // Logged-in visitors keep each "Discuss Your Business" button's own destination;
  // guests keep the login link written in the page.
  function restoreMemberLinks() {
    document.querySelectorAll('a[data-member-href]').forEach(function (a) {
      a.setAttribute('href', a.getAttribute('data-member-href'));
    });
  }

  // Fill any [data-user="name|email|since|initials|first"] placeholders on the page.
  function fillPage(user) {
    var since = new Date(user.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    var values = { name: user.name, email: user.email, since: since, initials: initials(user.name), first: String(user.name).split(' ')[0] };
    document.querySelectorAll('[data-user]').forEach(function (el) {
      var v = values[el.getAttribute('data-user')];
      if (v != null) el.textContent = v;
    });
    document.querySelectorAll('[data-logout]').forEach(function (el) { el.addEventListener('click', logout); });
  }

  var slot = document.querySelector('[data-auth-slot]');
  var protectedPage = document.body.hasAttribute('data-protected');

  fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : { user: null }; })
    .catch(function () { return { user: null }; })
    .then(function (data) {
      var user = data && data.user;
      if (!user && protectedPage) { window.location.replace('/login.html?next=' + encodeURIComponent(location.pathname)); return; }
      if (slot) { user ? renderUser(slot, user) : renderGuest(slot); }
      if (user) { fillPage(user); restoreMemberLinks(); }
    });

  // Pages restored from the back/forward cache after logout must re-check the session.
  window.addEventListener('pageshow', function (e) { if (e.persisted && protectedPage) window.location.reload(); });
})();
