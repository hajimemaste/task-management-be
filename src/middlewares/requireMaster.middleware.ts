import { Request, Response, NextFunction } from "express";
import { ApiError } from "../utils/ApiError";
import { isMasterEmail } from "../utils/master";

/** Chỉ tài khoản master (admin@gmail.com) mới được phân quyền */
export const requireMaster = (req: Request, _res: Response, next: NextFunction) => {
  const user = req.user;
  if (!user || user.role !== "admin" || !isMasterEmail(user.email)) {
    return next(new ApiError(403, "Chỉ tài khoản master mới được phân quyền"));
  }
  next();
};
