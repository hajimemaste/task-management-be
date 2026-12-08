/**
 * Tài khoản master: tài khoản duy nhất được phân quyền admin / user cho các tài khoản khác.
 * Mặc định admin@gmail.com, có thể đổi bằng biến môi trường MASTER_EMAIL.
 */
export const masterEmail = () => (process.env.MASTER_EMAIL || "admin@gmail.com").trim().toLowerCase();

export const isMasterEmail = (email?: string | null) => !!email && email.trim().toLowerCase() === masterEmail();

/**
 * Tài khoản master chỉ để quản trị / xuất dữ liệu: không được giao việc, không được chọn làm cán bộ.
 * `keep`: id đã có sẵn trong bản ghi cũ (dữ liệu trước đây) — vẫn cho giữ khi sửa, chỉ chặn thêm mới.
 */
export const assertNotMaster = async (ids: unknown[] | undefined | null, keep: unknown[] = []) => {
  // import muộn để utils không phụ thuộc vòng vào model
  const { User } = await import("../models/user.model");
  const { ApiError } = await import("./ApiError");
  const kept = new Set(keep.map((x) => String(x)));
  const list = [...new Set((ids || []).map((x) => String(x)))].filter((id) => !kept.has(id) && /^[a-f0-9]{24}$/i.test(id));
  if (!list.length) return;
  const users = await User.find({ _id: { $in: list }, role: "admin" }).select("email").lean();
  if (users.some((u) => isMasterEmail(u.email))) {
    throw new ApiError(400, "Tài khoản quản trị hệ thống (master) không được giao việc hoặc chọn làm cán bộ");
  }
};
