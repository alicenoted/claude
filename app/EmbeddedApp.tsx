// 把 public/apps/ 底下的獨立 HTML 小工具嵌進側邊欄版面。
export default function EmbeddedApp({ src, title }: { src: string; title: string }) {
  return (
    <iframe
      src={src}
      title={title}
      className="block h-[calc(100dvh-3.5rem)] w-full border-0 md:h-dvh"
    />
  );
}
