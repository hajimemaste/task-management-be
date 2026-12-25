import cron from "node-cron";
import { ProfessionalCase } from "../models/professionalCase.model";
import { sendNotificationToMany } from "../services/notification.service";
import { DAY_MS, formatVnDate, vnDateKey, vnDiffDays, vnStartOfDay } from "../utils/vnDate";

export const startProfessionalCaseCron = () => {
  cron.schedule(
    "30 7 * * *",
    async () => {
      console.log("⏰ Running professional case deadline reminder...");

      try {

      const now = new Date();
      const todayKey = vnDateKey(now);
      const fourDaysLater = new Date(vnStartOfDay(now).getTime() + 4 * DAY_MS);

      const cases = await ProfessionalCase.find({
        "mainContent.submissionDeadline": {
          $ne: null,
          $lt: fourDaysLater,
        },
      });

      const DONE_PROGRESS = [
        "DONE_HANDOVER",
        "DONE_CONTACTED",
        "DONE_NOT_CONTACTED",
      ];

      for (const caseDoc of cases) {
        let updated = false;

        for (const item of caseDoc.mainContent) {
          if (!item.submissionDeadline) continue;
          if (DONE_PROGRESS.includes(item.progress)) continue;

          const diffDays = vnDiffDays(item.submissionDeadline, now);

          if (![3, 1, 0, -1].includes(diffDays)) continue;

          // 🔥 chống spam
          const lastSent = item.lastReminderAt
            ? vnDateKey(item.lastReminderAt)
            : null;

          if (lastSent === todayKey) continue;

          const deadlineStr = formatVnDate(item.submissionDeadline);

          let message = "";

          if (diffDays > 0) {
            message = `Hồ sơ "${item.content}" còn ${diffDays} ngày (hạn: ${deadlineStr})`;
          } else if (diffDays === 0) {
            message = `Hồ sơ "${item.content}" đến hạn hôm nay (${deadlineStr})`;
          } else {
            message = `Hồ sơ "${item.content}" đã quá hạn ${Math.abs(
              diffDays,
            )} ngày (hạn: ${deadlineStr})`;
          }

          const userIds = [
            ...new Set(item.officers.map((id) => id.toString())),
          ];

          if (!userIds.length) continue;

          try {
            await sendNotificationToMany({
              userIds,
              title: "Nhắc nhở hạn nộp hồ sơ",
              body: message,
              type: "PROFESSIONAL_DEADLINE_SET",
              data: {
                caseId: caseDoc._id.toString(),
                name: caseDoc.caseCode.toString(),
                month: caseDoc.caseMonth.toString(),
                year: caseDoc.caseYear.toString(),
              },
            });

            item.lastReminderAt = now;
            updated = true;
          } catch (err) {
            console.error("Send notification failed:", err);
          }
        }

        if (updated) {
          await caseDoc.save();
        }
      }
      } catch (err) {
        console.error("❌ Professional case cron error:", err);
      }
    },
    {
      timezone: "Asia/Ho_Chi_Minh",
    },
  );
};
