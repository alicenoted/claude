import type { Metadata } from "next";
import EmbeddedApp from "../EmbeddedApp";

export const metadata: Metadata = { title: "我的待辦（舊版）" };

export default function TodoClassicPage() {
  return <EmbeddedApp src="/apps/todo-classic/index.html" title="我的待辦（舊版）" />;
}
