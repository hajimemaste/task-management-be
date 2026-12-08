import { Setting } from "../models/setting.model";
import { ApiError } from "../utils/ApiError";
import { isTestScope } from "../utils/requestContext";
import { CASE_TYPES, CASE_TYPE_LABEL } from "../interfaces/professionalCase.interface";

/**
 * DANH MỤC DÙNG CHUNG cho tab Chuyên môn và tab Số liệu CAX (2026-12):
 * - wards: danh sách phường/xã (mặc định 40 địa bàn theo file "SO LIEU KHAM NGHIEM HIEN TRUONG 2026")
 * - caseTypes: loại vụ THÊM MỚI ngoài 20 loại cố định (mã CUSTOM_n)
 * Thêm ở tab CAX → tab Chuyên môn dùng được ngay (đồng bộ).
 */
const KEY = "catalog";

export const DEFAULT_WARDS = [
  "Phong Điền", "Phong Thái", "Phong Dinh", "Phong Phú", "Phong Quảng",
  "Hương Trà", "Kim Trà", "Kim Long", "Hương An", "Phú Xuân",
  "Thuận An", "Hóa Châu", "Mỹ Thượng", "Vỹ Dạ", "Thuận Hóa",
  "An Cựu", "Thủy Xuân", "Thanh Thủy", "Hương Thủy", "Phú Bài",
  "Dương Nổ", "Đan Điền", "Quảng Điền", "Bình Điền", "Phú Vinh",
  "Phú Hồ", "Phú Vang", "Vinh Lộc", "Hưng Lộc", "Lộc An",
  "Phú Lộc", "Chân Mây - Lăng Cô", "Long Quảng", "Nam Đông", "Khe Tre",
  "A Lưới 1", "A Lưới 2", "A Lưới 3", "A Lưới 4", "A Lưới 5",
];

export interface CatalogCaseType {
  code: string;
  label: string;
}

export interface Catalog {
  wards: string[];
  /** Chỉ loại vụ thêm mới (20 loại cố định nằm trong code) */
  caseTypes: CatalogCaseType[];
}

/** So khớp tên không phân biệt hoa thường / dấu / khoảng trắng */
export const normName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

const cleanName = (s: unknown, max = 100) => {
  const v = String(s ?? "").replace(/\s+/g, " ").trim();
  if (!v) throw new ApiError(400, "Tên không được để trống");
  if (v.length > max) throw new ApiError(400, `Tên tối đa ${max} ký tự`);
  return v;
};

export const getCatalog = async (): Promise<Catalog> => {
  const doc = await Setting.findOne({ key: KEY }).lean();
  const v = (doc?.value || {}) as Partial<Catalog>;
  return {
    wards: Array.isArray(v.wards) && v.wards.length ? v.wards : DEFAULT_WARDS,
    caseTypes: Array.isArray(v.caseTypes) ? v.caseTypes : [],
  };
};

const saveCatalog = async (c: Catalog, userId: string) => {
  await Setting.findOneAndUpdate(
    { key: KEY, isTest: isTestScope() },
    { $set: { value: c, updatedBy: userId } },
    { upsert: true, new: true },
  );
  return c;
};

/** Mọi loại vụ hợp lệ: 20 loại cố định + loại thêm mới */
export const allCaseTypes = async (): Promise<CatalogCaseType[]> => {
  const c = await getCatalog();
  return [...CASE_TYPES.map((code) => ({ code, label: CASE_TYPE_LABEL[code] as string })), ...c.caseTypes];
};

export const caseTypeLabel = async () => {
  const list = await allCaseTypes();
  return Object.fromEntries(list.map((t) => [t.code, t.label])) as Record<string, string>;
};

export const assertCaseType = async (code: unknown) => {
  if (typeof code !== "string" || !code) throw new ApiError(400, "Thiếu loại vụ việc");
  if ((CASE_TYPES as readonly string[]).includes(code)) return;
  const c = await getCatalog();
  if (!c.caseTypes.some((t) => t.code === code)) throw new ApiError(400, `Loại vụ việc không hợp lệ: ${code}`);
};

export const addWard = async (name: unknown, userId: string) => {
  const v = cleanName(name);
  const c = await getCatalog();
  const exists = c.wards.find((w) => normName(w) === normName(v));
  if (exists) return { catalog: c, name: exists, created: false };
  const next = { ...c, wards: [...c.wards, v] };
  return { catalog: await saveCatalog(next, userId), name: v, created: true };
};

export const addCaseType = async (label: unknown, userId: string) => {
  const v = cleanName(label);
  const all = await allCaseTypes();
  const exists = all.find((t) => normName(t.label) === normName(v));
  if (exists) return { catalog: await getCatalog(), caseType: exists, created: false };
  const c = await getCatalog();
  let n = c.caseTypes.length + 1;
  while (c.caseTypes.some((t) => t.code === `CUSTOM_${n}`)) n++;
  const caseType = { code: `CUSTOM_${n}`, label: v };
  const next = { ...c, caseTypes: [...c.caseTypes, caseType] };
  return { catalog: await saveCatalog(next, userId), caseType, created: true };
};
