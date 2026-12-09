import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PROJECTS, findProject } from "@/lib/projects";

// 項目頁本身不輸出內容：Shell 會依網址把對應的 iframe 顯示出來。
// 這個檔案只負責「哪些網址存在」與分頁標題。

export const dynamicParams = false;

export function generateStaticParams() {
  return PROJECTS.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return { title: findProject(slug)?.title };
}

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!findProject(slug)) notFound();
  return null;
}
