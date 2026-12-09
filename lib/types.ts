export interface RecognizedItem {
  name: string;
  category: string;
  brand: string;
  confidence: number;
}

export interface RecognizeRequestBody {
  image: string;
  mimeType: string;
}

export interface RecognizeResponseBody {
  items: RecognizedItem[];
}

export interface PhotoState {
  id: string;
  /** 從自動保存還原的照片沒有原始檔，只有縮圖 */
  file?: File;
  /** blob: URL（剛選的照片）或 data: URL（還原的縮圖） */
  previewUrl: string;
  /** 小縮圖 data URL，辨識完成後產生，用於自動保存 */
  thumbnail?: string;
  status: "pending" | "compressing" | "recognizing" | "done" | "error";
  items?: RecognizedItem[];
  error?: string;
}
