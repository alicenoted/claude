"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { PROJECTS, isExternal, type Project } from "@/lib/projects";

function NavItem({
  href,
  emoji,
  title,
  active,
  external,
  badge,
}: {
  href: string;
  emoji: string;
  title: string;
  active: boolean;
  external?: boolean;
  badge?: string;
}) {
  const className = `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
    active
      ? "bg-black/[.07] font-medium dark:bg-white/10"
      : "text-neutral-700 hover:bg-black/5 dark:text-neutral-300 dark:hover:bg-white/5"
  }`;
  const content = (
    <>
      <span className="w-5 text-center" aria-hidden>
        {emoji}
      </span>
      <span className="flex-1 truncate">{title}</span>
      {external && (
        <span className="text-xs opacity-50" aria-label="外部連結">
          ↗
        </span>
      )}
      {badge && (
        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          {badge}
        </span>
      )}
    </>
  );

  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {content}
      </a>
    );
  }
  return (
    <Link href={href} className={className} aria-current={active ? "page" : undefined}>
      {content}
    </Link>
  );
}

function badgeFor(project: Project): string | undefined {
  return project.status === "needs-setup" ? "需設定" : undefined;
}

export default function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // 換頁後自動收起手機版選單
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");

  const nav = (
    <nav className="flex flex-col gap-0.5 p-3">
      <NavItem href="/" emoji="🏠" title="首頁" active={isActive("/")} />
      <div className="mt-4 mb-1 px-3 text-xs font-medium uppercase tracking-wide opacity-50">
        項目
      </div>
      {PROJECTS.map((p) => (
        <NavItem
          key={p.href}
          href={p.href}
          emoji={p.emoji}
          title={p.title}
          active={!isExternal(p) && isActive(p.href)}
          external={isExternal(p)}
          badge={badgeFor(p)}
        />
      ))}
    </nav>
  );

  return (
    <>
      {/* 手機版：頂部列 + 抽屜 */}
      <div className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-black/10 bg-[var(--background)] px-4 md:hidden dark:border-white/10">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="-ml-2 rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="開啟選單"
          aria-expanded={open}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
            <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        <Link href="/" className="font-semibold">
          我的項目
        </Link>
      </div>

      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            onClick={() => setOpen(false)}
            aria-label="關閉選單"
          />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] overflow-y-auto bg-[var(--background)] shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-black/10 px-4 dark:border-white/10">
              <span className="font-semibold">我的項目</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="-mr-2 rounded-lg p-2 hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="關閉選單"
              >
                ✕
              </button>
            </div>
            {nav}
          </aside>
        </div>
      )}

      {/* 桌機版：固定側邊欄 */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 overflow-y-auto border-r border-black/10 bg-neutral-50 md:block dark:border-white/10 dark:bg-neutral-950">
        <Link href="/" className="flex h-14 items-center px-6 font-semibold">
          我的項目
        </Link>
        {nav}
      </aside>
    </>
  );
}
