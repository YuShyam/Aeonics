# Aeonics

> **Controlled Virtual Calendar Gateway** — 基於 Google Apps Script（GAS）與 Google Sheets 的受控虛擬日曆中介閘道，為 AI Agent 與外部工具提供「原始日曆唯讀隔離、時間窗口限制、Append-Only 防覆蓋版本鏈、完整稽核日誌」與人機雙動線介面。

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

完整系統規格請參閱：[SPEC_v2.1.md](docs/SPEC_v2.1.md)。

## 核心特色
* **平台級唯讀隔離 & 跨平台聚合**：Google Calendar 透過 `calendar.readonly` OAuth Scope 鎖死唯讀；並支援設定外部 HTTPS `.ics` 訂閱源（Outlook / iCloud / Fastmail 等，內建 SSRF 防護），零 OAuth 審查即可跨平台唯讀聚合。
* **Append-Only + Tombstone**：外部寫入不可原地覆蓋或實體抹除；調整行程時原子化作廢舊筆（`[已取消]`）並建立帶 `parent_event_id` 的新事件。
* **時間窗口與防呆引擎**：強制限制可讀寫天數（上限 90 天）、自動攔截重複請求、允許同時段 Overbooking。
* **高強度金鑰驗證**：256-bit 隨機金鑰、HMAC-SHA-512 + Script Properties Pepper（Fail-Closed）、固定時間比對、`onEdit` 即時撤銷與 429 速率保護。
* **人機雙動線一體化**：人類使用 FullCalendar Web UI 控制台，桌面/手機日曆工具訂閱唯讀 `.ics`，AI Agent 呼叫統一 JSON API。

## 目前進度：Phase 1 + Phase 2 已完成（可立即部署使用 API 與 `.ics` 訂閱）

```text
Aeonics/
├── .github/
│   └── FUNDING.yml               # GitHub Sponsors / Ko-fi 贊助設定
├── docs/
│   └── SPEC_v2.1.md              # 定稿系統規劃說明書
├── src/                          # GAS 原始碼（可直接 clasp push）
│   ├── appsscript.json           # 最小權限 OAuth（calendar.readonly）
│   ├── Constants.js              # 表名、欄位、角色、快取上限、公式注入消毒
│   ├── CacheHelper.js            # CacheService JSON 封裝與 95KB 容量防護
│   ├── LockHelper.js             # LockService 原子鎖定封裝
│   ├── StorageInit.js            # 5 張工作表初始化、Pepper 建立、onEdit 觸發器
│   ├── ConfigService.js          # System_Config 讀寫、白名單與外部 ICS SSRF 驗證
│   ├── AuditService.js           # Audit_Log 同步落盤與敏感資訊去敏
│   ├── AuthService.js            # >=256-bit 金鑰、HMAC-SHA-512 + Pepper、固定時間比對
│   ├── CalendarSourceService.js  # Google Calendar + 外部 HTTPS .ics 跨平台唯讀聚合
│   ├── EventEngine.js            # 核心防呆引擎（時間窗口、去重、Overbooking、原子改期、Owner 刪除）
│   ├── IcsBuilder.js             # 標準 RFC 5545 .ics 產生器（STATUS:CANCELLED / 折行 / 跳脫）
│   └── GatewayApi.js             # Web App 入口（doGet .ics/json + doPost AI Agent API）
├── tests/
│   ├── gasMock.js                # 本地 GAS 服務模擬層
│   ├── phase1.test.js            # Phase 1 資料層與資安測試
│   └── phase2.test.js            # Phase 2 防呆引擎、跨平台聚合、ICS 與 API 測試
├── LICENSE                       # GNU AGPL-3.0
├── .clasp.json.example
└── .gitignore
```

## 快速呼叫範例（AI Agent / 訂閱工具）
* **`.ics` 日曆訂閱（Rainlendar / 手機日曆）**：
  `GET https://script.google.com/macros/s/<DEPLOY_ID>/exec?format=ics&key=<readonly_key>`
* **AI Agent 建立行程（POST JSON Body）**：
  ```json
  {
    "key": "vcg_ct_...",
    "action": "create_event",
    "payload": {
      "title": "與設計師同步",
      "start_iso": "2026-12-15T14:00:00+08:00",
      "end_iso": "2026-12-15T15:00:00+08:00"
    }
  }
  ```
* **AI Agent 調整行程（自動作廢舊筆 `[已取消]` ＋ 建新筆）**：
  `"action": "reschedule_event"`，於 `payload` 傳入既有 `event_id` 與新時間。

## Google Apps Script 首次初始化步驟
1. 建立一份新的 Google Sheet，複製其試算表 ID（網址 `/d/<SPREADSHEET_ID>/edit`）。
2. 將 `.clasp.json.example` 複製為 `.clasp.json` 並填入你的 Apps Script ID，執行 `clasp push`（或手動將 `src/` 內檔案貼入 Apps Script 編輯器）。
3. 在 Apps Script 編輯器中執行 `initializeGateway('你的_SPREADSHEET_ID')`：
   - 自動建立 5 張工作表與凍結表頭。
   - 自動於 Script Properties 產生 256-bit `VCG_KEY_PEPPER`。
4. 執行 `installOnEditTrigger()`：安裝 `onGatewaySheetEdit` 觸發器，確保在 Sheet 手動停用 Key 或修改設定時立刻清除快取。
5. 執行 `createAccessKey('Owner_Main', 'owner', '2027-03-13T00:00:00Z', 'INIT')` 建立第一把管理員金鑰，**請立即複製回傳的 `raw_key`**（系統僅存雜湊，之後無法再查詢明文）。

## 本地執行單元測試
本專案使用 Node.js 內建 `node --test`（零外部套件依賴）：
```powershell
node --test tests/phase1.test.js tests/phase2.test.js
```

## 贊助與授權（Sponsor & Licensing）
* **開源授權**：本專案採用 **GNU AGPL-3.0** 授權；個人與開發者自部署完全免費。
* **商業授權**：若需要閉源整合或企業託管授權（Dual Licensing），歡迎透過 GitHub 聯絡作者。
* **請我喝杯咖啡**：如果 **Aeonics** 幫你安全隔離了 AI 排程並省下時間，歡迎點擊頁面右上角的 **♡ Sponsor** 支持持續開發！
