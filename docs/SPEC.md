# Aeonics — 系統架構與技術規格書 (v1.0)

> 本文件記錄 **Aeonics（讓 AI 幫你排程，但絕不碰原本的日曆 | The Safe Calendar Sandbox & ICS Engine for AI）** 的實際系統設計、資料表欄位、四象限時間窗口、可選共用副日曆雙向同步、金鑰資安與各階段規格。

---

## 1. 問題與目標

直接把 Google Calendar 的 OAuth 權限開給 AI Agent 或外部腳本，通常會遇到三個問題：
1. **權限過大**：`calendar.events` 或日曆共用（ACL）以「整本日曆」為單位，拿到寫入權就能動到所有歷史與未來行程。
2. **沒有時間邊界**：無法限定外部工具只能看近期、或只能改寫未來幾週內的行程。
3. **跨平台分散**：個人行程常分散在多個 Google 日曆、Outlook 或 iCloud，逐一對接既麻煩也沒有統一的稽核紀錄。

Aeonics 的做法是在中間加一層 Google Apps Script（GAS）閘道：所有原始來源維持唯讀，外部寫入全部落在 Google Sheet 的 `Virtual_Events` 分頁，再依權限與介面分流給 AI、日曆軟體和人類使用。

---

## 2. 使用對象與介面分流

| 角色 | 入口 | 能力與限制 |
| :--- | :--- | :--- |
| **日曆軟體**（Rainlendar、Apple/Google 日曆） | `GET ?format=ics&key=...` | **純唯讀**。RFC 5545 訂閱端只會發 `GET`，因此只接受 `readonly` 金鑰 |
| **AI Agent / 腳本**（Claude、GPT、n8n、MCP） | `POST`（JSON Body 帶 `key`） | 依權限讀取混合視圖、在允許窗口內新增或調整虛擬行程 |
| **人類使用者** | Web UI（`HtmlService` + FullCalendar v6） | 檢視混合行程、點選或拖曳調整、管理系統設定與金鑰（Phase 3） |
| **人類使用者（Google 日曆協作）** | 選配雙向同步日曆（`CalendarApp`） | 與指定的專屬或多人共用 Google 日曆雙向同步（隨需 Pull-Diff，非 WebDAV） |

### 2.1 資料流架構：原本的日曆（唯讀）→ 試算表暫存 ↔ 指定同步日曆

```
[受保護的原本日曆（唯讀）]
  個人 Google 主日曆／外部 HTTPS .ics（Outlook / iCloud）／節慶與團隊日曆
          │  唯讀聚合 ＋ 四象限時間窗口過濾（自動排除指定同步日曆防重複）
          ▼
[試算表暫存層（Google Sheet：Virtual_Events）] ◄── 多人 AI Agent（各自金鑰）/ Web UI
          │
          ├──► .ics 訂閱端點（GET ?format=ics&key=...）──► Rainlendar / Apple / Thunderbird
          │
          └──► [選配雙向同步] ◄──► 指定同步的專屬或共用 Google 日曆（原生 CalendarApp API）
                 （需 appsscript.mirror.json）  在網頁或 App 直接編修／新增／刪除可同步回試算表
```

```mermaid
flowchart LR
    A["原本的日曆（唯讀）<br/>Google + HTTPS .ics"] -->|唯讀聚合| V["試算表暫存層<br/>Virtual_Events"]
    AI["多人 AI Agent（各自金鑰）"] -->|POST JSON + 金鑰| V
    UI["Web UI (FullCalendar v6)"] <-->|檢視 / 拖曳改期| V
    V -->|.ics 唯讀訂閱| ICS["Rainlendar / 日曆軟體"]
    V <-->|"選配雙向同步<br/>(Pull-Diff 原生 CalendarApp，支援共用)"| Z["指定同步的 Google 日曆<br/>(讀取唯讀來源時自動跳過)"]
```

---

## 3. 核心設計原則

1. **原始資料絕對唯讀**：
   * `appsscript.json` 鎖定 `https://www.googleapis.com/auth/calendar.readonly`。即使有人把共用日曆開成完整編輯權，Google 平台層仍會擋掉所有回寫。
   * 外部平台（Outlook / iCloud / Fastmail）透過 HTTPS `.ics` 訂閱只讀進來，並做 SSRF 檢查（禁止 HTTP 與本機／內網 IP）。
2. **可切換的虛擬行程修改策略（`mutation_mode`）**：
   * **`direct_write`（預設）**：因為寫入皆隔離於試算表暫存層，預設允許 `contributor` 直接改寫或刪除排程，維持日曆畫面簡潔；變更前後快照仍同步寫進 `Audit_Log`。
   * **`append_tombstone`（選配）**：改期時在同一個 `ScriptLock` 內把舊筆標成 `superseded`（標題加 `[CANCELLED] `、顏色 `#9E9E9E`、關閉通知），並建一筆帶 `parent_event_id` 的新紀錄。此模式下僅 `owner` 可刪除。
3. **四象限獨立時間窗口**：
   * `read_past_days`（預設 `0`）、`read_future_days`（預設 `14`）、`write_past_days`（預設 `0`）、`write_future_days`（預設 `14`）。
   * 各欄位都支援 `0`（僅過去欄位）、`7`、`14`、`30`、`60`、`90`、`365` 或 `-1`（代表 `"all"`，技術保護上限 1095 天）。
   * 寫入未來天數大於讀取未來天數（例如讀 7 天、寫 30 天）時允許執行，系統只會在設定回應附上「盲約模式」提醒。
4. **Google Sheet 單一真理來源 + CacheService 加速**：
   * 棄用 `PropertiesService` 存事件與暫存日誌的設計（避免觸及單鍵 9 KB 上限與異常遺失軌跡）。
   * 所有事件與 `Audit_Log` 一律同步寫入 Sheet；`CacheService`（單鍵上限 100 KB，程式保護門檻 95 KB）只負責加速讀取，超標或失效時自動降級重讀 Sheet。

---

## 4. 儲存層與工作表規格

### 4.1 `PropertiesService`（Script Properties）
只放兩個環境參數，不放業務資料：
* `VCG_SPREADSHEET_ID`：目標試算表 ID。
* `VCG_KEY_PEPPER`：32-byte（64 hex）高熵隨機秘密，只用於 HMAC-SHA-512，缺失時 Fail-Closed 拒絕啟動。

### 4.2 `CacheService` 鍵值
* `VCG_CACHE_KEYS_V1`：`Access_Keys` 雜湊索引（TTL 240 秒，試算表被編輯時由 `onEdit` 立刻清除）。
* `VCG_CACHE_CONFIG_V1`：`System_Config` 設定（TTL 300 秒）。
* `VCG_CACHE_EVENTS_ACTIVE_V1`：可視區間內的虛擬行程（TTL 180 秒）。
* `VCG_CACHE_CAL_SOURCE_V1`：原始日曆聚合結果（TTL 120 秒）。
* `VCG_CACHE_MIRROR_SYNC_V1`：Z 日曆雙向拉取比對節流鎖（TTL 15 秒，避免高頻輪詢重複掃描日曆）。

### 4.3 五張 Google Sheet 分頁

1. **`Virtual_Events`**（15 欄）
   * `event_id`, `parent_event_id`, `status` (`active` / `superseded` / `deleted`), `title`, `start_iso`, `end_iso`, `color`, `notify_enabled`, `created_by_key`, `created_at`, `updated_at`, `mirror_event_id`, `location`, `description`, `is_all_day`
2. **`Audit_Log`**（同步落盤，不暫存；敏感字元與 `vcg_*` 金鑰強制去敏，表頭防公式注入）
   * `log_id`, `timestamp`, `actor_key_name`, `action_type` (`CREATE`, `AUTO_RESCHEDULE`, `DIRECT_UPDATE`, `DEDUP_BLOCKED`, `RANGE_REJECTED`, `OWNER_DELETE`, `DIRECT_DELETE`, `DAILY_ARCHIVE`, `AUTH_FAILED`, `LOCK_TIMEOUT`, `CONFIG_UPDATED`, `KEY_CREATED`, `KEY_REVOKED`, `MIRROR_SYNC_ERROR`, `MIRROR_PULL_CREATE`, `MIRROR_PULL_UPDATE`, `MIRROR_PULL_DELETE`), `target_event_id`, `before_snapshot`, `after_snapshot`, `result_status`, `remark`
3. **`Access_Keys`**
   * `key_name`, `key_hash`（HMAC-SHA-512(pepper, key)，128 hex，不存明文）, `key_prefix`（前 11 碼供辨識）, `role` (`readonly` / `contributor` / `owner`), `is_active`, `expires_at`, `created_at`
4. **`System_Config`**（12 項設定）
   * `selected_calendar_ids`, `external_ics_urls`, `read_past_days`, `read_future_days`, `write_past_days`, `write_future_days`, `mutation_mode`, `allow_post_query_key` (預設 `false`), `timezone`, `audit_max_rows` (預設 20,000), `audit_keep_rows` (預設 5,000), `mirror_calendar_id` (選配 Z 雙向同步目標 ID，預設空字串)
5. **`Archived_Events`**（15 欄）
   * 欄位與 `Virtual_Events` 相同（含 `mirror_event_id`、`location`、`description`、`is_all_day`），供 Phase 4 每日歸檔搬移過期與已刪除行程。

---

## 5. GAS 平台限制與 `.ics` 物理限制

| 平台／協議限制 | 實際影響 | Aeonics 處理方式 |
| :--- | :--- | :--- |
| GAS `ContentService` 永遠回 HTTP 200 | 呼叫端不能只看 HTTP 狀態碼 | 統一回傳 JSON 信封 `{ ok, status, timestamp, ... }` |
| `doPost(e)` 讀不到自訂 HTTP Header 且需 `Content-Length` | 無法直接用 `Authorization: Bearer`，且無長度管線會回 411 | 預設金鑰放 JSON Body（帶明確 `Content-Length`）；若平台密鑰只支援 Query/Bearer，可選配開啟 `allow_post_query_key`（僅限非 `owner` 金鑰）或使用 `proxy/cloudflare-worker-proxy.js` |
| Web App 回應固定先 302 轉導 | 未開轉導的客戶端會拿到 302 | 客戶端需開啟跟隨轉導（例如 `curl -L`） |
| GAS 不支援 WebDAV HTTP 方法 | 無法在 GAS 上實作 CalDAV 雙向同步 | 日曆軟體一律走唯讀 `.ics`，AI 與寫入走 JSON POST / Web UI |
| `.ics` 顏色屬性各軟體支援度不一 | 灰色標記在部分 App 看不到 | 靠標題 `[CANCELLED] ` 前綴 + `STATUS:CANCELLED` + `TRANSP:TRANSPARENT` + `SEQUENCE:2` |
| Google Calendar 抓外部 `.ics` 慢 | 可能延遲 12～24 小時才更新 | 改用 Phase 3 Web UI 即時看，或啟用選配的「專屬／共用副日曆 Z 雙向同步」 |

---

## 6. 金鑰資安設計

* **高熵產生**：結合多組 `Utilities.getUuid()` 與 SHA-512 混洗產生 256-bit（64 hex）隨機金鑰，格式 `vcg_<ro|ct|ow>_<64-hex>`。
* **雜湊與比對**：儲存 `HMAC-SHA-512(pepper, key)`，全掃描固定時間比對（XOR 累計，不提前 return）。不用 bcrypt/Argon2 是因為金鑰已具備 256-bit 隨機熵；不用 PQC 是因為系統僅使用對稱 HMAC，抗量子搜索（Grover）後仍有 ≥128-bit 安全餘裕，且微秒級耗時不拖慢 API。
* **速率保護**：同一通道每分鐘驗證失敗達 20 次，自動擋下並回傳 `429 RATE_LIMITED`。
* **不進 URL（高權限）**：僅 `.ics` 訂閱允許把 `readonly` Key 放網址參數；`contributor` 與 `owner` 僅透過 POST Body 或 Web UI 前端輸入（僅存記憶體變數）。

---

## 7. 開發進度與後續路線圖

* **Phase 1（已完成）**：5 張工作表初始化、`System_Config` 白名單與四象限檢核、同步 `Audit_Log` 與去敏、HMAC-SHA-512 + Pepper 驗證、`onEdit` 即時清快取。
* **Phase 2（已完成）**：Google Calendar + HTTPS `.ics` 跨平台聚合、四象限防呆引擎（去重、Overbooking、雙修改模式）、RFC 5545 `.ics` 產生器、`doGet` / `doPost` 入口。
* **Phase 3（已完成）**：FullCalendar v6 Web UI（`WebUI.html` + `WebAppController.js`，支援月/週/日/清單視圖、拖曳樂觀更新與失敗回滾、Owner 日曆勾選與金鑰管理面板，全程使用原生 `<dialog>`、SRI 雜湊與無 `innerHTML` 寫法防 XSS）。
* **Phase 4（已完成）**：`ArchiverService` 每日凌晨 3 點定時觸發歸檔過期與已刪除行程至 `Archived_Events`、`Audit_Log` 超過 `audit_max_rows`（預設 20,000 列）自動先寫後刪輪替至 `Audit_Log_Archive_NNN`（保留最新 `audit_keep_rows` 列），並相容舊表自動補齊第 12 欄 `mirror_event_id`。
* **專屬／共用日曆雙向同步（已完成，選配）**：`MirrorService` + `appsscript.mirror.json`（保留雙設定檔安全邊界：預設唯讀，啟用時切換 `calendar` OAuth scope）。改採**隨需拉取比對（On-Demand Pull-Diff，15 秒快取節流）**取代僅支援自有日曆的 `onEventUpdated` 觸發器，因此不論自有副日曆或團隊共用的 Google 日曆皆可指定為同步目標。成員在網頁或 App 直接編修、刪除、新增的行程會自動回寫進試算表（記為 `MIRROR_PULL_CREATE` / `MIRROR_PULL_UPDATE` / `MIRROR_PULL_DELETE`），並支援多人各自持有 `contributor` AI 金鑰共同協作；寫入失敗採 Fail-Soft 記錄 `MIRROR_SYNC_ERROR`，來源聚合自動跳過這本同步日曆的單次行程防重複，而其中的**週期性重複活動（`isRecurringEvent()`）會自動轉為唯讀顯示並封鎖改刪**，避免 AI 誤改整個週期系列。
* **未來商業化評估**：
  * **OCI 自架託管版**：支援原生 CalDAV 雙向同步給需要免寫程式直接掛載的用戶。
