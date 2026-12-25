const VN_OFFSET_MS = 7 * 3600_000;
export const DAY_MS = 86_400_000;

/**
 * Thành phần ngày lịch (year, month 1..12, day 1..31) theo múi giờ Việt Nam (UTC+7).
 * Chuỗi dạng "YYYY-MM-DD" được coi là ngày lịch VN trực tiếp, không cộng/trừ múi giờ.
 */
export const vnParts = (date: Date | string | number = new Date()) => {
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
    const [year, month, day] = date.trim().split("-").map(Number);
    return { year, month, day };
  }
  const shifted = new Date(new Date(date).getTime() + VN_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
};

/** Chuỗi YYYY-MM-DD theo lịch Việt Nam */
export const vnDateKey = (date: Date | string | number = new Date()) => {
  const { year, month, day } = vnParts(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

/** 00:00:00.000 giờ Việt Nam (UTC+7) của ngày lịch tương ứng */
export const vnStartOfDay = (date: Date | string | number = new Date()) => {
  const { year, month, day } = vnParts(date);
  return new Date(Date.UTC(year, month - 1, day) - VN_OFFSET_MS);
};

/** Khoảng [start, end) của 1 tháng (month 1..12) theo lịch Việt Nam */
export const vnMonthRange = (year: number, month: number) => ({
  start: new Date(Date.UTC(year, month - 1, 1) - VN_OFFSET_MS),
  end: new Date(Date.UTC(year, month, 1) - VN_OFFSET_MS),
});

/** Khoảng [start, end) của 1 năm theo lịch Việt Nam */
export const vnYearRange = (year: number) => ({
  start: new Date(Date.UTC(year, 0, 1) - VN_OFFSET_MS),
  end: new Date(Date.UTC(year + 1, 0, 1) - VN_OFFSET_MS),
});

/** Mốc epoch 00:00 UTC của ngày lịch VN — dùng để tính số ngày chênh lệch chính xác */
export const vnDayEpochMs = (date: Date | string | number = new Date()) => {
  const { year, month, day } = vnParts(date);
  return Date.UTC(year, month - 1, day);
};

/** Số ngày lịch VN chênh lệch (target - base): hạn ngày 24, hôm nay 25 -> -1 */
export const vnDiffDays = (
  target: Date | string | number,
  base: Date | string | number = new Date(),
) => Math.round((vnDayEpochMs(target) - vnDayEpochMs(base)) / DAY_MS);

/** Định dạng DD/MM/YYYY theo lịch Việt Nam */
export const formatVnDate = (date: Date | string | number) =>
  new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(date));
