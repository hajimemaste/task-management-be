import { User } from "../models/user.model";
import { IUpdateProfile } from "../interfaces/user.interface";
import { deleteFile } from "../utils/firebase.utils";
import { ProfessionalCase } from "../models/professionalCase.model";
import { Task } from "../models/task.model";
import { Types } from "mongoose";
import { Notification } from "../models/notification.model";
import { userScopeFilter } from "../utils/requestContext";
import { isMasterEmail } from "../utils/master";
import { pickFields } from "../utils/pick";

/** Field người dùng được tự sửa trong hồ sơ — KHÔNG có role, status, email, password, fcmTokens... */
const PROFILE_FIELDS = [
  "name",
  "avatar",
  "gender",
  "dateOfBirth",
  "phoneNumber",
  "position",
  "rank",
] as const;

export const updateProfileService = async (
  userId: string,
  rawPayload: unknown,
) => {
  const payload = pickFields(rawPayload, PROFILE_FIELDS) as IUpdateProfile;

  const existingUser = await User.findById(userId);

  if (!existingUser) {
    throw new Error("User not found");
  }

  // Nếu có update avatar
  if (
    payload.avatar &&
    existingUser.avatar?.public_id &&
    payload.avatar.public_id !== existingUser.avatar.public_id
  ) {
    await deleteFile(existingUser.avatar.public_id);
  }

  const user = await User.findByIdAndUpdate(
    userId,
    {
      $set: payload,
    },
    {
      new: true,
      runValidators: true,
    },
  )
    .select(
      "-password -otp -otpExpiredAt -resetPasswordOtp -resetPasswordOtpExpiredAt",
    )
    .lean();

  return user;
};

export const getProfileService = async (userId: string) => {
  const user = await User.findById(userId)
    .select(
      "-password -otp -otpExpiredAt -resetPasswordOtp -resetPasswordOtpExpiredAt",
    )
    .lean();

  if (!user) {
    throw new Error("User not found");
  }

  // isMaster: web dùng để hiện chức năng phân quyền
  return { ...user, isMaster: user.role === "admin" && isMasterEmail(user.email) };
};

export const getActiveUsersService = async () => {
  // dev chỉ thấy tài khoản dev (giao việc trong vùng test); người thật không thấy tài khoản dev
  const users = await User.find({
    status: "approved",
    ...userScopeFilter(),
  })
    .select(
      "-password -otp -otpExpiredAt -resetPasswordOtp -resetPasswordOtpExpiredAt",
    )
    .sort({ createdAt: -1 })
    .lean();

  // isMaster: web loại tài khoản master khỏi danh sách chọn cán bộ (admin khác vẫn được chọn)
  return users.map((u) => ({ ...u, isMaster: u.role === "admin" && isMasterEmail(u.email) }));
};

export const getUserProfileService = async (userId: string) => {
  const user = await User.findById(userId)
    .select(
      "name avatar gender dateOfBirth phoneNumber position rank createdAt",
    )
    .lean();

  if (!user) {
    throw new Error("User not found");
  }

  return user;
};

export const saveFCMTokenService = async (userId: string, token: string) => {
  if (!token) {
    throw new Error("FCM token is required");
  }

  const user = await User.findById(userId);
  if (!user) {
    throw new Error("User not found");
  }

  await User.updateMany({ fcmTokens: token }, { $pull: { fcmTokens: token } });

  // 🔥 add nếu chưa có (tránh duplicate)
  await User.findByIdAndUpdate(userId, {
    $addToSet: { fcmTokens: token },
  });

  return true;
};

export const removeFCMTokenService = async (userId: string, token: string) => {
  if (!token) return;

  await User.findByIdAndUpdate(userId, {
    $pull: { fcmTokens: token },
  });

  return true;
};

// Thông kê

/** Tài khoản đưa vào thống kê (dev/test không nằm trong thống kê thật và ngược lại) */
const loadStatUsers = () =>
  User.find({ status: { $ne: "disabled" }, ...userScopeFilter() })
    .select("_id name role avatar email")
    .lean();
type StatUsers = Awaited<ReturnType<typeof loadStatUsers>>;

interface StatsScope {
  /** Lọc hồ sơ tháng (document) */
  caseMatch: Record<string, unknown>;
  /** Lọc từng dòng hồ sơ sau khi tách (theo ngày làm) — dùng cho khoảng ngày */
  itemMatch?: Record<string, unknown>;
  /** Nhiệm vụ: hạn hoàn thành / ngày hoàn thành trong [start, end) */
  start: Date;
  end: Date;
}

/** Lõi thống kê dùng chung: 1 tháng (theo hồ sơ tháng) hoặc 1 khoảng ngày (theo ngày làm) */
const statsCore = async ({ caseMatch, itemMatch, start, end }: StatsScope, users: StatUsers) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const itemStage = itemMatch ? [{ $match: itemMatch }] : [];

  // =====================
  // 🔴 TOTAL HS (ALL)
  // =====================
  const totalHsAgg = await ProfessionalCase.aggregate([
    { $match: caseMatch },

    { $unwind: "$mainContent" },
    ...itemStage,

    {
      $match: {
        "mainContent.progress": {
          $in: ["DONE_HANDOVER", "DONE_CONTACTED", "DONE_NOT_CONTACTED"],
        },
      },
    },

    { $count: "totalHs" },
  ]);

  const totalHs = totalHsAgg[0]?.totalHs || 0;

  // =====================
  // 🔵 TOTAL TASK (ALL)
  // =====================
  const totalTask = await Task.countDocuments({
    status: "COMPLETED",
    completedAt: { $gte: start, $lt: end },
  });

  // =====================
  // 🔴 CASE STATS (THEO USER)
  // =====================
  const caseStats = await ProfessionalCase.aggregate([
    { $match: caseMatch },

    { $unwind: "$mainContent" },
    ...itemStage,
    { $unwind: "$mainContent.officers" },

    {
      $group: {
        _id: "$mainContent.officers",
        thamGiaVuViec: { $sum: 1 },
        tongHoSo: { $sum: 1 },

        hoanThanhHoSo: {
          $sum: {
            $cond: [{ $ne: ["$mainContent.progress", "PENDING"] }, 1, 0],
          },
        },
      },
    },
  ]);

  // =====================
  // 🔴 CASE TRỄ (THEO USER)
  // =====================
  const lateCaseStats = await ProfessionalCase.aggregate([
    { $match: caseMatch },

    { $unwind: "$mainContent" },
    ...itemStage,
    { $unwind: "$mainContent.officers" },

    {
      $match: {
        $or: [
          // 🔴 chưa hoàn thành nhưng quá hạn
          {
            "mainContent.progress": "PENDING",
            "mainContent.submissionDeadline": {
              $ne: null,
              $lt: today, // ✅ FIX
            },
          },

          // 🔴 hoàn thành nhưng trễ
          {
            "mainContent.completedAt": { $ne: null },
            "mainContent.submissionDeadline": { $ne: null },
            $expr: {
              $gt: [
                {
                  $dateTrunc: {
                    date: "$mainContent.completedAt",
                    unit: "day",
                    timezone: "Asia/Ho_Chi_Minh",
                  },
                },
                {
                  $dateTrunc: {
                    date: "$mainContent.submissionDeadline",
                    unit: "day",
                    timezone: "Asia/Ho_Chi_Minh",
                  },
                },
              ],
            },
          },
        ],
      },
    },

    {
      $group: {
        _id: "$mainContent.officers",
        lateCases: { $sum: 1 },
      },
    },
  ]);

  // =====================
  // 🔵 TASK STATS (THEO USER)
  // =====================

  const taskStats = await Task.aggregate([
    {
      $match: {
        deadline: {
          $gte: start,
          $lt: end,
        },
      },
    },

    { $unwind: "$assignments" },

    {
      $group: {
        _id: "$assignments.userId",

        // Tham mưu, tổng hợp (task cũ không có module = TM)
        thamMuuVanBan: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "COMPLETED"] },
                  { $ne: ["$module", "GD"] },
                ],
              },
              1,
              0,
            ],
          },
        },

        // Trợ lý giám định
        giamDinh: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "COMPLETED"] },
                  { $eq: ["$module", "GD"] },
                ],
              },
              1,
              0,
            ],
          },
        },

        treHan: {
          $sum: {
            $cond: [
              {
                $or: [
                  // 🔴 chưa hoàn thành nhưng quá hạn (theo ngày)
                  {
                    $and: [
                      { $ne: ["$status", "COMPLETED"] },
                      { $lt: ["$deadline", today] },
                    ],
                  },

                  // 🔴 đã hoàn thành nhưng trễ (so theo ngày)
                  {
                    $and: [
                      { $eq: ["$status", "COMPLETED"] },
                      { $ne: ["$completedAt", null] },
                      {
                        $gt: [
                          {
                            $dateTrunc: {
                              date: "$completedAt",
                              unit: "day",
                              timezone: "Asia/Ho_Chi_Minh",
                            },
                          },
                          {
                            $dateTrunc: {
                              date: "$deadline",
                              unit: "day",
                              timezone: "Asia/Ho_Chi_Minh",
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);

  // =====================
  // 🔗 MERGE
  // =====================
  // Tài khoản dev/test không nằm trong thống kê thật (và ngược lại)

  const caseMap = new Map(
    caseStats.filter((c) => c._id).map((c) => [c._id.toString(), c]),
  );

  const taskMap = new Map(
    taskStats.filter((t) => t._id).map((t) => [t._id.toString(), t]),
  );

  const lateCaseMap = new Map(
    lateCaseStats.filter((l) => l._id).map((l) => [l._id.toString(), l]),
  );

  const result = users.map((user) => {
    const id = user._id.toString();

    const caseData = caseMap.get(id) || {};
    const taskData = taskMap.get(id) || {};
    const lateCaseData = lateCaseMap.get(id) || {};

    return {
      userId: user._id,
      name: user.name,
      role: user.role,
      avatar: user.avatar,
      // Thống kê tính mọi tài khoản trừ master (web lọc theo cờ này)
      isMaster: user.role === "admin" && isMasterEmail(user.email),

      tongQuan: {
        thamGiaVuViec: caseData.thamGiaVuViec || 0,
        tongHoSo: caseData.tongHoSo || 0,
        hoanThanhHoSo: caseData.hoanThanhHoSo || 0,

        // 🔥 GỘP 2 NGUỒN
        thamMuuVanBan: taskData.thamMuuVanBan || 0,
        giamDinh: taskData.giamDinh || 0,

        treHan: (taskData.treHan || 0) + (lateCaseData.lateCases || 0),
      },
    };
  });

  return {
    totalHs,
    totalTask,
    result,
  };
};

const monthScope = (month: number, year: number): StatsScope => ({
  caseMatch: { caseMonth: month, caseYear: year },
  start: new Date(year, month - 1, 1),
  end: new Date(year, month, 1),
});

export const getFullStatisticsAggregate = async (month?: number, year?: number) => {
  const now = new Date();
  const m = month || now.getMonth() + 1;
  const y = year || now.getFullYear();
  return statsCore(monthScope(m, y), await loadStatUsers());
};

const MAX_PERIOD_MONTHS = 24;
/** Ngày "YYYY-MM-DD" theo giờ Việt Nam → mốc đầu ngày */
const vnDay = (v: string) => new Date(`${v}T00:00:00+07:00`);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

/**
 * Thống kê nhiều kỳ trong 1 lần gọi (thay cho gọi /statistics từng tháng):
 * - mode "months": from/to dạng YYYY-MM → mỗi tháng 1 điểm (cùng quy tắc /statistics)
 * - mode "range":  from/to dạng YYYY-MM-DD → tổng của khoảng ngày + từng tháng (cắt theo khoảng), tính theo ngày làm
 */
export const getStatisticsPeriod = async (mode: string, from: string, to: string) => {
  const users = await loadStatUsers();

  if (mode === "months") {
    const [fy, fm] = String(from).split("-").map(Number);
    const [ty, tm] = String(to).split("-").map(Number);
    if (!fy || !fm || !ty || !tm) throw Object.assign(new Error("Kỳ thống kê không hợp lệ"), { status: 400 });
    const months: { y: number; m: number }[] = [];
    for (let y = fy, m = fm; (y < ty || (y === ty && m <= tm)) && months.length < MAX_PERIOD_MONTHS; m === 12 ? ((m = 1), y++) : m++) {
      months.push({ y, m });
    }
    const points = await Promise.all(
      months.map(async ({ y, m }) => ({ key: ym(y, m), stats: await statsCore(monthScope(m, y), users) })),
    );
    return { points };
  }

  if (mode === "range") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
      throw Object.assign(new Error("Khoảng ngày không hợp lệ"), { status: 400 });
    }
    const rangeScope = (a: Date, b: Date): StatsScope => {
      const byDay = { "mainContent.workDate": { $gte: a, $lt: b } };
      return { caseMatch: byDay, itemMatch: byDay, start: a, end: b };
    };
    const start = vnDay(from);
    const end = addDays(vnDay(to), 1);
    const [fy, fm] = from.split("-").map(Number);
    const [ty, tm] = to.split("-").map(Number);
    const parts: { key: string; a: Date; b: Date }[] = [];
    for (let y = fy, m = fm; (y < ty || (y === ty && m <= tm)) && parts.length < MAX_PERIOD_MONTHS; m === 12 ? ((m = 1), y++) : m++) {
      const ms = vnDay(`${ym(y, m)}-01`);
      const me = vnDay(m === 12 ? `${y + 1}-01-01` : `${ym(y, m + 1)}-01`);
      parts.push({ key: ym(y, m), a: ms < start ? start : ms, b: me > end ? end : me });
    }
    const [total, ...points] = await Promise.all([
      statsCore(rangeScope(start, end), users),
      ...parts.map((p) => statsCore(rangeScope(p.a, p.b), users)),
    ]);
    return { total, points: parts.map((p, i) => ({ key: p.key, stats: points[i] })) };
  }

  throw Object.assign(new Error("mode phải là months hoặc range"), { status: 400 });
};

export const getMyStatisticsAggregate = async (userId: string) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const objectUserId = new Types.ObjectId(userId);

  // =====================
  // 🔴 CASE STATS (ONLY USER)
  // =====================
  const caseStatsAgg = await ProfessionalCase.aggregate([
    { $unwind: "$mainContent" },
    { $unwind: "$mainContent.officers" },

    {
      $match: {
        "mainContent.officers": objectUserId,
      },
    },

    {
      $group: {
        _id: "$mainContent.officers",

        thamGiaVuViec: { $sum: 1 },
        tongHoSo: { $sum: 1 },

        hoanThanhHoSo: {
          $sum: {
            $cond: [{ $ne: ["$mainContent.progress", "PENDING"] }, 1, 0],
          },
        },
      },
    },
  ]);

  const caseData = caseStatsAgg[0] || {};

  // =====================
  // 🔵 TASK STATS (ONLY USER)
  // =====================
  const taskStatsAgg = await Task.aggregate([
    { $unwind: "$assignments" },

    {
      $match: {
        "assignments.userId": objectUserId,
      },
    },

    {
      $group: {
        _id: "$assignments.userId",

        // Tham mưu, tổng hợp (task cũ không có module = TM)
        thamMuuVanBan: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "COMPLETED"] },
                  { $ne: ["$module", "GD"] },
                ],
              },
              1,
              0,
            ],
          },
        },

        // Trợ lý giám định
        giamDinh: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ["$status", "COMPLETED"] },
                  { $eq: ["$module", "GD"] },
                ],
              },
              1,
              0,
            ],
          },
        },

        treHan: {
          $sum: {
            $cond: [
              {
                $or: [
                  // 🔴 chưa hoàn thành nhưng quá hạn (theo ngày)
                  {
                    $and: [
                      { $ne: ["$status", "COMPLETED"] },
                      { $lt: ["$deadline", today] },
                    ],
                  },

                  // 🔴 đã hoàn thành nhưng trễ (so theo ngày)
                  {
                    $and: [
                      { $eq: ["$status", "COMPLETED"] },
                      { $ne: ["$completedAt", null] },
                      {
                        $gt: [
                          {
                            $dateTrunc: {
                              date: "$completedAt",
                              unit: "day",
                              timezone: "Asia/Ho_Chi_Minh",
                            },
                          },
                          {
                            $dateTrunc: {
                              date: "$deadline",
                              unit: "day",
                              timezone: "Asia/Ho_Chi_Minh",
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);

  const taskData = taskStatsAgg[0] || {};

  // =====================
  // 🔴 CASE TRỄ (CHO thamMuuVanBan)
  // =====================
  const lateCaseAgg = await ProfessionalCase.aggregate([
    { $unwind: "$mainContent" },
    { $unwind: "$mainContent.officers" },

    {
      $match: {
        "mainContent.officers": objectUserId,
        $or: [
          // 🔴 chưa hoàn thành nhưng quá hạn
          {
            "mainContent.progress": "PENDING",
            "mainContent.submissionDeadline": {
              $ne: null,
              $lt: today, // ✅ FIX
            },
          },

          // 🔴 hoàn thành nhưng trễ
          {
            "mainContent.completedAt": { $ne: null },
            "mainContent.submissionDeadline": { $ne: null },
            $expr: {
              $gt: [
                {
                  $dateTrunc: {
                    date: "$mainContent.completedAt",
                    unit: "day",
                    timezone: "Asia/Ho_Chi_Minh",
                  },
                },
                {
                  $dateTrunc: {
                    date: "$mainContent.submissionDeadline",
                    unit: "day",
                    timezone: "Asia/Ho_Chi_Minh",
                  },
                },
              ],
            },
          },
        ],
      },
    },

    {
      $count: "lateCases",
    },
  ]);

  const lateCases = lateCaseAgg[0]?.lateCases || 0;

  // =====================
  // 🔗 FINAL
  // =====================
  return {
    thamGiaVuViec: caseData.thamGiaVuViec || 0,
    tongHoSo: caseData.tongHoSo || 0,
    hoanThanhHoSo: caseData.hoanThanhHoSo || 0,

    // 🔥 GỘP 2 NGUỒN
    thamMuuVanBan: taskData.thamMuuVanBan || 0,
        giamDinh: taskData.giamDinh || 0,

    treHan: (taskData.treHan || 0) + lateCases,
  };
};

export const getDashboardData = async (userId: string, role: string) => {
  const now = new Date();

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  // dev = góc nhìn admin trong vùng test (Task / Notification đã lọc theo vùng)
  const isAdmin = role === "admin" || role === "dev";

  // =====================
  // 👤 USER
  // =====================
  const user = await User.findById(userId).select("name").lean();

  // =====================
  // 🔥 FILTER CHUNG
  // =====================
  const taskFilter = isAdmin
    ? {}
    : { "assignments.userId": new Types.ObjectId(userId) };

  // =====================
  // 📊 STATS
  // =====================
  const totalTask = await Task.countDocuments(taskFilter);

  const completedTask = await Task.countDocuments({
    ...taskFilter,
    status: "COMPLETED",
  });

  const pendingTask = await Task.countDocuments({
    ...taskFilter,
    status: { $ne: "COMPLETED" },
  });

  const overdueTask = await Task.countDocuments({
    ...taskFilter,
    status: { $ne: "COMPLETED" },
    deadline: { $lt: now },
  });

  // =====================
  // 📊 THEO MẢNG: Tham mưu (TM, task cũ không có module) / Giám định (GD) + KNHT (Chuyên môn)
  // Cán bộ: chỉ việc được giao / lượt KNHT có tên mình; admin, master, dev: toàn đơn vị.
  // =====================
  const [byModule, knhtAgg] = await Promise.all([
    Task.aggregate([
      { $match: { ...taskFilter, status: { $ne: "CANCELLED" } } },
      {
        $group: {
          _id: { $cond: [{ $eq: ["$module", "GD"] }, "GD", "TM"] },
          total: { $sum: 1 },
          completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
        },
      },
    ]),
    ProfessionalCase.aggregate([
      { $unwind: "$mainContent" },
      ...(isAdmin
        ? []
        : [{ $match: { "mainContent.officers": new Types.ObjectId(userId) } }]),
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          done: {
            $sum: {
              $cond: [
                {
                  $in: [
                    "$mainContent.progress",
                    ["DONE_HANDOVER", "DONE_CONTACTED", "DONE_NOT_CONTACTED"],
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
  ]);
  const mod = (k: "TM" | "GD") => byModule.find((x) => x._id === k);

  // =====================
  // 🔥 URGENT TASKS
  // =====================
  const urgentTasks = await Task.find({
    ...taskFilter,
    status: { $nin: ["COMPLETED", "PENDING_APPROVAL"] },
  })
    .sort({ deadline: 1 })
    .limit(5)
    .select("title deadline status assignments module")
    .populate("assignments.userId", "name") // 🔥 admin cần biết ai
    .lean();

  // =====================
  // 🔥 PENDING APPROVAL TASKS
  // =====================

  const pendingApprovalTasks = await Task.find({
    ...taskFilter,
    status: "PENDING_APPROVAL",
  })
    .sort({ updatedAt: -1 })
    .select("title deadline status assignments module")
    .populate("assignments.userId", "name")
    .lean();

  // =====================
  // 📅 TASK HÔM NAY
  // =====================
  const todayTasks = await Task.countDocuments({
    ...taskFilter,
    deadline: { $gte: startOfDay, $lte: endOfDay },
    status: { $ne: "COMPLETED" },
  });

  // =====================
  // 🔔 NOTIFICATIONS
  // =====================
  const notifications = await Notification.find({ userId })
    .sort({ createdAt: -1 })
    .limit(10)
    .select("title type createdAt isRead data body")
    .lean();

  // =====================
  // 📈 CHART (14 ngày gần nhất, theo giờ VN)
  // =====================
  const chartFrom = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  const last7Days = await Task.aggregate([
    {
      $match: {
        ...(isAdmin ? {} : { "assignments.userId": new Types.ObjectId(userId) }),
        createdAt: { $gte: chartFrom },
      },
    },
    {
      $group: {
        _id: {
          $dateToString: {
            format: "%Y-%m-%d",
            date: "$createdAt",
            timezone: "Asia/Ho_Chi_Minh",
          },
        },
        count: { $sum: 1 },
      },
    },
    // sắp theo ngày thật (trước đây sắp chuỗi "dd/mm" nên sai thứ tự khi qua tháng)
    { $sort: { _id: 1 } },
    // giữ định dạng "dd/mm" mà app / web đang đọc
    {
      $project: {
        _id: {
          $concat: [{ $substrCP: ["$_id", 8, 2] }, "/", { $substrCP: ["$_id", 5, 2] }],
        },
        count: 1,
      },
    },
  ]);

  return {
    user: {
      name: user?.name || "",
      role,
    },

    todayTasks,

    stats: {
      totalTask,
      completedTask,
      pendingTask,
      overdueTask,
      tmTask: mod("TM")?.total || 0,
      tmCompleted: mod("TM")?.completed || 0,
      gdTask: mod("GD")?.total || 0,
      gdCompleted: mod("GD")?.completed || 0,
      knhtTotal: knhtAgg[0]?.total || 0,
      knhtDone: knhtAgg[0]?.done || 0,
    },

    urgentTasks,

    pendingApprovalTasks,

    notifications,

    chart: last7Days,
  };
};
