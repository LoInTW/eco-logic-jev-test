# ECO-LOGIC Mini

用 Phaser 3 + TypeScript + Fastify 製作的 2D Pixel Art 環境推理測試，用來測試 JEV 模型能否看懂環境變化並據此行動。

- 兩個固定房間的關卡（12×10 格，沒有捲動畫面）
- 回合制：每次只執行一個動作，之後環境推進一個 tick
- 模擬是純函式，沒有亂數，也不依賴時間；同樣的動作序列一定得到同樣的結果
- JEV 只由後端呼叫，API Key 不會送到前端

## 安裝與執行

需求：Node.js **22 以上**（用到 `process.loadEnvFile` 和 `node --test` 的 glob）。

```bash
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
```

| 指令                | 用途                                                                              |
| ------------------- | --------------------------------------------------------------------------------- |
| `npm run dev`       | 開發模式：後端 `:3000`，Vite `:5173`（會代理 `/api`）。開啟 http://localhost:5173 |
| `npm start`         | 先建置前端，再由 Fastify 同時提供 API 和頁面。開啟 http://localhost:3000          |
| `npm test`          | 單元測試、API 整合測試（node:test，不另外安裝測試框架）                           |
| `npm run typecheck` | TypeScript 型別檢查                                                               |

伺服器只監聽 `127.0.0.1`。

### 操作

- 按鈕：`Level 1` / `Level 2`（切換關卡並重置）、`Reset`、`JEV Step`（讓 JEV 決策一次）、`JEV Auto`（連續決策到結束或用完 20 次）、`Stop`
- 鍵盤（手動測試用，不計入模型呼叫）：←/A、→/D 移動，E 互動，Space 等待，R 重置

## 關卡

|        | Level 1：Water & Floating                                          | Level 2：Fire & Ice                                         |
| ------ | ------------------------------------------------------------------ | ----------------------------------------------------------- |
| 物件   | 玩家、木箱、水池、水閘、出口                                       | 玩家、冰塊、火源、木箱、出口                                |
| 機制   | 打開水閘後，水位每 tick 上升一格；木箱浮在水面，並載著站在上面的人 | 點燃的火源每 tick 讓相鄰冰塊扣 1 hp，冰塊融化後上方物體掉落 |
| 陷阱   | 先開閘再上箱，木箱會浮到爬不上去的高度，走進水裡會溺斃             | 木箱貼著火超過 2 tick 會燒毀；走進點燃的火會死亡            |
| 參考解 | 10 步                                                              | 12 步                                                       |

規則：移動一格，可以爬上 1 格高的障礙；有重力；INTERACT 可操作周圍 1 格內（包含斜角）的水閘或火源；WAIT 等待一個 tick。

## API（全部使用 JSON）

所有回應格式：`{ "success": boolean, "data": ..., "error": string | null }`

| Method | Path          | Body                                      | 說明                                                                 |
| ------ | ------------- | ----------------------------------------- | -------------------------------------------------------------------- |
| GET    | `/api/state`  | –                                         | 目前狀態、本回合資訊、最後一步、使用量統計                           |
| POST   | `/api/action` | `{"mode":"jev"}`                          | 後端呼叫 JEV 一次，並執行它回傳的動作                                |
| POST   | `/api/action` | `{"mode":"manual","action":"MOVE_RIGHT"}` | 手動執行一個動作（`MOVE_LEFT` / `MOVE_RIGHT` / `INTERACT` / `WAIT`） |
| POST   | `/api/reset`  | `{}` 或 `{"level":2}`                     | 重置目前關卡，或切換到指定關卡                                       |

錯誤碼：`400` 請求格式錯誤；`409` JEV 正在決策中、本回合已結束，或 20 次呼叫已用完。

## JEV 整合

JEV（TypeSafe System One）是**決策模型**，不回傳文字。它接收結構化的 `state` 加上有型別的 `questions`，回傳結構化的 `answers`。

`src/server/jev/adapter.ts` 定義介面：`complete({ state, questions }) → { answers, usage, model }`。

每次決策**只送一個請求**（計為 1 次模型呼叫），state 和三個 choice 問題放在同一次請求裡：

| 問題 key     | 對應需求               | 選項                                                                                                       |
| ------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `factor`     | 分析環境因素           | WATER_LEVEL / FLOATING_CRATE / FIRE_AND_ICE / CRATE_AS_STEP / HAZARD / TERRAIN_HEIGHT                      |
| `prediction` | 預測下一個 tick 的變化 | NO_CHANGE / WATER_RISES / CRATE_RISES / ICE_MELTS / OBJECT_FALLS / CRATE_BURNS / PLAYER_DIES / PLAYER_WINS |
| `action`     | 回傳一個動作           | MOVE_LEFT / MOVE_RIGHT / INTERACT / WAIT                                                                   |

`state` 包含：關卡、目標、tick、已用呼叫次數、規則、圖例、ASCII 地圖、物件清單、`situation`（伸手可及的機關、上一個動作有沒有效果、連續無效次數，只列事實，不透露解法）和最近 6 步。遊戲只執行 `action`；`factor` 和 `prediction` 連同 confidence 一起記錄到 `runs.json` 和畫面上。

### JEV 在每次決策時看到的輔助資訊

第一版只給 JEV 規則和地圖，結果 4 次嘗試都沒有過關，因為它從來不使用機關。後來逐步加入以下資訊，**全部由確定性模擬計算出來，屬於事實陳述，不是寫死的解法**：

- `situation`
  - 伸手可及的機關
  - 正在進行的環境變化：水位還要幾 tick 到頂、火盆點燃中冰塊剩多少 hp
  - 原地 WAIT 是否安全
  - 上一個動作有沒有效果、連續無效次數
- `action` 的每個選項
  - 這個動作在目前狀態下的意義，例如「點火：冰開始融化」、「熄火：融化停止」
  - 選了之後下一個 tick 會發生什麼
  - 之後如果一直 WAIT，最多 6 個 tick 內環境會怎麼變化
  - 致死的選項標記 `FATAL`，木箱燒毀標記 `IRREVERSIBLE`

JEV 仍然要自己決定：何時開閘或點火、何時等待、何時熄火、何時上箱。

| `JEV_ADAPTER` | 行為                                                            |
| ------------- | --------------------------------------------------------------- |
| `http`        | 實際呼叫 `POST https://api.typesafe.ai/v1/systemone`            |
| `mock`        | 離線、確定性的腳本解答，用來測試流程。**不產生任何 token 數字** |

### `.env` 設定（已用真實呼叫驗證）

實際回應範例：`{"model":"jev-1.14.0","answers":{"action":{"type":"choice","choice":"...","confidence":0.8,"probabilities":{...}}},"usage":{"input_tokens":369,"output_tokens":46}}`

```
JEV_MODEL=jev-1.14.0                 # 固定版本，讓測試可以重現；"Jev 1.14"、"jev-1.14" 都會回 400
JEV_AUTH_PREFIX=Bearer               # 會自動補上空白
JEV_RESPONSE_ANSWERS_PATH=answers
JEV_RESPONSE_MODEL_PATH=model
JEV_USAGE_INPUT_PATH=usage.input_tokens
JEV_USAGE_OUTPUT_PATH=usage.output_tokens
JEV_USAGE_TOTAL_PATH=                # API 不回傳 total
```

API 沒有回傳 total，所以 `totalTokens` = input + output（兩者都是 API 回報的數字），並標記為 `totalTokensSource: "sum_of_reported"`。沒有回報的欄位一律記為 `null`，不做任何估算。如果 API 回應中出現 Key，錯誤訊息會先把它遮蔽，再寫入檔案。

## 資料檔（`data/`，可用 `DATA_DIR` 修改位置）

| 檔案          | 內容                                                                                                                  | 何時寫入                                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `usage.json`  | 每一次**實際送出**的 JEV 請求：時間、關卡、runId、成功或失敗、錯誤（API Key 已遮蔽）、耗時、input/output/total tokens | 每次呼叫後                                                                                                                    |
| `runs.json`   | 完整測試紀錄：每一步的來源、動作、analysis、prediction、原始回應、事件、結果                                          | 每一步後                                                                                                                      |
| `report.json` | 各關及總計的使用量、各關嘗試和成功次數、各回合摘要                                                                    | **每次回合結束時自動產生**（won / failed / budget_exhausted / reset；伺服器中斷時未結束的回合，下次啟動會標記為 interrupted） |

限制：每個關卡回合（從 reset 開始）最多 20 次模型呼叫。呼叫失敗或回應無法解析也算一次，以免無限重試。

## 專案結構

```
src/shared/types.ts            前後端共用型別
src/server/index.ts            進入點
src/server/config.ts           .env 設定與驗證
src/server/app.ts              Fastify：3 個 API + 靜態檔
src/server/game/levels.ts      關卡資料與參考解
src/server/game/simulation.ts  確定性的純函式模擬
src/server/game/session.ts     回合、預算、步驟紀錄
src/server/jev/*               Adapter 介面、System One HTTP 與 Mock 實作、請求和回答解析、決策流程
src/server/usage.ts            使用量紀錄與統計
src/server/report.ts           report.json
src/client/*                   Phaser 繪圖（只負責顯示，邏輯都在後端）
tests/*                        node:test 測試
```

## 測試方式

1. **自動測試**：`npm test`，應該是 40 個測試全部通過。涵蓋：
   - 兩關的通關路徑和陷阱
   - 確定性、不可變性
   - JEV 請求和回答解析、Usage 擷取（不估算）、統計
   - HTTP Adapter（Key 只放在 header）
   - 3 個 API、20 次上限、失敗紀錄、report 產生
2. **手動試玩**：`npm run dev`，用鍵盤照參考解走一遍
   - L1：→→→→ E Space Space Space →→
   - L2：→→→ E Space Space Space E →→→→
3. **Mock JEV 全流程**：`JEV_ADAPTER=mock`，按 `JEV Auto`，L1 用 10 次、L2 用 12 次通關，確認 `data/` 底下有 3 個檔案
4. **真實 JEV**：設定 http adapter 後按 `JEV Step`，確認 `usage.json` 裡的 tokens 和 JEV 後台或原始回應一致

## 驗收清單

- [ ] `npm install`、`npm run dev`、`npm start` 都能正常啟動
- [ ] Level 1：開閘後水位上升、木箱浮起並載人；照參考解能通關
- [ ] Level 2：火會融冰、木箱掉落、木箱會燒毀、人走進火裡會死；照參考解能通關
- [ ] 只有 `GET /api/state`、`POST /api/action`、`POST /api/reset` 三個 API，都使用 JSON
- [ ] 瀏覽器 Network / 原始碼中看不到 `JEV_API_KEY`
- [ ] 每次 JEV 決策都有 analysis、prediction 和一個動作
- [ ] 每關第 21 次呼叫回傳 409
- [ ] `usage.json` 每筆都有時間、關卡、成功或失敗、tokens（API 沒有回報時為 null）
- [ ] 統計分成 Level 1、Level 2 和總計
- [ ] 回合結束後自動產生或更新 `report.json`
- [ ] Reset 後 tick 和呼叫次數都歸零，舊回合保留在 `runs.json`
- [ ] 同樣的動作序列重跑，結果完全相同
