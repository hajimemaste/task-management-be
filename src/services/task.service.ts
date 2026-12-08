import { Types } from "mongoose";
import { assertNotMaster } from "../utils/master";
import { Task } from "../models/task.model";
import { ApiError } from "../utils/ApiError";
import { sendNotificationToMany } from "./notification.service";
import { deleteFolder, renameFolderService } from "./dropbox.service";
import { User } from "../models/user.model";
import { Notification } from "../models/notification.model";
import { toEndOfDay } from "../utils/toEndOfDay";
import { assertEditable, assertOpenDate } from "./archive.service";
import {
  GD_CATEGORIES,
  TASK_LEVELS,
  TM_CATEGORIES,
  TaskModule,
} from "../interfaces/task.interface";

// =======================
// 🔹 Module TM (tham mưu, tổng hợp) / GD (trợ lý giám định)
// =======================

export const parseModule = (raw: unknown): TaskModule | undefined =>
  raw === "TM" || raw === "GD" ? raw : undefined;

/** Điều kiện lọc theo module — task cũ không có trường module được tính là TM */
export const moduleMatch = (module?: TaskModule) => {
  if (module === "GD") return { module: "GD" };
  if (module === "TM") return { module: { $ne: "GD" } };
  return {};
};

/** Kiểm tra loại công tác / cấp tham mưu / đơn vị trưng cầu theo module */
const normalizeModuleFields = ({
  module,
  category,
  level,
  requestingUnit,
}: {
  module: TaskModule;
  category: any;
  level?: any;
  requestingUnit?: any;
}) => {
  const categories: readonly string[] =
    module === "GD" ? GD_CATEGORIES : TM_CATEGORIES;

  if (!categories.includes(category)) {
    throw new ApiError(
      400,
      module === "GD" ? "Lĩnh vực giám định không hợp lệ" : "Loại công tác không hợp lệ",
    );
  }

  if (module === "GD") {
    const unit = typeof requestingUnit === "string" ? requestingUnit.trim() : "";
    if (unit.length > 200) {
      throw new ApiError(400, "Đơn vị trưng cầu tối đa 200 ký tự");
    }
    return { category, level: undefined, requestingUnit: unit || undefined };
  }

  if (level && !(TASK_LEVELS as readonly string[]).includes(level)) {
    throw new ApiError(400, "Cấp tham mưu không hợp lệ");
  }
  return { category, level: level || undefined, requestingUnit: undefined };
};
// =======================
// 🔹 1. Tạo task (Admin)
// =======================

export const createTask = async ({
  title,
  description,
  category,
  deadline,
  attachments,
  userIds,
  userId,
  module: rawModule,
  level,
  requestingUnit,
}: any) => {
  const module: TaskModule = parseModule(rawModule) ?? "TM";
  const extra = normalizeModuleFields({ module, category, level, requestingUnit });

  if (!userIds?.length) {
    throw new ApiError(400, "Phải chọn ít nhất 1 người");
  }
  await assertNotMaster(userIds);

  if (!title || !title.trim()) {
    throw new ApiError(400, "Tên nhiệm vụ không được để trống");
  }

  const cleanTitle = title.trim();

  if (cleanTitle.length < 3) {
    throw new ApiError(400, "Tên nhiệm vụ phải ít nhất 3 ký tự");
  }

  if (cleanTitle.length > 200) {
    throw new ApiError(400, "Tên nhiệm vụ tối đa 200 ký tự");
  }

  const existed = await Task.findOne({
    title: { $regex: `^${cleanTitle}$`, $options: "i" },
    createdBy: userId,
  });

  if (existed) {
    throw new ApiError(400, "Tên nhiệm vụ đã tồn tại");
  }

  // Không giao việc có hạn nằm trong năm đã chốt sổ
  await assertOpenDate(toEndOfDay(deadline));

  const assignments = userIds.map((id: string) => ({
    userId: new Types.ObjectId(id),
    status: "PENDING",
  }));

  const task = await Task.create({
    title,
    description,
    module,
    ...extra,
    deadline: toEndOfDay(deadline),
    attachments,
    assignments,
    createdBy: userId,
  });

  // 🔔 notify user
  await sendNotificationToMany({
    userIds,
    title:
      module === "GD" ? "Bạn được giao việc giám định" : "Bạn được giao nhiệm vụ",
    body: title,
    type: "TASK_ASSIGNED",
    data: { taskId: task._id.toString() },
  });

  return task;
};

// =======================
// 🔹 2. User nhận task
// =======================

export const acceptTask = async ({
  taskId,
  userId,
}: {
  taskId: string;
  userId: string;
}) => {
  const task = await Task.findById(taskId);

  const user = await User.findById(userId).select("name");

  if (!task) throw new ApiError(404, "Task không tồn tại");

  const assignment = task.assignments.find(
    (a) => a.userId.toString() === userId,
  );

  if (!assignment) throw new ApiError(403, "Bạn không thuộc task này");

  // ⚠️ tránh accept nhiều lần
  if (assignment.status !== "PENDING") {
    throw new ApiError(400, "Task đã được nhận trước đó");
  }

  assignment.status = "ACCEPTED";
  assignment.acceptedAt = new Date();

  await task.save();

  // =======================
  // 🔔 Notify Admin
  // =======================

  const userName = user?.name || "Nhân viên";

  await sendNotificationToMany({
    userIds: [task.createdBy.toString()],
    title: `${userName} đã nhận nhiệm vụ`,
    body: `${task.title}`,
    type: "TASK_ACCEPTED",
    data: {
      taskId: task._id.toString(),
      type: "TASK_ACCEPTED",
      acceptedBy: userId,
    },
  });

  return task;
};

// =======================
// 🔹 3. User hoàn thành
// =======================

export const completeTaskByUser = async ({
  taskId,
  userId,
}: {
  taskId: string;
  userId: string;
}) => {
  const task = await Task.findById(taskId);

  if (!task) {
    throw new ApiError(404, "Task không tồn tại");
  }

  const assignment = task.assignments.find(
    (a) => a.userId.toString() === userId,
  );

  if (!assignment) {
    throw new ApiError(403, "Không có quyền");
  }

  // ⚠️ phải accept trước
  if (assignment.status !== "ACCEPTED") {
    throw new ApiError(400, "Bạn chưa nhận nhiệm vụ");
  }

  // ⚠️ tránh bấm nhiều lần (nhiệm vụ quá hạn vẫn được báo cáo hoàn thành — tính là trễ hạn)
  if (task.status !== "ACTIVE" && task.status !== "OVERDUE") {
    throw new ApiError(400, "Task không ở trạng thái hợp lệ");
  }

  // =======================
  // 🔥 chuyển sang chờ duyệt
  // =======================

  const now = new Date();

  assignment.status = "DONE";
  assignment.completedAt = now;

  task.status = "PENDING_APPROVAL";
  task.completedAt = now;

  await task.save();

  // =======================
  // 🔔 notify admin
  // =======================

  await sendNotificationToMany({
    userIds: [task.createdBy.toString()],
    title: "Nhiệm vụ đã hoàn thành đang đợi duyệt",
    body: task.title,
    type: "TASK_DONE",
    data: {
      taskId: task._id.toString(),
      type: "TASK_DONE",
      completedBy: userId,
    },
  });

  return task;
};

// =======================
// 🔹 4. Admin duyệt task
// =======================

export const approveTask = async ({ taskId, adminId }: any) => {
  const task = await Task.findById(taskId);

  if (!task) throw new ApiError(404, "Task không tồn tại");

  if (task.status !== "PENDING_APPROVAL") {
    throw new ApiError(400, "Task chưa sẵn sàng để duyệt");
  }

  task.status = "COMPLETED";
  task.approvedBy = adminId;
  task.approvedAt = new Date();

  await task.save();

  // 🔔 báo cho người được giao + người tạo (admin được gửi kèm trong sendNotificationToMany)
  await sendNotificationToMany({
    userIds: [
      ...new Set([
        ...task.assignments.map((a) => a.userId.toString()),
        task.createdBy.toString(),
      ]),
    ],
    title: "Nhiệm vụ đã hoàn thành và được duyệt",
    body: task.title,
    type: "TASK_APPROVED",
    data: {
      taskId: task._id.toString(),
      type: "TASK_APPROVED",
    },
  });

  return task;
};

// =======================
// 🔹 5. Huỷ task
// =======================

export const deleteTask = async ({ taskId, adminId }: any) => {
  const task = await Task.findById(taskId);

  if (!task) throw new ApiError(404, "Task không tồn tại");

  // 👉 admin được xoá task ở mọi trạng thái — trừ việc đã hoàn thành của năm đã chốt sổ
  await assertEditable(task.deadline, { remove: true, unfinished: task.status !== "COMPLETED" });

  const userIds = task.assignments.map((a) => a.userId.toString());

  // 🔥 xoá folder Dropbox trước (nếu có)
  try {
    if (task.attachments) {
      await deleteFolder(task.attachments);
    }
  } catch (err) {
    console.error("❌ Xoá folder Dropbox lỗi:", err);
    // 👉 không throw để không block xoá task
  }

  // 👉 xoá hẳn khỏi DB → không còn xuất hiện trong danh sách / thống kê / dashboard
  await Task.deleteOne({ _id: taskId });

  // 👉 xoá các thông báo cũ trỏ tới task này (tránh link tới task không còn tồn tại)
  await Notification.deleteMany({ "data.taskId": taskId.toString() });

  // 🔔 notification
  await sendNotificationToMany({
    userIds,
    title: "Nhiệm vụ đã bị xoá",
    body: task.title,
    type: "SYSTEM",
    // không kèm taskId: nhiệm vụ đã xoá, bấm vào thông báo không mở được
    data: {},
  });

  return { success: true };
};

// =======================
// 🔹 6. Lấy task của user
// =======================

export const getMyTasks = async (
  userId: string,
  month?: number,
  year?: number,
  module?: TaskModule,
) => {
  const currentMonth = new Date().getMonth() + 1; // 1 -> 12
  const filterMonth = month || currentMonth;
  const filterYear = year || new Date().getFullYear();

  const tasks = await Task.aggregate([
    {
      $match: {
        "assignments.userId": new Types.ObjectId(userId),
        ...moduleMatch(module),
      },
    },
    {
      $match: {
        $expr: {
          $and: [
            {
              $eq: [
                {
                  $month: {
                    date: "$deadline",
                    timezone: "Asia/Ho_Chi_Minh",
                  },
                },
                filterMonth,
              ],
            },
            {
              $eq: [
                {
                  $year: {
                    date: "$deadline",
                    timezone: "Asia/Ho_Chi_Minh",
                  },
                },
                filterYear,
              ],
            },
          ],
        },
      },
    },
    // 🔥 priority mới
    {
      $addFields: {
        priority: {
          $switch: {
            branches: [
              { case: { $eq: ["$status", "OVERDUE"] }, then: 0 },
              { case: { $eq: ["$status", "PENDING_APPROVAL"] }, then: 1 },
              { case: { $eq: ["$status", "ACTIVE"] }, then: 2 },
            ],
            default: 3,
          },
        },
      },
    },

    {
      $sort: {
        priority: 1,
        deadline: 1,
        updatedAt: -1,
      },
    },
  ]);

  return Task.populate(tasks, {
    path: "assignments.userId",
    select: "name",
  });
};

// =======================
// 🔹 7. Admin lấy tất cả
// =======================

export const getAllTasks = async (
  month?: number,
  year?: number,
  module?: TaskModule,
) => {
  const currentMonth = new Date().getMonth() + 1; // 1 -> 12
  const filterMonth = month || currentMonth;
  const filterYear = year || new Date().getFullYear();

  const tasks = await Task.aggregate([
    { $match: moduleMatch(module) },
    {
      $match: {
        $expr: {
          $and: [
            {
              $eq: [
                {
                  $month: {
                    date: "$deadline",
                    timezone: "Asia/Ho_Chi_Minh",
                  },
                },
                filterMonth,
              ],
            },
            {
              $eq: [
                {
                  $year: {
                    date: "$deadline",
                    timezone: "Asia/Ho_Chi_Minh",
                  },
                },
                filterYear,
              ],
            },
          ],
        },
      },
    },
    {
      $addFields: {
        priority: {
          $switch: {
            branches: [
              { case: { $eq: ["$status", "OVERDUE"] }, then: 0 },
              { case: { $eq: ["$status", "PENDING_APPROVAL"] }, then: 1 },
              { case: { $eq: ["$status", "ACTIVE"] }, then: 2 },
            ],
            default: 3,
          },
        },
      },
    },
    {
      $sort: {
        priority: 1,
        deadline: 1,
        updatedAt: -1,
      },
    },
  ]);

  return Task.populate(tasks, {
    path: "assignments.userId",
    select: "name",
  });
};
// =======================
// 🔹 8. Filter (admin)
// =======================

export const filterTasks = async ({
  status,
  category,
  userId,
  fromDate,
  toDate,
  module,
  includeOpen,
}: any) => {
  const query: any = { ...moduleMatch(module) };

  if (status) query.status = status;
  if (category) query.category = category;

  if (userId) {
    query["assignments.userId"] = new Types.ObjectId(userId);
  }

  if (fromDate || toDate) {
    const deadline: any = {};

    if (fromDate) {
      const [y, m, d] = fromDate.split("-").map(Number);
      deadline.$gte = new Date(y, m - 1, d, 0, 0, 0, 0);
    }

    if (toDate) {
      const [y, m, d] = toDate.split("-").map(Number);
      deadline.$lte = new Date(y, m - 1, d, 23, 59, 59, 999);
    }

    // includeOpen: thêm mọi việc CHƯA XONG ngoài khoảng ngày (màn "Cả năm" chỉ cần 1 lần gọi)
    if (includeOpen && !status) query.$or = [{ deadline }, { status: { $in: ["ACTIVE", "OVERDUE", "PENDING_APPROVAL"] } }];
    else query.deadline = deadline;
  }

  return Task.find(query).sort({ deadline: 1 });
};

/** Tên nhiệm vụ theo thư mục đính kèm (trang Tệp đính kèm) — chỉ 2 trường, nhẹ hơn tải toàn bộ nhiệm vụ */
export const getAttachmentTitles = async () => {
  return Task.find({ attachments: { $nin: [null, ""] } })
    .select("title attachments")
    .lean();
};

// =======================
// 🔹 9. Lấy chi tiết task
// =======================

const getId = (val: any) => {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (val._id) return val._id.toString();
  return val.toString();
};

export const getTaskDetail = async ({
  taskId,
  userId,
}: {
  taskId: string;
  userId: string;
}) => {
  const task = await Task.findById(taskId)
    .populate("assignments.userId", "name avatar")
    .populate("createdBy", "name");

  if (!task) {
    throw new ApiError(404, "Task không tồn tại");
  }

  // 🔥 lấy user để check role
  const user = await User.findById(userId).select("role");

  if (!user) {
    throw new ApiError(404, "User không tồn tại");
  }

  // dev = quyền admin trong vùng test (task đã được lọc theo vùng bởi testScope.plugin)
  const isAdmin = user.role === "admin" || user.role === "dev";

  const isAssigned = task.assignments.some((a) => getId(a.userId) === userId);

  const isOwner = getId(task.createdBy) === userId;

  // ✅ cho admin bypass
  if (!isAdmin && !isAssigned && !isOwner) {
    throw new ApiError(403, "Không có quyền xem task này");
  }

  return task;
};

// =======================
// 🔹 10. Cập nhật task
// =======================

export const updateTask = async ({
  taskId,
  userId,
  role,
  title,
  description,
  category,
  deadline,
  attachments,
  userIds,
  level,
  requestingUnit,
}: any) => {
  const task = await Task.findById(taskId);

  if (!task) throw new ApiError(404, "Task không tồn tại");

  // 🔐 Chỉ admin/dev, người tạo hoặc người được giao mới được sửa
  const isAdmin = role === "admin" || role === "dev";
  const isOwner = task.createdBy?.toString() === userId;
  const isAssigned = task.assignments.some(
    (a) => a.userId.toString() === userId,
  );

  if (!isAdmin && !isOwner && !isAssigned) {
    throw new ApiError(403, "Không có quyền sửa nhiệm vụ này");
  }

  // =======================
  // 🔥 1. VALIDATE
  // =======================
  // Nhiệm vụ quá hạn vẫn sửa được (vd. gia hạn) — trạng thái được tính lại theo hạn mới bên dưới
  if (task.status !== "ACTIVE" && task.status !== "OVERDUE") {
    throw new ApiError(400, "Nhiệm vụ ở trạng thái này không được cập nhật");
  }

  if (!title || !title.trim()) {
    throw new ApiError(400, "Tên nhiệm vụ không được để trống");
  }

  if (!userIds?.length) {
    throw new ApiError(400, "Phải chọn ít nhất 1 người");
  }

  const cleanTitle = title.trim();

  if (cleanTitle.length < 3) {
    throw new ApiError(400, "Tên nhiệm vụ phải ít nhất 3 ký tự");
  }

  if (cleanTitle.length > 200) {
    throw new ApiError(400, "Tên nhiệm vụ tối đa 200 ký tự");
  }

  await assertNotMaster(userIds, task.assignments.map((a) => a.userId));

  const existed = await Task.findOne({
    _id: { $ne: taskId },
    title: { $regex: `^${cleanTitle}$`, $options: "i" },
    createdBy: userId,
  });

  if (existed) {
    throw new ApiError(400, "Tên nhiệm vụ đã tồn tại");
  }

  // =======================
  // 🔥 2. RENAME FOLDER (nếu attachments đổi)
  // =======================
  if (attachments && task.attachments && attachments !== task.attachments) {
    try {
      await renameFolderService(task.attachments, attachments);
    } catch (err) {
      console.error("❌ Rename folder lỗi:", err);
      throw new ApiError(500, "Không thể đổi tên thư mục");
    }
  }

  // =======================
  // 🔥 3. UPDATE BASIC INFO
  // =======================
  // module không đổi khi sửa; app mobile bản cũ không gửi level/requestingUnit → giữ nguyên giá trị cũ
  const module: TaskModule = task.module === "GD" ? "GD" : "TM";
  const extra = normalizeModuleFields({
    module,
    category,
    level: level === undefined ? task.level : level,
    requestingUnit: requestingUnit === undefined ? task.requestingUnit : requestingUnit,
  });

  task.title = title;
  task.description = description;
  task.category = extra.category;
  task.level = extra.level;
  task.requestingUnit = extra.requestingUnit;
  task.attachments = attachments;

  // =======================
  // 🔥 3.1 UPDATE STATUS BY DEADLINE
  // =======================

  if (deadline) {
    const deadlineDate = toEndOfDay(deadline);

    // Gia hạn sang năm mới thì được; dời hạn VÀO năm đã chốt sổ thì không
    if (deadlineDate.getTime() !== new Date(task.deadline).getTime()) {
      await assertOpenDate(deadlineDate);
    }

    task.deadline = deadlineDate;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const deadlineOnly = new Date(deadlineDate);
    deadlineOnly.setHours(0, 0, 0, 0);

    if (deadlineOnly.getTime() < today.getTime()) {
      task.status = "OVERDUE";
    } else {
      task.status = "ACTIVE";
    }
  }
  // =======================
  // 🔥 4. HANDLE ASSIGNMENTS
  // =======================

  const incomingSet = new Set(userIds);

  // 🔥 1. REMOVE user không còn trong list
  task.assignments = task.assignments.filter((a) =>
    incomingSet.has(a.userId.toString()),
  );

  // 🔥 2. ADD user mới
  const currentIds = task.assignments.map((a) => a.userId.toString());

  const newAssignments = userIds
    .filter((id: string) => !currentIds.includes(id))
    .map((id: string) => ({
      userId: new Types.ObjectId(id),
      status: "PENDING",
    }));

  task.assignments.push(...newAssignments);

  await task.save();

  // =======================
  // 🔥 5. REALTIME
  // =======================
  const allUserIds = task.assignments.map((a) => a.userId.toString());

  // =======================
  // 🔔 6. NOTIFY USER
  // =======================
  await sendNotificationToMany({
    userIds: allUserIds,
    title: "Nhiệm vụ đã được cập nhật",
    body: task.title,
    type: "TASK_UPDATED",
    data: {
      taskId: task._id.toString(),
      type: "TASK_UPDATED",
    },
  });

  return task;
};
