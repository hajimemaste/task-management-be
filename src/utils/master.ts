/**
 * Tài khoản master: tài khoản duy nhất được phân quyền admin / user cho các tài khoản khác.
 * Mặc định admin@gmail.com, có thể đổi bằng biến môi trường MASTER_EMAIL.
 */
export const masterEmail = () => (process.env.MASTER_EMAIL || "admin@gmail.com").trim().toLowerCase();

export const isMasterEmail = (email?: string | null) => !!email && email.trim().toLowerCase() === masterEmail();
