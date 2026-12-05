import { Request, Response, NextFunction } from "express";
import jwt, { JwtPayload } from "jsonwebtoken";
import { AuthTokenPayload } from "../types/jwt.type";
import { ApiError } from "../utils/ApiError";
import { runWithScope, scopeForRole } from "../utils/requestContext";
import { User } from "../models/user.model";

/**
 * Quyền lấy từ database (không tin role trong token): đổi quyền / khoá tài khoản
 * có hiệu lực ngay, không phải chờ token hết hạn. Cache ngắn để đỡ truy vấn.
 */
const CACHE_MS = 10_000;
type Account = { email: string; role: AuthTokenPayload["role"]; status: string } | null;
const accountCache = new Map<string, { at: number; account: Account }>();

export const invalidateAccountCache = (userId?: string) => {
  if (userId) accountCache.delete(userId);
  else accountCache.clear();
};

const loadAccount = async (userId: string): Promise<Account> => {
  const hit = accountCache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.account;
  const doc = await User.findById(userId).select("email role status").lean();
  const account: Account = doc ? { email: doc.email, role: doc.role, status: doc.status } : null;
  accountCache.set(userId, { at: Date.now(), account });
  return account;
};

export const authMiddleware = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next(new ApiError(401, "Chưa đăng nhập"));
  }

  const token = authHeader.split(" ")[1];

  if (!process.env.JWT_SECRET) {
    return next(new Error("JWT_SECRET chưa được cấu hình"));
  }

  let payload: JwtPayload & AuthTokenPayload;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (typeof decoded === "string") {
      return next(new ApiError(401, "Token không hợp lệ"));
    }

    // type guard
    payload = decoded as JwtPayload & AuthTokenPayload;
  } catch {
    return next(new ApiError(401, "Token không hợp lệ"));
  }

  if (!payload.id || !payload.email || !payload.role) {
    return next(new ApiError(401, "Token không hợp lệ"));
  }

  let account: Account;
  try {
    account = await loadAccount(String(payload.id));
  } catch (e) {
    return next(e);
  }

  if (!account) {
    return next(new ApiError(401, "Tài khoản không tồn tại"));
  }
  if (account.status === "disabled") {
    return next(new ApiError(401, "Tài khoản đã bị vô hiệu hoá"));
  }

  req.user = {
    id: payload.id,
    email: account.email,
    role: account.role,
  };

  // 🔥 Phần còn lại của request chạy trong phạm vi dữ liệu của tài khoản
  // (dev → dữ liệu test, còn lại → dữ liệu thật)
  return runWithScope(scopeForRole(account.role), () => next());
};

/**
 * Đặt lại phạm vi dữ liệu sau các middleware xử lý stream (multer/busboy):
 * callback của stream có thể chạy ngoài ngữ cảnh request ban đầu.
 */
export const restoreScope = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new ApiError(401, "Chưa đăng nhập"));
  return runWithScope(scopeForRole(req.user.role), () => next());
};
