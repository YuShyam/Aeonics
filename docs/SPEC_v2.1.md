# Aeonics — 受控虛擬日曆閘道系統（Controlled Virtual Calendar Gateway）規劃說明書 v2.1

> **v2.1 定稿重點**：儲存層採「Google Sheet 單一真理來源（SSOT）+ CacheService」；寫入同步落盤並搭配前端樂觀更新消除延遲感；金鑰升級為 **HMAC-SHA-512 + Script Properties Pepper** 與固定時間比對；`Audit_Log` 改按筆數自動輪替；Web UI 採 **FullCalendar v6** 打造小型 Google 日曆體驗；明確區分「人（Web UI）」與「工具（.ics）」兩條使用動線，並補齊 GAS 平台限制與 `.ics` 物理限制。

---

## 1. 專案背景與開發動機

### 1.1 問題現況
直接將原生 Google Calendar 授權給 AI Agent 或外部自動化工具存在以下風險：
* **權限過大（Over-privileged Access）**：OAuth Scope（`calendar.events`）或 ACL 以「整本日曆」為單位，一旦開放寫入即可讀取、修改、刪除全部歷史與未來行程。
* **缺乏時間窗口限制**：無法限定外部系統僅能存取未來 14 或 30 天區間。
* **多源整合落差**：個人與工作分散於多本日曆（A、B、D、E、F、G），逐一串接設定繁瑣且缺乏統一防呆與稽核層。

### 1.2 專案目標
以 Google Apps Script（GAS）建立「虛擬日曆中介閘道」：在不更動任何原始日曆的前提下，對外提供時間窗口控制、防覆蓋寫入、自動防呆分流、完整稽核（Audit Log），以及供「人」操作的 Web UI 與供「工具」訂閱的 `.ics`。

---

## 2. 使用者與動線定義

| 角色 | 使用方式 | 入口 | 能力 |
| :--- | :--- | :--- | :--- |
| **人** | 需要「看」也需要「操作」日曆 | **Web UI**（HtmlService） | 依權限：檢視、新增、調整（作廢＋重建）、Owner 管理 |
| **工具**（Rainlendar、手機日曆等） | 只「讀」 | **`.ics` 訂閱** | 唯讀，不具任何寫入路徑 |
| **AI Agent / 腳本** | 讀視圖、送寫入意圖 | **JSON API**（POST） | 依 Key 權限 |

**設計推論**：
* `.ics` 為純唯讀出口，僅允許 `readonly` Key，不提供任何寫入端點。
* 所有互動式操作集中在 Web UI，體驗優化（延遲感、回饋、回滾）以 Web UI 為主要對象。

---

## 3. 核心設計理念
1. **原始資料絕對隔離（Read-Only Source Aggregation）**：原始日曆（A/B/D/E/F/G…）一律唯讀聚合，任何外部角色皆不可寫入。
2. **Append-Only + Tombstone**：外部寫入的虛擬行程不可原地覆蓋或實體抹除；調整時以原子交易將舊事件標為 `[已取消]`（灰色、關通知）並建立帶 `parent_event_id` 的新事件。
3. **聰明後端、笨前端（Backend-Driven Guardrails）**：冪等攔截、時間越界阻擋、Overbooking 允許、調整分流全數收斂於後端。
4. **Sheet 為單一真理來源（SSOT）+ 快取加速**：資料一律同步落盤 Google Sheet，高頻讀取走 `CacheService`。
5. **能力分級（Capability-Based Access）**：嚴格區分 `readonly` / `contributor` / `owner`。

---

## 4. 系統架構與出口介面

```
 原始日曆群（唯讀）A / B / D / E / F / G ...
        | 聚合讀取（勾選 + 未來 N 天，CacheService 60~180s）
        v
 +--------------------------------------------------------------+
 |  GAS 閘道：Key 驗證 → Lock → 防呆引擎 → 狀態引擎 → 稽核      |
 +--------------------------------------------------------------+
        | 同步寫入 (setValues)             ^ 讀取 (Cache 優先)
        v                                  |
 +-------------------------+     +-----------------------------+
 | Google Sheet (SSOT)     |<--->| CacheService (讀取加速)      |
 | - Virtual_Events        |     | - EVENTS_ACTIVE             |
 | - Audit_Log             |     | - KEYS / CONFIG             |
 | - Access_Keys           |     | - CAL_SOURCE                |
 | - System_Config         |     +-----------------------------+
 | - Archived_Events       |
 +-------------------------+
        |
   +----+-----------------+------------------+
   v                      v                  v
 .ics 出口(工具)     JSON API(Agent)     Web UI(人)
```

### 4.1 核心出口
1. **`.ics` 訂閱（工具）**：`GET ?format=ics&key=<readonly key>`。
2. **JSON API（Agent）**：`POST`，Key 與操作意圖皆放 **JSON Body**（見 §7）。
3. **Web UI（人）**：開啟頁面後於前端輸入 Key（僅存記憶體變數，不放 URL 與持久儲存，見 §8）。

---

## 5. 資料模型與儲存規格

### 5.1 儲存策略
* **Google Sheet = 唯一真理來源（SSOT）**，所有寫入同步落盤，不使用 `PENDING_LOGS` 暫存佇列。
* **`CacheService`**（單鍵上限 100KB）：
  * `EVENTS_ACTIVE`：窗口內有效＋近期作廢事件（供 `.ics` 與 Web 讀取）。
  * `KEYS`：`Access_Keys` 雜湊索引表，TTL 3～5 分鐘，且 `Access_Keys` 被編輯時由 `onEdit` 立即清除。
  * `CONFIG`：系統設定（聚合日曆清單、窗口天數、時區等）。
  * `CAL_SOURCE`：原始日曆聚合結果，TTL 60～180 秒。
* **`PropertiesService`（Script Properties）** 僅存極少量機敏與固定環境參數：`SPREADSHEET_ID` 與 `KEY_PEPPER`（32-byte 隨機秘密），徹底避開 9KB 單鍵容量風險。

### 5.2 Google Sheet 分頁設計

#### 分頁一：`Virtual_Events`
| 欄位 | 型別 | 說明 |
| :--- | :--- | :--- |
| `event_id` | String | 唯一識別碼（例：`vevt_20261213_001`） |
| `parent_event_id` | String | 調整後新事件指向前代 ID，形成版本鏈 |
| `status` | String | `active` / `superseded` / `deleted` |
| `title` | String | 行程標題（作廢時自動加上 `[已取消] ` 前綴） |
| `start_iso` | String | 起始時間（ISO-8601 含時區） |
| `end_iso` | String | 結束時間（ISO-8601 含時區） |
| `color` | String | 顯示色碼（作廢強制 `#9E9E9E`，僅 Web UI 生效） |
| `notify_enabled` | Boolean | 通知開關（外部建立預設 `false`；作廢強制 `false`） |
| `created_by_key` | String | 建立此事件的 Key 識別名稱 |
| `created_at` | String | 建立時間戳（ISO-8601） |
| `updated_at` | String | 最後狀態變更時間戳（ISO-8601） |

#### 分頁二：`Audit_Log`
| 欄位 | 型別 | 說明 |
| :--- | :--- | :--- |
| `log_id` | String | 唯一日誌編號 |
| `timestamp` | String | 發生時間（ISO-8601） |
| `actor_key_name` | String | 操作來源 Key 名稱或介面（`ICS` / `API` / `WEB` / `CRON` / `ANONYMOUS`） |
| `action_type` | String | `CREATE`、`AUTO_RESCHEDULE`、`DEDUP_BLOCKED`、`RANGE_REJECTED`、`OWNER_DELETE`、`DAILY_ARCHIVE`、`AUTH_FAILED`、`LOCK_TIMEOUT`、`CONFIG_UPDATED`、`KEY_CREATED`、`KEY_REVOKED` |
| `target_event_id` | String | 涉及的事件 ID（含舊 ID 與新 ID） |
| `before_snapshot` | JSON | 變更前關鍵欄位快照（嚴禁含明文金鑰） |
| `after_snapshot` | JSON | 變更後關鍵欄位快照（嚴禁含明文金鑰） |
| `result_status` | String | `SUCCESS` / `BLOCKED` / `ERROR` |
| `remark` | String | 防呆攔截原因或系統備註 |

> **寫入規範**：同步直接寫入 Sheet，不經暫存佇列。

#### 分頁三：`Access_Keys`
| 欄位 | 型別 | 說明 |
| :--- | :--- | :--- |
| `key_name` | String | 金鑰用途備註（例：`AI_Agent_Main`、`Rainlendar_Sync`） |
| `key_hash` | String | **HMAC-SHA-512(pepper, key)**（不存明文；明文僅建立當下顯示一次） |
| `key_prefix` | String | 明文前 10 碼（含 `vcg_<r>_` 與 4 碼前綴），僅供辨識與稽核，不可用於驗證 |
| `role` | String | `readonly` / `contributor` / `owner` |
| `is_active` | Boolean | `FALSE` 即撤銷（快取最久 3～5 分鐘過期，`onEdit` 觸發則即時生效） |
| `expires_at` | String | 到期時間（ISO-8601，可空；高權限建議 90 天輪替） |
| `created_at` | String | 建立時間戳 |

#### 分頁四：`System_Config`
| 欄位 | 型別 | 說明 |
| :--- | :--- | :--- |
| `config_key` | String | 設定鍵（`selected_calendar_ids`、`window_days`、`timezone`、`audit_max_rows`、`audit_keep_rows`） |
| `config_value` | String | JSON 字串或純值 |
| `updated_at` | String | 最後更新時間 |
| `description` | String | 欄位說明 |

#### 分頁五：`Archived_Events`
已過期事件的歸檔總表（欄位結構與 `Virtual_Events` 完全一致）。

---

## 6. 寫入效能設計（消除延遲感）

### 6.1 設計取捨：不採「每 10 秒批次寫入」
* GAS 無常駐程序，Time-driven Trigger 最短週期為 1 分鐘，無法做到 10 秒。
* 事件與日誌若暫存於記憶體或快取，異常中斷時將導致稽核資料遺失。
* 單次 `setValues` 約 200～500ms，對單人/小團隊寫入量完全可接受，改由前端 UX 消除感知延遲。

### 6.2 單次寫入流程
1. 驗證 Key（Cache 命中）→ 驗證時間窗口 → 取得 `LockService.getScriptLock().waitLock(10000)`。
2. 防呆判斷（DEDUP / 越界 / 調整分流）。
3. 合併批次寫入事件列與 Audit 列（減少 Sheet API 往返次數）。
4. 更新 `EVENTS_ACTIVE` 快取。
5. 釋放 Lock，回傳 JSON 信封。

### 6.3 前端樂觀更新（Optimistic UI）
* 送出後畫面立即顯示事件（半透明＋「儲存中」），不等待後端。
* 後端回 `ok: true` → 轉為正式樣式；回 `ok: false` → 回滾並顯示具體原因（如 `RANGE_REJECTED`）。
* 失敗重試搭配 `client_request_id` 冪等機制，防止重複建單。

### 6.4 每日歸檔與按筆數輪替
* **過期事件歸檔**：每日定時觸發器將過期事件從 `Virtual_Events` 搬至 `Archived_Events`（先寫入確認成功，再刪除原列）。
* **`Audit_Log` 按筆數輪替**：每日歸檔時檢查列數，超過 **20,000 列**（可於 `System_Config` 調整）即把最舊的整批搬至 `Audit_Log_Archive_NNN`（先寫入確認成功再刪原列），主表保留最近 **5,000 列**。前期人少時完全零人工維運。
* 每日重建快取，確保不殘留過期事件。

---

## 7. GAS 平台限制與對策

| 限制 | 影響 | 對策 |
| :--- | :--- | :--- |
| `ContentService` 永遠回傳 HTTP 200，無法回傳真正 403 | AI Agent 不能靠 HTTP Status Code 判斷成敗 | 統一 JSON 信封：`{ "ok": false, "status": 403, "error": "FORBIDDEN" }` |
| `doPost(e)` 讀不到自訂 HTTP Header（含 `Authorization`） | 無法使用 Bearer Token Header | Key 與參數統一放 **POST JSON Body** |
| Web App 回應強制 302 轉導至 `script.googleusercontent.com` | 未跟隨轉導的 HTTP Client 會失敗 | 客戶端開啟自動跟隨轉導（如 `curl -L`） |

---

## 8. 權限與金鑰資安

1. **金鑰強度與雜湊**：
   * 產生 **≥ 256 bit** 高熵隨機金鑰（結合多組 `Utilities.getUuid()` 與 SHA-256 熵混洗），格式為 `vcg_<r>_<64-hex>`（`<r>` 為 `ro` / `ct` / `ow`）。
   * 儲存 **HMAC-SHA-512(pepper, key)**（`Utilities.computeHmacSignature(HMAC_SHA_512, ...)`）。`pepper` 為 32-byte 隨機秘密，僅存於 **Script Properties**，不進 Sheet、不寫死於程式碼（缺失時 Fail-Closed 拒絕啟動）。
   * 雜湊比對採**固定時間比較**（逐位元 XOR 累計，不提前 return），防止時序側信道。
   * **不採 bcrypt/Argon2 與 PQC 之理由**：慢雜湊針對低熵人類密碼；256-bit 隨機金鑰無法暴力破解。PQC（ML-KEM / ML-DSA）針對公鑰加密與簽章；本系統僅使用對稱雜湊/HMAC，面對量子攻擊（Grover 減半）仍保有 ≥128-bit 安全邊際，且微秒級運算不影響延遲。
2. **立即撤銷與到期失效**：
   * `CacheService` 中 Keys TTL 為 3～5 分鐘，並綁定 `onEdit` 觸發器——編輯 `Access_Keys` 分頁時立即清除快取。
   * 驗證時強制檢查 `is_active === true` 與 `expires_at` 未過期；高權限 Key 建議每 90 天輪替。
3. **Key 不進 URL（高權限）與不寫日誌**：
   * `contributor` / `owner` 的 Web UI 由使用者於頁面輸入 Key，**僅存前端記憶體變數**（不放 URL、不存 `localStorage`），避免外洩於瀏覽器歷史、Referrer 或持久化儲存。
   * 僅 `readonly` 的 `.ics` 訂閱允許 Key 放 URL（客戶端物理限制下的業界常態，外洩影響面最小且可單獨撤銷）。
   * 任何日誌（含 `AUTH_FAILED`）**嚴禁記錄明文 Key 或 Pepper**。
4. **權限邊界與失敗防護**：
   * `readonly`：僅 `.ics` 與唯讀檢視。
   * `contributor`：新增、調整（作廢＋建新）；禁止實體刪除與觸碰原始日曆。
   * `owner`：全部權限＋實體刪除、系統設定、手動歸檔、Key 管理。
   * 驗證失敗一律記錄 `AUTH_FAILED` 並搭配輕量錯誤速率計數保護。

---

## 9. 核心業務規則
1. **併發鎖定**：所有寫入先執行 `LockService.getScriptLock().waitLock(10000)`，逾時回傳 `LOCK_TIMEOUT` 並寫入稽核。
2. **時間窗口**：讀取僅限 `now` 至 `now + window_days`；寫入若 `start_iso` 早於現在或晚於窗口直接回傳 `RANGE_REJECTED`；`window_days` 硬上限為 **90 天**。
3. **後端自動防呆分流**：
   * **情境 A（完全重複）**：同日期＋同起訖＋同標題 → 攔截並回傳既有 `event_id`，記錄 `DEDUP_BLOCKED`。
   * **情境 B（同時段不同標題）**：允許並存建立（Overbooking）。
   * **情境 C（調整既有行程）**：同一 Lock 內原子執行：舊事件改 `superseded`（`[已取消] `、灰色 `#9E9E9E`、關通知）→ 建新 `active` 事件（`parent_event_id` 指向舊 ID）→ 記錄 `AUTO_RESCHEDULE`。

---

## 10. `.ics` 協議的物理限制與規範
* **顏色不通用**：RFC 5545 事件顏色屬性在 iOS / Google Calendar / Rainlendar 支援度極低。作廢事件的「灰色」**僅保證在 Web UI 生效**。
* **`.ics` 端作廢標示**：標題前綴 `[已取消] ` ＋標準欄位 `STATUS:CANCELLED`（部分日曆自動畫刪除線）＋ `TRANSP:TRANSPARENT`。
* **更新延遲**：Rainlendar 可自訂輪詢（建議 15 分鐘）；若訂閱進 Google Calendar，官方抓取外部 `.ics` 可能延遲 12～24 小時。**需即時檢視最新狀態請使用 Web UI**。
* **格式規範**：統一 `TZID`、`DTSTAMP` 採 UTC；全天事件用 `VALUE=DATE`，時段事件用 `DATE-TIME`；每筆事件皆有穩定 `UID`（由 `event_id` 生成）與遞增 `SEQUENCE`。

---

## 11. Web UI：小型 Google 日曆體驗

採用 **FullCalendar（v6 標準 bundle，MIT 授權）**，提供精簡版 Google 日曆體驗。

### 11.1 視圖與互動
* **視圖**：月 / 週 / 日 / 排程清單（`dayGridMonth`、`timeGridWeek`、`timeGridDay`、`listWeek`）；工具列仿 Google（今天、上一頁/下一頁、標題、視圖切換）。
* **新增與檢視**：點擊空白時段或拖曳選取 → 彈出「新增行程」對話框；點擊行程 → 顯示詳情卡（來源、狀態、版本鏈、建立者）。
* **拖曳調整**：拖曳移動或拉長事件 → 觸發「作廢舊筆＋建新筆」流程，畫面先樂觀更新，失敗則 `revert()` 回滾。
* **視覺區隔**：原始日曆事件設 `editable: false`（顯示鎖頭圖示與淡色標記，唯讀）；作廢事件為灰色＋刪除線（可由篩選器切換隱藏/顯示）。
* **側邊欄與快捷鍵**：左側欄提供迷你月曆、日曆圖層勾選、快速新增 FAB 按鈕；支援快捷鍵（`t` 今天、`m`/`w`/`d` 切視圖、`c` 新增）、深淺主題、繁體中文與 RWD 行動版面。

### 11.2 效能與安全
* 採 `events: function(info, success, failure)` **依可視區間按需載入**，前端快取已取區間。
* Phase 3 需先驗證 FullCalendar 在 GAS HtmlService iframe 中的載入方式（固定版本 SRI CDN 或內嵌），且 DOM 渲染全程禁止 `innerHTML`，統一使用安全 DOM API 防 XSS。
* 介面按鈕隱藏僅為體驗，**所有授權一律以後端驗證為準**。

---

## 12. 配額與風險控管
* 原始日曆聚合結果快取 60～180 秒，避免多端輪詢 `.ics` 觸發 CalendarApp 速率限制。
* 寫入量低，Sheet 寫入配額風險低；`Audit_Log` 按筆數自動輪替維持讀寫效能。
* `CacheService` 僅作加速層，快取遺失時自動由 Sheet 重建，不影響資料一致性。

---

## 13. 開發藍圖（Development Roadmap）

### Phase 1：資料層與基礎設施（Core Storage & Security）
* 建立 Google Sheet 初始化腳本（`Virtual_Events`、`Audit_Log`、`Access_Keys`、`System_Config`、`Archived_Events`）。
* 實作 `ConfigService`、`CacheService` 封裝、`LockService` 封裝、`AuthService`（HMAC-SHA-512 + Pepper、固定時間比對、即時撤銷、失敗速率保護）、`AuditService`（同步寫入）、`onEdit` 清快取觸發器。
* **驗收標準**：可初始化 5 張工作表、管理日曆與天數設定、生成與驗證高強度雜湊 Key、即時撤銷生效，且所有稽核日誌同步落盤不外洩明文。

### Phase 2：核心防呆引擎與 `.ics` 出口
* 實作 `CREATE`、`DEDUP_BLOCKED`、`RANGE_REJECTED`、`AUTO_RESCHEDULE`、`OWNER_DELETE` 與統一 JSON 信封 API。
* 實作 `doGet` 動態 `.ics` 產生器（含 `STATUS:CANCELLED`、`UID`、`SEQUENCE`）。
* **驗收標準**：手機/Rainlendar 訂閱顯示混合行程；模擬 AI Agent 重送與改期可自動防呆並留存快照。

### Phase 3：Web UI（FullCalendar 小型 Google 日曆）
* 實作 `HtmlService` + FullCalendar v6 介面、樂觀更新＋失敗回滾＋`client_request_id` 冪等、Owner 管理面板。
* **驗收標準**：各權限 Key 畫面與後端權限一致，操作無感延遲且無 XSS / Token 外洩風險。

### Phase 4：每日歸檔與壓力驗證
* 建立每日觸發器：過期事件歸檔、`Audit_Log` 按 20,000 列輪替、快取重建。
* 執行併發、超長天數、斷網重試冪等與原始日曆權限異常測試。
* **驗收標準**：連續穩定運行，單表與快取維持安全水位。

---

## 14. 待決事項
* ~~Web UI 日曆元件~~：已決議，採 FullCalendar v6 完整版（見 §11）。
* ~~Audit_Log 輪替策略~~：已決議，按筆數自動輪替（見 §6.4）。
* Rainlendar 實際輪詢間隔與 `STATUS:CANCELLED` 顯示行為需在 Phase 2 實測確認。
