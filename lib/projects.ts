// 側邊欄與首頁共用的項目清單。新增頁面時只要在這裡加一筆。

export type ProjectStatus = "ready" | "needs-setup" | "external";

export interface Project {
  /** 站內路徑（/todo）或外部網址（https://…） */
  href: string;
  emoji: string;
  title: string;
  description: string;
  status: ProjectStatus;
  /** status 不是 ready 時，在首頁卡片上顯示的說明 */
  note?: string;
}

export const PROJECTS: Project[] = [
  {
    href: "/todo",
    emoji: "📝",
    title: "我的 Todo",
    description: "收件匣隨手丟 → 整理進主清單，支援日期、提醒、子項目語法。",
    status: "ready",
  },
  {
    href: "/photo",
    emoji: "📷",
    title: "照片 AI 辨識",
    description: "匯入照片或資料夾，手動或 AI 把同一商品的多張照片分組，再辨識商品資訊、複製清單。",
    status: "ready",
  },
  {
    href: "/todo-classic",
    emoji: "✅",
    title: "我的待辦（舊版）",
    description: "照重要程度分組、可設重複事項與到期日，資料存在這台裝置。",
    status: "ready",
  },
  {
    href: "/exit-checklist",
    emoji: "🧳",
    title: "離職 Checklist",
    description: "跨裝置同步的離職準備清單，用通關密語保護。",
    status: "needs-setup",
    note: "需要在 Vercel 連接 KV 資料庫並設定 APP_PASSPHRASE 才能使用。",
  },
  {
    href: "https://tarot-app-alicenoted-coders-projects.vercel.app",
    emoji: "🔮",
    title: "塔羅",
    description: "塔羅與雷諾曼牌陣解讀（獨立專案）。",
    status: "external",
    note: "獨立的 Vercel 專案，需登入 Vercel 才能開啟。",
  },
];

export function isExternal(project: Project): boolean {
  return /^https?:\/\//.test(project.href);
}
