'use strict';
/**
 * OneRule Venture — Business Discovery enquiries.
 * Database table, server-side validation and authenticated API handlers.
 * Every query is scoped to the logged-in user's id, so users can only ever see their own enquiries.
 */
const crypto = require('node:crypto');

// Set ALLOW_MULTIPLE_ENQUIRIES=1 to let a user start a new enquiry after submitting one.
const ALLOW_MULTIPLE = process.env.ALLOW_MULTIPLE_ENQUIRIES === '1';

/* ------------------------------------------------------------------ */
/* Allowed answers (stored exactly as shown to the user)               */
/* ------------------------------------------------------------------ */
const OPTIONS = {
  industry: ['Food & Beverage', 'FMCG', 'Manufacturing', 'Retail', 'E-commerce / D2C', 'Fashion & Apparel', 'Technology', 'Healthcare', 'Education', 'Agriculture', 'Professional Services', 'Other'],
  onlinePresence: ['Yes', 'No'],
  stage: ['Idea stage', 'Research & validation', 'MVP / Product development', 'Recently launched', 'Early-stage business', 'Established business', 'Expanding business'],
  operatingDuration: ['Not started yet', 'Less than 1 year', '1–3 years', '3–5 years', 'More than 5 years'],
  customerType: ['Individual consumers (B2C)', 'Other businesses (B2B)', 'Both B2B and B2C', 'Not decided yet'],
  marketReach: ['Local market', 'City / Regional market', 'Multiple states', 'Pan India', 'International market', 'Not decided yet'],
  payingCustomers: ['Yes', 'No', 'Not launched yet'],
  objectives: ['Find the right customers', 'Validate product-market fit', 'Understand market demand', 'Research competitors', 'Develop pricing strategy', 'Improve sales and revenue', 'Build distribution channels', 'Improve marketing and branding', 'Expand into new markets', 'Improve business operations', 'Other'],
  support: ['Business strategy and planning', 'Product-market fit analysis', 'Customer and market research', 'Industry and competitor analysis', 'Business growth strategy', 'Sales and distribution strategy', 'Operational improvement', 'Business health assessment', 'I am not sure yet. I need guidance'],
};

// Status lifecycle — ready for a future admin dashboard to move enquiries along.
const STATUSES = { submitted: 'Submitted', under_review: 'Under review', contacted: 'Contacted', in_progress: 'In progress', closed: 'Closed' };

/* ------------------------------------------------------------------ */
/* Schema                                                              */
/* ------------------------------------------------------------------ */
function init(db) {
  const statusList = Object.keys(STATUSES).map((s) => `'${s}'`).join(',');
  db.exec(`
    CREATE TABLE IF NOT EXISTS enquiries (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      reference_id        TEXT    NOT NULL UNIQUE,
      user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      -- contact details copied from the user's registration profile at submission time
      contact_name        TEXT    NOT NULL,
      contact_email       TEXT    NOT NULL,
      contact_mobile      TEXT,                 -- registration does not collect a mobile number yet
      -- Section A: Business overview
      business_name       TEXT    NOT NULL,
      offering            TEXT    NOT NULL,
      industry            TEXT    NOT NULL,
      city                TEXT    NOT NULL,
      state               TEXT    NOT NULL,
      country             TEXT    NOT NULL DEFAULT 'India',
      has_online_presence TEXT    CHECK (has_online_presence IN ('Yes','No')),
      online_link         TEXT,
      -- Section B: Stage and operations
      business_stage      TEXT    NOT NULL,
      operating_duration  TEXT,
      customer_type       TEXT,
      market_reach        TEXT,
      paying_customers    TEXT,
      -- Section C: Goals and challenges
      primary_objective   TEXT,                 -- first objective selected (for admin list views)
      objectives_json     TEXT    NOT NULL DEFAULT '[]',
      biggest_challenge   TEXT,
      support_json        TEXT    NOT NULL DEFAULT '[]',
      -- Section D: Additional information
      goals_12_months     TEXT,
      additional_info     TEXT,
      -- Workflow
      status              TEXT    NOT NULL DEFAULT 'submitted' CHECK (status IN (${statusList})),
      submitted_at        INTEGER NOT NULL,
      updated_at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_enquiries_user   ON enquiries(user_id, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_enquiries_status ON enquiries(status, submitted_at DESC);

    -- Ready-made listing for a future admin dashboard.
    CREATE VIEW IF NOT EXISTS admin_enquiry_list AS
      SELECT e.reference_id      AS enquiry_id,
             u.name              AS user_name,
             u.email             AS user_email,
             e.business_name     AS company_name,
             e.industry,
             e.business_stage,
             e.primary_objective,
             e.submitted_at,
             e.status
      FROM enquiries e JOIN users u ON u.id = e.user_id
      ORDER BY e.submitted_at DESC;
  `);

  return {
    insert: db.prepare(`
      INSERT INTO enquiries (reference_id, user_id, contact_name, contact_email, contact_mobile,
        business_name, offering, industry, city, state, country, has_online_presence, online_link,
        business_stage, operating_duration, customer_type, market_reach, paying_customers,
        primary_objective, objectives_json, biggest_challenge, support_json, goals_12_months, additional_info,
        status, submitted_at, updated_at)
      VALUES (?,?,?,?,?, ?,?,?,?,?,?,?,?, ?,?,?,?,?, ?,?,?,?,?,?, 'submitted',?,?)`),
    byId: db.prepare('SELECT * FROM enquiries WHERE id = ?'),
    ownByRef: db.prepare('SELECT * FROM enquiries WHERE reference_id = ? AND user_id = ?'),
    ownList: db.prepare('SELECT * FROM enquiries WHERE user_id = ? ORDER BY submitted_at DESC'),
    ownCount: db.prepare('SELECT COUNT(*) AS n FROM enquiries WHERE user_id = ?'),
    latestRef: db.prepare('SELECT reference_id FROM enquiries WHERE user_id = ? ORDER BY submitted_at DESC LIMIT 1'),
  };
}

/* ------------------------------------------------------------------ */
/* Reference IDs: OR-YYYYMMDD-XXXXXX (no ambiguous characters)          */
/* ------------------------------------------------------------------ */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function newReference(now) {
  const d = new Date(now);
  const date = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (const b of bytes) code += ALPHABET[b % ALPHABET.length];
  return `OR-${date}-${code}`;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */
function validate(body) {
  const errors = {};
  const out = {};
  const b = body && typeof body === 'object' ? body : {};

  const text = (key, label, { required = false, max = 200, multiline = false } = {}) => {
    let v = typeof b[key] === 'string' ? b[key] : '';
    v = multiline ? v.replace(/\r\n/g, '\n').trim() : v.trim().replace(/\s+/g, ' ');
    if (required && !v) errors[key] = `Please enter ${label}.`;
    else if (v.length > max) errors[key] = `Please keep this under ${max} characters.`;
    out[key] = v || null;
  };
  const choice = (key, list, { required = false, message } = {}) => {
    const v = typeof b[key] === 'string' ? b[key] : '';
    if (!v) { if (required) errors[key] = message; out[key] = null; return; }
    if (!list.includes(v)) { errors[key] = 'Please choose one of the available options.'; out[key] = null; return; }
    out[key] = v;
  };
  const multi = (key, list) => {
    const arr = Array.isArray(b[key]) ? b[key] : [];
    if (arr.some((v) => typeof v !== 'string' || !list.includes(v))) errors[key] = 'Please choose from the available options.';
    out[key] = list.filter((opt) => arr.includes(opt)); // de-duplicated, in display order
  };

  // Section A
  text('businessName', 'your business or startup name', { required: true, max: 120 });
  text('offering', 'the product or service your business offers', { required: true, max: 2000, multiline: true });
  choice('industry', OPTIONS.industry, { required: true, message: 'Please select your industry.' });
  text('city', 'your city', { required: true, max: 80 });
  text('state', 'your state', { required: true, max: 80 });
  text('country', 'your country', { required: true, max: 80 });
  choice('onlinePresence', OPTIONS.onlinePresence);
  text('onlineLink', 'a link', { max: 300 });
  if (out.onlinePresence !== 'Yes') out.onlineLink = null;
  else if (out.onlineLink && !errors.onlineLink) {
    let link = out.onlineLink;
    if (!/^https?:\/\//i.test(link)) link = `https://${link}`;
    try {
      const u = new URL(link);
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new Error('bad');
      out.onlineLink = u.toString();
    } catch { errors.onlineLink = 'Please enter a valid website or social media link (e.g. www.yourbusiness.com).'; }
  }

  // Section B
  choice('stage', OPTIONS.stage, { required: true, message: 'Please select your current business stage.' });
  choice('operatingDuration', OPTIONS.operatingDuration);
  choice('customerType', OPTIONS.customerType);
  choice('marketReach', OPTIONS.marketReach);
  choice('payingCustomers', OPTIONS.payingCustomers);

  // Section C
  multi('objectives', OPTIONS.objectives);
  text('challenge', 'your biggest challenge', { max: 3000, multiline: true });
  multi('support', OPTIONS.support);

  // Section D
  text('goals', 'your goals', { max: 3000, multiline: true });
  text('additionalInfo', 'additional information', { max: 3000, multiline: true });

  return { errors, data: out };
}

/* ------------------------------------------------------------------ */
/* Output shape (what the browser receives)                            */
/* ------------------------------------------------------------------ */
function toPublic(row) {
  return {
    referenceId: row.reference_id,
    status: row.status,
    statusLabel: STATUSES[row.status] || row.status,
    submittedAt: row.submitted_at,
    contact: { name: row.contact_name, email: row.contact_email, mobile: row.contact_mobile },
    businessName: row.business_name,
    offering: row.offering,
    industry: row.industry,
    city: row.city,
    state: row.state,
    country: row.country,
    onlinePresence: row.has_online_presence,
    onlineLink: row.online_link,
    stage: row.business_stage,
    operatingDuration: row.operating_duration,
    customerType: row.customer_type,
    marketReach: row.market_reach,
    payingCustomers: row.paying_customers,
    objectives: JSON.parse(row.objectives_json || '[]'),
    challenge: row.biggest_challenge,
    support: JSON.parse(row.support_json || '[]'),
    goals: row.goals_12_months,
    additionalInfo: row.additional_info,
  };
}
const toSummary = (row) => ({ referenceId: row.reference_id, businessName: row.business_name, status: row.status, statusLabel: STATUSES[row.status] || row.status, submittedAt: row.submitted_at });

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */
function createHandlers(q, { json, readJson, rateLimited }) {
  function list(user, res) {
    const rows = q.ownList.all(user.id);
    json(res, 200, { enquiries: rows.map(toSummary), canSubmitNew: ALLOW_MULTIPLE || rows.length === 0 });
  }

  function get(user, ref, res) {
    const row = typeof ref === 'string' && ref.length <= 40 ? q.ownByRef.get(ref, user.id) : null;
    if (!row) return json(res, 404, { error: 'Enquiry not found.' }); // also returned for other users' enquiries
    json(res, 200, { enquiry: toPublic(row) });
  }

  async function create(user, req, res) {
    if (rateLimited(`enq:${user.id}`, 10, 60 * 60 * 1000)) return json(res, 429, { error: 'Too many submissions. Please try again later.' });
    const body = await readJson(req);
    const { errors, data } = validate(body);
    if (Object.keys(errors).length) return json(res, 400, { error: 'Please complete the highlighted fields.', fields: errors });

    // From here on everything is synchronous, so the duplicate check and insert cannot interleave.
    if (!ALLOW_MULTIPLE && q.ownCount.get(user.id).n > 0) {
      return json(res, 409, { error: 'You have already submitted your business information.', referenceId: q.latestRef.get(user.id).reference_id });
    }

    const now = Date.now();
    let result;
    for (let attempt = 0; attempt < 5 && !result; attempt++) {
      try {
        result = q.insert.run(
          newReference(now), user.id, user.name, user.email, null,
          data.businessName, data.offering, data.industry, data.city, data.state, data.country, data.onlinePresence, data.onlineLink,
          data.stage, data.operatingDuration, data.customerType, data.marketReach, data.payingCustomers,
          data.objectives[0] || null, JSON.stringify(data.objectives), data.challenge, JSON.stringify(data.support), data.goals, data.additionalInfo,
          now, now);
      } catch (e) {
        if (!String(e.message).includes('UNIQUE constraint failed: enquiries.reference_id')) throw e; // retry only on ID collision
      }
    }
    if (!result) throw new Error('Could not generate a unique reference ID');

    // Read back from the database so the response reflects what was actually saved.
    const saved = q.byId.get(Number(result.lastInsertRowid));
    if (!saved) throw new Error('Enquiry was not saved');
    json(res, 201, { enquiry: toPublic(saved) });
  }

  return { list, get, create };
}

module.exports = { init, createHandlers, toPublic, OPTIONS, STATUSES, ALLOW_MULTIPLE };
