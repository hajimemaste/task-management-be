import express from "express";
import * as taskController from "../controllers/task.controller";
import { authMiddleware } from "../middlewares/auth.middleware";
import { requireAdmin } from "../middlewares/requireAdmin.middleware";

const router = express.Router();

// =======================
// 🔹 FILTER (đặt trước)
// =======================

router.get("/filter", authMiddleware, taskController.filterTasks);
router.get("/attachment-titles", authMiddleware, taskController.getAttachmentTitles);

// =======================
// 🔹 USER
// =======================

// lấy task của mình
router.get("/me", authMiddleware, taskController.getMyTasks);

// Chi tiết nhiệm vụ
router.get("/:taskId", authMiddleware, taskController.getTaskDetailController);

// nhận task
router.patch("/:taskId/accept", authMiddleware, taskController.acceptTask);

// hoàn thành task (chờ duyệt)
router.patch("/:taskId/complete", authMiddleware, taskController.completeTask);

// =======================
// 🔹 ADMIN
// =======================

// tạo task
router.post("/", authMiddleware, taskController.createTask);

// lấy tất cả
router.get("/", authMiddleware, requireAdmin, taskController.getAllTasks);

// duyệt task
router.patch(
  "/:taskId/approve",
  authMiddleware,
  requireAdmin,
  taskController.approveTask,
);

// xoá hẳn task (giữ route /cancel cũ cho app mobile)
router.patch(
  "/:taskId/cancel",
  authMiddleware,
  requireAdmin,
  taskController.cancelTask,
);

router.delete(
  "/:taskId",
  authMiddleware,
  requireAdmin,
  taskController.cancelTask,
);

// Cập nhật task
router.put("/:taskId", authMiddleware, taskController.updateTaskController);

export default router;
