import { Router } from "express";
import { authMiddleware } from "../middlewares/auth.middleware";
import { requireAdmin } from "../middlewares/requireAdmin.middleware";
import * as cax from "../services/cax.service";
import * as catalog from "../services/catalog.service";

/**
 * /api/cax — Số liệu CAX theo năm (mọi tài khoản xem, admin cấu hình / tải lên)
 * /api/cax/catalog — danh mục phường/xã + loại vụ dùng chung với tab Chuyên môn
 */
const router = Router();
const uid = (req: { user?: { id: { toString(): string } } }) => req.user!.id.toString();

router.get("/catalog", authMiddleware, async (_req, res) => {
  res.json({ success: true, data: await catalog.getCatalog() });
});

router.post("/catalog/wards", authMiddleware, requireAdmin, async (req, res) => {
  const r = await catalog.addWard(req.body?.name, uid(req));
  res.json({ success: true, data: r, message: r.created ? `Đã thêm "${r.name}"` : `"${r.name}" đã có trong danh sách` });
});

router.post("/catalog/case-types", authMiddleware, requireAdmin, async (req, res) => {
  const r = await catalog.addCaseType(req.body?.label, uid(req));
  res.json({
    success: true,
    data: r,
    message: r.created ? `Đã thêm loại vụ "${r.caseType.label}"` : `Loại vụ "${r.caseType.label}" đã có`,
  });
});

router.get("/years", authMiddleware, async (_req, res) => {
  res.json({ success: true, data: await cax.listYears() });
});

router.get("/:year", authMiddleware, async (req, res) => {
  res.json({ success: true, data: await cax.getReport(Number(req.params.year)) });
});

router.put("/:year/config", authMiddleware, requireAdmin, async (req, res) => {
  const data = await cax.saveConfig(Number(req.params.year), req.body || {}, uid(req));
  res.json({ success: true, data, message: "Đã lưu cấu hình mẫu" });
});

router.post("/:year/upload", authMiddleware, requireAdmin, async (req, res) => {
  const data = await cax.uploadMonths(Number(req.params.year), req.body || {}, uid(req));
  res.json({ success: true, data, message: "Đã cập nhật số liệu" });
});

router.patch("/:year/months/:month/cells", authMiddleware, requireAdmin, async (req, res) => {
  const data = await cax.setCells(Number(req.params.year), Number(req.params.month), req.body || {}, uid(req));
  res.json({ success: true, data, message: `Đã lưu số liệu tháng ${req.params.month}` });
});

router.delete("/:year/months/:month", authMiddleware, requireAdmin, async (req, res) => {
  const data = await cax.clearMonth(Number(req.params.year), Number(req.params.month), uid(req));
  res.json({ success: true, data, message: `Đã xoá số liệu tháng ${req.params.month}` });
});

export default router;
