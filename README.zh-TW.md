# Aeonics — 零伺服器、防誤刪的 AI 安全日曆中樞 | The Safe Calendar Sandbox & ICS Engine for AI

[English](README.md) | **繁體中文**

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

Aeonics 是架在原生行事曆與 AI Agent、外部工具之間的安全沙盒。整套系統直接跑在 Google Apps Script（GAS）與 Google Sheets 上，不用租伺服器，也不用額外架資料庫。

完整架構與欄位規格請看 [docs/SPEC.md](docs/SPEC.md)。

## 解決什麼問題？

直接把 Google Calendar 的 OAuth 權限交給 AI Agent，等同把整本歷史與未來行程的編輯、刪除權一起交出去。Aeonics 在中間擋了一層：

* **原始日曆絕對唯讀**：`appsscript.json` 直接鎖定 `calendar.readonly`。就算某本日曆共用給你完整修改權限，Google 伺服器也會在平台層擋掉所有寫入。你也可以把 Outlook、iCloud、Fastmail 的私有 HTTPS `.ics` 訂閱網址加進來一起聚合（後端已內建 SSRF 防護）。
* **四象限獨立時間窗口**：讀取與寫入的過去／未來天數各自獨立，分別為 `read_past_days`、`read_future_days`、`write_past_days`、`write_future_days`。每個欄位都支援 `0`（僅過去欄位可用）、`7`、`14`、`30`、`60`、`90`、`365` 或 `"all"`（`-1`，底層設 1095 天保護上限避免 GAS 執行逾時）。
* **可切換的虛擬行程修改模式**：
  * `append_tombstone`（預設）：不允許原地覆蓋或抹除紀錄。調整行程時，後端會把舊筆標成 `[已取消]`（`.ics` 標為 `STATUS:CANCELLED`，Web UI 顯示 `#9E9E9E` 灰色），再新增一筆帶 `parent_event_id` 的紀錄。只有 `owner` 金鑰能刪除。
  * `direct_write`：如果你不希望畫面上留著一堆取消卡片，切換後即可讓 `contributor` 直接原地改寫或刪除虛擬行程。
* **金鑰安全與即時撤銷**：金鑰為 256-bit 隨機字串，試算表內只存結合 Script Properties `pepper` 的 HMAC-SHA-512 雜湊，驗證採固定時間比對、支援失敗次數鎖定（429），在 Sheet 修改 `Access_Keys` 會立即清掉快取。

## 誰用什麼介面？

| 使用對象 | 協定／入口 | 權限與行為 | 目前進度 |
| :--- | :--- | :--- | :--- |
| **日曆軟體**（Rainlendar、手機日曆、Google 日曆） | `GET ?format=ics` | 唯讀 `.ics` 訂閱（RFC 5545 訂閱端只會發 `GET`，無法回寫） | 已完成（Phase 2） |
| **AI Agent 與腳本**（Claude、GPT、Gemini、n8n、MCP） | `POST` JSON API | 在允許的時間窗口內讀取與新增／改期虛擬行程 | 已完成（Phase 2） |
| **人類操作** | Web UI（`HtmlService`） | FullCalendar v6 小型 Google 日曆介面，支援拖曳改期與管理設定 | 已完成（Phase 3） |

> 關於 Google Calendar 訂閱 `.ics`：Google 官方抓取外部 `.ics` 網址有 12～24 小時的延遲，Rainlendar 則可調成每 15 分鐘更新。需要即時看結果或手動調整時，會走 Phase 3 的 Web UI，或使用路線圖中的專屬副日曆單向鏡像模式。

## 專案目錄結構

```text
Aeonics/
├── .github/
│   └── FUNDING.yml               # GitHub Sponsors / Ko-fi 設定
├── docs/
│   └── SPEC.md                   # 系統規格說明書
├── src/                          # GAS 原始碼（可直接 clasp push）
│   ├── appsscript.json           # 鎖定 calendar.readonly 最小權限
│   ├── Constants.js              # 工作表表頭、角色、四象限邊界、公式注入消毒
│   ├── CacheHelper.js            # CacheService JSON 封裝（含 95 KB 上限保護）
│   ├── LockHelper.js             # ScriptLock 原子鎖定封裝
│   ├── StorageInit.js            # 初始化 5 張表、生成 pepper、安裝 onEdit 觸發器
│   ├── ConfigService.js          # System_Config 讀寫、窗口檢核與 SSRF 防護
│   ├── AuditService.js           # Audit_Log 同步落盤與敏感字元遮罩
│   ├── AuthService.js            # 256-bit 金鑰生成、HMAC-SHA-512、固定時間比對
│   ├── CalendarSourceService.js  # Google Calendar 與外部 HTTPS .ics 唯讀聚合
│   ├── EventEngine.js            # 時間窗口、重複攔截、Overbooking、改期／直改引擎
│   ├── IcsBuilder.js             # RFC 5545 .ics 產生器（STATUS:CANCELLED / 折行 / 跳脫）
│   ├── GatewayApi.js             # Web App 入口（doGet / doPost）
│   ├── SetupHelper.js            # 編輯器一鍵精靈（初始化、列出日曆 ID、產三組起始金鑰）
│   ├── WebAppController.js       # Web UI 後端 RPC 橋接層
│   └── WebUI.html                # FullCalendar v6 前端介面（樂觀更新、Owner 管理控制台）
├── tests/
│   ├── gasMock.js                # 本地 Node.js GAS 服務模擬層
│   ├── phase1.test.js            # Phase 1 資料層與資安測試
│   ├── phase2.test.js            # Phase 2 引擎、聚合、ICS 與 RBAC API 測試
│   └── phase3.test.js            # Phase 3 Web UI 橋接與資安靜態檢查測試
├── LICENSE                       # GNU AGPL-3.0
├── .clasp.json.example
└── .gitignore
```

## 新手上路：4 步驟完成部署

### 步驟 1：初始化試算表
1. 建立一份新的 Google Sheet，複製網址列裡的試算表 ID（`/d/<SPREADSHEET_ID>/edit`）。
2. 從試算表上方選單打開「擴充功能 → Apps Script」，將 `.clasp.json.example` 複製成 `.clasp.json` 並填入 Script ID 執行 `clasp push`（或直接把 `src/` 裡的檔案貼進編輯器）。
3. 在編輯器上方選擇 `setupStep1_Init` 按下「執行」（若是從試算表開出來的綁定腳本，不用填參數；獨立腳本則請改呼叫 `initializeGateway('你的_SPREADSHEET_ID')` 與 `installOnEditTrigger()`）。
   * 這一步會建好 5 張工作表、產生 256-bit `VCG_KEY_PEPPER`，並裝好 `onEdit` 觸發器。

### 步驟 2：設定你要聚合的 A / B 原始日曆
* **懶人做法**：在編輯器執行 `setupStep2_ListMyCalendars`，執行記錄會把帳號裡所有可讀的 Google 日曆連同 JSON 陣列一起印出來，直接整行複製貼進試算表 `System_Config` 分頁的 `selected_calendar_ids` 即可。
* **手動找 ID（對照 Google 日曆設定頁）**：在 Google Calendar 左側點日曆旁的「⋮ → 設定和共用」，拉到「整合日曆」區塊，只看 **日曆 ID**（格式為你的信箱或 `xxxx@group.calendar.google.com`）：
  * **公開網址**（`/embed?...`）→ 不要用。
  * **公開網址 ics**（`/public/basic.ics`）→ 不要用（必須把日曆公開才讀得到）。
  * **非公開網址 ics**（`/private-.../basic.ics`）→ 只有要聚合「非本帳號日曆」或 Outlook、iCloud、Fastmail 等跨平台行事曆時才需要，貼進 `System_Config` 分頁的 `external_ics_urls`。

### 步驟 3：部署成 Web App
1. 點右上角「部署 → 新增部署作業 → 網頁應用程式」。
2. 執行身分選「我」，存取權限選「所有人」。
3. 從「部署 → 管理部署作業」複製永久網址（`https://script.google.com/macros/s/<DEPLOY_ID>/exec`）。
   * 注意：不要在瀏覽器點開後去複製網址列的 `script.googleusercontent.com/macros/echo?...`，那是會過期的暫時轉導網址。
4. （選用）到「專案設定 → 指令碼屬性」新增 `VCG_WEB_APP_URL` 並貼入該 `/exec` 網址，之後精靈就會自動組出完整訂閱連結。

### 步驟 4：產出三種金鑰並取得 `.ics` 訂閱網址

因為 Web App 對外開放，金鑰就是用來區分「誰能看、誰能改」的門禁卡：

| 金鑰角色（`role`） | 前綴 | 給誰用 | 權限範圍 |
| :--- | :--- | :--- | :--- |
| `readonly` | `vcg_ro_...` | Rainlendar、手機日曆 | 只能訂閱 `.ics` 唯讀檢視 |
| `contributor` | `vcg_ct_...` | AI Agent、自動化腳本 | 讀取混合行程，並在時間窗口內新增或改期虛擬行程 |
| `owner` | `vcg_ow_...` | 你自己（管理員） | 全部權限：改設定、發／撤銷金鑰與刪除 |

在 Apps Script 編輯器選擇 `setupStep3_MintInitialKeys` 按下「執行」，打開下方的「執行記錄」：
1. 第一段就是 **可以直接整行複製貼進 Rainlendar / 手機行事曆的 `.ics` 訂閱網址**（`<exec_url>?format=ics&key=vcg_ro_...`）。
2. 第二、三段會印出 `contributor` 與 `owner` 金鑰。**明文只顯示這一次**（試算表只存雜湊），請立刻複製保存。

之後隨時可執行 `setupShowSubscriptionInfo` 查看目前啟用中的金鑰前綴、時間窗口與 `.ics` 格式。

## API 呼叫範例（給 AI Agent 與自動化腳本）

人類日常不需要自己手打 JSON——底下的 `POST` 範例是給 Claude、GPT、n8n 或其他腳本呼叫用的（人直接操作日曆會走 Phase 3 的 FullCalendar 網頁介面）。

**訂閱 `.ics`（Rainlendar / 手機原生行事曆）：**

```text
GET https://script.google.com/macros/s/<DEPLOY_ID>/exec?format=ics&key=<readonly_key>
```

**AI Agent 新增行程（`POST` JSON Body）：**

```json
{
  "key": "vcg_ct_...",
  "action": "create_event",
  "payload": {
    "title": "與設計師對焦",
    "start_iso": "2026-12-15T14:00:00+08:00",
    "end_iso": "2026-12-15T15:00:00+08:00"
  }
}
```

**AI Agent 調整行程（依 `mutation_mode` 決定留存 `[已取消]` 或原地修改）：**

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

> 提醒：GAS 的 `ContentService` 永遠只會回 HTTP `200`，且會先回一次 `302` 轉導。呼叫端請開啟自動跟隨轉導（例如 `curl -L`），並以回傳 JSON 內的 `ok` 與 `status` 判斷結果。

## 本地測試

只需 Node.js，使用內建 `node:test`，不需安裝任何外部套件：

```powershell
node --test tests/phase1.test.js tests/phase2.test.js tests/phase3.test.js
```

## 開發路線圖

* [x] **Phase 1**：試算表結構、`System_Config`、同步 `Audit_Log`、HMAC-SHA-512 + Pepper 驗證、`onEdit` 即時清快取。
* [x] **Phase 2**：四象限時間窗口、可切換留痕／直改模式、跨平台唯讀聚合、`.ics` 訂閱出口、JSON API。
* [x] **Phase 3**：FullCalendar v6 Web UI（樂觀更新、拖曳改期、Owner 設定面板）。
* [ ] **Phase 4**：每日過期歸檔排程、`Audit_Log` 按筆數輪替、併發與例外壓測。
* [ ] **進階選配模式**：單向鏡像同步至個人專屬 Google 副日曆（例如 `Aeonics_Sandbox`），保留主日曆唯讀同時讓手機 App 秒級即時顯示；以及自架 OCI 託管版的原生 CalDAV 雙向同步支援。

## 授權與贊助

* **開源授權**：採用 [GNU AGPL-3.0](LICENSE)。個人或開發者自部署完全免費；若修改後對外提供線上託管服務，需同樣以 AGPL-3.0 開源。
* **商業授權**：有閉源整合或企業商用需求，歡迎透過 GitHub 聯繫。
* **贊助支持**：如果 Aeonics 幫你守住了行事曆安全，歡迎點選頁面頂端的 **Sponsor** 請我喝杯咖啡。
