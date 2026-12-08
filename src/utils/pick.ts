/**
 * Chỉ giữ các field được phép từ dữ liệu client gửi lên (chống ghi đè field hệ thống
 * như role, status, createdBy...). Field có giá trị undefined bị bỏ qua.
 */
export const pickFields = <K extends string>(
  source: unknown,
  allowed: readonly K[],
): Partial<Record<K, unknown>> => {
  const result: Partial<Record<K, unknown>> = {};
  if (!source || typeof source !== "object") return result;

  for (const key of allowed) {
    const value = (source as Record<string, unknown>)[key];
    if (value !== undefined) result[key] = value;
  }

  return result;
};
