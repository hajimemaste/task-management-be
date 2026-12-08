import { Router } from "express";
import multer from "multer";
import {
  uploadSingle,
  uploadMulti,
  getFiles,
  removeFile,
  rename,
  createFolder,
  getListAll,
} from "../controllers/dropbox.controller";
import { authMiddleware, restoreScope } from "../middlewares/auth.middleware";
import { requireAdmin } from "../middlewares/requireAdmin.middleware";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 10,
  },

  fileFilter: (req, file, cb) => {
    // gọi cb đúng 1 lần (trước đây gọi cb(null, true) trước nên không chặn được gì)
    if (file.mimetype.includes("exe")) {
      return cb(new Error("File not allowed"));
    }

    cb(null, true);
  },
});

// ================== UPLOAD ==================

// 📤 upload 1 file
router.post(
  "/upload/single",
  authMiddleware,
  upload.single("file"),
  restoreScope,
  uploadSingle,
);

// 📤 upload nhiều file
router.post(
  "/upload/multiple",
  authMiddleware,
  upload.array("files", 10),
  restoreScope,
  uploadMulti,
);

// ================== FILE MANAGER ==================

// 🔐 Quản lý file/thư mục tuỳ ý: chỉ admin (web trang Files, app màn sửa nhiệm vụ của admin)

// 📥 Tạo forder
router.post("/create-folder", authMiddleware, requireAdmin, createFolder);

// 📥 list file
router.post("/list", authMiddleware, requireAdmin, getFiles);

// ❌ delete file
router.delete("/delete", authMiddleware, requireAdmin, removeFile);

// ✏️ rename file
router.put("/rename", authMiddleware, requireAdmin, rename);

router.post("/all", authMiddleware, getListAll);

export default router;
