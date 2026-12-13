# Aeonics

> **Controlled Virtual Calendar Gateway** — 基於 Google Apps Script（GAS）與 Google Sheets 的受控虛擬日曆中介閘道，為 AI Agent 與外部工具提供「原始日曆唯讀隔離、時間窗口限制、Append-Only 防覆蓋版本鏈、完整稽核日誌」與人機雙動線介面。

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

完整系統規格請參閱：[SPEC_v2.1.md](docs/SPEC_v2.1.md)。

## 核心特色
* **平台級唯讀隔離**：OAuth Scope 強制鎖定 `calendar.readonly`，原始 Google 日曆（A～G）絕對不可被任何外部角色修改或刪除。
* **Append-Only + Tombstone**：外部寫入不可原地覆蓋或實體抹除；調整行程時原子化作廢舊筆（`[已取消]`）並建立帶 `parent_event_id` 的新事件。
* **時間窗口與防呆引擎**：強制限制可讀寫天數（上限 90 天）、自動攔截重複請求、允許同時段 Overbooking。
* **高強度金鑰驗證**：256-bit 隨機金鑰、HMAC-SHA-512 + Script Properties Pepper（Fail-Closed）、固定時間比對、`onEdit` 即時撤銷與 429 速率保護。
* **人機雙動線一體化**：人類使用 FullCalendar Web UI 控制台，桌面/手機日曆工具訂閱唯讀 `.ics`，AI Agent 呼叫統一 JSON API。

## 目前進度：Phase 1（資料層與基礎設施）

```text
Aeonics/
├── .github/
│   └── FUNDING.yml           # GitHub Sponsors / Ko-fi 贊助設定
├── docs/
│   └── SPEC_v2.1.md          # 定稿系統規劃說明書
├── src/                      # GAS 原始碼（可直接 clasp push）
│   ├── appsscript.json       # 最小權限 OAuth（calendar.readonly）
│   ├── Constants.js          # 表名、欄位、角色、快取上限、公式注入消毒
│   ├── CacheHelper.js        # CacheService JSON 封裝與 95KB 容量防護
│   ├── LockHelper.js         # LockService 原子鎖定封裝
│   ├── StorageInit.js        # 5 張工作表初始化、Pepper 建立、onEdit 觸發器
│   ├── ConfigService.js      # System_Config 讀寫與白名單驗證（1~90 天）
│   ├── AuditService.js       # Audit_Log 同步落盤與敏感資訊去敏
│   └── AuthService.js        # >=256-bit 金鑰、HMAC-SHA-512 + Pepper、固定時間比對
├── tests/
│   ├── gasMock.js            # 本地 GAS 服務模擬層
│   └── phase1.test.js        # Phase 1 功能與資安單元測試
├── LICENSE                   # GNU AGPL-3.0
├── .clasp.json.example
└── .gitignore
```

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
node --test tests/phase1.test.js
```

## 贊助與授權（Sponsor & Licensing）
* **開源授權**：本專案採用 **GNU AGPL-3.0** 授權；個人與開發者自部署完全免費。
* **商業授權**：若需要閉源整合或企業託管授權（Dual Licensing），歡迎透過 GitHub 聯絡作者。
* **請我喝杯咖啡**：如果 **Aeonics** 幫你安全隔離了 AI 排程並省下時間，歡迎點擊頁面右上角的 **♡ Sponsor** 支持持續開發！
