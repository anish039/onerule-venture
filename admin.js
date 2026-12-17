/* OneRule Venture — admin area: registered users, all enquiries, enquiry status.
 *
 * Who is an admin:
 *   - any email listed in the ADMIN_EMAILS environment variable (comma-separated), and
 *   - the site owner, recognised by the SHA-256 fingerprint below, so the address itself
 *     never appears in this (public) repository.
 * Everything here answers 404 to anyone else, so the admin area does not reveal it exists.
 */
'use strict';

const crypto = require('node:crypto');

const OWNER_EMAIL_SHA256 = new Set([
  '054ba14884f5bd046e5752e9d523cf395dea06b2e5d269219a1f3d6043e29a92',
]);
const EXTRA_ADMINS = new Set(
  String(process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
);

function isAdmin(user) {
  if (!user || typeof user.email !== 'string') return false;
  const email = user.email.trim().toLowerCase();
  if (EXTRA_ADMINS.has(email)) return true;
  return OWNER_EMAIL_SHA256.has(crypto.createHash('sha256').update(email).digest('hex'));
}

function init(db) {
  return {
    users: db.prepare(`
      SELECT u.id, u.name, u.email, u.created_at, COUNT(e.id) AS enquiries
      FROM users u LEFT JOIN enquiries e ON e.user_id = u.id
      GROUP BY u.id ORDER BY u.created_at DESC`),
    enquiries: db.prepare(`
      SELECT e.reference_id, e.business_name, e.industry, e.business_stage, e.primary_objective,
             e.city, e.state, e.status, e.submitted_at, e.updated_at, u.name AS user_name, u.email AS user_email
      FROM enquiries e JOIN users u ON u.id = e.user_id
      ORDER BY e.submitted_at DESC`),
    byRef: db.prepare(`
      SELECT e.*, u.name AS user_name, u.email AS user_email, u.created_at AS user_created_at
      FROM enquiries e JOIN users u ON u.id = e.user_id WHERE e.reference_id = ?`),
    setStatus: db.prepare('UPDATE enquiries SET status = ?, updated_at = ? WHERE reference_id = ?'),
  };
}

function createHandlers(q, { json, readJson, enquiries }) {
  const { STATUSES, toPublic } = enquiries;
  const label = (s) => STATUSES[s] || s;

  function overview(res) {
    const users = q.users.all().map((u) => ({
      id: u.id, name: u.name, email: u.email, createdAt: u.created_at, enquiries: u.enquiries,
    }));
    const list = q.enquiries.all().map((e) => ({
      referenceId: e.reference_id, businessName: e.business_name, industry: e.industry, stage: e.business_stage,
      primaryObjective: e.primary_objective, location: [e.city, e.state].filter(Boolean).join(', '),
      status: e.status, statusLabel: label(e.status), submittedAt: e.submitted_at, updatedAt: e.updated_at,
      user: { name: e.user_name, email: e.user_email },
    }));
    json(res, 200, {
      users, enquiries: list,
      statuses: Object.entries(STATUSES).map(([value, text]) => ({ value, label: text })),
    }, { 'Cache-Control': 'no-store' });
  }

  function enquiry(ref, res) {
    const row = typeof ref === 'string' && ref.length <= 40 ? q.byRef.get(ref) : null;
    if (!row) return json(res, 404, { error: 'Enquiry not found.' });
    json(res, 200, {
      enquiry: { ...toPublic(row), updatedAt: row.updated_at, user: { name: row.user_name, email: row.user_email, createdAt: row.user_created_at } },
    }, { 'Cache-Control': 'no-store' });
  }

  async function updateStatus(ref, req, res) {
    const body = await readJson(req);
    const status = body && typeof body.status === 'string' ? body.status : '';
    if (!Object.prototype.hasOwnProperty.call(STATUSES, status)) return json(res, 400, { error: 'Please choose a valid status.' });
    const result = typeof ref === 'string' && ref.length <= 40 ? q.setStatus.run(status, Date.now(), ref) : { changes: 0 };
    if (!result.changes) return json(res, 404, { error: 'Enquiry not found.' });
    const row = q.byRef.get(ref); // read back what was saved
    json(res, 200, { referenceId: row.reference_id, status: row.status, statusLabel: label(row.status), updatedAt: row.updated_at });
  }

  return { overview, enquiry, updateStatus };
}

module.exports = { isAdmin, init, createHandlers };
