import { Setting } from "../models/setting.model";
import { ApiError } from "../utils/ApiError";
import { isTestScope } from "../utils/requestContext";

/**
 * CHỐT SỔ THEO NĂM (phương án 2 khách đã chọn — 2026-12):
 * - Không xoá dữ liệu. Năm ≤ closedYear chuyển sang chế độ "Lưu trữ": chỉ xem.
 * - Việc CHƯA XONG của năm đã chốt vẫn làm tiếp được (hồ sơ CM đang chờ, PY thiếu hồ sơ TT,
 *   nhiệm vụ chưa hoàn thành) — xem các hàm assert* bên dưới.
 * - Không thêm mới / không chuyển dữ liệu vào năm đã chốt.
 */
const KEY = "closedYear";

/** Năm theo giờ Việt Nam (UTC+7) của một mốc thời gian */
export const vnYear = (d: Date | string | number) => new Date(new Date(d).getTime() + 7 * 3600_000).getUTCFullYear();

export const currentVnYear = () => vnYear(Date.now());

export const getClosedYear = async (): Promise<number | null> => {
  const doc = await Setting.findOne({ key: KEY }).lean();
  const v = Number(doc?.value);
  return Number.isInteger(v) && v > 0 ? v : null;
};

export const isClosedDate = async (d?: Date | string | null, closed?: number | null) => {
  if (!d) return false;
  const y = closed === undefined ? await getClosedYear() : closed;
  return y !== null && vnYear(d) <= y;
};

export const LOCKED_MESSAGE = (y: number) => `Năm ${y} đã chốt sổ — dữ liệu chỉ xem, không sửa được`;

/** Thêm mới / đổi ngày sang 1 mốc trong năm đã chốt → chặn */
export const assertOpenDate = async (d?: Date | string | null) => {
  const closed = await getClosedYear();
  if (closed !== null && d && vnYear(d) <= closed) throw new ApiError(403, LOCKED_MESSAGE(vnYear(d)));
};

/**
 * Sửa / xoá bản ghi có ngày `d`:
 * - năm còn mở → cho phép
 * - năm đã chốt → chỉ cho phép khi `unfinished` (việc chưa xong).
 *   Xoá dòng CM/PY: gọi không kèm `unfinished` → luôn bị chặn.
 */
export const assertEditable = async (d: Date | string | null | undefined, opts: { unfinished?: boolean; remove?: boolean } = {}) => {
  const closed = await getClosedYear();
  if (closed === null || !d || vnYear(d) > closed) return;
  if (opts.unfinished) return;
  throw new ApiError(403, LOCKED_MESSAGE(vnYear(d)));
};

export const getArchiveInfo = async () => ({
  closedYear: await getClosedYear(),
  currentYear: currentVnYear(),
});

/** Chốt sổ đến hết năm `year` (các năm trước đó cũng coi như đã chốt) */
export const closeYear = async (year: number, userId: string) => {
  const now = currentVnYear();
  if (!Number.isInteger(year) || year < 2000 || year > now) {
    throw new ApiError(400, `Chỉ chốt sổ được năm hiện tại (${now}) hoặc các năm trước`);
  }
  const closed = await getClosedYear();
  if (closed !== null && year <= closed) throw new ApiError(400, `Năm ${year} đã được chốt sổ`);
  await Setting.findOneAndUpdate(
    { key: KEY, isTest: isTestScope() },
    { $set: { value: year, updatedBy: userId } },
    { upsert: true, new: true },
  );
  return getArchiveInfo();
};

/** Mở lại năm đã chốt gần nhất (phòng khi chốt nhầm) */
export const reopenYear = async (userId: string) => {
  const closed = await getClosedYear();
  if (closed === null) throw new ApiError(400, "Chưa có năm nào được chốt sổ");
  await Setting.findOneAndUpdate(
    { key: KEY, isTest: isTestScope() },
    { $set: { value: closed - 1, updatedBy: userId } },
    { upsert: true },
  );
  return getArchiveInfo();
};
