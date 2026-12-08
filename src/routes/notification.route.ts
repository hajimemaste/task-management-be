import { Router } from "express";
import * as notificationController from "../controllers/notification.controller";
import { authMiddleware } from "../middlewares/auth.middleware";
import { requireAdmin } from "../middlewares/requireAdmin.middleware";

const router = Router();

// =======================
// 🔔 Notification APIs
// =======================

// Lấy danh sách notification
router.get("/", authMiddleware, notificationController.getNotifications);

// Lấy số lượng chưa đọc (badge)
router.get(
  "/unread-count",
  authMiddleware,
  notificationController.getUnreadCount,
);

// Đánh dấu tất cả là đã đọc
router.patch("/read-all", authMiddleware, notificationController.markAllAsRead);

// Mark 1 notification là đã đọc
router.patch("/:id/read", authMiddleware, notificationController.markAsRead);

router.get(
  "/all",
  authMiddleware,
  requireAdmin,
  notificationController.getAllNotifications,
);

router.post(
  "/test-push",
  authMiddleware,
  requireAdmin,
  notificationController.testPushController,
);

export default router;
