# Aeonics — The Safe Calendar Sandbox & ICS Engine for AI | 零伺服器、防誤刪的 AI 安全日曆中樞

**English** | [繁體中文](README.zh-TW.md)

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

Aeonics sits between your real calendars and external tools or AI agents. It runs on Google Apps Script (GAS) and Google Sheets, so you do not need to rent a server or set up a cloud database.

Full architecture and data specs are in [docs/SPEC.md](docs/SPEC.md).

## Why Aeonics Exists

Giving an AI agent direct OAuth access to Google Calendar opens your entire calendar history and lets the agent edit or wipe existing events. Aeonics puts a sandbox in front of it:

* **Source calendars stay read-only.** `appsscript.json` requests `calendar.readonly`. Even if someone shares a calendar with full edit rights, Google blocks any write back to your original Google calendars. You can also aggregate external HTTPS `.ics` feeds from Outlook, iCloud, or Fastmail (with SSRF checks).
* **Four independent time windows.** You decide separately how far back or ahead callers can read and write: `read_past_days`, `read_future_days`, `write_past_days`, and `write_future_days`. Each accepts `0` (for past), `7`, `14`, `30`, `60`, `90`, `365`, or `"all"` (`-1`, capped at 1095 days to avoid GAS timeouts).
* **Switchable edit mode.**
  * `append_tombstone` (default): Edits never overwrite history. Rescheduling marks the old event `[已取消]` (`STATUS:CANCELLED` in `.ics`, `#9E9E9E` in Web UI) and appends a new row linked via `parent_event_id`. Only `owner` keys can delete.
  * `direct_write`: Contributors can update or delete virtual events directly when you prefer a clean calendar without cancelled entries.
* **Key security without slow hashes.** Keys are 256-bit random strings stored as HMAC-SHA-512 hashes with a Script Properties pepper, verified in constant time, rate-limited on repeated failures, and invalidated immediately on Sheet edits.

## Who Uses What

| Client | Protocol | Access | Status |
| :--- | :--- | :--- | :--- |
| **Calendar apps** (Rainlendar, Apple Calendar, Google Calendar) | `GET ?format=ics` | Read-only `.ics` feed (RFC 5545 restricts `.ics` subscriptions to one-way `GET`) | Ready (Phase 2) |
| **AI Agents & scripts** (Claude, GPT, Gemini, n8n, MCP) | `POST` JSON API | Read and write virtual events within configured windows | Ready (Phase 2) |
| **Humans** | Web UI (`HtmlService`) | FullCalendar v6 view to inspect, drag-to-reschedule, and manage keys/settings | Planned (Phase 3) |

> Note on Google Calendar `.ics` subscriptions: Google refreshes external `.ics` URLs slowly (often every 12–24 hours). Rainlendar lets you poll every 15 minutes. For instant human checks and edits, use the Phase 3 Web UI—or the planned secondary-calendar mirror in our roadmap.

## Project Structure

```text
Aeonics/
├── .github/
│   └── FUNDING.yml               # GitHub Sponsors / Ko-fi config
├── docs/
│   └── SPEC.md                   # System architecture and field spec
├── src/                          # GAS source (push with clasp)
│   ├── appsscript.json           # Locks OAuth scope to calendar.readonly
│   ├── Constants.js              # Sheet headers, roles, windows, formula sanitization
│   ├── CacheHelper.js            # CacheService JSON wrapper (95 KB limit guard)
│   ├── LockHelper.js             # ScriptLock wrapper
│   ├── StorageInit.js            # Creates 5 sheets, generates pepper, installs onEdit trigger
│   ├── ConfigService.js          # System_Config read/write, window & SSRF validation
│   ├── AuditService.js           # Synchronous Audit_Log writer with key redaction
│   ├── AuthService.js            # 256-bit key gen, HMAC-SHA-512, constant-time verify
│   ├── CalendarSourceService.js  # Google Calendar + HTTPS .ics read-only aggregation
│   ├── EventEngine.js            # Window guard, dedup, overbooking, tombstone/direct edit
│   ├── IcsBuilder.js             # RFC 5545 .ics builder (CANCELLED status, folding, escaping)
│   └── GatewayApi.js             # Web App entry points (doGet / doPost)
├── tests/
│   ├── gasMock.js                # Local Node.js mock for GAS services
│   ├── phase1.test.js            # Storage, config, audit, and auth tests
│   └── phase2.test.js            # Engine, aggregation, ICS, and RBAC API tests
├── LICENSE                       # GNU AGPL-3.0
├── .clasp.json.example
└── .gitignore
```

## Setup (Google Apps Script)

1. Create a blank Google Sheet and copy its ID from the URL (`/d/<SPREADSHEET_ID>/edit`).
2. Copy `.clasp.json.example` to `.clasp.json`, fill in your Apps Script project ID, and run `clasp push` (or copy the files from `src/` into the Apps Script editor).
3. Run `initializeGateway('YOUR_SPREADSHEET_ID')` once in the Apps Script editor:
   * Creates `Virtual_Events`, `Audit_Log`, `Access_Keys`, `System_Config`, and `Archived_Events`.
   * Generates a 256-bit `VCG_KEY_PEPPER` inside Script Properties.
4. Run `installOnEditTrigger()` so editing `Access_Keys` or `System_Config` in the Sheet clears the cache immediately.
5. Run `createAccessKey('Owner_Main', 'owner', '2027-03-13T00:00:00Z', 'INIT')` to mint your first owner key. Copy `raw_key` right away—only its hash is stored.
6. Deploy as a **Web App** (Execute as: *Me*, Who has access: *Anyone*).

## API Quick Examples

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

> Note: GAS `ContentService` always returns HTTP `200`, and redirects once (`302`). Have your HTTP client follow redirects (e.g., `curl -L`) and read `ok` and `status` inside the JSON response body.

## Local Tests

Requires Node.js (uses built-in `node:test`, zero npm dependencies):

```powershell
node --test tests/phase1.test.js tests/phase2.test.js
```

## Roadmap

* [x] **Phase 1**: Sheet schema, `System_Config`, synchronous `Audit_Log`, HMAC-SHA-512 + Pepper auth, `onEdit` cache invalidation.
* [x] **Phase 2**: 4-quadrant time windows, switchable tombstone/direct mode, cross-platform read-only aggregation, `.ics` export, JSON API.
* [ ] **Phase 3**: FullCalendar v6 Web UI with optimistic updates, drag-to-reschedule, and Owner settings panel.
* [ ] **Phase 4**: Daily archiving trigger, `Audit_Log` row-count rotation, and concurrency/edge-case hardening.
* [ ] **Optional Advanced Mode**: One-way mirror of `Virtual_Events` into a dedicated secondary Google Calendar (e.g., `Aeonics_Sandbox`) for instant mobile sync without touching primary calendars; plus optional CalDAV support for self-hosted OCI deployments.

## License & Support

* **License**: [GNU AGPL-3.0](LICENSE) — free to self-host and modify. If you offer a modified version as a hosted network service, you must release your changes under AGPL-3.0.
* **Commercial Licensing**: Need closed-source integration or a commercial license? Reach out on GitHub.
* **Support**: If Aeonics keeps your calendars safe from stray AI edits, feel free to use the **Sponsor** button at the top of the repository.
