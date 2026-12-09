// 側邊欄與首頁共用的項目清單。新增頁面時只要在這裡加一筆。
//
// 每個項目在站內的網址是 /<slug>。外層殼（app/(shell)）會把 embedSrc 放進 iframe，
// 切換項目時只隱藏、不卸載，所以切走再切回來，頁面上的狀態都還在。

export type ProjectStatus = "ready" | "needs-setup";

export interface Project {
  slug: string;
  emoji: string;
  title: string;
  description: string;
  /** 放進 iframe 的實際頁面 */
  embedSrc: string;
  /** 「↗ 另開」要開的網址；預設是站內的 /<slug>（新分頁也有側邊欄） */
  openInNewTabHref?: string;
  status: ProjectStatus;
  /** status 不是 ready 時顯示的說明 */
  note?: string;
}

export const PROJECTS: Project[] = [
  {
    slug: "todo",
    emoji: "📝",
    title: "我的 Todo",
    description: "收件匣隨手丟 → 整理進主清單，支援日期、提醒、子項目語法",
    embedSrc: "/embed/todo",
    status: "ready",
  },
  {
    slug: "photo",
    emoji: "📷",
    title: "照片 AI 辨識",
    description: "匯入照片或資料夾，把同一商品的多張照片分組、辨識商品資訊；進度自動保存",
    embedSrc: "/embed/photo",
    status: "ready",
  },
  {
    slug: "todo-classic",
    emoji: "✅",
    title: "我的待辦（舊版）",
    description: "照重要程度分組、可設重複事項與到期日",
    embedSrc: "/apps/todo-classic/index.html",
    status: "ready",
  },
  {
    slug: "exit-checklist",
    emoji: "🧳",
    title: "離職 Checklist",
    description: "跨裝置同步的離職準備清單，用通關密語保護",
    embedSrc: "/apps/exit-checklist/index.html",
    status: "needs-setup",
    note: "需在 Vercel 連接 KV 資料庫並設定 APP_PASSPHRASE",
  },
  {
    slug: "tarot",
    emoji: "🔮",
    title: "塔羅",
    description: "塔羅與雷諾曼牌陣解讀",
    embedSrc: "https://alicenoted.github.io/tarot-app-advance/",
    openInNewTabHref: "https://alicenoted.github.io/tarot-app-advance/",
    status: "ready",
  },
];

export function findProject(slug: string): Project | undefined {
  return PROJECTS.find((p) => p.slug === slug);
}

export function projectHref(project: Project): string {
  return `/${project.slug}`;
}

export function newTabHref(project: Project): string {
  return project.openInNewTabHref ?? projectHref(project);
}
