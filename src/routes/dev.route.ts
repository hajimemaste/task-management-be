import express, { NextFunction, Request, Response } from "express";
import { Types } from "mongoose";
import { authMiddleware } from "../middlewares/auth.middleware";
import { seedTestData } from "../services/demoSeed.service";
import { ApiError } from "../utils/ApiError";
import { DEV_ROLE, isSandboxDb, isTestScope } from "../utils/requestContext";

/**
 * Công cụ cho tài khoản dev: nạp / xoá dữ liệu mẫu trong VÙNG TEST
 * (chụp ảnh App Store, tài khoản Apple review). Không bao giờ chạm dữ liệu thật.
 */
const router = express.Router();

const requireDevScope = (req: Request, _res: Response, next: NextFunction) => {
  if (req.user?.role !== DEV_ROLE || !(isTestScope() || isSandboxDb())) {
    return next(new ApiError(403, "Chỉ tài khoản dev được dùng chức năng này"));
  }
  next();
};

// Xoá dữ liệu test cũ rồi tạo lại bộ dữ liệu mẫu
router.post("/seed-demo", authMiddleware, requireDevScope, async (req, res, next) => {
  try {
    const summary = await seedTestData(new Types.ObjectId(String(req.user!.id)));
    res.status(200).json({ message: "Đã tạo dữ liệu mẫu", data: summary });
  } catch (e) {
    next(e);
  }
});

// Chỉ xoá dữ liệu test (không tạo lại)
router.delete("/seed-demo", authMiddleware, requireDevScope, async (req, res, next) => {
  try {
    const summary = await seedTestData(new Types.ObjectId(String(req.user!.id)), { clearOnly: true });
    res.status(200).json({ message: "Đã xoá dữ liệu mẫu", data: summary });
  } catch (e) {
    next(e);
  }
});

export default router;
