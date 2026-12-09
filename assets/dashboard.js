/* OneRule Venture — Dashboard: show the Discuss Your Business enquiry status once submitted. */
(function () {
  'use strict';

  var panel = document.querySelector('[data-enquiry-panel]');
  if (!panel) return;

  function node(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  var ARROW = '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  var TICK_ICON = '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>';

  fetch('/api/enquiries', { credentials: 'same-origin', cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (!d || !d.enquiries || !d.enquiries.length) return; // no enquiry yet: keep the original "Get started" card
      var e = d.enquiries[0];
      var date = new Date(e.submittedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

      panel.textContent = '';
      var icon = node('div', 'ibox'); icon.innerHTML = TICK_ICON; panel.appendChild(icon);
      panel.appendChild(node('h3', null, 'Business information submitted'));
      panel.appendChild(node('p', null, 'Thank you — our team is reviewing your business information and will be in touch soon.'));

      var dl = node('dl', 'bd-card-meta');
      [['Reference ID', node('span', null, e.referenceId)],
       ['Status', node('span', 'bd-status', e.statusLabel)],
       ['Submitted', node('span', null, date)]].forEach(function (row) {
        var div = node('div'); div.appendChild(node('dt', null, row[0]));
        var dd = node('dd'); dd.appendChild(row[1]); div.appendChild(dd); dl.appendChild(div);
      });
      panel.appendChild(dl);

      var view = node('a', 'or-link'); view.href = '/enquiry.html?ref=' + encodeURIComponent(e.referenceId);
      view.innerHTML = 'View submitted information ' + ARROW;
      panel.appendChild(view);

      if (d.canSubmitNew) { // only when multiple enquiries are enabled on the server
        var again = node('a', 'or-link'); again.href = '/discover.html'; again.style.marginLeft = '18px';
        again.innerHTML = 'Start a new enquiry ' + ARROW;
        panel.appendChild(again);
      }
    })
    .catch(function () { /* leave the card as it is if the status cannot be loaded */ });
})();
