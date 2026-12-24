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
  /** 這張照片拍的是什麼（正面、吊牌、瑕疵…），上架時用來對照照片與品相 */
  role?: PhotoRole;
  /** 補充說明，例如瑕疵位置「左下角刮痕」 */
  note?: string;
  /** 角色是使用者自己選的：AI 重新填寫時不覆蓋 */
  roleEdited?: boolean;
  /** 匯入時間（排序用，跨裝置同步後順序一致） */
  addedAt?: number;
}

/** 照片角色：上架時讓「第幾張照片＝拍什麼」一目了然，品相說明也能指到照片 */
export type PhotoRole =
  | "正面"
  | "背面"
  | "側面"
  | "細節"
  | "標籤吊牌"
  | "尺寸標"
  | "型號序號"
  | "配件包裝"
  | "瑕疵"
  | "使用情境"
  | "其他";

export type ListingCondition =
  | "全新未拆"
  | "全新已拆"
  | "近全新"
  | "良好"
  | "尚可"
  | "有瑕疵";

/** 二手拍上架需要的資訊，一個欄位一個輸入框 */
export interface Listing {
  /** 上架標題（蝦皮上限 120 字、旋轉拍賣 60 字左右，建議 40 字內） */
  title: string;
  /** 品名（短，用來搜尋行情） */
  name: string;
  category: string;
  brand: string;
  model: string;
  color: string;
  material: string;
  /** 尺寸／規格／容量 */
  size: string;
  condition: ListingCondition | "";
  /** 品相說明（使用痕跡、瑕疵位置） */
  conditionNote: string;
  /** 附件：盒子、說明書、充電線、防塵袋… */
  accessories: string;
  /** 購入時間 */
  purchased: string;
  /** 原價（數字字串）：刊登時顯示的「原價」 */
  originalPrice: string;
  /** 查到的參考價：官方原定價（上市時的建議售價）與它的年份 */
  officialPrice: string;
  officialPriceYear: string;
  /** 查到的參考價：目前通路的新品售價與查詢日期 */
  newPrice: string;
  newPriceDate: string;
  /** 停產（查不到目前新品價時的提醒） */
  discontinued: boolean;
  /** 售價（數字字串） */
  price: string;
  quantity: string;
  /** 交易方式 */
  shipping: string[];
  /** 面交地點 */
  meetup: string;
  description: string;
  /** 不含 # */
  hashtags: string[];
  /** 查價筆記：查到的二手價格（逗號分隔）、查詢日期與備註 */
  priceRefs: string;
  priceRefsDate: string;
  priceNote: string;
}

/** AI 對每張照片的判斷（index 對應送出的照片順序） */
export interface AiPhotoLabel {
  index: number;
  role: PhotoRole;
  note: string;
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
  /** 上架資料（使用者可編輯；照片組成改變也不會清掉） */
  listing?: Listing;
  /** 使用者手動改過的欄位：AI 重新填寫時不覆蓋 */
  editedFields?: (keyof Listing)[];
  /** 建立時間（排序用，跨裝置同步後順序一致） */
  createdAt?: number;
  /** 「填完順便查行情」的狀態 */
  priceStatus?: InfoStatus;
  priceError?: string;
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
  /** AI 填好的上架欄位（不含售價、購入時間等只有賣家知道的欄位） */
  listing: Partial<Listing>;
  /** 每張照片的角色與說明 */
  photos: AiPhotoLabel[];
}

/** POST /api/price：用 Google 搜尋查二手行情 */
export interface PriceRequestBody {
  query: string;
  condition?: string;
}

export interface PriceSource {
  title: string;
  uri: string;
}

export interface PriceResponseBody {
  /** 行情摘要（繁中） */
  summary: string;
  /** 二手行情 */
  low: number | null;
  high: number | null;
  suggested: number | null;
  /** 官方原定價（上市時的建議售價）與年份，例如 "2021" */
  officialPrice: number | null;
  officialPriceYear: string;
  /** 目前通路的新品售價（停產則為 null） */
  newPrice: number | null;
  discontinued: boolean;
  /** 查詢日期 YYYY-MM-DD */
  checkedAt: string;
  sources: PriceSource[];
}
