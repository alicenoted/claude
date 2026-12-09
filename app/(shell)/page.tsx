import Link from "next/link";
import { PROJECTS, isExternal, newTabHref, projectHref } from "@/lib/projects";

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <header className="mb-6">
        <h1 className="text-2xl font-bold sm:text-3xl">我的項目</h1>
        <p className="mt-1 text-sm opacity-60">
          點名稱在這個視窗切換（切走再回來，畫面會保留原狀）；點 ↗ 另開新分頁。塔羅是外部網站，會直接開新分頁。
        </p>
      </header>
      <ul className="divide-y divide-black/10 border-y border-black/10 dark:divide-white/10 dark:border-white/10">
        {PROJECTS.map((p) => (
          <li key={p.slug} className="flex items-center gap-3">
            <Link
              href={projectHref(p)}
              {...(isExternal(p) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-3 hover:bg-black/[.03] dark:hover:bg-white/[.04]"
            >
              <span className="w-7 shrink-0 text-center text-xl" aria-hidden>
                {p.emoji}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="font-medium">{p.title}</span>
                  {p.status === "needs-setup" && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                      需設定
                    </span>
                  )}
                </span>
                <span className="block text-sm text-neutral-600 sm:truncate dark:text-neutral-400">
                  {p.description}
                  {p.note && <span className="text-neutral-500">　·　{p.note}</span>}
                </span>
              </span>
            </Link>
            <a
              href={newTabHref(p)}
              target="_blank"
              rel="noopener noreferrer"
              title="在新分頁開啟"
              aria-label={`在新分頁開啟 ${p.title}`}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-neutral-500 hover:bg-black/5 hover:text-neutral-900 dark:hover:bg-white/10 dark:hover:text-neutral-100"
            >
              ↗
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
