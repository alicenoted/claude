# 溫潤手帳 design system

這個 repo 的頁面共用一套設計系統「溫潤手帳」：米白紙感底色、全部黑體、低彩度大地色、8px 小圓角卡片；排名等數字用 DM Sans。
完整的規則、元件預覽和每個顏色的用途，在 Claude 上的「溫潤手帳 Design System」。這裡放的是程式要用的檔案。

## 檔案

| 檔案 | 內容 |
|---|---|
| `public/design-system/warm-journal/tokens.css` | 顏色（淺色＋深色）、間距、圓角、陰影、字體變數，以及字級 class（`wr-display`、`wr-title`、`wr-heading`、`wr-card-title`、`wr-body-lg`、`wr-body`、`wr-button`、`wr-label`、`wr-caption`、`wr-number`） |
| `public/design-system/warm-journal/components.css` | 元件 class，前綴 `wr-`：按鈕 `wr-btn`、圓形新增按鈕 `wr-fab`、搜尋欄 `wr-search`、標籤 `wr-tag`、待辦卡片 `wr-todo` |

## 在頁面裡使用

```html
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;700&family=DM+Sans:wght@600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/design-system/warm-journal/tokens.css">
<!-- 需要現成元件時再加 -->
<link rel="stylesheet" href="/design-system/warm-journal/components.css">
```

- 顏色一律用變數，例如 `var(--paper)`、`var(--ink)`、`var(--forest)`，不要寫死色碼，深色模式才會自動切換。
- 深色模式預設跟著系統；要強制某一種，在 `<html>` 加 `data-theme="light"` 或 `data-theme="dark"`。
- 改顏色或數值時，先改 Claude 上的 design system，再同步到 `tokens.css`，兩邊保持一致。

## 已套用的頁面

- `/priority`（`public/apps/priority/index.html`）
