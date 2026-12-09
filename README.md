# OneRule Venture — website with Login & Register

## Run it locally
Requires **Node.js 22.13 or newer** (no `npm install` needed — there are no dependencies).

```
npm start
```
Then open http://localhost:3000

> The site must be opened through this server (not by double-clicking `index.html`),
> because login, register and the dashboard need the server to work.

## Files
| File | Purpose |
|---|---|
| `index.html` | Homepage (unchanged except the header login slot + 2 include lines) |
| `login.html`, `register.html` | Login and sign-up pages |
| `dashboard.html`, `account.html` | Protected pages (logged-in users only) |
| `assets/auth.css` | Styles for the login link, profile dropdown and auth pages |
| `assets/auth.js` | Header: shows Login, or the user's name + profile menu |
| `assets/auth-forms.js` | Form validation, password show/hide, submit |
| `server.js` | Web server + authentication API + SQLite database |
| `enquiries.js` | Business Discovery: `enquiries` table, server-side validation, enquiry API |
| `discover.html` | Business Discovery form ("Let's Understand Your Business") — logged-in users only |
| `enquiry.html` | Thank-you confirmation + read-only view of a submitted enquiry |
| `assets/enquiry.css`, `assets/discover.js`, `assets/enquiry.js`, `assets/dashboard.js` | Form, confirmation and dashboard-status styles/scripts |
| `data/onerule.db` | Created automatically on first run. **Keep it private, back it up, never commit it.** |

## How authentication works
- Passwords are hashed with **scrypt** and a unique random salt per user. Plain-text passwords are never stored.
- Login creates a random session token sent as an **HttpOnly, SameSite=Lax** cookie (7 days). Only a SHA-256 hash of the token is stored, so a leaked database cannot be used to hijack sessions.
- Logout deletes the session on the server, not just in the browser.
- `/dashboard.html` and `/account.html` are blocked on the server for logged-out visitors (redirect to login).
- Cross-site POSTs are rejected, login attempts are rate-limited (8 per 15 min per email/IP), and the same error is shown for wrong email or wrong password.

## Going live (e.g. Hostinger Node.js hosting)
1. Upload the project (or deploy from GitHub) as a **Node.js app**, entry file `server.js`, start command `npm start`.
2. Set environment variables:
   - `NODE_ENV=production` — makes the login cookie HTTPS-only (your site must use HTTPS)
   - `TRUST_PROXY=1` — when the host runs the app behind a proxy, so rate limiting sees real visitor IPs
   - `DATA_DIR=/path/outside/public_html` (optional) — where to keep the database
3. Make sure the database folder persists between deploys and is backed up.

## Business Discovery enquiries
Dashboard → **Discuss your business → Get started** opens `discover.html`. On submit the server validates every
field, saves the enquiry linked to the logged-in user, and returns a reference ID like `OR-20261209-2P2QDQ`.

**API (all require login; users can only ever see their own enquiries):**
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/enquiries` | The user's enquiries (summary) + whether a new one is allowed |
| `GET` | `/api/enquiries/:referenceId` | Full details of one of the user's own enquiries (404 for anyone else's) |
| `POST` | `/api/enquiries` | Submit a new enquiry (JSON) |

**One enquiry per user** by default. To allow users to start another enquiry later, set `ALLOW_MULTIPLE_ENQUIRIES=1`.

**For a future admin dashboard:** query the `admin_enquiry_list` view
(`enquiry_id, user_name, user_email, company_name, industry, business_stage, primary_objective, submitted_at, status`).
`status` accepts `submitted`, `under_review`, `contacted`, `in_progress`, `closed`.
`submitted_at` is milliseconds since 1970 (UTC).

`discover.html` is generated from the option lists in `enquiries.js`. If you change an option, change it in
`enquiries.js` and update the matching label in `discover.html` so the form and the server stay in sync.
