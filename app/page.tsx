import Link from "next/link";
import { PROJECTS, isExternal, type Project } from "@/lib/projects";

const STATUS_LABEL: Record<Project["status"], string | null> = {
  ready: null,
  "needs-setup": "需設定",
  external: "外部連結",
};

function ProjectCard({ project }: { project: Project }) {
  const external = isExternal(project);
  const label = STATUS_LABEL[project.status];
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-3xl" aria-hidden>
          {project.emoji}
        </span>
        {label && (
          <span
            className={`rounded px-2 py-0.5 text-xs ${
              project.status === "needs-setup"
                ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                : "bg-black/5 text-neutral-600 dark:bg-white/10 dark:text-neutral-300"
            }`}
          >
            {label}
          </span>
        )}
      </div>
      <h2 className="mt-3 font-semibold">
        {project.title}
        {external && <span className="ml-1 text-sm opacity-50">↗</span>}
      </h2>
      <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">{project.description}</p>
      {project.note && (
        <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-500">{project.note}</p>
      )}
    </>
  );
  const className =
    "block rounded-xl border border-black/10 p-5 transition hover:border-black/25 hover:shadow-sm dark:border-white/10 dark:hover:border-white/25";

  return external ? (
    <a href={project.href} target="_blank" rel="noopener noreferrer" className={className}>
      {body}
    </a>
  ) : (
    <Link href={project.href} className={className}>
      {body}
    </Link>
  );
}

export default function Home() {
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <header className="mb-8">
        <h1 className="text-2xl font-bold sm:text-3xl">我的項目</h1>
        <p className="mt-1 text-sm opacity-60">從左邊側邊欄或下方卡片進入各個項目。</p>
      </header>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PROJECTS.map((p) => (
          <ProjectCard key={p.href} project={p} />
        ))}
      </div>
    </main>
  );
}
