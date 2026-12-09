# 離職 Checklist（跨裝置同步版）

一份私人的離職準備清單。可勾選、寫備註、看進度，**資料同步在雲端**——
電腦、手機只要輸入同一組通關密語，看到的就是同一份。

- **前端**：`public/apps/exit-checklist/index.html`（純靜態），在主網站的 `/exit-checklist` 頁面嵌入
- **後端**：`app/api/exit-checklist/state/route.ts`（Next.js API route）
- **資料庫**：Vercel KV（Upstash Redis），免費額度足夠
- **保護**：通關密語存成環境變數，沒密語的人 API 一律回 401，看不到內容

> 注意：採「最後寫入者勝」。同一份資料給你自己跨裝置用沒問題；若兩台裝置同時編輯，後存的會蓋掉先存的。

---

## 啟用步驟（在現有的 photo-ai-demo Vercel 專案上設定，約 5 分鐘）

這個 Checklist 已經跟主網站一起部署，不用另外開 Vercel 專案，只要補上資料庫與密語。

### 1. 建立資料庫（Vercel KV）
1. Vercel 的 `photo-ai-demo` 專案頁 → **Storage** 分頁 → **Create Database** → 選 **Upstash for Redis**（或 KV）。
2. 建立後點 **Connect** 連到這個專案。
3. 連接後會自動把 `KV_REST_API_URL`、`KV_REST_API_TOKEN`
   （或 `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`）寫進環境變數。

### 2. 設定通關密語
1. 專案 → **Settings → Environment Variables**。
2. 新增 `APP_PASSPHRASE`，值是你自己決定的密語（Production / Preview / Development 都勾）。
3. 回 **Deployments**，對最新一筆 **Redeploy**，讓環境變數生效。

### 3. 開始用
- 打開 `https://photo-ai-demo.vercel.app/exit-checklist`，輸入密語即可。
- 在手機開同一個網址、輸入同一組密語，就會看到同一份資料。

---

## 本機測試（選用）

在 repo 根目錄的 `.env.local` 填入 `APP_PASSPHRASE` 與 KV 連線資訊，然後：

```bash
npm run dev
```

打開 http://localhost:3000/exit-checklist 。

---

## 換密語

到 Settings → Environment Variables 改 `APP_PASSPHRASE` 的值，再 Redeploy；
各裝置下次會要求重新輸入。網頁右下角「鎖定 / 切換密語」可手動登出。

## 備份

資料雖在雲端，仍建議重大變動前用頁面下方「⬇ 匯出備份」存一份 JSON；
換環境或誤刪時可用「⬆ 匯入還原」救回。
