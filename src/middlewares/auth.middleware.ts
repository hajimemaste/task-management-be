import { Request, Response, NextFunction } from "express";
import jwt, { JwtPayload } from "jsonwebtoken";
import { AuthTokenPayload } from "../types/jwt.type";
import { ApiError } from "../utils/ApiError";
import { runWithScope, scopeForRole } from "../utils/requestContext";

export const authMiddleware = (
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
    throw new Error("JWT_SECRET chưa được cấu hình");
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

  req.user = {
    id: payload.id,
    email: payload.email,
    role: payload.role,
  };

  // 🔥 Phần còn lại của request chạy trong phạm vi dữ liệu của tài khoản
  // (dev → dữ liệu test, còn lại → dữ liệu thật)
  return runWithScope(scopeForRole(payload.role), () => next());
};

/**
 * Đặt lại phạm vi dữ liệu sau các middleware xử lý stream (multer/busboy):
 * callback của stream có thể chạy ngoài ngữ cảnh request ban đầu.
 */
export const restoreScope = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(new ApiError(401, "Chưa đăng nhập"));
  return runWithScope(scopeForRole(req.user.role), () => next());
};
