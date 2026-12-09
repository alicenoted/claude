export interface ImportedFile {
  file: File;
  /** 來源資料夾相對路徑；個別選取的檔案為空字串 */
  folder: string;
}

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i;

export function isImageFile(file: File): boolean {
  // 略過 .DS_Store、macOS 的 ._ 資源檔等隱藏檔
  if (file.name.startsWith(".")) return false;
  return file.type.startsWith("image/") || IMAGE_EXT.test(file.name);
}

function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i > 0 ? path.slice(0, i) : "";
}

/** 來自 <input type="file">（一般多選或 webkitdirectory 資料夾選取）。 */
export function fromFileList(list: FileList | null): ImportedFile[] {
  if (!list) return [];
  return Array.from(list)
    .filter(isImageFile)
    .map((file) => ({
      file,
      folder: dirname(file.webkitRelativePath || ""),
    }));
}

/**
 * 來自拖放：可同時拖入多個資料夾與檔案，資料夾會遞迴展開。
 * 注意：必須在 drop 事件中「同步」呼叫（DataTransfer 在 await 之後就失效），
 * 所以這裡先同步取出 entries，再非同步讀取。
 */
export function fromDataTransfer(dt: DataTransfer): Promise<ImportedFile[]> {
  const entries: FileSystemEntry[] = [];
  const looseFiles: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
    else {
      const f = item.getAsFile();
      if (f) looseFiles.push(f);
    }
  }
  if (entries.length === 0 && looseFiles.length === 0) {
    looseFiles.push(...Array.from(dt.files ?? []));
  }

  return (async () => {
    const out: ImportedFile[] = looseFiles
      .filter(isImageFile)
      .map((file) => ({ file, folder: "" }));
    for (const entry of entries) {
      await walkEntry(entry, out);
    }
    return out;
  })();
}

async function walkEntry(entry: FileSystemEntry, out: ImportedFile[]) {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject)
    );
    if (isImageFile(file)) {
      // fullPath 形如 "/旅行/IMG_001.jpg"
      out.push({ file, folder: dirname(entry.fullPath.replace(/^\//, "")) });
    }
    return;
  }
  if (entry.isDirectory) {
    if (entry.name.startsWith(".")) return;
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries 一次最多回傳 100 筆，要讀到空陣列為止
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject)
      );
      if (batch.length === 0) break;
      for (const child of batch) await walkEntry(child, out);
    }
  }
}

const collator = new Intl.Collator("zh-Hant", {
  numeric: true,
  sensitivity: "base",
});

/** 依資料夾、再依檔名自然排序（IMG_2 在 IMG_10 之前），貼近拍攝順序。 */
export function sortImported(files: ImportedFile[]): ImportedFile[] {
  return [...files].sort(
    (a, b) =>
      collator.compare(a.folder, b.folder) ||
      collator.compare(a.file.name, b.file.name)
  );
}

export function fileKey({ file, folder }: ImportedFile): string {
  return `${folder}/${file.name}:${file.size}:${file.lastModified}`;
}
