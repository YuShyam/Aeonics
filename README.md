# Aeonics — The Safe Calendar Sandbox & ICS Engine for AI | 讓 AI 幫你排程，但絕不碰原本的日曆

**English** | [繁體中文](README.zh-TW.md)

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

Aeonics sits between your real calendars and external tools or AI agents. It runs on Google Apps Script (GAS) and Google Sheets, so you do not need to rent a server or set up a cloud database.

Full architecture and data specs are in [docs/SPEC.md](docs/SPEC.md).

## Why Aeonics Exists

Giving an AI agent direct OAuth access to Google Calendar opens your entire calendar history and lets the agent edit or wipe existing events. Aeonics puts a sandbox in front of it:

* **Source calendars stay read-only.** `appsscript.json` requests `calendar.readonly`. Even if someone shares a calendar with full edit rights, Google blocks any write back to your original Google calendars. You can also aggregate external HTTPS `.ics` feeds from Outlook, iCloud, or Fastmail (with SSRF checks).
* **Four independent time windows.** You decide separately how far back or ahead callers can read and write: `read_past_days`, `read_future_days`, `write_past_days`, and `write_future_days`. Each accepts `0` (for past), `7`, `14`, `30`, `60`, `90`, `365`, or `"all"` (`-1`, capped at 1095 days to avoid GAS timeouts).
* **Switchable edit mode.**
  * `direct_write` (default): Contributors can update or delete virtual events directly inside the `Virtual_Events` sandbox (`V`), keeping your view clean without cancelled cards while all snapshots stay recorded in `Audit_Log`.
  * `append_tombstone` (optional): Marks rescheduled entries `[已取消]` (`STATUS:CANCELLED` in `.ics`, `#9E9E9E` in Web UI) and appends a new row linked via `parent_event_id`; restricts deletes to `owner` keys.
* **Key security without slow hashes.** Keys are 256-bit random strings stored as HMAC-SHA-512 hashes with a Script Properties pepper, verified in constant time, rate-limited on repeated failures, and invalidated immediately on Sheet edits.

## Who Uses What

| Client | Protocol | Access | Status |
| :--- | :--- | :--- | :--- |
| **Calendar apps** (Rainlendar, Apple Calendar, Google Calendar) | `GET ?format=ics` | Read-only `.ics` feed (RFC 5545 restricts `.ics` subscriptions to one-way `GET`) | Ready (Phase 2) |
| **AI Agents & scripts** (Claude, GPT, Gemini, n8n, MCP) | `POST` JSON API | Read and write virtual events within configured windows | Ready (Phase 2) |
| **Humans** | Web UI (`HtmlService`) | FullCalendar v6 view to inspect, drag-to-reschedule, and manage keys/settings | Ready (Phase 3) |
| **Humans (Mobile/Shared Cal)** | Optional Z-Sync (`CalendarApp`) | Bidirectional sync (`V <-> Z`) with a dedicated or shared Google Calendar (`Z`) | Ready (Optional) |

> **Why Optional Bidirectional Z-Sync (`A + B + C -> V <-> Z`)?** Google Calendar refreshes external `.ics` subscriptions slowly (every 12–24 hours). Instead of WebDAV or giving AI write access to your primary calendars (`A/B/C`), Aeonics can optionally sync `Virtual_Events` (`V`) bidirectionally with a dedicated or teammate-shared Google Calendar (`Z`) via native `CalendarApp` (`appsscript.mirror.json` with `calendar` scope). Using on-demand Pull-Diff rather than owner-only `onEventUpdated` triggers lets multiple teammates edit `Z` directly on mobile while each holds their own `contributor` AI Agent key—and `Z` is automatically skipped during `A+B+C` source reads so events never duplicate.

```
[Source Calendars (Read-Only)]
  A: Primary / Shared Google Calendars (calendar.readonly)
  B: External HTTPS .ics (Outlook / iCloud / Company)
  C: Holiday / Team Shared Calendars
          │  (Read-only aggregation + 4-quadrant window filter)
          ▼
[V: Aeonics Virtual Sandbox (Google Sheets)] ◄── Multiple AI Agents (POST JSON) & Web UI
          │
          ├──► .ics Feed (?format=ics&key=...) ──► Rainlendar / Apple Calendar / Thunderbird
          │
          └──► [Optional Bidirectional Z-Sync] ◄──► Z: Dedicated or Shared Google Calendar
                 (On-Demand Pull-Diff API)             Instant mobile & multi-user edits sync back to V
```

```mermaid
flowchart LR
    A["A/B/C Source Calendars<br/>(Google + HTTPS .ics, Read-Only)"] -->|Read-Only Aggregation| V["V: Virtual_Events<br/>(Google Sheets Sandbox)"]
    AI["Multi-User AI Agents"] -->|POST JSON + Key| V
    UI["Web UI<br/>(FullCalendar v6)"] <-->|Inspect / Drag| V
    V -->|.ics Subscription Feed| ICS["Rainlendar / Calendar Apps"]
    V <-->|"Optional Bidirectional Sync<br/>(Pull-Diff CalendarApp, Multi-User Shared)"| Z["Z: Dedicated / Shared Google Calendar<br/>(Auto-skipped on Source Read)"]
```

## Project Structure

```text
Aeonics/
├── .github/
│   └── FUNDING.yml               # GitHub Sponsors / Ko-fi config
├── dist-gas/                     # Ready-to-paste GAS bundle
│   ├── Aeonics_AllInOne.gs       # Paste into Code.gs
│   ├── WebUI.html                # Paste into WebUI.html
│   ├── appsscript.json           # Default minimal calendar.readonly OAuth manifest
│   └── appsscript.mirror.json    # Optional manifest with calendar scope for Z-mirror
├── docs/
│   └── SPEC.md                   # System architecture and field spec
├── proxy/
│   └── cloudflare-worker-proxy.js # Optional stateless Bearer-to-Body Worker template
├── scripts/
│   └── bundle-gas.js             # Builds dist-gas/ from src/
├── src/                          # Modular GAS source (for clasp push)
│   ├── appsscript.json           # Locks OAuth scope to calendar.readonly
│   ├── Constants.js              # Sheet headers, roles, windows, formula sanitization
│   ├── CacheHelper.js            # CacheService JSON wrapper (95 KB limit guard)
│   ├── LockHelper.js             # ScriptLock wrapper
│   ├── StorageInit.js            # Creates 5 sheets, generates pepper, installs onEdit trigger
│   ├── ConfigService.js          # System_Config read/write, window & SSRF validation
│   ├── AuditService.js           # Synchronous Audit_Log writer with key redaction
│   ├── AuthService.js            # 256-bit key gen, HMAC-SHA-512, constant-time verify
│   ├── CalendarSourceService.js  # Google Calendar + HTTPS .ics read-only aggregation (skips Z-mirror)
│   ├── MirrorService.js          # Optional one-way V -> Z Google Calendar mirror (Fail-Soft)
│   ├── EventEngine.js            # Window guard, dedup, overbooking, tombstone/direct edit
│   ├── ArchiverService.js        # Phase 4 daily archiver & Audit_Log row-count rotation
│   ├── IcsBuilder.js             # RFC 5545 .ics builder (CANCELLED status, folding, escaping)
│   ├── GatewayApi.js             # Web App entry points (doGet / doPost)
│   ├── SetupHelper.js            # init() + daily trigger + one-click AI prompt & calendar listing helpers
│   ├── WebAppController.js       # Server-side RPC bridge + first-run web wizard
│   └── WebUI.html                # FullCalendar v6 frontend (wizard, calendar & Owner console)
├── tests/
│   ├── gasMock.js                # Local Node.js mock for GAS services
│   ├── phase1.test.js            # Storage, config, audit, and auth tests
│   ├── phase2.test.js            # Engine, aggregation, ICS, and RBAC API tests
│   ├── phase3.test.js            # Web UI RPC, first-run wizard, and security checks
│   └── phase4.test.js            # V -> Z one-way mirror, Fail-Soft logging, and Phase 4 archiver tests
├── LICENSE                       # GNU AGPL-3.0
├── .clasp.json.example
└── .gitignore
```

## Setup (2 Files, 3 Steps)

### Step 1: Paste 2 Files & Run `init`
1. Create a blank Google Sheet and click **Extensions → Apps Script**.
2. Paste [dist-gas/Aeonics_AllInOne.gs](dist-gas/Aeonics_AllInOne.gs) into `Code.gs`.
3. Click **+** → **HTML**, name it `WebUI`, and paste [dist-gas/WebUI.html](dist-gas/WebUI.html).
4. *(Recommended)* In **Project Settings → Show "appsscript.json" manifest file in editor**, replace it with [dist-gas/appsscript.json](dist-gas/appsscript.json) so OAuth is locked to `calendar.readonly`.
5. Select `init` in the toolbar and click **Run** (this creates all 5 sheets, generates the 256-bit pepper, and installs the `onEdit` trigger).

*(If you use `clasp`, copy `.clasp.json.example` to `.clasp.json`, run `clasp push` from `src/`, and run `init` once.)*

### Step 2: Deploy as a Web App
1. Click **Deploy → New deployment → Web app**.
2. Set **Execute as** to *Me* and **Who has access** to *Anyone*.
3. Copy the permanent `/exec` URL (`https://script.google.com/macros/s/<DEPLOY_ID>/exec`) from **Manage deployments**.
   * Do **not** copy the temporary `script.googleusercontent.com/macros/echo?...` link from your browser bar after opening it.

### Step 3: Finish Setup in Browser (One-Click Wizard)
Open that `/exec` URL in your browser. Because no keys exist yet, the **First-Run Setup Wizard** opens automatically:
1. Check the Google Calendars you want to aggregate (and optionally paste external HTTPS `.ics` URLs from Outlook/iCloud).
2. Click **One-Click Setup**. Aeonics creates your `readonly`, `contributor`, and `owner` keys automatically and prints 3 copy-ready cards:
   * **`.ics` feed URL** for Rainlendar / Apple Calendar / Google Calendar.
   * **AI Agent prompt** (copy the whole block and paste it straight to Claude, ChatGPT, Gemini, or n8n).
   * **Owner key** (used to sign in to this Web UI next time).
3. Click **Open My Calendar** to jump straight into FullCalendar. The wizard locks itself permanently once complete. Inside the Owner Console, you can mint keys with optional expiration presets/dates and copy `.ics` URL or AI Agent prompt templates anytime (or run `showAiPromptTemplate` in Apps Script).

*(Prefer to add external `.ics` feeds manually in Google Calendar settings? Use **Calendar ID** for `selected_calendar_ids`, and only use **Secret address in iCal format** for external calendars inside `external_ics_urls`.)*

## API Quick Examples (For AI Agents & Scripts)

Humans do not need to send raw JSON by hand—these `POST` requests are for AI agents, MCP tools, or scripts like n8n (and humans will use the Phase 3 FullCalendar Web UI).

**Subscribe to the `.ics` feed (Rainlendar / Apple Calendar):**

```text
GET https://script.google.com/macros/s/<DEPLOY_ID>/exec?format=ics&key=<readonly_key>
```

**Create an event from an AI Agent (`POST` JSON body):**

```json
{
  "key": "vcg_ct_...",
  "action": "create_event",
  "payload": {
    "title": "Design Sync",
    "start_iso": "2026-12-15T14:00:00+08:00",
    "end_iso": "2026-12-15T15:00:00+08:00"
  }
}
```

**Reschedule an event (`append_tombstone` or `direct_write` depending on config):**

```json
{
  "key": "vcg_ct_...",
  "action": "reschedule_event",
  "payload": {
    "event_id": "vevt_20261213_ab12cd34",
    "start_iso": "2026-12-16T10:00:00+08:00",
    "end_iso": "2026-12-16T11:00:00+08:00"
  }
}
```

> Note: GAS `ContentService` always returns HTTP `200`, redirects once (`302`), and requires an explicit `Content-Length` header on `POST` requests (otherwise Google returns `411 Length Required`). Have your HTTP client follow redirects (e.g., `curl -L`) and inspect `ok` and `status` in the JSON body.

### Integrating Restricted AI Vaults (Muse, Make, Zapier, Custom GPTs)

Some AI platforms only inject stored secrets into HTTP Headers (`Authorization: Bearer ...`) or URL Query (`?key=...`), not inside a JSON Body. Aeonics supports both workarounds:
1. **Zero-Server (`allow_post_query_key`)**: Keep `false` by default; toggle **on** in the Owner Console so `POST .../exec?key=<contributor_key>` works cleanly with zero extra accounts. `owner` keys remain strictly blocked (`403 OWNER_KEY_IN_QUERY_FORBIDDEN`) from URL Query.
2. **Bearer Header Proxy ([proxy/cloudflare-worker-proxy.js](proxy/cloudflare-worker-proxy.js))**: Deploy the stateless ~55-line Cloudflare Worker template (set `AEONICS_GAS_URL`) so your AI client sends `Authorization: Bearer <key>` without putting any key in the URL.

## Local Tests

Requires Node.js (uses built-in `node:test`, zero npm dependencies):

```powershell
node --test tests/phase1.test.js tests/phase2.test.js tests/phase3.test.js tests/phase4.test.js
```

## Roadmap

* [x] **Phase 1**: Sheet schema, `System_Config`, synchronous `Audit_Log`, HMAC-SHA-512 + Pepper auth, `onEdit` cache invalidation.
* [x] **Phase 2**: 4-quadrant time windows, switchable tombstone/direct mode, cross-platform read-only aggregation, `.ics` export, JSON API.
* [x] **Phase 3**: FullCalendar v6 Web UI with optimistic updates, drag-to-reschedule, and Owner settings panel.
* [x] **Phase 4**: Daily archiving trigger (`ArchiverService`), `Audit_Log` row-count rotation, and backward-compatible schema upgrades.
* [x] **Optional Bidirectional Z-Calendar Sync (`V <-> Z`)**: Sync `Virtual_Events` (`V`) bidirectionally with a dedicated or teammate-shared Google Calendar (`Z`) via `MirrorService` Pull-Diff + `appsscript.mirror.json`, auto-skipped during source aggregation (plus planned CalDAV support for future self-hosted OCI deployments).

## License & Support

* **License**: [GNU AGPL-3.0](LICENSE) — free to self-host and modify. If you offer a modified version as a hosted network service, you must release your changes under AGPL-3.0.
* **Commercial Licensing**: Need closed-source integration or a commercial license? Reach out on GitHub.
* **Support**: If Aeonics keeps your calendars safe from stray AI edits, feel free to use the **Sponsor** button at the top of the repository.
