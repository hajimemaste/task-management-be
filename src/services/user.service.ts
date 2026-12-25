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
import {
  DAY_MS,
  vnDiffDays,
  vnMonthRange,
  vnParts,
  vnStartOfDay,
  vnYearRange,
} from "../utils/vnDate";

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

const lateTaskAggOr = (today: Date) => [
  // 🔴 chưa hoàn thành / chưa được duyệt và đã quá hạn (theo ngày lịch VN)
  // Bao gồm cả PENDING_APPROVAL: quá hạn chưa duyệt vẫn tính quá hạn để thành viên nhắc chỉ huy duyệt trước deadline
  {
    $and: [
      { $not: [{ $in: ["$status", ["COMPLETED", "CANCELLED"]] }] },
      { $lt: ["$deadline", today] },
    ],
  },
  // 🔴 đã hoàn thành (được duyệt) nhưng trễ — xét theo ngày duyệt (approvedAt, fallback completedAt với dữ liệu cũ)
  {
    $and: [
      { $eq: ["$status", "COMPLETED"] },
      { $ne: [{ $ifNull: ["$approvedAt", "$completedAt"] }, null] },
      {
        $gt: [
          {
            $dateTrunc: {
              date: { $ifNull: ["$approvedAt", "$completedAt"] },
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
];

const lateTaskQueryOr = (today: Date) => [
  { status: { $nin: ["COMPLETED", "CANCELLED"] }, deadline: { $lt: today } },
  {
    status: "COMPLETED",
    $expr: {
      $and: [
        { $ne: [{ $ifNull: ["$approvedAt", "$completedAt"] }, null] },
        {
          $gt: [
            { $dateTrunc: { date: { $ifNull: ["$approvedAt", "$completedAt"] }, unit: "day", timezone: "Asia/Ho_Chi_Minh" } },
            { $dateTrunc: { date: "$deadline", unit: "day", timezone: "Asia/Ho_Chi_Minh" } },
          ],
        },
      ],
    },
  },
];

/** Lõi thống kê dùng chung: 1 tháng (theo hồ sơ tháng) hoặc 1 khoảng ngày (theo ngày làm) */
const statsCore = async ({ caseMatch, itemMatch, start, end }: StatsScope, users: StatUsers) => {
  const today = vnStartOfDay();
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
  const lateTaskOr = lateTaskAggOr(today);

  const [totalLateTasks, totalLateCasesAgg] = await Promise.all([
    Task.countDocuments({
      deadline: { $gte: start, $lt: end },
      $or: lateTaskQueryOr(today),
    }),
    ProfessionalCase.aggregate([
      { $match: caseMatch },
      { $unwind: "$mainContent" },
      ...itemStage,
      {
        $match: {
          $or: [
            { "mainContent.progress": "PENDING", "mainContent.submissionDeadline": { $ne: null, $lt: today } },
            {
              "mainContent.completedAt": { $ne: null },
              "mainContent.submissionDeadline": { $ne: null },
              $expr: {
                $gt: [
                  { $dateTrunc: { date: "$mainContent.completedAt", unit: "day", timezone: "Asia/Ho_Chi_Minh" } },
                  { $dateTrunc: { date: "$mainContent.submissionDeadline", unit: "day", timezone: "Asia/Ho_Chi_Minh" } },
                ],
              },
            },
          ],
        },
      },
      { $count: "total" },
    ]),
  ]);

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
                $or: lateTaskOr,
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

  const totalTreHan = totalLateTasks + (totalLateCasesAgg[0]?.total || 0);

  return {
    totalHs,
    totalTask,
    totalTreHan,
    result,
  };
};

const monthScope = (month: number, year: number): StatsScope => {
  const { start, end } = vnMonthRange(year, month);
  return {
    caseMatch: { caseMonth: month, caseYear: year },
    start,
    end,
  };
};

export const getFullStatisticsAggregate = async (month?: number, year?: number) => {
  const cur = vnParts();
  const m = month || cur.month;
  const y = year || cur.year;
  return statsCore(monthScope(m, y), await loadStatUsers());
};

const MAX_PERIOD_MONTHS = 24;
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
    const start = vnStartOfDay(from);
    const end = new Date(vnStartOfDay(to).getTime() + DAY_MS);
    const [fy, fm] = from.split("-").map(Number);
    const [ty, tm] = to.split("-").map(Number);
    const parts: { key: string; a: Date; b: Date }[] = [];
    for (let y = fy, m = fm; (y < ty || (y === ty && m <= tm)) && parts.length < MAX_PERIOD_MONTHS; m === 12 ? ((m = 1), y++) : m++) {
      const { start: ms, end: me } = vnMonthRange(y, m);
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
  const today = vnStartOfDay();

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
                $or: lateTaskAggOr(today),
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
  const startOfDay = vnStartOfDay(now);
  const tomorrow = new Date(startOfDay.getTime() + DAY_MS);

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
    status: { $nin: ["COMPLETED", "CANCELLED"] },
  });

  const overdueTask = await Task.countDocuments({
    ...taskFilter,
    status: { $nin: ["COMPLETED", "CANCELLED"] },
    deadline: { $lt: startOfDay },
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
    status: { $nin: ["COMPLETED", "PENDING_APPROVAL", "CANCELLED"] },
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
    deadline: { $gte: startOfDay, $lt: tomorrow },
    status: { $nin: ["COMPLETED", "CANCELLED"] },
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

export interface LateItemsQuery {
  requesterId: string;
  requesterRole: string;
  userId?: string;
  mode?: string;
  month?: number;
  year?: number;
  from?: string;
  to?: string;
}

/**
 * Danh sách chi tiết các nhiệm vụ và hồ sơ KNHT chậm / không hoàn thành (khớp rule tính treHan).
 * - userId truyền vào → lọc riêng cán bộ đó
 * - không truyền userId: admin/dev xem toàn đơn vị, cán bộ xem của chính mình
 * - mode: "all" (mặc định) | "month" | "year" | "months" | "range"
 */
export const getLateItemsService = async (q: LateItemsQuery) => {
  const isAdmin = q.requesterRole === "admin" || q.requesterRole === "dev";
  const targetUserId = q.userId && Types.ObjectId.isValid(q.userId) ? q.userId : !isAdmin ? q.requesterId : undefined;

  const now = new Date();
  const today = vnStartOfDay(now);

  const mode = q.mode || "all";
  const taskDateMatch: Record<string, unknown> = {};
  let caseDocMatch: Record<string, unknown> = {};
  let caseItemMatch: Record<string, unknown> | null = null;

  if (mode === "month" && q.month && q.year) {
    const { start, end } = vnMonthRange(q.year, q.month);
    taskDateMatch.deadline = { $gte: start, $lt: end };
    caseDocMatch = { caseMonth: q.month, caseYear: q.year };
  } else if (mode === "year" && q.year) {
    const { start, end } = vnYearRange(q.year);
    taskDateMatch.deadline = { $gte: start, $lt: end };
    caseDocMatch = { caseYear: q.year };
  } else if (mode === "months" && q.from && q.to) {
    const [fy, fm] = String(q.from).split("-").map(Number);
    const [ty, tm] = String(q.to).split("-").map(Number);
    if (fy && fm && ty && tm) {
      const start = vnMonthRange(fy, fm).start;
      const end = vnMonthRange(ty, tm).end;
      taskDateMatch.deadline = { $gte: start, $lt: end };
      const months: { caseMonth: number; caseYear: number }[] = [];
      for (let y = fy, m = fm; (y < ty || (y === ty && m <= tm)) && months.length < MAX_PERIOD_MONTHS; m === 12 ? ((m = 1), y++) : m++) {
        months.push({ caseMonth: m, caseYear: y });
      }
      if (months.length) caseDocMatch = { $or: months };
    }
  } else if (mode === "range" && q.from && q.to) {
    const start = vnStartOfDay(q.from);
    const end = new Date(vnStartOfDay(q.to).getTime() + DAY_MS);
    taskDateMatch.deadline = { $gte: start, $lt: end };
    caseItemMatch = { "mainContent.workDate": { $gte: start, $lt: end } };
  }

  const targetObjId = targetUserId ? new Types.ObjectId(targetUserId) : null;

  const taskFilter: Record<string, unknown> = {
    ...taskDateMatch,
    ...(targetObjId ? { "assignments.userId": targetObjId } : {}),
    $or: lateTaskQueryOr(today),
  };

  const [targetUser, rawTasks, rawCases] = await Promise.all([
    targetObjId ? User.findById(targetObjId).select("name avatar rank position role").lean() : Promise.resolve(null),
    Task.find(taskFilter)
      .populate("assignments.userId", "name avatar")
      .populate("createdBy", "name")
      .sort({ deadline: -1 })
      .lean(),
    ProfessionalCase.aggregate([
      { $match: caseDocMatch },
      { $unwind: "$mainContent" },
      ...(caseItemMatch ? [{ $match: caseItemMatch }] : []),
      ...(targetObjId ? [{ $match: { "mainContent.officers": targetObjId } }] : []),
      {
        $match: {
          $or: [
            { "mainContent.progress": "PENDING", "mainContent.submissionDeadline": { $ne: null, $lt: today } },
            {
              "mainContent.completedAt": { $ne: null },
              "mainContent.submissionDeadline": { $ne: null },
              $expr: {
                $gt: [
                  { $dateTrunc: { date: "$mainContent.completedAt", unit: "day", timezone: "Asia/Ho_Chi_Minh" } },
                  { $dateTrunc: { date: "$mainContent.submissionDeadline", unit: "day", timezone: "Asia/Ho_Chi_Minh" } },
                ],
              },
            },
          ],
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "mainContent.officers",
          foreignField: "_id",
          as: "officerDocs",
          pipeline: [{ $project: { name: 1, avatar: 1 } }],
        },
      },
      {
        $project: {
          _id: "$mainContent._id",
          caseId: "$_id",
          caseCode: 1,
          caseMonth: 1,
          caseYear: 1,
          workDate: "$mainContent.workDate",
          content: "$mainContent.content",
          caseType: "$mainContent.caseType",
          ward: "$mainContent.ward",
          progress: "$mainContent.progress",
          submissionDeadline: "$mainContent.submissionDeadline",
          completedAt: "$mainContent.completedAt",
          officers: "$officerDocs",
        },
      },
      { $sort: { submissionDeadline: -1 } },
    ]),
  ]);

  const tasks = rawTasks.map((t: any) => {
    const completedLate = t.status === "COMPLETED";
    const doneAt = t.approvedAt || t.completedAt;
    const endDate = completedLate && doneAt ? new Date(doneAt) : now;
    return {
      _id: t._id,
      title: t.title,
      module: t.module === "GD" ? "GD" : "TM",
      category: t.category,
      level: t.level,
      requestingUnit: t.requestingUnit,
      deadline: t.deadline,
      completedAt: doneAt,
      status: t.status,
      assignments: t.assignments || [],
      createdBy: t.createdBy,
      lateType: completedLate ? ("completed_late" as const) : ("unfinished" as const),
      lateDays: Math.max(1, vnDiffDays(endDate, t.deadline)),
    };
  });

  const cases = rawCases.map((c: any) => {
    const completedLate = c.progress !== "PENDING";
    const endDate = completedLate && c.completedAt ? new Date(c.completedAt) : now;
    return {
      ...c,
      lateType: completedLate ? ("completed_late" as const) : ("unfinished" as const),
      lateDays: Math.max(1, vnDiffDays(endDate, c.submissionDeadline)),
    };
  });

  return {
    user: targetUser,
    tasks,
    cases,
  };
};

export interface CompletedItemsQuery {
  userId?: string;
  mode?: string;
  month?: number;
  year?: number;
  from?: string;
  to?: string;
}

const buildPeriodMatch = (q: Pick<CompletedItemsQuery, "mode" | "month" | "year" | "from" | "to">) => {
  const mode = q.mode || "all";
  const taskDateMatch: Record<string, unknown> = {};
  let caseDocMatch: Record<string, unknown> = {};
  let caseItemMatch: Record<string, unknown> | null = null;

  if (mode === "month" && q.month && q.year) {
    const { start, end } = vnMonthRange(q.year, q.month);
    taskDateMatch.deadline = { $gte: start, $lt: end };
    caseDocMatch = { caseMonth: q.month, caseYear: q.year };
  } else if (mode === "year" && q.year) {
    const { start, end } = vnYearRange(q.year);
    taskDateMatch.deadline = { $gte: start, $lt: end };
    caseDocMatch = { caseYear: q.year };
  } else if (mode === "months" && q.from && q.to) {
    const [fy, fm] = String(q.from).split("-").map(Number);
    const [ty, tm] = String(q.to).split("-").map(Number);
    if (fy && fm && ty && tm) {
      taskDateMatch.deadline = { $gte: vnMonthRange(fy, fm).start, $lt: vnMonthRange(ty, tm).end };
      const months: { caseMonth: number; caseYear: number }[] = [];
      for (let y = fy, m = fm; (y < ty || (y === ty && m <= tm)) && months.length < MAX_PERIOD_MONTHS; m === 12 ? ((m = 1), y++) : m++) {
        months.push({ caseMonth: m, caseYear: y });
      }
      if (months.length) caseDocMatch = { $or: months };
    }
  } else if (mode === "range" && q.from && q.to) {
    const start = vnStartOfDay(q.from);
    const end = new Date(vnStartOfDay(q.to).getTime() + DAY_MS);
    taskDateMatch.deadline = { $gte: start, $lt: end };
    caseItemMatch = { "mainContent.workDate": { $gte: start, $lt: end } };
  }

  return { taskDateMatch, caseDocMatch, caseItemMatch };
};

/**
 * Danh sách chi tiết các nhiệm vụ / hồ sơ ĐÃ HOÀN THÀNH (Tham mưu, Chuyên môn, Giám định)
 * trong kỳ đang xem — phục vụ bảng dưới phần biểu đồ Thống kê (cả tập thể lẫn từng cán bộ).
 * Tiến độ = (ngày hoàn thành - hạn hoàn thành) tính theo ngày lịch VN.
 */
export const getCompletedItemsService = async (q: CompletedItemsQuery) => {
  const targetObjId = q.userId && Types.ObjectId.isValid(q.userId) ? new Types.ObjectId(q.userId) : null;
  const { taskDateMatch, caseDocMatch, caseItemMatch } = buildPeriodMatch(q);

  const DONE_PROGRESS = ["DONE_HANDOVER", "DONE_CONTACTED", "DONE_NOT_CONTACTED"];

  const [rawTasks, rawCases] = await Promise.all([
    Task.find({
      status: "COMPLETED",
      ...taskDateMatch,
      ...(targetObjId ? { "assignments.userId": targetObjId } : {}),
    })
      .select("title module createdAt deadline completedAt approvedAt")
      .sort({ approvedAt: -1, completedAt: -1, createdAt: -1 })
      .lean(),
    ProfessionalCase.aggregate([
      { $match: caseDocMatch },
      { $unwind: "$mainContent" },
      ...(caseItemMatch ? [{ $match: caseItemMatch }] : []),
      ...(targetObjId ? [{ $match: { "mainContent.officers": targetObjId } }] : []),
      { $match: { "mainContent.progress": { $in: DONE_PROGRESS } } },
      {
        $project: {
          _id: "$mainContent._id",
          caseCode: 1,
          caseMonth: 1,
          caseYear: 1,
          workDate: "$mainContent.workDate",
          content: "$mainContent.content",
          submissionDeadline: "$mainContent.submissionDeadline",
          completedAt: "$mainContent.completedAt",
        },
      },
      { $sort: { completedAt: -1, workDate: -1 } },
    ]),
  ]);

  const taskItems = rawTasks.map((t: any) => {
    const doneAt = t.approvedAt || t.completedAt || null;
    const dueDate = t.deadline || null;
    return {
      _id: t._id.toString(),
      kind: (t.module === "GD" ? "GD" : "TM") as "TM" | "GD",
      date: t.createdAt || t.deadline,
      content: t.title,
      dueDate,
      completedAt: doneAt,
      diffDays: dueDate && doneAt ? vnDiffDays(doneAt, dueDate) : null,
    };
  });

  const caseItems = rawCases.map((c: any) => {
    const doneAt = c.completedAt || null;
    const dueDate = c.submissionDeadline || null;
    return {
      _id: c._id.toString(),
      kind: "CM" as const,
      date: c.workDate,
      content: c.content || c.caseCode || "(Không có nội dung)",
      dueDate,
      completedAt: doneAt,
      diffDays: dueDate && doneAt ? vnDiffDays(doneAt, dueDate) : null,
      caseMonth: c.caseMonth,
      caseYear: c.caseYear,
    };
  });

  const items = [...taskItems, ...caseItems].sort(
    (a, b) => new Date(b.completedAt || b.date).getTime() - new Date(a.completedAt || a.date).getTime(),
  );

  return { items };
};
