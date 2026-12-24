# 開發筆記 Dev Notes（Chrome 擴充功能）

用 Claude 做 webapp 時的兩個小幫手：

1. **頁面標註**：在網頁上框選／圈選／點選元素，寫下「這裡要怎麼改」，一鍵複製成給 Claude 的修改清單；還能把整頁連同 note 存成**可互動的快照**，之後打開、隱藏不需要的 note、在 note 底下回覆討論。
2. **開發心得**：隨時記下感想、踩坑解法、Claude 使用技巧、未來想法（自動帶入日期時間），之後整理成分享文章或履歷素材。

所有資料會自動同步到你的 GitHub repo（例如 [`alicenoted/dev-journal`](https://github.com/alicenoted/dev-journal)），沒網路時先存在瀏覽器、之後自動補傳。

---

## 安裝（載入未封裝項目）

1. 下載這個 repo（或 `git pull`），找到 `chrome-extension/` 資料夾。
2. Chrome 網址列輸入 `chrome://extensions`，打開右上角 **開發人員模式**。
3. 按 **載入未封裝項目**，選 `chrome-extension/` 資料夾。
4. 建議把擴充功能**釘選**到工具列（拼圖圖示 → 📌）。

> 之後程式更新：`git pull` 後回到 `chrome://extensions`，在「開發筆記」卡片按 ↻ 重新載入。

## 第一次設定：連上 GitHub

1. 點擴充功能圖示 → ⚙（或管理頁 →「設定」）。
2. 建立 **fine-grained token**（設定頁有一步步說明）：
   - GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token
   - Repository access：**Only select repositories** → 只勾 `dev-journal`
   - Permissions → Repository permissions → **Contents：Read and write**
3. 在設定頁填入：帳號 `alicenoted`、Repo `dev-journal`、分支 `main`、貼上 token → **測試連線** → **儲存**。
4. （選用）**網址 → 專案名稱**：例如 `photo-ai-demo.vercel.app` → `照片AI`、`alicenoted.github.io/tarot-app-advance` → `塔羅`，讓同一個專案在不同網址都歸到同一個名字。
5. （選用）**顯示方式**：點圖示要打開「小視窗」或「側邊欄」。側邊欄固定在頁面右側，切換分頁會自動更新，可以邊看網頁邊記；需要允許「存取所有網站」權限。也可以在小視窗右上角按 ◨ 臨時改用側邊欄。
6. （選用）**快照的外部資源** → 允許。這樣快照時連其他網域的 CSS、圖片也會存進去，離線打開比較不會跑版。

> ⚠️ 建議把 `dev-journal` 設成 **Private**：快照會包含網頁畫面與內容。

---

## 使用方式

### 1. 頁面標註

在你的 webapp 頁面按 **`Alt+Shift+A`**（或圖示 →「標註此頁」、或右鍵 →「標註這個頁面」），下方會出現工具列：

| 工具 | 快捷鍵 | 說明 |
|---|---|---|
| 👆 操作頁面 | `V` | 暫停標註，可以正常點擊、捲動網頁 |
| ▭ 框選 | `R` | 拖曳畫方框（點一下會放一個小圈） |
| ◯ 圈選 | `O` | 拖曳畫橢圓 |
| ⌖ 選元素 | `E` | 滑鼠移到按鈕／區塊上會高亮，點一下就選定 |
| 👁 | `H` | 暫時隱藏所有標記 |
| | `Esc` | 回到操作模式；再按一次關閉工具 |

- 選好範圍後寫 note：**第一行會當標題**，可選分類（版面／文案／Bug…）和優先度（高／中／低），`Ctrl/⌘+Enter` 儲存。
- 點標記上的**編號**可以編輯、標記完成、刪除，或加一段回覆／想法。
- **複製清單**：產生 Markdown，直接貼給 Claude（Claude Code）就能照著改。清單包含每項的元素文字、CSS selector、位置，方便 Claude 在原始碼裡找到對應元件。
- 標註會跟著網頁捲動（包含內部捲動區塊），換頁再回來也還在。

### 2. 快照（整頁 + 所有 note）

工具列按 **📸 快照**（或圖示 →「建立快照」）。會存兩種：

- **網頁**：頁面結構＋樣式＋圖片，文字可選取（canvas、iframe、地圖等少數內容可能跑掉）
- **截圖**：整頁長截圖，完全等於當下畫面

快照完成後：

- **擴充功能檢視頁**（工具列「⋯ → 開啟快照檢視頁」或管理頁）：左邊是快照、右邊是 note 清單。可以**勾掉不需要的 note 避免擋住畫面**、點 note 跳到位置、標記完成、**回覆留言**；改動會自動同步到 GitHub。
- **獨立 HTML 檔**：檢視頁按「下載 HTML 檔」，或直接用 repo 裡的 `snapshot.html`。雙擊就能用瀏覽器打開，功能一樣；回覆先存在那台電腦，按「同步 GitHub」（貼一次 token）寫回 repo。

> 同一頁的 note 會累積在「這次檢查」裡；改完一輪可以按「⋯ → 結束這次檢查」，下次在這頁標註就會開新的一輪。

### 3. 開發心得

- **快速記**：`Alt+Shift+J`（或點圖示），打字後 **Enter 儲存**（`Shift+Enter` 換行）。日期時間、目前網頁、專案會自動帶入；小視窗關掉也不會遺失正在寫的內容。
- **右鍵**：在任何網頁選取文字（例如 Claude 給的好解法）→ 右鍵 →「把選取的文字記到開發心得」。
- **管理頁 → 開發心得**：完整編輯（標題、時間、類型、標籤、⭐ 履歷亮點），以及選填的「履歷素材」欄位（遇到的問題／怎麼做／結果／學到的事）。
- **匯出**（針對目前篩選結果）：
  - 複製給 Claude：整理成**履歷**（中英文、STAR 格式、不編造數字）
  - 複製給 Claude：寫成**分享文章**
  - 下載 Markdown

更好的方式：直接用 Claude Code 打開 `dev-journal` repo，請它讀所有心得幫你整理（repo 裡的 `CLAUDE.md` 有寫好的說明）。

---

## repo 裡的資料長這樣

```
dev-journal/
├── journal/2026/12/2026-12-13-1532-標題.md      ← 每則心得一個檔（前面有 date/project/type/tags/star）
└── reviews/<專案>/2026-12-13-1532-<頁面>/
    ├── notes.md                    ← 修改清單與留言（給人和 Claude 讀）
    ├── review.json                 ← 完整資料（同步用）
    ├── screenshot.jpg              ← 整頁長截圖
    ├── screenshot-annotated.jpg    ← 標上編號框的截圖（Claude Code 可以直接看圖）
    └── snapshot.html               ← 可互動的獨立快照檔
```

## 已知限制

- Chrome 內建頁面（`chrome://`、擴充功能商店）無法標註。
- 頁面主體若是「內部捲動區塊」（整個 body 不捲動），長截圖只會截到目前畫面。
- 「網頁」快照不會保留 JavaScript 互動；canvas 會轉成圖片，iframe 以灰色方塊代替。
- 標記用 CSS selector 定位；如果頁面結構大改，舊標記可能會對不準（快照裡的位置不受影響）。
- 資料存在這台電腦的瀏覽器＋GitHub；換電腦時，心得與 note 都在 GitHub，但擴充功能本機的清單要用「設定 → 備份」匯出／匯入。

## 檔案結構

| 檔案 | 用途 |
|---|---|
| `manifest.json` | 擴充功能設定（權限、快捷鍵） |
| `background.js` | 快捷鍵、右鍵選單、截圖、同步排程 |
| `content/annotator.js` | 網頁上的標註工具列 |
| `content/snapshot.js` | 快照：網頁結構與整頁長截圖 |
| `viewer/` | 快照檢視器（擴充功能內與獨立 HTML 檔共用） |
| `popup/` | 點圖示的小視窗（快速記心得）；側邊欄也用同一份（`popup.html?view=side`） |
| `dashboard/` | 管理頁（心得、頁面檢查、設定） |
| `lib/shared.js` | 資料存取、Markdown 格式、合併邏輯 |
| `lib/github.js` | GitHub API（多檔一次 commit） |
| `lib/sync.js` | 背景同步（失敗自動重試） |
| `lib/standalone.js` | 產生獨立快照檔 |
