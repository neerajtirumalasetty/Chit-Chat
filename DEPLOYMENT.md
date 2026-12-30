# Deployment Guide

Full deployment takes about 20–30 minutes end-to-end.

---

## Step 1 — MongoDB Atlas (free M0 cluster)

1. Go to https://cloud.mongodb.com and sign up / log in.
2. Create a new **free M0 cluster** (any region is fine, pick one close to your Render region).
3. **Database Access** → Add New Database User → username + strong password (save these).
4. **Network Access** → Add IP Address → **Allow Access from Anywhere** (`0.0.0.0/0`).
   - Render uses dynamic IPs, so you can't whitelist a specific IP — `0.0.0.0/0` is standard practice for Render-hosted backends.
5. **Connect** (on your cluster) → **Compass** → copy the connection string.
   Replace `<password>` with the password you just created.
   Final format: `mongodb+srv://user:pass@cluster0.abc123.mongodb.net/chat-app?retryWrites=true&w=majority`

---

## Step 2 — Cloudinary (free tier)

1. Sign up at https://cloudinary.com.
2. From the Dashboard, note your **Cloud Name**, **API Key**, and **API Secret**.

---

## Step 3 — Generate JWT secrets

Run this locally twice to generate two different secrets:

```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

One for `JWT_SECRET`, one for `JWT_REFRESH_SECRET`. Keep these somewhere safe.

---

## Step 4 — Deploy backend to Render

1. Push your project to GitHub (or GitLab).
2. Go to https://render.com → **New** → **Web Service**.
3. Connect your repo and set:
   - **Root Directory:** `backend`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance Type:** Free
4. Under **Environment Variables**, add ALL of the following
   (do NOT commit your `.env` file — set these in the Render dashboard):

   | Key | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `MONGO_URI` | your Atlas connection string |
   | `JWT_SECRET` | first random hex string |
   | `JWT_REFRESH_SECRET` | second random hex string |
   | `JWT_ACCESS_EXPIRES` | `15m` |
   | `JWT_REFRESH_EXPIRES` | `7d` |
   | `CLOUDINARY_CLOUD_NAME` | from Cloudinary dashboard |
   | `CLOUDINARY_API_KEY` | from Cloudinary dashboard |
   | `CLOUDINARY_API_SECRET` | from Cloudinary dashboard |
   | `CLIENT_URL` | leave blank for now — fill in after Step 5 |
   | `REDIS_URL` | optional — see Step 4b |
   | `GOOGLE_CLIENT_ID` | optional — see Step 4c (Google sign-in) |
   | `RATE_LIMIT_MAX` | `300` (global requests / 15 min) |
   | `AUTH_RATE_LIMIT_MAX` | `10` (register/login / 15 min) |
   | `INSTANCE_ID` | `1` (change per replica when scaling — shows in health) |

5. Click **Create Web Service**. Wait for the first deploy (3–5 min).
6. Once live, test: `https://your-backend.onrender.com/api/health` should return
   something like:

   ```json
   {
     "status": "ok",
     "db": "connected",
     "redis": "not-configured",
     "jobs": "inline",
     "instance": "1",
     "uptimeSeconds": 12,
     "timestamp": "..."
   }
   ```

   The health endpoint always returns 200 while the process is alive — it
   *reports* what's connected instead of failing (a sleeping free-tier Atlas
   cluster would otherwise cause a restart loop). `db: "connecting"` right
   after boot is normal; it flips to `connected` within seconds.

---

## Step 4b — Redis via Render Key Value (optional, recommended)

Redis unlocks the scaling features: shared presence with TTL, the Socket.io
adapter (multi-instance), and the BullMQ notification queue. **The app runs
fine without it** — it detects the missing `REDIS_URL` and switches to
single-instance fallback mode automatically.

1. Render dashboard → **New** → **Key Value** (free tier: 25 MB, 50 connections).
2. **Create it in the same region as your web service** (e.g. Oregon) so the
   internal connection string stays private and low-latency.
3. Copy the **Internal Connection URL** (looks like
   `redis://default:<password>@<host>:6379` — or `rediss://` if TLS is on;
   the app handles both).
4. Paste it into your backend service's `REDIS_URL` env var, then
   **Manual Deploy → Deploy latest commit** (env changes don't hot-reload).
5. Verify: `GET /api/health` should now show `"redis": "ready"` and
   `"jobs": "queue"`.

**If Redis is misconfigured the server still boots** — it logs the error and
keeps running in fallback mode. Check the deploy logs if health shows
`redis: "error"`.

---

## Step 4c — Google sign-in (optional)

Adds a "Continue with Google" button to login/register. The backend verifies
Google's signed ID tokens; the frontend renders the official Google button.
**Without this step everything else works** — the button simply doesn't render
when the client ID is missing.

1. Go to https://console.cloud.google.com → create a project (any name).
2. **APIs & Services → OAuth consent screen**: choose *External*, fill in the
   app name + your email, and add your scopes (`email`, `profile`, `openid`).
   No verification needed while it's in "Testing" mode — add your own Gmail
   under **Test users** (or publish to production for everyone).
3. **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - **Authorized JavaScript origins** (must match exactly, no trailing slash):
     - `https://your-app.vercel.app` (your Vercel URL)
     - `http://localhost:5173` (for local dev)
4. Copy the **Client ID** (looks like `abc123....apps.googleusercontent.com`).
5. Set it in BOTH places:
   - Render backend env: `GOOGLE_CLIENT_ID`
   - Vercel frontend env: `VITE_GOOGLE_CLIENT_ID` (Step 5 table)
   - Local dev: `frontend/.env` → `VITE_GOOGLE_CLIENT_ID=...`
6. Redeploy both (env changes don't hot-reload).

**How account linking works:** the first Google sign-in creates the account
(with a random password nobody knows — Google *is* the login method for it).
If an email/password account with the same email already exists, Google sign-in
links to that account instead — but only when Google has verified the email.

---

## Step 5 — Deploy frontend to Vercel

1. Go to https://vercel.com → **New Project** → import your repo.
2. Set **Root Directory** to `frontend`.
3. Vercel auto-detects Vite — build settings will be correct automatically.
4. Under **Environment Variables**, add:

   | Key | Value |
   |---|---|
   | `VITE_API_URL` | `https://your-backend.onrender.com/api` |
   | `VITE_SOCKET_URL` | `https://your-backend.onrender.com` |
   | `VITE_GOOGLE_CLIENT_ID` | optional — see Step 4c |

5. Click **Deploy**. Wait ~1 min.
6. Note your Vercel URL (e.g. `https://chat-app-neeraj.vercel.app`).

---

## Step 6 — Wire CORS (the step people always forget)

Go back to **Render** → your backend service → **Environment** and set:

```
CLIENT_URL=https://chat-app-neeraj.vercel.app
```

Then **Manual Deploy** → **Deploy latest commit** so the server restarts with the updated CORS config.

Without this step, your frontend will get blocked by CORS on every API request.

---

## Step 7 — Verify end-to-end

1. Open your Vercel URL in two different browser tabs (or two different browsers).
2. Register two accounts.
3. In tab 1, start a conversation with the user from tab 2.
4. Send a message — it should appear in tab 2 in real time.
5. Check that on a hard refresh (Ctrl+R / Cmd+R), you're still logged in — this confirms the httpOnly cookie + refresh-token persistent login is working.

---

## Scaling to two instances (the proof it works)

With Redis configured (Step 4b), running more than one backend instance is a
dashboard click — no code changes:

1. Render → your backend service → **Settings** → raise **Instance Count** to 2
   (or duplicate the service as a second web service with `INSTANCE_ID=2`).
2. Render's load balancer spreads traffic across both. Because the Socket.io
   Redis adapter shares events and presence lives in Redis, a user connected
   to instance #1 still receives messages sent via instance #2.
3. **Verify:** hit `/api/health` a few times (or watch logs) — the `instance`
   field alternates between `1` and `2`. Open two browsers, send messages, and
   confirm delivery + presence dots work regardless of which instance each
   socket landed on.

**Benchmark it** (from your machine, against the deployed or local server):

```bash
cd backend
# raise limits first if you go big: RATE_LIMIT_MAX / AUTH_RATE_LIMIT_MAX
BASE_URL=https://your-backend.onrender.com npm run loadtest
```

The script registers throwaway users, sends messages with a configurable share
of same-`clientId` retries (flaky-network simulation), and reports REST +
socket-delivery latency percentiles plus a duplicate count. A pass means zero
duplicates survived. Use it to put real numbers on your resume
("p95 delivery latency X ms").

> Note: run it against a throwaway environment — it creates real users and
> messages. Delivery-latency numbers are most meaningful when the load-test
> machine and server share a clock (localhost); against a remote server they
> include network time.

---

## Common issues

**"CORS error" on login/register**
→ `CLIENT_URL` env var on Render is wrong or not set. Double-check it matches your Vercel URL exactly (no trailing slash).

**"Failed to connect" / socket disconnects immediately**
→ On Render free tier the server spins down after 15 min of inactivity. The first request after a cold start takes 20–30s. The app handles this with generous reconnection timeouts — just wait.

**Login works but refresh fails after page reload**
→ The refresh cookie has `sameSite: "none"` and `secure: true` in production. Both your backend and frontend must be on `https://` (not `http://`) — both Render and Vercel enforce HTTPS by default, so this should be fine.

**Media uploads fail**
→ Check your Cloudinary credentials in the Render dashboard. Also confirm the file is under 25MB and one of the supported types (image, video, audio, pdf, doc, txt).

**"Module not found" on first Render deploy**
→ Make sure the **Root Directory** in Render is set to `backend` (not the project root).

**Health shows `redis: "error"` or logs show Redis connection refused**
→ Wrong `REDIS_URL`, or the Key Value instance is in a different region (the
internal URL only resolves within the same region). Recreate it in the same
region and paste the Internal Connection URL again. The server keeps running
in fallback mode meanwhile — check `/api/health` for `"redis"` and `"jobs"`.

**Load test gets 429 (rate limited)**
→ Raise `RATE_LIMIT_MAX` (global) and `AUTH_RATE_LIMIT_MAX` (register/login)
in the Render env vars before big runs, then redeploy. Defaults are sized for
manual testing, not load tests.

---

## Re-deploying after code changes

**Backend** — push to GitHub, Render auto-deploys (or click Manual Deploy in the dashboard).

**Frontend** — push to GitHub, Vercel auto-deploys.

If you change `CLIENT_URL` or any env var, you need to trigger a redeploy manually on Render since env-only changes don't automatically restart the server.
