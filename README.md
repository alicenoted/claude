# 我的項目

個人小工具集合，部署在 https://photo-ai-demo.vercel.app 。左側側邊欄可切換各項目：

| 路徑 | 項目 | 實際頁面 |
|---|---|---|
| `/` | 首頁（項目清單） | `app/(shell)/page.tsx` |
| `/photo` | 二手商品照片整理（下方說明） | `app/(embed)/embed/photo/page.tsx` |
| `/todo` | 我的 Todo（收件匣 + 主清單） | `app/(embed)/embed/todo/page.tsx` |
| `/todo-classic` | 我的待辦（舊版 PWA） | `public/apps/todo-classic/`，見 [docs/todo-classic.md](docs/todo-classic.md) |
| `/exit-checklist` | 離職 Checklist（需設定 KV） | `public/apps/exit-checklist/`，見 [docs/exit-checklist.md](docs/exit-checklist.md) |
| ↗ | 塔羅（外部網站，直接開新分頁） | https://alicenoted.github.io/tarot-app-advance/ |
| — | LINE Bot（傳照片給 Bot 辨識） | `app/api/line/webhook/route.ts`，見 [docs/line-bot.md](docs/line-bot.md) |

📦 **儲藏室清空計畫**（賣 → 送 → 丟的流程、ADHD 分回合做法、可匯入待辦的檔案）：見 [docs/declutter-plan.md](docs/declutter-plan.md)

### 側邊欄與「頁面保留」

- 外層殼 `app/(shell)/Shell.tsx` 負責側邊欄；每個項目放在自己的 iframe 裡（來源見 `lib/projects.ts` 的 `embedSrc`）。
- 打開過的項目切走時只隱藏、不卸載，所以切回來時畫面與輸入都還在。重新整理或關閉視窗才會重新載入。
- 每個項目旁的 ↗ 會在新分頁開啟；外部項目（塔羅）點了直接開新分頁。
- 側邊欄標記：**●** 已開啟、背景保留中；**轉圈** 背景執行中（項目頁用 `reportBusy()` 回報，例如照片頁 AI 分組／辨識時）。
  滑鼠移上去可按 **✕** 關閉該頁；背景執行中會先確認。
- 桌機版側邊欄可按 « 收合成只剩圖示，狀態記在瀏覽器。

**新增項目**：在 `lib/projects.ts` 加一筆（站內用 `embedSrc`、外部網站用 `externalHref`），側邊欄、首頁、`/<slug>` 網址都會自動出現。
純 HTML 小工具放進 `public/apps/<名稱>/`，`embedSrc` 指向它即可；Next.js 頁面放在 `app/(embed)/embed/<名稱>/`。

---

# 照片 AI 辨識

驗證「批次匯入商品照片 → 分組成商品（手動 / AI）→ AI 辨識商品資訊生成清單」技術可行性的網頁 demo。

- **框架**：Next.js 15（App Router）+ TypeScript + Tailwind CSS v4
- **AI**：Google Gemini `gemini-2.5-flash`（Vision，JSON 結構化輸出）
- **部署目標**：Vercel

## 流程

```
① 匯入照片 ──► ② 分成商品（一個商品 = 多張照片）──► ③ 辨識商品資訊 → 勾選複製清單
                 ├ 階段 1：手動勾選照片 →「建立商品」
                 ├ 階段 2-a：開啟「匯入後自動 AI 分類」，匯入完立即自動配對
                 └ 階段 2-b：關閉自動，匯入後按「AI 自動分類」再配對
```

### ① 匯入

- **選照片**：一次多選檔案。
- **加入資料夾**：選一個資料夾（含子資料夾）匯入；可重複點選，累加多個資料夾。
  > 瀏覽器的資料夾選擇視窗一次只能選一個資料夾，所以用「重複加入」達成多選。
- **拖放**（桌機）：可一次把多個資料夾＋檔案拖進頁面，資料夾會遞迴展開。
- 非圖片檔、`.DS_Store` 等隱藏檔會略過；同一檔案（資料夾＋檔名＋大小＋修改時間相同）重複匯入會自動略過。
- 依資料夾 → 檔名自然排序（`IMG_2` 在 `IMG_10` 前），貼近拍攝順序，也是 AI 配對的重要線索。

### ② 分成商品

- **階段 1 手動**：在「未分類照片」點選多張（可用「全選此組」整個資料夾勾選）→ 底部「建立商品」。
- **階段 2 AI 自動分類**：只做「照片配對」——判斷哪些照片是同一件實體商品（含吊牌、標籤、細節、瑕疵特寫），**不產生商品資訊**。
  - 2-a：勾選「匯入後自動 AI 分類」（設定存在瀏覽器 localStorage），每次匯入完自動對新匯入的照片配對。
  - 2-b：不勾選，匯入後按「🤖 AI 自動分類」，對目前所有未分類照片配對。
  - 已手動建立的商品不會被 AI 動到；AI 處理中的照片暫時不能勾選。
- **修正分組**：商品卡上的照片也能勾選 → 按其他商品的「移入已選」搬過去，或「建立商品」拆出新商品；✕ 移回未分類；「拆散」整組放回。
- **版面**：寬螢幕（≥ 768px）同時有未分類照片和商品時，左欄是未分類照片、右欄是商品清單；左欄固定在畫面上，往下捲商品時仍看得到，方便勾選後直接「移入已選」。手機維持上下排列。

### ③ 辨識商品資訊

- 每個商品送最多 6 張照片（1024px）給 Gemini，綜合所有角度回傳一筆 `{ name, category, brand, confidence }`。
- 商品的照片組成改變後，已辨識的資訊會清掉，需重新辨識。
- 勾選商品 → 「複製勾選」得到 `名稱（品牌）` 一行一筆的清單。

### 自動保存

- 匯入的照片（縮到最長邊 1600px）、分組、辨識結果、勾選狀態都存在瀏覽器的 IndexedDB（`lib/photo-store.ts`）。
- 重新整理、關掉再開都能接著做；按「全部清除」才會刪除。資料只在這台裝置、這個瀏覽器。

## 取得 Gemini API Key

1. 開啟 [Google AI Studio](https://aistudio.google.com/app/apikey)。
2. 用 Google 帳號登入，點 **Create API Key**，複製產出的字串。
3. 該 key 對 `gemini-2.5-flash` 有免費額度，足以測試。

## 本機跑起來

```bash
# 1. 安裝依賴
npm install

# 2. 設定環境變數
cp .env.example .env.local
# 編輯 .env.local，把 GEMINI_API_KEY 填上剛才產生的值

# 3. 啟動 dev server
npm run dev
```

打開 http://localhost:3000/photo 即可使用。

> 環境變數只在 server 端讀取（`app/api/*/route.ts`），不會暴露到瀏覽器。

## 部署到 Vercel

### 方法 A：CLI

```bash
npm i -g vercel
vercel              # 第一次會詢問 link / new project
vercel env add GEMINI_API_KEY     # 貼上 API key（針對 production / preview / development 各加一次或選 all）
vercel --prod
```

### 方法 B：從 GitHub 匯入

1. 把這個 repo push 到 GitHub。
2. 到 [vercel.com/new](https://vercel.com/new) 匯入該 repo。
3. 在 **Environment Variables** 區塊新增：
   - Name：`GEMINI_API_KEY`
   - Value：你的 key
   - 套用到 Production / Preview / Development。
4. 按 Deploy。

之後每次 push 都會自動部署。

## 專案結構

```
app/
├── api/group/route.ts       # 階段 2：多張照片 → 依「同一件商品」分組（只回傳 index 分組）
├── api/recognize/route.ts   # 階段 3：同一商品的多張照片 → 商品資訊（呼叫 lib/recognize.ts）
├── api/line/webhook/route.ts # LINE Bot：一張照片 → 可販售物品清單（呼叫 lib/recognize.ts）
├── globals.css              # Tailwind v4 入口
├── (shell)/                 # 外層殼：側邊欄 + 各項目 iframe、首頁
└── (embed)/embed/photo/
    ├── page.tsx             # 主畫面與狀態：匯入 / 手動分組 / AI 分組佇列 / 辨識 / 複製
    └── components/
        ├── PhotoTile.tsx    # 照片縮圖（勾選 / 移除 / 放大）
        └── ProductCard.tsx  # 商品卡（照片組 + 商品資訊）
lib/
├── api.ts                   # POST + 429/5xx 指數退避重試
├── compress.ts              # 客戶端 resize + JPEG 壓縮 + base64
├── files.ts                 # 檔案、資料夾、拖放（遞迴展開資料夾）匯入
├── photo-store.ts           # 照片整理進度自動保存（IndexedDB）
├── projects.ts              # 側邊欄與首頁共用的項目清單
├── recognize.ts             # Gemini prompt / schema / 呼叫（網頁與 LINE Bot 共用）
└── types.ts                 # 共用型別
```

## 設計取捨

- **分組與辨識拆成兩支 API**：分組只需要比對外觀，用 512px 小圖、一次送一批；辨識才需要看清吊牌文字，用 1024px。分組錯了可以先手動修正，再花 token 辨識。
- **AI 分組分批**：每批最多 24 張、base64 總量 ≤ 3MB（Vercel body 上限 4.5MB）。批次邊界可能切開同一商品，所以每批「最後一組」不先定案，帶到下一批開頭重新配對。
- **以使用者操作為準**：AI 回來時，若照片已被手動分組或刪除就略過；辨識回來時，若商品照片組成已改變就丟棄結果。
- **server 端正規化分組結果**：確保每張照片恰好出現一次（去重、補上遺漏的單張）。
- **客端壓縮再 base64**：手機原圖常 5–10 MB，直送會撞 Vercel body 限制與拖慢回應。
- **JSON Schema 強制回傳格式**：用 Gemini 的 `responseSchema`，免去解析失敗風險。

## 可能的下一步

- 編輯商品資訊、匯出 CSV
- 自動分類時把新照片也拿去跟「既有商品」比對（目前只在新照片之間配對）
- 商品卡之間拖曳搬移照片
- PWA 離線快取

## 疑難排解

- **`GEMINI_API_KEY is not configured`**：`.env.local` 沒填或 dev server 沒重啟。
- **圖片太大上傳失敗**：壓縮在 `lib/compress.ts`，可調整 `MAX_DIMENSION` / `JPEG_QUALITY`。
- **Vercel 上 504（AI 分類）**：一批照片太多時回應會變慢，調小 `app/photo/page.tsx` 的 `GROUP_MAX_PER_CALL`。
- **HEIC 照片顯示/讀取失敗**：Chrome 無法解碼 HEIC，請在手機設定改存 JPEG 或用 Safari。
- **分組不準**：調整 `app/api/group/route.ts` 的 `PROMPT`；辨識結果偏籠統則調整 `app/api/recognize/route.ts`。
