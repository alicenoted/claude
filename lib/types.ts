/** 一張匯入的照片（尚未或已經被分到某個商品）。 */
export interface Photo {
  id: string;
  /** 去重用：資料夾 + 檔名 + 大小 + 修改時間 */
  key: string;
  file: File;
  name: string;
  /** 來源資料夾（相對路徑）；個別選取的檔案為空字串 */
  folder: string;
  previewUrl: string;
}

/** 商品資訊（階段 3 才會寫入）。 */
export interface ProductInfo {
  name: string;
  category: string;
  brand: string;
  confidence: number;
}

export type InfoStatus = "idle" | "running" | "done" | "error";

/** 一個商品 = 一組照片。 */
export interface Product {
  id: string;
  photoIds: string[];
  /** manual：手動勾選建立；ai：AI 自動分類 */
  source: "manual" | "ai";
  info?: ProductInfo;
  infoStatus: InfoStatus;
  infoError?: string;
}

export interface ApiImage {
  data: string;
  mimeType: string;
  name?: string;
}

/** POST /api/group：把多張照片依「同一件商品」分組，不產生商品資訊。 */
export interface GroupRequestBody {
  images: ApiImage[];
}

export interface GroupResponseBody {
  /** 每組是照片在 request.images 中的 index；每張照片恰好出現一次 */
  groups: number[][];
}

/** POST /api/recognize：同一件商品的多張照片 → 商品資訊。 */
export interface RecognizeRequestBody {
  images: ApiImage[];
}

export interface RecognizeResponseBody {
  product: ProductInfo;
}
