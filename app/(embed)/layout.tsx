import type { Viewport } from "next";
import "../globals.css";

// 放進 iframe 的頁面用的版面：沒有側邊欄（側邊欄在外層殼）。

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function EmbedLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
