import { Router } from "express";
import { authMiddleware } from "../middlewares/auth.middleware";
import { requireAdmin } from "../middlewares/requireAdmin.middleware";
import * as archive from "../services/archive.service";

const router = Router();

/** Năm đã chốt sổ (mọi tài khoản đều cần để biết dữ liệu nào chỉ xem) */
router.get("/", authMiddleware, async (_req, res) => {
  res.json({ success: true, data: await archive.getArchiveInfo() });
});

router.post("/close", authMiddleware, requireAdmin, async (req, res) => {
  const data = await archive.closeYear(Number(req.body?.year), req.user!.id.toString());
  res.json({ success: true, data, message: `Đã chốt sổ năm ${data.closedYear}` });
});

router.post("/reopen", authMiddleware, requireAdmin, async (req, res) => {
  const data = await archive.reopenYear(req.user!.id.toString());
  res.json({ success: true, data, message: "Đã mở lại năm vừa chốt" });
});

export default router;
