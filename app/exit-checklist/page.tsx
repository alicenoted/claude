import type { Metadata } from "next";
import EmbeddedApp from "../EmbeddedApp";

export const metadata: Metadata = { title: "離職 Checklist" };

export default function ExitChecklistPage() {
  return <EmbeddedApp src="/apps/exit-checklist/index.html" title="離職 Checklist" />;
}
