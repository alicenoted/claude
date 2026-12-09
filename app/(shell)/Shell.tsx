"use client";

// 外層殼：側邊欄 + 各項目的 iframe。
//
// - 打開過的站內項目會一直留在 DOM 裡（切走時只是隱藏），切回來畫面與輸入都還在。
// - 側邊欄標示：● 背景保留中、轉圈 = 背景執行中（項目頁用 postMessage 回報）；
//   滑鼠移上去可按 ✕ 關閉該頁，釋放並清掉標記。
// - 外部項目（例如塔羅）不嵌入，點了直接開新分頁。

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  EMBEDDED_PROJECTS,
  PROJECTS,
  isExternal,
  newTabHref,
  projectHref,
  type Project,
  type ProjectBusyMessage,
} from "@/lib/projects";

const COLLAPSED_KEY = "shell:sidebar-collapsed";

type OpenState = "open" | "busy";

function slugFromPath(pathname: string): string | null {
  const slug = pathname.replace(/^\/+|\/+$/g, "").split("/")[0];
  return EMBEDDED_PROJECTS.some((p) => p.slug === slug) ? slug : null;
}

const iconBtn =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs text-neutral-500 hover:bg-black/10 hover:text-neutral-900 dark:hover:bg-white/10 dark:hover:text-neutral-100";

function StatusMark({ state, className = "" }: { state: OpenState; className?: string }) {
  if (state === "busy") {
    return (
      <span
        title="背景執行中"
        aria-label="背景執行中"
        className={`h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-blue-500 border-t-transparent ${className}`}
      />
    );
  }
  return (
    <span
      title="已開啟，背景保留中"
      aria-label="已開啟，背景保留中"
      className={`h-2 w-2 shrink-0 rounded-full bg-emerald-500 ${className}`}
    />
  );
}

function NavRow({
  project,
  active,
  collapsed,
  touch,
  openState,
  onClose,
}: {
  project: Project;
  active: boolean;
  collapsed: boolean;
  /** 手機抽屜：沒有 hover，✕ 一直顯示 */
  touch: boolean;
  openState?: OpenState;
  onClose?: () => void;
}) {
  const external = isExternal(project);
  const rowClass = `group flex items-center rounded-lg transition-colors ${
    active
      ? "bg-black/[.07] font-medium dark:bg-white/10"
      : "text-neutral-700 hover:bg-black/5 dark:text-neutral-300 dark:hover:bg-white/5"
  }`;
  const linkClass = `relative flex min-w-0 flex-1 items-center gap-2.5 py-2 text-sm ${
    collapsed ? "justify-center px-0" : "px-3"
  }`;
  const label = (
    <>
      <span className="w-5 shrink-0 text-center" aria-hidden>
        {project.emoji}
      </span>
      {!collapsed && <span className="flex-1 truncate">{project.title}</span>}
      {collapsed && openState && <StatusMark state={openState} className="absolute right-1.5 top-1.5" />}
    </>
  );
  const linkTitle = collapsed
    ? `${project.title}${external ? "（新分頁）" : openState === "busy" ? "（背景執行中）" : openState ? "（已開啟）" : ""}`
    : undefined;

  return (
    <div className={rowClass}>
      {external ? (
        <a
          href={projectHref(project)}
          target="_blank"
          rel="noopener noreferrer"
          title={linkTitle ?? "在新分頁開啟"}
          className={linkClass}
        >
          {label}
          {!collapsed && <span className="text-xs text-neutral-500">↗</span>}
        </a>
      ) : (
        <Link
          href={projectHref(project)}
          title={linkTitle}
          aria-label={collapsed ? project.title : undefined}
          aria-current={active ? "page" : undefined}
          className={linkClass}
        >
          {label}
        </Link>
      )}

      {!collapsed && !external && (
        <div className="mr-1 flex items-center">
          {openState && (
            <span className="relative flex h-7 w-7 items-center justify-center">
              <StatusMark
                state={openState}
                className={touch ? "hidden" : "group-hover:hidden group-focus-within:hidden"}
              />
              <button
                type="button"
                onClick={onClose}
                title="關閉這一頁"
                aria-label={`關閉 ${project.title}`}
                className={`${iconBtn} absolute inset-0 ${touch ? "" : "hidden group-hover:flex group-focus-within:flex"}`}
              >
                ✕
              </button>
            </span>
          )}
          <a
            href={newTabHref(project)}
            target="_blank"
            rel="noopener noreferrer"
            title="在新分頁開啟"
            aria-label={`在新分頁開啟 ${project.title}`}
            className={`${iconBtn} opacity-60 group-hover:opacity-100 focus:opacity-100`}
          >
            ↗
          </a>
        </div>
      )}
    </div>
  );
}

function Nav({
  activeSlug,
  isHome,
  collapsed,
  touch,
  openStates,
  onClose,
}: {
  activeSlug: string | null;
  isHome: boolean;
  collapsed: boolean;
  touch: boolean;
  openStates: Record<string, OpenState>;
  onClose: (slug: string) => void;
}) {
  return (
    <nav className={`flex flex-col gap-0.5 ${collapsed ? "p-2" : "p-3"}`}>
      <div
        className={`flex items-center rounded-lg transition-colors ${
          isHome
            ? "bg-black/[.07] font-medium dark:bg-white/10"
            : "text-neutral-700 hover:bg-black/5 dark:text-neutral-300 dark:hover:bg-white/5"
        }`}
      >
        <Link
          href="/"
          title={collapsed ? "首頁" : undefined}
          aria-label={collapsed ? "首頁" : undefined}
          aria-current={isHome ? "page" : undefined}
          className={`flex flex-1 items-center gap-2.5 py-2 text-sm ${collapsed ? "justify-center" : "px-3"}`}
        >
          <span className="w-5 text-center" aria-hidden>
            🏠
          </span>
          {!collapsed && <span>首頁</span>}
        </Link>
      </div>
      {collapsed ? (
        <div className="my-2 border-t border-black/10 dark:border-white/10" />
      ) : (
        <div className="mt-4 mb-1 px-3 text-xs font-medium tracking-wide opacity-50">項目</div>
      )}
      {PROJECTS.map((p) => (
        <NavRow
          key={p.slug}
          project={p}
          active={activeSlug === p.slug}
          collapsed={collapsed}
          touch={touch}
          openState={openStates[p.slug]}
          onClose={() => onClose(p.slug)}
        />
      ))}
    </nav>
  );
}

export default function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const activeSlug = slugFromPath(pathname);
  const isHome = pathname === "/";

  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 打開過、還保留在背景的項目
  const [visited, setVisited] = useState<Set<string>>(() => new Set(activeSlug ? [activeSlug] : []));
  // 回報「背景執行中」的項目
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const frameRefs = useRef(new Map<string, HTMLIFrameElement>());

  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1");
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
    if (activeSlug) {
      setVisited((prev) => (prev.has(activeSlug) ? prev : new Set(prev).add(activeSlug)));
    }
  }, [activeSlug]);

  // 接收項目頁的「背景執行中」回報
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const data = e.data as Partial<ProjectBusyMessage> | null;
      if (data?.type !== "project-busy") return;
      for (const [slug, frame] of frameRefs.current) {
        if (frame.contentWindow !== e.source) continue;
        setBusy((prev) => {
          if (prev.has(slug) === !!data.busy) return prev;
          const next = new Set(prev);
          if (data.busy) next.add(slug);
          else next.delete(slug);
          return next;
        });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      localStorage.setItem(COLLAPSED_KEY, prev ? "0" : "1");
      return !prev;
    });
  };

  const closeProject = useCallback(
    (slug: string) => {
      const title = PROJECTS.find((p) => p.slug === slug)?.title ?? slug;
      if (busy.has(slug) && !window.confirm(`「${title}」還在背景執行，關閉會中斷。確定要關閉嗎？`)) return;
      setVisited((prev) => {
        const next = new Set(prev);
        next.delete(slug);
        return next;
      });
      setBusy((prev) => {
        if (!prev.has(slug)) return prev;
        const next = new Set(prev);
        next.delete(slug);
        return next;
      });
      if (slug === activeSlug) router.push("/");
    },
    [activeSlug, busy, router],
  );

  // 目前畫面上的項目不顯示標記（就在眼前），其他保留中的才標
  const openStates: Record<string, OpenState> = {};
  for (const slug of visited) {
    if (slug === activeSlug) continue;
    openStates[slug] = busy.has(slug) ? "busy" : "open";
  }
  const backgroundCount = Object.keys(openStates).length;

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      {/* 手機版：頂部列 + 抽屜 */}
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-black/10 px-4 md:hidden dark:border-white/10">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="relative -ml-2 rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10"
          aria-label={backgroundCount > 0 ? `開啟選單（${backgroundCount} 個頁面在背景）` : "開啟選單"}
          aria-expanded={drawerOpen}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
            <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          {backgroundCount > 0 && (
            <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
          )}
        </button>
        <span className="truncate font-semibold">
          {activeSlug ? PROJECTS.find((p) => p.slug === activeSlug)?.title : "我的項目"}
        </span>
      </div>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            onClick={() => setDrawerOpen(false)}
            aria-label="關閉選單"
          />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] overflow-y-auto bg-[var(--background)] shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-black/10 px-4 dark:border-white/10">
              <span className="font-semibold">我的項目</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="-mr-2 rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="關閉選單"
              >
                ✕
              </button>
            </div>
            <Nav
              activeSlug={activeSlug}
              isHome={isHome}
              collapsed={false}
              touch
              openStates={openStates}
              onClose={closeProject}
            />
          </aside>
        </div>
      )}

      {/* 桌機版：可收合的側邊欄 */}
      <aside
        className={`hidden shrink-0 flex-col overflow-y-auto border-r border-black/10 bg-neutral-50 transition-[width] duration-150 md:flex dark:border-white/10 dark:bg-neutral-950 ${
          collapsed ? "w-14" : "w-60"
        }`}
      >
        <div className={`flex h-14 shrink-0 items-center ${collapsed ? "justify-center" : "justify-between pl-6 pr-2"}`}>
          {!collapsed && (
            <Link href="/" className="truncate font-semibold">
              我的項目
            </Link>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? "展開側邊欄" : "收合側邊欄"}
            aria-label={collapsed ? "展開側邊欄" : "收合側邊欄"}
            aria-expanded={!collapsed}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-500 hover:bg-black/5 hover:text-neutral-900 dark:hover:bg-white/10 dark:hover:text-neutral-100"
          >
            {collapsed ? "»" : "«"}
          </button>
        </div>
        <Nav
          activeSlug={activeSlug}
          isHome={isHome}
          collapsed={collapsed}
          touch={false}
          openStates={openStates}
          onClose={closeProject}
        />
        {!collapsed && backgroundCount > 0 && (
          <p className="mt-auto px-6 pb-4 text-xs leading-relaxed text-neutral-500">
            <StatusMark state="open" className="mr-1.5 inline-block align-middle" />
            背景保留中，滑鼠移上去可按 ✕ 關閉
          </p>
        )}
      </aside>

      {/* 內容區 */}
      <div className="relative min-h-0 min-w-0 flex-1">
        <div className={isHome ? "absolute inset-0 overflow-y-auto" : "hidden"}>{children}</div>
        {EMBEDDED_PROJECTS.map((p) =>
          visited.has(p.slug) ? (
            <iframe
              key={p.slug}
              ref={(el) => {
                if (el) frameRefs.current.set(p.slug, el);
                else frameRefs.current.delete(p.slug);
              }}
              src={p.embedSrc}
              title={p.title}
              className={`absolute inset-0 h-full w-full border-0 ${activeSlug === p.slug ? "" : "invisible"}`}
              aria-hidden={activeSlug !== p.slug}
            />
          ) : null,
        )}
      </div>
    </div>
  );
}
