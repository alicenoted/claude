"use client";

// 外層殼：側邊欄 + 各項目的 iframe。
//
// 打開過的項目會一直留在 DOM 裡（切走時只是隱藏），所以從照片辨識切到 Todo 再切回來，
// 照片與辨識結果都還在、不會重新載入。每個項目旁的 ↗ 可另開新分頁。

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { PROJECTS, newTabHref, projectHref, type Project } from "@/lib/projects";

const COLLAPSED_KEY = "shell:sidebar-collapsed";

function slugFromPath(pathname: string): string | null {
  const slug = pathname.replace(/^\/+|\/+$/g, "").split("/")[0];
  return PROJECTS.some((p) => p.slug === slug) ? slug : null;
}

function OpenInNewTab({ project, className = "" }: { project: Project; className?: string }) {
  return (
    <a
      href={newTabHref(project)}
      target="_blank"
      rel="noopener noreferrer"
      title="在新分頁開啟"
      aria-label={`在新分頁開啟 ${project.title}`}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs text-neutral-500 hover:bg-black/10 hover:text-neutral-900 dark:hover:bg-white/10 dark:hover:text-neutral-100 ${className}`}
    >
      ↗
    </a>
  );
}

function NavRow({
  href,
  emoji,
  title,
  active,
  collapsed,
  badge,
  project,
}: {
  href: string;
  emoji: string;
  title: string;
  active: boolean;
  collapsed: boolean;
  badge?: string;
  project?: Project;
}) {
  return (
    <div
      className={`group flex items-center rounded-lg transition-colors ${
        active
          ? "bg-black/[.07] font-medium dark:bg-white/10"
          : "text-neutral-700 hover:bg-black/5 dark:text-neutral-300 dark:hover:bg-white/5"
      }`}
    >
      <Link
        href={href}
        title={collapsed ? title : undefined}
        aria-label={collapsed ? title : undefined}
        aria-current={active ? "page" : undefined}
        className={`relative flex min-w-0 flex-1 items-center gap-2.5 py-2 text-sm ${
          collapsed ? "justify-center px-0" : "px-3"
        }`}
      >
        <span className="w-5 shrink-0 text-center" aria-hidden>
          {emoji}
        </span>
        {!collapsed && <span className="flex-1 truncate">{title}</span>}
        {badge && (
          <span
            title={badge}
            aria-label={badge}
            className={`h-2 w-2 shrink-0 rounded-full bg-amber-400 ${collapsed ? "absolute right-2 top-1.5" : ""}`}
          />
        )}
      </Link>
      {!collapsed && project && (
        <OpenInNewTab
          project={project}
          className="mr-1 opacity-60 group-hover:opacity-100 focus:opacity-100"
        />
      )}
    </div>
  );
}

function Nav({ activeSlug, isHome, collapsed }: { activeSlug: string | null; isHome: boolean; collapsed: boolean }) {
  return (
    <nav className={`flex flex-col gap-0.5 ${collapsed ? "p-2" : "p-3"}`}>
      <NavRow href="/" emoji="🏠" title="首頁" active={isHome} collapsed={collapsed} />
      {collapsed ? (
        <div className="my-2 border-t border-black/10 dark:border-white/10" />
      ) : (
        <div className="mt-4 mb-1 px-3 text-xs font-medium tracking-wide opacity-50">項目</div>
      )}
      {PROJECTS.map((p) => (
        <NavRow
          key={p.slug}
          href={projectHref(p)}
          emoji={p.emoji}
          title={p.title}
          active={activeSlug === p.slug}
          collapsed={collapsed}
          badge={p.status === "needs-setup" ? "需設定" : undefined}
          project={p}
        />
      ))}
    </nav>
  );
}

export default function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const activeSlug = slugFromPath(pathname);
  const isHome = pathname === "/";

  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 打開過的項目；一旦打開就保留到關閉視窗為止
  const [visited, setVisited] = useState<Set<string>>(() => new Set(activeSlug ? [activeSlug] : []));

  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1");
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
    if (activeSlug) {
      setVisited((prev) => (prev.has(activeSlug) ? prev : new Set(prev).add(activeSlug)));
    }
  }, [activeSlug]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      localStorage.setItem(COLLAPSED_KEY, prev ? "0" : "1");
      return !prev;
    });
  };

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      {/* 手機版：頂部列 + 抽屜 */}
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-black/10 px-4 md:hidden dark:border-white/10">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="-ml-2 rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="開啟選單"
          aria-expanded={drawerOpen}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
            <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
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
            <Nav activeSlug={activeSlug} isHome={isHome} collapsed={false} />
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
        <Nav activeSlug={activeSlug} isHome={isHome} collapsed={collapsed} />
      </aside>

      {/* 內容區 */}
      <div className="relative min-h-0 min-w-0 flex-1">
        <div className={isHome ? "absolute inset-0 overflow-y-auto" : "hidden"}>{children}</div>
        {PROJECTS.map((p) =>
          visited.has(p.slug) ? (
            <iframe
              key={p.slug}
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
