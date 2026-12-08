import cron from "node-cron";
import { Notification } from "../models/notification.model";

/** Giữ thông báo trong 6 tháng — thông báo cũ hơn tự xoá (chạy 3h sáng mỗi ngày, giờ VN) */
export const NOTIFICATION_KEEP_DAYS = 180;

export const startCleanupCron = () => {
  cron.schedule(
    "0 3 * * *",
    async () => {
      try {
        const before = new Date(Date.now() - NOTIFICATION_KEEP_DAYS * 24 * 3600_000);
        // Cron không có ngữ cảnh request → xoá cả thông báo thật lẫn test
        const r = await Notification.deleteMany({ createdAt: { $lt: before } });
        if (r.deletedCount) console.log(`🧹 Đã xoá ${r.deletedCount} thông báo cũ hơn ${NOTIFICATION_KEEP_DAYS} ngày`);
      } catch (err) {
        console.error("❌ Cleanup cron lỗi:", err);
      }
    },
    { timezone: "Asia/Ho_Chi_Minh" },
  );
};
