import type { Metadata, Viewport } from "next";
import Sidebar from "./Sidebar";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "我的項目",
    template: "%s｜我的項目",
  },
  description: "個人小工具集合：Todo、照片 AI 辨識、離職 Checklist 等",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant">
      <body className="min-h-screen md:flex">
        <Sidebar />
        <div className="min-w-0 flex-1">{children}</div>
      </body>
    </html>
  );
}
