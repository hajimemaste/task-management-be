import { CaxReport, ICaxCell } from "../models/caxReport.model";
import { ApiError } from "../utils/ApiError";
import { currentVnYear } from "./archive.service";
import { allCaseTypes, getCatalog } from "./catalog.service";

/** Tên mặc định theo năm (tên file / tiêu đề mẫu) */
export const defaultTitle = (year: number) => `SỐ LIỆU CÔNG TÁC KHÁM NGHIỆM HIỆN TRƯỜNG NĂM ${year}`;

const MAX_CELL = 100_000;

const assertYear = (year: number) => {
  const now = currentVnYear();
  if (!Number.isInteger(year) || year < 2000 || year > now + 1) {
    throw new ApiError(400, `Năm không hợp lệ (2000 – ${now + 1})`);
  }
};

/** Danh mục hợp lệ để kiểm tra dữ liệu gửi lên */
const loadValid = async () => {
  const [catalog, types] = await Promise.all([getCatalog(), allCaseTypes()]);
  return { wards: new Set(catalog.wards), types: new Set(types.map((t) => t.code)), catalog, typeList: types };
};

const uniqueList = (v: unknown, valid: Set<string>, what: string) => {
  if (!Array.isArray(v)) throw new ApiError(400, `Danh sách ${what} không hợp lệ`);
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" || !valid.has(x)) throw new ApiError(400, `${what} không có trong danh mục: ${String(x)}`);
    if (!out.includes(x)) out.push(x);
  }
  if (!out.length) throw new ApiError(400, `Cần chọn ít nhất 1 ${what}`);
  return out;
};

/** Số liệu 1 năm; chưa có → trả cấu hình mặc định (mọi loại vụ + mọi phường/xã), chưa lưu DB */
export const getReport = async (year: number) => {
  assertYear(year);
  const doc = await CaxReport.findOne({ year }).populate("months.uploadedBy", "name").lean();
  if (doc) return { ...doc, exists: true };
  const { catalog, typeList } = await loadValid();
  return {
    year,
    title: defaultTitle(year),
    caseTypes: typeList.map((t) => t.code),
    wards: catalog.wards,
    ktWards: [] as string[],
    months: [],
    exists: false,
  };
};

export const listYears = async () => {
  const years = (await CaxReport.distinct("year")) as number[];
  return years.sort((a, b) => b - a);
};

const getOrCreate = async (year: number, userId: string) => {
  let doc = await CaxReport.findOne({ year });
  if (!doc) {
    const { catalog, typeList } = await loadValid();
    doc = new CaxReport({
      year,
      title: defaultTitle(year),
      caseTypes: typeList.map((t) => t.code),
      wards: catalog.wards,
      months: [],
      updatedBy: userId,
    });
  }
  return doc;
};

/** Chọn loại vụ / phường/xã (thứ tự) và tên của mẫu năm */
export const saveConfig = async (
  year: number,
  body: { title?: unknown; caseTypes?: unknown; wards?: unknown; ktWards?: unknown },
  userId: string,
) => {
  assertYear(year);
  const valid = await loadValid();
  const doc = await getOrCreate(year, userId);
  if (body.title !== undefined) {
    const t = String(body.title ?? "").replace(/\s+/g, " ").trim();
    doc.title = (t || defaultTitle(year)).slice(0, 200);
  }
  if (body.caseTypes !== undefined) doc.caseTypes = uniqueList(body.caseTypes, valid.types, "loại vụ");
  if (body.wards !== undefined) doc.wards = uniqueList(body.wards, valid.wards, "phường/xã");
  if (body.ktWards !== undefined) {
    if (!Array.isArray(body.ktWards)) throw new ApiError(400, "Danh sách phường/xã có cán bộ KTHS không hợp lệ");
    const kt: string[] = [];
    for (const raw of body.ktWards) {
      const w = String(raw ?? "").trim();
      if (!valid.wards.has(w)) throw new ApiError(400, `Phường/xã không có trong danh mục: ${w}`);
      if (!kt.includes(w)) kt.push(w);
    }
    doc.ktWards = kt;
  }
  doc.updatedBy = userId as never;
  await doc.save();
  return getReport(year);
};

interface UploadMonth {
  month: number;
  week?: number;
  cells: ICaxCell[];
  notes?: string;
  fileName?: string;
}

const parseWeek = (raw: unknown): number => {
  if (raw === undefined || raw === null || raw === "") return 0;
  const w = Number(raw);
  if (!Number.isInteger(w) || w < 0 || w > 4) throw new ApiError(400, `Tuần không hợp lệ (1–4): ${String(raw)}`);
  return w;
};

const sortMonths = (months: { month: number; week?: number }[]) =>
  months.sort((a, b) => a.month - b.month || (a.week || 0) - (b.week || 0));

/**
 * Lưu số liệu đọc từ file mẫu (web đọc Excel, gửi lên dạng ô).
 * - mode "merge" (mặc định): chỉ ghi đè ô có số trong file — tải lần lượt file của từng xã được
 * - mode "replace": thay toàn bộ số liệu các tháng/tuần có trong file
 */
export const uploadMonths = async (year: number, body: { months?: unknown; mode?: unknown }, userId: string) => {
  assertYear(year);
  const mode = body.mode === "replace" ? "replace" : "merge";
  if (!Array.isArray(body.months) || !body.months.length) throw new ApiError(400, "File không có số liệu tháng nào");
  if (body.months.length > 60) throw new ApiError(400, "Tối đa 60 mục trong một lần tải");

  const valid = await loadValid();
  const doc = await getOrCreate(year, userId);
  const now = new Date();

  for (const raw of body.months as UploadMonth[]) {
    const month = Number(raw?.month);
    const week = parseWeek(raw?.week);
    if (!Number.isInteger(month) || month < 1 || month > 12) throw new ApiError(400, `Tháng không hợp lệ: ${raw?.month}`);
    if (!Array.isArray(raw.cells)) throw new ApiError(400, `Tháng ${month}: dữ liệu ô không hợp lệ`);

    const incoming = new Map<string, ICaxCell>();
    for (const c of raw.cells) {
      const n = Number(c?.n);
      if (!valid.wards.has(c?.w)) throw new ApiError(400, `Tháng ${month}: phường/xã không có trong danh mục: ${c?.w}`);
      if (!valid.types.has(c?.t)) throw new ApiError(400, `Tháng ${month}: loại vụ không có trong danh mục: ${c?.t}`);
      if (!Number.isInteger(n) || n < 0 || n > MAX_CELL) throw new ApiError(400, `Tháng ${month}: số vụ không hợp lệ (${c?.n})`);
      incoming.set(`${c.t}|${c.w}`, { w: c.w, t: c.t, n });
      // Loại vụ / xã có số liệu nhưng chưa nằm trong mẫu năm → tự thêm vào cuối
      if (!doc.caseTypes.includes(c.t)) doc.caseTypes.push(c.t);
      if (!doc.wards.includes(c.w)) doc.wards.push(c.w);
    }

    const notes = typeof raw.notes === "string" ? raw.notes.trim().slice(0, 5000) : "";
    const fileName = typeof raw.fileName === "string" ? raw.fileName.slice(0, 200) : "";
    const existing = doc.months.find((m) => m.month === month && (m.week || 0) === week);

    if (!existing || mode === "replace") {
      const entry = { month, week, cells: [...incoming.values()], notes, fileName, uploadedBy: userId as never, uploadedAt: now };
      if (existing) Object.assign(existing, entry);
      else doc.months.push(entry);
      continue;
    }

    const merged = new Map(existing.cells.map((c) => [`${c.t}|${c.w}`, { w: c.w, t: c.t, n: c.n }]));
    incoming.forEach((v, k) => merged.set(k, v));
    existing.cells = [...merged.values()];
    if (notes && !existing.notes.includes(notes)) existing.notes = existing.notes ? `${existing.notes}\n${notes}` : notes;
    existing.fileName = fileName || existing.fileName;
    existing.uploadedBy = userId as never;
    existing.uploadedAt = now;
  }

  sortMonths(doc.months);
  doc.updatedBy = userId as never;
  doc.markModified("months");
  await doc.save();
  return getReport(year);
};

export const clearMonth = async (year: number, month: number, userId: string, rawWeek?: unknown) => {
  assertYear(year);
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new ApiError(400, "Tháng không hợp lệ");
  const hasWeek = rawWeek !== undefined && rawWeek !== null && rawWeek !== "";
  const week = hasWeek ? parseWeek(rawWeek) : null;
  const doc = await CaxReport.findOne({ year });
  if (!doc) throw new ApiError(404, `Chưa có số liệu năm ${year}`);
  doc.months = doc.months.filter((m) =>
    week === null ? m.month !== month : m.month !== month || (m.week || 0) !== week,
  ) as typeof doc.months;
  doc.updatedBy = userId as never;
  await doc.save();
  return getReport(year);
};

/**
 * Nhập tay trên bảng (web / app): ghi đè từng ô của 1 tháng hoặc 1 tuần trong tháng (n = 0 → xoá ô)
 * và/hoặc sửa ghi chú. Chưa có số liệu → tạo mới (không có tên tệp).
 */
export const setCells = async (
  year: number,
  month: number,
  body: { week?: unknown; cells?: unknown; notes?: unknown },
  userId: string,
) => {
  assertYear(year);
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new ApiError(400, "Tháng không hợp lệ");
  const week = parseWeek(body.week);
  const cellsIn = body.cells === undefined ? [] : body.cells;
  if (!Array.isArray(cellsIn)) throw new ApiError(400, "Dữ liệu ô không hợp lệ");
  if (body.notes !== undefined && typeof body.notes !== "string") throw new ApiError(400, "Ghi chú không hợp lệ");
  if (!cellsIn.length && body.notes === undefined) throw new ApiError(400, "Không có thay đổi nào");
  if (cellsIn.length > 5000) throw new ApiError(400, "Quá nhiều ô trong một lần lưu");

  const valid = await loadValid();
  const doc = await getOrCreate(year, userId);
  let entry = doc.months.find((m) => m.month === month && (m.week || 0) === week);
  if (!entry) {
    doc.months.push({ month, week, cells: [], notes: "", fileName: "" });
    entry = doc.months.find((m) => m.month === month && (m.week || 0) === week)!;
  }

  const cells = new Map(entry.cells.map((c) => [`${c.t}|${c.w}`, { w: c.w, t: c.t, n: c.n }]));
  for (const c of cellsIn as ICaxCell[]) {
    const n = Number(c?.n);
    if (!valid.wards.has(c?.w)) throw new ApiError(400, `Phường/xã không có trong danh mục: ${c?.w}`);
    if (!valid.types.has(c?.t)) throw new ApiError(400, `Loại vụ không có trong danh mục: ${c?.t}`);
    if (!Number.isInteger(n) || n < 0 || n > MAX_CELL) throw new ApiError(400, `Số vụ không hợp lệ (${c?.n})`);
    const key = `${c.t}|${c.w}`;
    if (n === 0) cells.delete(key);
    else cells.set(key, { w: c.w, t: c.t, n });
    if (n > 0 && !doc.caseTypes.includes(c.t)) doc.caseTypes.push(c.t);
    if (n > 0 && !doc.wards.includes(c.w)) doc.wards.push(c.w);
  }

  entry.cells = [...cells.values()];
  if (typeof body.notes === "string") entry.notes = body.notes.trim().slice(0, 5000);
  entry.uploadedBy = userId as never;
  entry.uploadedAt = new Date();
  sortMonths(doc.months);
  doc.updatedBy = userId as never;
  doc.markModified("months");
  await doc.save();
  return getReport(year);
};
