import { Request, Response, NextFunction } from "express";
import { ApiError } from "../utils/ApiError";

export const requireAdmin = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  // Tài khoản dev có quyền admin, nhưng dữ liệu đã bị giới hạn trong vùng test (authMiddleware)
  const role = (req as any).user?.role;
  if (role !== "admin" && role !== "dev") {
    throw new ApiError(403, "Không có quyền truy cập");
  }

  next();
};
