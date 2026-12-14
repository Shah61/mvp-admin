# Food ordering: admin and shared backend

This repository holds the **restaurant owner's admin website** and the **one backend** that every part of the product uses:

- the guest ordering app (separate repository, *Food-MVP*), including the kitchen screen at `/kitchen`
- the AI waiter (OpenRouter, so Gemini or any other model works with a setting change)
- this admin website

There is one database (Postgres) and one API. Menu, prices, stock, add-ons, deals and orders live only in that database. Guest screens, the kitchen and the AI all read from it, so a change in the admin reaches every screen within a second or two, and nothing has to be copied or kept in sync by hand.

```
food-ordering-admin/
├── backend/            Node API (Hono + Postgres). Deploys to Render (or Railway).
│   ├── src/
│   │   ├── app.ts          every route: menu, orders, kitchen, admin, AI waiter
│   │   ├── orders/         placing, changing and cancelling orders (stock locking)
│   │   ├── catalog/        live menu cache + admin edits
│   │   ├── agent/          AI waiter: builds the prompt from the live menu, checks every tool call
│   │   ├── auth/           owner sign-in, kitchen access, signed tokens
│   │   ├── realtime/       live updates (server-sent events)
│   │   ├── db/             schema migrations and the sample menu
│   │   └── shared/         pricing and menu rules copied from the guest app (see below)
│   └── .env.example
├── frontend/           Admin website (React + Vite). Deploys to Vercel.
│   ├── src/pages/       Orders, Menu & stock, Item editor, Deals, Add-ons, Settings, Sign in
│   └── .env.example
├── render.yaml         Render Blueprint for the backend
├── DEPLOYMENT.md       Step-by-step deployment for beginners
└── README.md
```

## How the pieces talk

```
 Guest phone (guest app)  ─┐
 Kitchen tablet (/kitchen) ─┼──►  Backend API (Render)  ──►  Postgres (Neon)
 Owner (admin website)    ─┘        │   ▲                       menu · stock · orders · photos
                                    │   └── live updates to every open screen
                                    └──►  OpenRouter (AI model)  — key stays on the server
```

- **Prices are never trusted from the browser.** The guest sends item ids and choices; the server prices the order from the database. If the owner changed a price meanwhile, the guest is shown the new total and asked to confirm again.
- **Stock is reserved inside one database transaction** that locks the affected items, so two guests can't both buy the last portion. Every change is recorded in a stock history.
- **Cancelling** puts items back in stock if the kitchen hasn't started; once cooking has started the owner decides (the switch in the cancel dialog).
- **The AI waiter only sees what's on sale right now** (live menu, prices, stock left), built fresh for each message. Every action it takes (add an item, a size, a deal) is checked against the database before it reaches the guest's order, so it can't invent dishes or prices, add sold-out items, or add more than is left. New dishes from the admin are picked up automatically: no prompt or code changes.
- **Sign-in:** the owner signs in with email and password. The kitchen screen opens without a PIN (anyone with its link can see and move orders, but never reach the admin). Both get signed, expiring tokens. Guests can never reach admin routes.

### Shared code

`backend/src/shared` and `frontend/src/shared` contain the guest app's pricing and menu rules. These copies are committed so each host can build its folder independently, without access to the guest repository. After changing shared rules in the guest app, update and check the copies:

```bash
cd backend
npm run sync-shared
npm run sync-shared -- --check
```

Pass the guest repository path to `npm run sync-shared -- <path>` if it is not in the default location. Review and commit the updated copies together.

## Run everything on your computer

You need Node 20 or newer and a Postgres database (a free Neon database works fine for development too).

```bash
# 1. Backend  → http://localhost:8787
cd backend
cp .env.example .env        # set DATABASE_URL, AUTH_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD
npm install
npm run dev                 # creates the tables and the sample menu on first start

# 2. Admin website  → http://localhost:5199
cd ../frontend
cp .env.example .env.local
npm install
npm run dev -- --port 5199

# 3. Guest app (other repository)  → http://localhost:5188
cd ../../Food-MVP
npm install
npm run dev
```

Sign in to the admin with the `ADMIN_EMAIL` / `ADMIN_PASSWORD` you put in `backend/.env`. There are no built-in login credentials; set your own email, password and signing secret before the first start, including in development. The kitchen screen is `http://localhost:5188/kitchen` (no PIN).

## Build checks

```bash
cd backend
npm run typecheck
npm run build
cd ../frontend
npm run build
```

## Security notes

- Secrets (database URL, AI key, signing secret, first admin password) live only in the backend's environment. Nothing secret is in either website: everything starting with `VITE_` is public.
- `.env` files are git-ignored. Only `.env.example` files are committed.
- Passwords are stored as scrypt hashes. Changing the password signs out other devices.
- Wrong passwords are rate-limited (10 per 15 minutes per address and per email).
- The kitchen screen has no PIN, so keep its link (`/kitchen`) to the restaurant's own devices.
- Ordering, staff calls, translation and the AI waiter have per-address limits, and the AI has a per-conversation message cap, to stop runaway costs.

See **DEPLOYMENT.md** for hosting, costs and the step-by-step guide.
