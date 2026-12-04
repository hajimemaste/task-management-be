import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Ngữ cảnh của request đang xử lý, dùng để tách dữ liệu của tài khoản dev/test.
 *
 * - scope "test": request của tài khoản role = "dev" → chỉ đọc/ghi dữ liệu isTest = true
 * - scope "real": request của tài khoản thật → không bao giờ thấy dữ liệu test
 * - không có ngữ cảnh (cron, script, route chưa đăng nhập) → không lọc
 */
export type DataScope = "test" | "real";

interface RequestContext {
  scope: DataScope;
}

const storage = new AsyncLocalStorage<RequestContext>();

/**
 * SANDBOX_DB=true: backend đang chạy trên CƠ SỞ DỮ LIỆU BẢN SAO (vd. task-management-test).
 * Cả database đã là dữ liệu thử → tắt tách test/thật (tài khoản dev thấy toàn bộ bản sao),
 * không gửi push thật, Dropbox vẫn bị giới hạn trong thư mục /dev-test.
 */
export const isSandboxDb = () => process.env.SANDBOX_DB === "true";

export const DEV_ROLE = "dev";

/** Thư mục Dropbox riêng cho dữ liệu test */
export const TEST_DROPBOX_ROOT = "/dev-test";

export const scopeForRole = (role?: string): DataScope => (role === DEV_ROLE ? "test" : "real");

export const runWithScope = <T>(scope: DataScope, fn: () => T): T => storage.run({ scope }, fn);

export const getScope = (): DataScope | undefined => (isSandboxDb() ? undefined : storage.getStore()?.scope);

export const isTestScope = () => getScope() === "test";

/** Điều kiện lọc bản ghi theo phạm vi; undefined = không lọc */
export const recordScopeFilter = (): Record<string, unknown> | undefined => {
  const scope = getScope();
  if (scope === "test") return { isTest: true };
  if (scope === "real") return { isTest: { $ne: true } };
  return undefined;
};

/** Điều kiện lọc tài khoản: dev chỉ thấy tài khoản dev, người thật không thấy tài khoản dev */
export const userScopeFilter = (): Record<string, unknown> => {
  const scope = getScope();
  if (scope === "test") return { role: DEV_ROLE };
  if (scope === "real") return { role: { $ne: DEV_ROLE } };
  return {};
};

/** Đưa đường dẫn Dropbox của tài khoản dev vào thư mục test (gọi nhiều lần vẫn giữ nguyên) */
export const scopeDropboxPath = (path?: string): string => {
  const raw = (path || "").trim();
  if (!isTestScope() && !isSandboxDb()) return raw;
  const normalized = raw && !raw.startsWith("/") ? `/${raw}` : raw;
  const lower = normalized.toLowerCase();
  if (lower === TEST_DROPBOX_ROOT || lower.startsWith(`${TEST_DROPBOX_ROOT}/`)) return normalized;
  return `${TEST_DROPBOX_ROOT}${normalized === "/" ? "" : normalized}`;
};
