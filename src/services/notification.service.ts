import admin from "firebase-admin";
import { Notification } from "../models/notification.model";
import { User } from "../models/user.model";
import { NotificationType } from "interfaces/notification.interface";
import { emitToUsers } from "../helpers/socket.helper";
import { DEV_ROLE, getScope, isSandboxDb } from "../utils/requestContext";

/**
 * Thông báo thuộc vùng test khi request đến từ tài khoản dev, hoặc (cron / không có ngữ cảnh)
 * khi người nhận là tài khoản dev → chỉ gửi cho tài khoản dev, không bao giờ tới người thật.
 */
const resolveTestScope = async (userIds: string[]) => {
  if (isSandboxDb()) return false; // database bản sao: không tách vùng
  const scope = getScope();
  if (scope) return scope === "test";
  if (!userIds.length) return false;
  return !!(await User.exists({ _id: { $in: userIds }, role: DEV_ROLE }));
};
// =======================
// TYPES
// =======================

interface SendNotificationPayload {
  userId: string;
  title: string;
  body: string;
  type: NotificationType;
  data?: Record<string, string>; // FCM yêu cầu string
}

interface SendNotificationToManyPayload {
  userIds: string[];
  title: string;
  body: string;
  type: NotificationType;
  data?: Record<string, string>;
}

// =======================
// UTILS
// =======================

const chunkArray = (arr: string[], size = 500) => {
  const result: string[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size));
  }
  return result;
};

const removeInvalidTokens = async (tokens: string[]) => {
  if (!tokens.length) return;

  await User.updateMany(
    { fcmTokens: { $in: tokens } },
    { $pull: { fcmTokens: { $in: tokens } } },
  );
};

// =======================
// CORE PUSH
// =======================

const sendPushToTokens = async ({
  tokens,
  title,
  body,
  data,
}: {
  tokens: string[];
  title: string;
  body: string;
  data: Record<string, string>;
}) => {
  if (!tokens.length) return;
  // Database bản sao chứa người dùng thật → tuyệt đối không bắn push tới điện thoại thật
  if (isSandboxDb()) return;

  const batches = chunkArray(tokens, 500);

  for (const batch of batches) {
    try {
      const res = await admin.messaging().sendEachForMulticast({
        tokens: batch,
        notification: {
          title,
          body,
        },
        data,

        apns: {
          headers: {
            "apns-push-type": "alert", // 🔥 BẮT BUỘC
            "apns-priority": "10",
          },
          payload: {
            aps: {
              "content-available": true, // 🔥 QUAN TRỌNG
              sound: "default",
            },
          },
        },
      });

      const invalidTokens: string[] = [];

      res.responses.forEach((r, idx) => {
        if (!r.success) {
          console.warn("❌ FCM lỗi:", r.error?.message);
          invalidTokens.push(batch[idx]);
        }
      });

      // 🔥 remove token lỗi
      if (invalidTokens.length) {
        await removeInvalidTokens(invalidTokens);
      }
    } catch (err: any) {
      // 💥 QUAN TRỌNG: KHÔNG throw
      console.error("❌ sendMulticast crash:", err?.message);

      // 👉 fallback: gửi từng token để không mất hết
      for (const token of batch) {
        try {
          await admin.messaging().send({
            token,
            notification: { title, body },
            data,
          });
        } catch (e: any) {
          console.warn("❌ token fail:", token);
          await removeInvalidTokens([token]);
        }
      }
    }
  }
};

// =======================
// SERVICES
// =======================

// 🔹 Gửi 1 user
export const sendNotification = async ({
  userId,
  title,
  body,
  type,
  data = {},
}: SendNotificationPayload) => {
  const isTest = await resolveTestScope([userId]);
  // Chặn chéo vùng: thông báo test chỉ tới tài khoản dev, thông báo thật không tới tài khoản dev
  const user = await User.findOne({ _id: userId, role: isTest ? DEV_ROLE : { $ne: DEV_ROLE } });
  if (!user) return;

  // lưu DB
  await Notification.create({
    userId,
    title,
    body,
    type,
    data,
    isTest,
  });

  await sendPushToTokens({
    tokens: user.fcmTokens || [],
    title,
    body,
    data: {
      ...data,
      type,
    },
  });
};

// 🔹 Gửi nhiều user
export const sendNotificationToMany = async ({
  userIds,
  title,
  body,
  type,
  data = {},
}: SendNotificationToManyPayload) => {
  // =======================
  // 🔥 0. LẤY ADMIN
  // =======================
  const isTest = await resolveTestScope(userIds.map(String));

  // Người quản lý nhận kèm: admin thật, hoặc tài khoản dev khi ở vùng test
  const admins = await User.find({ role: isTest ? DEV_ROLE : "admin" }).select("_id");

  const adminIds = admins.map((a) => a._id.toString());

  // 👉 merge + remove duplicate
  const finalUserIds = Array.from(
    new Set([...userIds.map(String), ...adminIds]),
  );

  // Chặn chéo vùng: thông báo test chỉ tới tài khoản dev, thông báo thật không tới tài khoản dev
  const users = await User.find({
    _id: { $in: finalUserIds },
    role: isTest ? DEV_ROLE : { $ne: DEV_ROLE },
  });
  if (!users.length) return;

  // =======================
  // 🔹 1. LƯU DB
  // =======================
  const notifications = await Notification.insertMany(
    users.map((u) => ({
      userId: u._id,
      title,
      body,
      type,
      data,
      isTest,
    })),
  );


  // =======================
  // 🔥 2. REALTIME - LIST
  // =======================
  // Mỗi người chỉ nhận bản ghi của chính mình (không lộ danh sách người nhận khác)
  notifications.forEach((n) => {
    emitToUsers([n.userId.toString()], "notification:new", {
      notifications: [n],
    });
  });

  // =======================
  // 🔥 3. REALTIME - BADGE
  // =======================
  const unreadCounts = await Notification.aggregate([
    {
      $match: {
        userId: {
          $in: users.map((u) => u._id),
        },
        isRead: false,
        isTest: isTest ? true : { $ne: true },
      },
    },
    {
      $group: {
        _id: "$userId",
        count: { $sum: 1 },
      },
    },
  ]);

  unreadCounts.forEach((u) => {
    emitToUsers([u._id.toString()], "notification:unread", {
      count: u.count,
    });
  });

  // =======================
  // 🔹 4. FCM
  // =======================
  const tokens = users.flatMap((u) => u.fcmTokens || []);

  await sendPushToTokens({
    tokens,
    title,
    body,
    data: {
      ...data,
      type,
    },
  });
};

// 🔹 Lấy danh sách notification
export const getNotificationsByUser = async (userId: string) => {
  return Notification.find({ userId }).sort({ createdAt: -1 }).limit(50);
};

// 🔹 Mark read (chỉ thông báo của chính mình)
export const markNotificationAsRead = async (id: string, userId: string) => {
  return Notification.findOneAndUpdate({ _id: id, userId }, { isRead: true });
};

// 🔹 Đánh dấu tất cả thông báo của mình là đã đọc (kể cả cái cũ ngoài 50 cái mới nhất)
export const markAllNotificationsAsRead = async (userId: string) => {
  const r = await Notification.updateMany({ userId, isRead: false }, { isRead: true });
  emitToUsers([userId], "notification:unread", { count: 0 });
  return r.modifiedCount;
};

// 🔹 Count unread
export const countUnreadNotifications = async (userId: string) => {
  return Notification.countDocuments({
    userId,
    isRead: false,
  });
};

export const getAllNotificationsForAdmin = async () => {
  return Notification.find().sort({ createdAt: -1 }).limit(100);
};

export const testPushNotification = async ({ userId }: { userId: string }) => {
  const user = await User.findById(userId);
  if (!user || !user.fcmTokens?.length) {
    console.log("❌ Không có token");
    return;
  }

  if (isSandboxDb()) return;
  const tokens = user.fcmTokens;

  try {
    const res = await admin.messaging().sendEachForMulticast({
      tokens,

      // 👇 vẫn có notification để background hiển thị
      notification: {
        title: "🧪 TEST PUSH",
        body: "Nếu bạn thấy cái này → iOS OK",
      },

      // 👇 data để test foreground
      data: {
        type: "TEST",
        title: "🧪 TEST PUSH",
        body: "Foreground check",
      },

      // 👇 QUAN TRỌNG CHO iOS
      apns: {
        headers: {
          "apns-push-type": "alert", // 🔥 BẮT BUỘC
          "apns-priority": "10",
        },
        payload: {
          aps: {
            "content-available": true,
            sound: "default",
          },
        },
      },
    });

    console.log("✅ Test push sent:", res.successCount);
  } catch (err: any) {
    console.error("❌ Test push error:", err.message);
  }
};
