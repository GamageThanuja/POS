# Restaurant POS

A web-based restaurant point of sale for one outlet: live floor plan, orders, kitchen and bar display, billing with split bills, cash and shift control with X and Z reports, a local print agent for silent ESC/POS printing, and offline billing on cashier terminals. It runs entirely on one server or on-site mini PC with Docker. No cloud services are needed.

- Specification: [`docs/URS.md`](docs/URS.md). Requirement IDs such as `FR-ORD-05` are the source of truth.
- Project rules: [`CLAUDE.md`](CLAUDE.md) · Build plan: [`docs/PROMPT_PHASE1.md`](docs/PROMPT_PHASE1.md) · Progress: [`TODO.md`](TODO.md) · History: [`docs/CHANGELOG.md`](docs/CHANGELOG.md)

> Phase 1 is being built milestone by milestone. M0–M1 deliver the stack, the full data model, the seed and the domain engine. M2 adds PIN login and manager approvals. POS1 (owner request) simplifies start-up to the PIN alone and adds a working POS: order, send to the kitchen, pay, receipt. See [`docs/plans/POS1.md`](docs/plans/POS1.md).

## Quick start

Requires Docker (Desktop or Engine with Compose v2) and Node.js 22+ for the setup script.

```bash
git clone https://github.com/GamageThanuja/POS.git && cd POS
node scripts/setup-env.mjs          # or: pnpm setup:env — creates .env with fresh secrets
docker compose up -d --build --wait
open https://localhost              # enter a PIN and you are in the POS; /status shows system health
```

Every browser opens on the **PIN screen**. The PIN says who you are and what you may do (owner, manager, cashier, waiter); there is no clock in and no device pairing for now. A new browser registers itself as the next terminal on Counter 1 when the first PIN is entered. Then:

- **Order:** tap items (items with add-ons open a picker), change quantities or add a note, then **Send to kitchen**. _Type & customer_ switches between takeaway (a name), dine-in (a table) and delivery (name, phone, address).
- **Open orders:** pick up a running order on any terminal to add another round.
- **Pay** (cashier, manager, owner): cash with quick keys and change, card (last 4 digits), LankaQR or bank transfer (reference), several methods on one bill. The receipt can be printed from the browser.
- **Void** a sent line or the whole order with a reason; a cashier or waiter needs a manager PIN.

`localhost` uses a certificate from Caddy's own CA, so the browser will warn until you trust it:

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-local-root.crt
# macOS: sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain caddy-local-root.crt
```

For production, set `SITE_ADDRESS=pos.your-domain.lk` in `.env` (Let's Encrypt is automatic) and start without the dev override: `docker compose -f docker-compose.yml up -d --build`.

## Architecture

```
 Tablets / phones / cashier PCs / kitchen screens (browser, PWA)
                │ HTTPS (one origin)
              Caddy ── /socket.io/* ──► realtime (Socket.IO) ◄── LISTEN pos_events ──┐
                │                                                                    │
                └──────────────────────► web (Next.js: POS, KDS, API) ── SQL ──► PostgreSQL 18
                                                                                     ▲
                       worker (pg-boss: outbox, timers, retries) ────────────────────┤
                       db-backup (nightly pg_dump, 30 days) ─────────────────────────┘
 Cashier PC: print agent (127.0.0.1:7777) ──► USB / LAN / Bluetooth ESC/POS printers
```

| Path                     | What                                                        |
| ------------------------ | ----------------------------------------------------------- |
| `apps/web`               | Next.js 15 App Router: POS screens, KDS, API route handlers |
| `apps/realtime`          | Socket.IO service fed by PostgreSQL `LISTEN/NOTIFY`         |
| `apps/worker`            | pg-boss background jobs                                     |
| `apps/print-agent`       | local ESC/POS print agent (v2.1; v3 in M7)                  |
| `packages/core`          | pure domain logic (money, ids, totals…), 100% unit-tested   |
| `packages/db`            | Drizzle schema, migrations, role bootstrap, seed            |
| `packages/contracts`     | Zod schemas shared by web, realtime, worker and the agent   |
| `packages/config`        | env schema, `.env` loader, pino logger, tsconfig/ESLint     |
| `packages/ui`            | shared touch-first components                               |
| `packages/notifications` | SMS/email adapters for the notification outbox              |

## Development

Node.js 22+, pnpm 9 (`corepack enable`), Docker.

```bash
pnpm install
pnpm setup:env
docker compose up -d --wait db      # PostgreSQL on 127.0.0.1:5432 (dev override)
pnpm db:migrate && pnpm db:seed
pnpm dev                            # web http://localhost:3000, realtime :4000, worker
```

| Command                                      | What it does                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | ESLint (0 warnings), `tsc --noEmit`, Vitest (unit + integration)                                     |
| `pnpm db:test:up`                            | Disposable PostgreSQL 18 for integration tests on 127.0.0.1:54329                                    |
| `pnpm test:e2e`                              | Playwright against `pnpm dev`; `E2E_BASE_URL=https://localhost pnpm test:e2e` tests the Docker stack |
| `pnpm db:migrate` / `pnpm db:seed`           | Bootstrap roles, apply migrations, seed                                                              |
| `pnpm db:reset -- --force`                   | Drop and re-create the app schemas (refuses in production)                                           |
| `pnpm check:env`                             | Validate `.env`                                                                                      |
| `pnpm format`                                | Prettier                                                                                             |

Integration tests (database, realtime) run when `TEST_DATABASE_URL` is set, which `.env` does. Start the test database first with `pnpm db:test:up`.

## Backups

The `db-backup` service writes `backups/pos-YYYYMMDD-HHMMSS.dump` every night at 02:00 (Asia/Colombo) and keeps 30 days. To take one now: `docker compose exec db-backup sh /usr/local/bin/backup-loop.sh --now`. To restore: `scripts/restore.sh backups/<file>.dump`. Copy the `backups` folder off the server regularly.

## Seed data and dev PINs

`pnpm db:seed` (and the `migrate` container) loads the outlet "Beach Park": 2 counters, Kitchen and Bar stations, 22 tables in 3 areas, a 66-item menu, VAT 18% (exclusive) and a 10% service charge on dine-in. The tax number on the bill (`taxNumber` in `packages/db/src/seeds/data.ts`) is still a placeholder.

| Name                | Role              | Dev PIN |
| ------------------- | ----------------- | ------- |
| Ruwan Fernando      | Owner             | 1111    |
| Kamal Perera        | Manager           | 2222    |
| Kasun Jayawardena   | Cashier           | 3333    |
| Thanuja             | Cashier           | 3434    |
| Nimal Silva         | Waiter            | 4444    |
| Tharindu Rathnayake | Waiter            | 4545    |
| Dilini Wickrama     | Waiter (inactive) | 4646    |
| Sunil Bandara       | Kitchen           | 5555    |

The owner and the manager also have a DEV back-office login at `/admin` (Phase 2): `owner@beachpark.test` / `owner-dev-pass` and `manager@beachpark.test` / `manager-dev-pass`. POS staff have none.

### QR ordering (Phase 2)

Guests scan the table's card and order at `/g/t/<token>` (the `apps/guest` app; port 3001 under `pnpm dev`). In the back office, open **Floor plan & QR**, turn QR ordering on, and print the cards. Guests can order only while staff have the table open. The first order of a seating waits for a waiter in the POS's **QR** dialog. To scan from a phone during development, set `GUEST_PUBLIC_URL=http://<lan-ip>:3001/g` in `.env`.

Dev PINs are for development only. Reset them with `pnpm cli user:reset-pin` on a real installation; the user then chooses their own PIN at first login. Five wrong PINs lock a device's PIN pad for 5 minutes.

## Configuration CLI

Until the Phase 2 back office exists, configuration uses `pnpm cli` (run `pnpm cli help`). Changes need an owner or manager name (`--by`) and their PIN, and every change is written to the audit log.

```bash
pnpm cli menu:template menu.xlsx                                 # W16 columns
pnpm cli menu:import menu.xlsx --dry-run --errors errors.xlsx    # check every row, save nothing
pnpm cli menu:import menu.xlsx --by "Kamal Perera"               # import only the valid rows
pnpm cli user:add --name "Tharushi" --role waiter --by "Kamal Perera"
pnpm cli user:reset-pin --name "Tharushi" --by "Kamal Perera"
pnpm cli user:deactivate --name "Tharushi" --by "Kamal Perera"
pnpm cli device:list                                             # paired and waiting devices
pnpm cli device:revoke --name "Waiter tablet 3" --by "Kamal Perera"  # unpair a lost device
```
