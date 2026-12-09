# LINE Bot：傳照片給 Bot，回傳可販售物品清單

在 LINE 傳一張照片給你的 Bot，它會列出照片裡所有可以二手販售的物品（名稱、品牌、分類、信心度）。

- 和網頁版 `/photo` 的差別：網頁版是「同一件商品的多張照片 → 一筆商品資訊」；
  LINE Bot 是「一張照片 → 裡面所有可賣的東西」，適合隨手拍一角就問。
- 兩者的 Gemini 呼叫都在 `lib/recognize.ts`，共用同一把 `GEMINI_API_KEY`。

- Webhook 網址：`https://photo-ai-demo.vercel.app/api/line/webhook`
- 程式：`app/api/line/webhook/route.ts`

---

## 設定步驟（約 10 分鐘）

### 1. 建立 LINE Bot（Messaging API channel）

1. 打開 [LINE Developers Console](https://developers.line.biz/console/)，用你的 LINE 帳號登入。
2. 建立一個 **Provider**（名稱隨意，例如自己的名字）。
3. 在 Provider 裡選 **Create a new channel** → **Messaging API**。
   - 依畫面指示填 Bot 名稱、圖示、類別等；會順便建立一個 LINE 官方帳號。

### 2. 拿到兩組金鑰

在剛建立的 channel 裡：

| 環境變數 | 在哪裡找 |
|---|---|
| `LINE_CHANNEL_SECRET` | **Basic settings** 分頁 → Channel secret |
| `LINE_CHANNEL_ACCESS_TOKEN` | **Messaging API** 分頁 → 最下面 Channel access token → **Issue** |

### 3. 把金鑰設定到 Vercel

1. Vercel 的 `photo-ai-demo` 專案 → **Settings → Environment Variables**。
2. 新增上面兩個變數（Production、Preview 都勾）。
3. **Deployments** → 最新一筆「⋯」→ **Redeploy**，讓設定生效。

### 4. 設定 Webhook

回到 LINE Developers Console 的 **Messaging API** 分頁：

1. **Webhook URL** 填 `https://photo-ai-demo.vercel.app/api/line/webhook` → **Update**。
2. 按 **Verify**，出現 Success 就代表連上了。
3. 打開 **Use webhook**。
4. 到 **LINE Official Account features** 的 **Auto-reply messages** 旁按 Edit，
   把「自動回應訊息」關掉，避免官方帳號的預設回覆和 Bot 一起出現。

### 5. 開始用

用手機掃 **Messaging API** 分頁上的 QR code 加 Bot 為好友，傳一張家裡物品的照片。
Bot 會先回「正在分析圖片，請稍候...」，幾秒後回傳物品清單。

---

## 疑難排解

- **Verify 失敗**：確認兩個環境變數都已設定且有 Redeploy；網址最後是 `/api/line/webhook`。
- **加好友沒有歡迎訊息、傳照片沒反應**：確認 **Use webhook** 有打開。
- **回「分析失敗」**：多半是 Gemini 免費額度暫時用完，等一下再試；網頁版 `/photo` 用的是同一把 `GEMINI_API_KEY`。
