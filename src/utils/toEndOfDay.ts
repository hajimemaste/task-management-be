import { vnStartOfDay } from "./vnDate";

/** Chuẩn hoá hạn hoàn thành về 00:00:00 giờ Việt Nam của ngày tương ứng (chỉ tính ngày, không tính giờ) */
export const toEndOfDay = (date: string | Date): Date => vnStartOfDay(date);
