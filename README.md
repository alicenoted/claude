# 我的項目

個人小工具集合，部署在 https://photo-ai-demo.vercel.app 。左側側邊欄可切換各項目：

| 路徑 | 項目 | 實際頁面 |
|---|---|---|
| `/` | 首頁（項目清單） | `app/(shell)/page.tsx` |
| `/photo` | 二手商品照片整理 → 上架資料（下方說明） | `app/(embed)/embed/photo/page.tsx` |
| `/todo` | 我的 Todo（收件匣 + 主清單） | `app/(embed)/embed/todo/page.tsx` |
| `/todo-classic` | 我的待辦（舊版 PWA） | `public/apps/todo-classic/`，見 [docs/todo-classic.md](docs/todo-classic.md) |
| `/priority` | 專案優先順序（可自訂類別分欄排序、跨裝置同步，不用密語） | `public/apps/priority/`，見 [docs/priority.md](docs/priority.md) |
| `/exit-checklist` | 離職 Checklist（需設定 KV） | `public/apps/exit-checklist/`，見 [docs/exit-checklist.md](docs/exit-checklist.md) |
| ↗ | 塔羅（外部網站，直接開新分頁） | https://alicenoted.github.io/tarot-app-advance/ |
| — | LINE Bot（傳照片給 Bot 辨識） | `app/api/line/webhook/route.ts`，見 [docs/line-bot.md](docs/line-bot.md) |

🧩 **開發筆記 Chrome 擴充功能**（在網頁上圈選要修改的地方、整頁快照與留言、記錄開發心得，同步到 GitHub）：已搬到獨立 repo [alicenoted/dev-journal-extension](https://github.com/alicenoted/dev-journal-extension)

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

「批次匯入商品照片 → 分組成商品（手動 / AI）→ AI 填上架資料 → 查行情、做商品圖 → 上架」的網頁工具。

- **框架**：Next.js 15（App Router）+ TypeScript + Tailwind CSS v4
- **AI**：Google Gemini `gemini-2.5-flash`（Vision，JSON 結構化輸出）
- **部署目標**：Vercel

## 流程

```
① 匯入照片 ──► ② 分成商品（一個商品 = 多張照片）──► ③ AI 填上架資料 ──► ④ 上架資料（逐個商品編輯）
                 ├ 手動勾選照片 →「建立商品」            欄位 + 每張照片角色    ├ 照片與品相對照
                 ├ 匯入後自動 AI 分類                                          ├ 二手拍欄位逐一輸入
                 └ 按「AI 自動分類」再配對                                     ├ 各平台查價、AI 查行情
                                                                               ├ 商品圖（放上重要資訊）
                                                                               └ 複製文字、下載上架包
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

### ③ AI 填上架資料

- 按「🤖 AI 填入上架資料」：每個商品送最多 10 張照片（1024px）給 Gemini，一次回傳
  - 上架欄位：標題、品名、分類、品牌、型號、尺寸規格、顏色、材質、品相、品相說明、附件、描述、hashtag
  - **每張照片的角色**（正面、背面、標籤吊牌、尺寸標、型號序號、配件包裝、瑕疵…）與說明（瑕疵位置）
- 只填空白欄位；你改過的欄位、你標過的照片永遠不會被 AI 覆蓋。編輯畫面的「重新填寫」會覆蓋 AI 之前填的內容（仍保留你改過的）。
- 售價、購入時間、原價、交易方式、面交地點只有賣家知道，AI 不填。
- **填完順便查行情**（勾選框，預設關閉，設定記在瀏覽器）：每件填完後，用 AI 認出的品牌型號上網查官方原定價（含年份）、目前新品價、二手行情，填入「空白」的參考價欄位、附加到查價筆記；售價不會動。
  - 分開查的好處：AI 偶爾會認錯型號，先確認型號再查價比較準；查價每件多 10–20 秒，也會用掉 Google 搜尋的每日額度。大量處理時建議關掉，確認型號後再逐件查。
- 商品的照片組成改變時，商品會回到「待 AI 填寫」，但已填的上架資料會保留。

### ④ 上架資料（商品卡的「📝 上架資料」）

一個商品一個畫面，左右鍵切換上一個／下一個商品，Esc 或「完成」關閉。頂端顯示還缺哪些必填欄位（標題、分類、品相、售價、交易方式、描述）。

1. **照片與品相對照**：照片依「上架順序」排列，第 1 張是封面，可上下調整、設為封面。每張選「這張拍的是…」並可寫說明（瑕疵照寫位置）。
   - 品相區會自動顯示「瑕疵請見第 3 張（左下角刮痕）」
   - 描述全文最後附上「【照片說明】1. 正面 2. 背面 3. 標籤吊牌…」
   - 下載的照片檔名是 `01_正面.jpg`、`04_瑕疵.jpg`，上傳到各平台時照檔名順序就能對上
   - 主畫面商品卡上的照片也會顯示「編號＋角色」，瑕疵為紅色
2. **商品圖**：1080×1080 正方形，上方是封面照（拼貼模式另放瑕疵、吊牌等特寫 3 張並標示第幾張），下方資訊欄放品相、標題、品牌・型號・尺寸・顏色、附件、品相說明、售價（可隱藏）與原價。可選主色，資料改了會自動重畫。
3. **基本資料、品相、價格、交易方式、描述與標籤**：每個二手拍需要的資訊都是獨立的輸入欄位；AI 填的欄位標「AI」，提醒確認。交易方式與面交地點可「記住為預設」，新商品自動帶入。
4. **查價**：
   - 搜尋字預設「品牌 + 型號（或品名）」，可修改；勾「加『二手』」只加在二手平台
   - 按鈕直接開新分頁搜尋：蝦皮、旋轉拍賣、露天、Yahoo 拍賣、FB Marketplace（二手行情）、PChome、momo（新品價）、Google
   - 「🤖 AI 上網查行情」：Gemini + Google 搜尋，三種價格分開查——**官方原定價**（上市時的建議售價＋年份；舊款找當年定價，不拿新款代替）、**目前新品價**（現在通路的全新品價格，停產會標示）、**二手行情**（區間＋建議上架價），附摘要和來源連結；可一鍵「填入參考價」、套用建議價、存到查價筆記
   - **查到的參考價**欄位：官方原定價＋定價年份、目前新品價＋查詢日期、已停產；二手價也有查詢日期（第一次輸入時自動帶今天）。原定價是 2 年以上前的價格會提醒。刊登的「原價」可一鍵選用官方原定價或目前新品價；用官方原定價時，描述會寫「原價：$2,690（2019 年定價）」
   - 「查到的價格」輸入幾個價格（空格或逗號分隔）→ 自動算：去掉最貴的取中間價，再 +10% 留殺價空間（[儲藏室清空計畫](docs/declutter-plan.md)的定價規則），可「套用為售價」
5. **上架**：複製標題、複製描述全文（含規格、品相、瑕疵照片對照、交易方式、照片說明、hashtag），或「📦 下載上架包」——一個 zip，內含 `00_商品圖.jpg`、依上架順序命名的照片、`上架資料.txt`。

主畫面「③ 商品」右上的「匯出 CSV」：所有商品一個一列，可用 Excel／Google 試算表追蹤。底部「複製勾選」會複製「標題 售價」清單。

### 自動保存

- 匯入的照片（縮到最長邊 1600px）、照片角色與說明、分組、上架資料、勾選狀態都存在瀏覽器的 IndexedDB（`lib/photo-store.ts`）。
- 重新整理、關掉再開都能接著做；按「全部清除」才會刪除。資料只在這台裝置、這個瀏覽器——除非開啟下面的跨裝置同步。

### ☁️ 跨裝置同步（手機 ↔ 電腦）

頁面上方「☁️ 跨裝置同步」→「開啟同步」→ 輸入同步密語（伺服器環境變數 `SYNC_PASSPHRASE`）。每台裝置輸入一次，之後照片、照片角色與說明、分組、上架資料（含查價紀錄）都會自動同步。例如：手機拍照匯入 → 電腦打開就看得到，在電腦填上架資料 → 手機上架時直接複製。

- **什麼時候同步**：打開頁面、改動後約 6 秒、切回分頁（最多每分鐘一次）、每 5 分鐘，或按「立即同步」。
- **合併方式**：以「每張照片／每件商品」為單位，較晚修改的那筆為準；兩台裝置改的是不同商品就都保留。同一件商品在兩台裝置同時改，後同步的會蓋過先同步的。
- **刪除也會同步**：刪照片、拆散商品、「全部清除」都會同時刪掉其他裝置與雲端的資料（開啟同步時「全部清除」會先跳確認）。只想清這台裝置，先按「關閉」同步再清除。
- **不同步的**：勾選狀態、「填完順便查行情」等個人設定、進行中的 AI 狀態。
- **照片**：上傳最長邊 1600px 的 JPEG，一張只傳一次；另一台還沒上傳完的照片，會顯示「等其他裝置上傳完再下載」。
- 密語換了，各裝置會被要求重新輸入。

#### 設定（一次）

1. Vercel 專案 → **Storage** → **Create** → **Blob**，存取權選 **Private**，連到這個專案（會自動加上 `BLOB_READ_WRITE_TOKEN`）。
2. 專案 → **Settings → Environment Variables** 新增 `SYNC_PASSPHRASE`，值自己訂一組夠長、不好猜的字串（例如四、五個不相干的詞）。這是唯一的門鎖：知道密語的人就能讀寫你的同步資料。
3. 重新部署。

雲端存放位置：`photo-sync/state.json`（資料）與 `photo-sync/photos/<id>.jpg`（照片），都是私人存取，網址外流也打不開。

**免費方案用量**（Hobby：每月 1GB 儲存、2,000 次寫入、10,000 次讀取）：一張照片約 200–400KB，1GB 約可放 3,000 張；每次「有改動的同步」約 1 次寫入、每張新照片 1 次寫入，沒改動時只讀不寫。照片多、改動頻繁時，用完賣掉的商品記得刪除或「全部清除」。

本機測試沒有 Blob 金鑰時，可在 `.env.local` 設 `SYNC_DEV_DIR=/某個資料夾` 與 `SYNC_PASSPHRASE`，改存到本機資料夾（只在非 Vercel 環境有效）。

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
├── api/recognize/route.ts   # 階段 3：同一商品的多張照片 → 上架欄位 + 每張照片角色（呼叫 lib/recognize.ts）
├── api/price/route.ts       # AI 上網查二手行情（Gemini + Google 搜尋）
├── api/sync/state/route.ts  # 跨裝置同步：讀取／合併同步資料
├── api/sync/photo/route.ts  # 跨裝置同步：上傳／下載照片
├── api/line/webhook/route.ts # LINE Bot：一張照片 → 可販售物品清單（呼叫 lib/recognize.ts）
├── globals.css              # Tailwind v4 入口
├── (shell)/                 # 外層殼：側邊欄 + 各項目 iframe、首頁
└── (embed)/embed/photo/
    ├── page.tsx             # 主畫面與狀態：匯入 / 手動分組 / AI 分組佇列 / 辨識 / 複製
    ├── useSync.ts           # 跨裝置同步（上傳、比對改動、合併、下載）
    └── components/
        ├── PhotoTile.tsx    # 照片縮圖（勾選 / 移除 / 放大 / 編號＋角色）
        ├── ProductCard.tsx  # 商品卡（照片組 + 上架資料摘要）
        ├── ListingEditor.tsx # 上架資料：照片對照、欄位、查價、商品圖、匯出
        └── SyncPanel.tsx    # 同步開關、密語、狀態
lib/
├── api.ts                   # POST + 429/5xx 指數退避重試
├── compress.ts              # 客戶端 resize + JPEG 壓縮 + base64
├── files.ts                 # 檔案、資料夾、拖放（遞迴展開資料夾）匯入
├── listing.ts               # 上架欄位選項、AI 合併、描述全文、查價網址、定價計算、CSV
├── product-image.ts         # 商品圖（canvas 1080×1080）
├── photo-store.ts           # 照片整理進度自動保存（IndexedDB）
├── projects.ts              # 側邊欄與首頁共用的項目清單
├── recognize.ts             # Gemini prompt / schema / 呼叫（網頁與 LINE Bot 共用）
├── sync-doc.ts              # 同步資料格式、指紋、逐筆合併（前後端共用）
├── sync-server.ts           # 同步密語檢查、Vercel Blob 存取
├── types.ts                 # 共用型別
└── zip.ts                   # 上架包打包（不壓縮 ZIP，免套件）
```

## 設計取捨

- **分組與辨識拆成兩支 API**：分組只需要比對外觀，用 512px 小圖、一次送一批；辨識才需要看清吊牌文字，用 1024px。分組錯了可以先手動修正，再花 token 辨識。
- **AI 分組分批**：每批最多 24 張、base64 總量 ≤ 3MB（Vercel body 上限 4.5MB）。批次邊界可能切開同一商品，所以每批「最後一組」不先定案，帶到下一批開頭重新配對。
- **以使用者操作為準**：AI 回來時，若照片已被手動分組或刪除就略過；辨識回來時，若商品照片組成已改變就丟棄結果。
- **server 端正規化分組結果**：確保每張照片恰好出現一次（去重、補上遺漏的單張）。
- **客端壓縮再 base64**：手機原圖常 5–10 MB，直送會撞 Vercel body 限制與拖慢回應。
- **JSON Schema 強制回傳格式**：用 Gemini 的 `responseSchema`，免去解析失敗風險。

## 可能的下一步

- 自動分類時把新照片也拿去跟「既有商品」比對（目前只在新照片之間配對）
- 商品卡之間拖曳搬移照片
- 同步改成以「欄位」為單位合併（目前以整件商品為單位，較晚修改的為準）
- PWA 離線快取

## 疑難排解

- **`GEMINI_API_KEY is not configured`**：`.env.local` 沒填或 dev server 沒重啟。
- **圖片太大上傳失敗**：壓縮在 `lib/compress.ts`，可調整 `MAX_DIMENSION` / `JPEG_QUALITY`。
- **Vercel 上 504（AI 分類）**：一批照片太多時回應會變慢，調小 `app/photo/page.tsx` 的 `GROUP_MAX_PER_CALL`。
- **HEIC 照片顯示/讀取失敗**：Chrome 無法解碼 HEIC，請在手機設定改存 JPEG 或用 Safari。
- **分組不準**：調整 `app/api/group/route.ts` 的 `PROMPT`；上架欄位或照片角色不準則調整 `lib/recognize.ts` 的 `PRODUCT_PROMPT`。
- **同步顯示「伺服器還沒設定同步」**：Vercel 專案沒有連 Blob store（`BLOB_READ_WRITE_TOKEN`）或沒設 `SYNC_PASSPHRASE`，設好後要重新部署。
- **同步顯示「密語不正確」**：和 `SYNC_PASSPHRASE` 不一致；改了環境變數要重新部署才生效。
- **AI 查行情沒有價格**：Google 搜尋 grounding 需要 Gemini API 有開放搜尋工具（免費額度有每日上限）；查不到時仍可用平台按鈕手動查。
