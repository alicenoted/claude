// 側邊欄與首頁共用的項目清單。新增頁面時只要在這裡加一筆。
//
// 站內項目的網址是 /<slug>。外層殼（app/(shell)）會把 embedSrc 放進 iframe，
// 切換項目時只隱藏、不卸載，所以切走再切回來，頁面上的狀態都還在。
// 外部項目（externalHref）不嵌入，點了直接開新分頁。

export type ProjectStatus = "ready" | "needs-setup";

export interface Project {
  slug: string;
  emoji: string;
  title: string;
  description: string;
  /** 站內項目：放進 iframe 的實際頁面 */
  embedSrc?: string;
  /** 外部項目：點了直接在新分頁開這個網址 */
  externalHref?: string;
  status: ProjectStatus;
  /** status 不是 ready 時顯示的說明 */
  note?: string;
}

export const PROJECTS: Project[] = [
  {
    slug: "photo",
    emoji: "📷",
    title: "照片 AI 辨識",
    description: "匯入照片分組成商品，AI 填上架資料、照片對照品相、查行情、做商品圖；進度自動保存",
    embedSrc: "/embed/photo",
    status: "ready",
  },
  {
    slug: "todo",
    emoji: "📝",
    title: "我的 Todo",
    description: "收件匣隨手丟 → 整理進主清單，支援日期、提醒、子項目語法",
    embedSrc: "/embed/todo",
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
    slug: "priority",
    emoji: "📌",
    title: "專案優先順序",
    description: "「長期耗能」與「短期可快速執行」兩欄排序，拖曳調整、跨裝置同步",
    embedSrc: "/apps/priority/index.html",
    status: "needs-setup",
    note: "跨裝置同步需在 Vercel 連接 KV 並設定 APP_PASSPHRASE（與離職 Checklist 共用）；未設定時只存在本機",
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
    externalHref: "https://alicenoted.github.io/tarot-app-advance/",
    status: "ready",
  },
];

export function findProject(slug: string): Project | undefined {
  return PROJECTS.find((p) => p.slug === slug);
}

/** 嵌在站內、可在側邊欄切換的項目 */
export const EMBEDDED_PROJECTS = PROJECTS.filter(
  (p): p is Project & { embedSrc: string } => !!p.embedSrc
);

export function isExternal(project: Project): boolean {
  return !!project.externalHref;
}

export function projectHref(project: Project): string {
  return project.externalHref ?? `/${project.slug}`;
}

/** 「↗ 另開」：站內項目開 /<slug>（新分頁也有側邊欄），外部項目開原網址 */
export function newTabHref(project: Project): string {
  return projectHref(project);
}

/** 嵌入的項目頁回報「背景執行中」給外層殼（側邊欄顯示轉圈）用的訊息格式 */
export interface ProjectBusyMessage {
  type: "project-busy";
  busy: boolean;
}

/** 在項目頁呼叫：回報目前是否有背景工作（例如 AI 辨識中） */
export function reportBusy(busy: boolean): void {
  if (typeof window === "undefined" || window.parent === window) return;
  window.parent.postMessage({ type: "project-busy", busy } satisfies ProjectBusyMessage, window.location.origin);
}
