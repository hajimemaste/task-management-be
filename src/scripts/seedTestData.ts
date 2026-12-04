/**
 * Tạo dữ liệu mẫu giống thật cho VÙNG TEST (tài khoản dev).
 *
 *   npm run seed:test-data            → xoá vùng test cũ rồi tạo lại
 *   npm run seed:test-data -- --clear → chỉ xoá vùng test (không tạo lại)
 *
 * ⚠️ Chỉ chạy khi backend đang chạy trên server đã có testScope.plugin. Backend cũ không lọc isTest
 *    → người dùng thật sẽ thấy dữ liệu mẫu (HS bị nhân đôi, cán bộ mẫu…).
 *
 * - Chỉ đụng tới dữ liệu isTest = true và tài khoản mẫu *@test.local → không ảnh hưởng dữ liệu thật
 * - Mỗi lần chạy: xoá sạch vùng test cũ rồi tạo lại (tài khoản dev đăng nhập được giữ nguyên)
 * - Sinh 3 tháng gần nhất: nhiệm vụ, hồ sơ nghiệp vụ, khám nghiệm tử thi, thông báo
 * - Tài khoản mẫu role = "dev", mật khẩu ngẫu nhiên → không đăng nhập được, chỉ để làm người thực hiện
 */
import "dotenv/config";
import crypto from "node:crypto";
import mongoose, { Types } from "mongoose";
import bcrypt from "bcrypt";
import { User } from "../models/user.model";
import { Task } from "../models/task.model";
import { Notification } from "../models/notification.model";
import { ProfessionalCase } from "../models/professionalCase.model";
import { AutopsyCase } from "../models/autopsyCase.model";

const SEED_DOMAIN = "@test.local";
const MONTHS_BACK = 3;

// ---------- Ngẫu nhiên có hạt giống (chạy lại ra cùng bộ dữ liệu) ----------
let seed = 20261204;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const int = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)];
const pickMany = <T>(arr: readonly T[], n: number): T[] => {
  const copy = [...arr];
  const out: T[] = [];
  while (out.length < n && copy.length) out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0]);
  return out;
};
const chance = (p: number) => rand() < p;

/** Ngày trong tháng lúc h:m (giờ máy chạy script) */
const at = (year: number, month: number, day: number, h = 8, m = 0) => new Date(year, month - 1, day, h, m);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const daysInMonth = (year: number, month: number) => new Date(year, month, 0).getDate();
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// ---------- Dữ liệu nền ----------
const OFFICERS = [
  { name: "Nguyễn Văn Minh", rank: "Đại úy", position: "Đội trưởng", gender: 1 },
  { name: "Trần Thị Thu Hà", rank: "Thượng úy", position: "Phó Đội trưởng", gender: 0 },
  { name: "Lê Hoàng Nam", rank: "Thượng úy", position: "Cán bộ kỹ thuật hình sự", gender: 1 },
  { name: "Phạm Quốc Bảo", rank: "Trung úy", position: "Cán bộ kỹ thuật hình sự", gender: 1 },
  { name: "Võ Thị Ngọc Anh", rank: "Trung úy", position: "Giám định viên", gender: 0 },
  { name: "Đặng Minh Khoa", rank: "Thiếu úy", position: "Cán bộ chụp ảnh hiện trường", gender: 1 },
  { name: "Bùi Thanh Tùng", rank: "Thiếu úy", position: "Cán bộ kỹ thuật hình sự", gender: 1 },
  { name: "Huỳnh Thị Mai", rank: "Trung úy", position: "Cán bộ tổng hợp", gender: 0 },
];

const WARDS = ["Phường Bến Thành", "Phường Tân Định", "Phường Thảo Điền", "Phường 7", "Xã Bình Hưng", "Phường Linh Trung", "Xã Tân Nhựt", "Phường An Lạc"];
const UNITS = ["Công an phường Bến Thành", "Công an phường Tân Định", "Đội CSĐT tội phạm về TTXH", "Đội CSGT", "Công an xã Bình Hưng", "Đội CSĐT tội phạm về ma tuý", "Công an phường An Lạc"];

const TASK_TEMPLATES: { category: string; title: string; description: string }[] = [
  { category: "PARTY", title: "Chuẩn bị báo cáo sinh hoạt chi bộ tháng {m}", description: "Tổng hợp kết quả công tác, dự thảo nghị quyết sinh hoạt chi bộ định kỳ." },
  { category: "PARTY", title: "Hoàn thiện hồ sơ đánh giá đảng viên cuối năm", description: "Thu bản kiểm điểm cá nhân, tổng hợp nhận xét của chi uỷ." },
  { category: "PARTY", title: "Viết bài thu hoạch học tập nghị quyết", description: "Mỗi đồng chí nộp bài thu hoạch theo hướng dẫn của Đảng uỷ." },
  { category: "MASS", title: "Tổ chức hoạt động Đoàn thanh niên tháng {m}", description: "Lên kế hoạch hoạt động tình nguyện, sinh hoạt chuyên đề." },
  { category: "MASS", title: "Chuẩn bị hội thao chào mừng ngày truyền thống", description: "Đăng ký vận động viên, phân công hậu cần, trang phục." },
  { category: "MASS", title: "Thăm hỏi gia đình cán bộ có hoàn cảnh khó khăn", description: "Lập danh sách, chuẩn bị quà và lịch thăm hỏi." },
  { category: "DISCIPLINE", title: "Kiểm tra điều lệnh nội vụ đơn vị", description: "Kiểm tra tác phong, lễ tiết, nội vụ phòng làm việc." },
  { category: "DISCIPLINE", title: "Rà soát quy trình bảo quản vật chứng", description: "Đối chiếu sổ theo dõi vật chứng với thực tế lưu kho." },
  { category: "DISCIPLINE", title: "Tổng hợp báo cáo chấp hành kỷ luật tháng {m}", description: "Báo cáo tình hình chấp hành điều lệnh, kỷ luật của cán bộ." },
  { category: "LOGISTICS", title: "Kiểm kê trang thiết bị khám nghiệm hiện trường", description: "Kiểm tra va li khám nghiệm, đèn chiếu, bộ dụng cụ lấy mẫu." },
  { category: "LOGISTICS", title: "Đề xuất mua bổ sung hoá chất hiện dấu vết", description: "Lập dự trù kinh phí, báo giá từ 3 nhà cung cấp." },
  { category: "LOGISTICS", title: "Bảo dưỡng xe chuyên dụng khám nghiệm", description: "Đưa xe đi bảo dưỡng định kỳ, cập nhật sổ theo dõi." },
  { category: "LOGISTICS", title: "Cập nhật phần mềm quản lý hồ sơ trên máy trạm", description: "Cài đặt bản cập nhật, sao lưu dữ liệu trước khi cập nhật." },
  { category: "OTHER", title: "Tập huấn kỹ năng chụp ảnh hiện trường ban đêm", description: "Chuẩn bị nội dung, thiết bị và địa điểm tập huấn." },
  { category: "OTHER", title: "Tổng hợp số liệu khám nghiệm quý IV", description: "Thống kê số vụ theo loại, theo địa bàn để báo cáo lãnh đạo." },
  { category: "OTHER", title: "Phối hợp diễn tập phương án PCCC tại trụ sở", description: "Phân công lực lượng, kiểm tra bình chữa cháy." },
  { category: "OTHER", title: "Lưu trữ hồ sơ khám nghiệm năm cũ", description: "Sắp xếp, đánh số, bàn giao hồ sơ cho bộ phận lưu trữ." },
];

const CASE_TYPES = ["TNGT", "TNGT", "TNGT", "TNLĐ", "CYGTT", "OTHER_DEATH", "DRUG", "RAPE", "MURDER", "THEFT", "THEFT", "OTHER"] as const;
const CASE_CONTENT: Record<string, { content: string; traces: string }[]> = {
  TNGT: [
    { content: "Khám nghiệm hiện trường vụ va chạm giữa xe máy và ô tô tải", traces: "Vết cày trên mặt đường dài 4,2m; mảnh vỡ đèn xi nhan; vết sơn trên cản trước ô tô" },
    { content: "Khám nghiệm hiện trường vụ xe máy tự gây tai nạn", traces: "Vết trượt lốp 6m; vết máu tại lề đường; mũ bảo hiểm bị vỡ" },
    { content: "Khám nghiệm hiện trường vụ tai nạn giữa 2 xe máy tại giao lộ", traces: "Vết phanh, mảnh nhựa vỡ, vị trí dừng của 2 phương tiện" },
  ],
  TNLĐ: [{ content: "Khám nghiệm hiện trường vụ công nhân rơi từ giàn giáo", traces: "Giàn giáo tầng 3 bị lỏng chốt; vết máu tại vị trí tiếp đất" }],
  CYGTT: [{ content: "Khám nghiệm hiện trường vụ cố ý gây thương tích do mâu thuẫn", traces: "Dao gọt trái cây dính máu; vết máu nhỏ giọt từ cửa ra sân" }],
  OTHER_DEATH: [{ content: "Khám nghiệm hiện trường vụ phát hiện người tử vong tại nhà riêng", traces: "Không phát hiện dấu vết đột nhập; thu giữ vỉ thuốc tại đầu giường" }],
  DRUG: [{ content: "Khám nghiệm hiện trường vụ tàng trữ trái phép chất ma tuý", traces: "Thu giữ 3 gói nilon chứa tinh thể màu trắng, cân tiểu ly, bộ dụng cụ sử dụng" }],
  RAPE: [{ content: "Khám nghiệm hiện trường vụ việc theo đơn trình báo", traces: "Thu giữ quần áo nạn nhân, lấy mẫu dấu vết sinh học" }],
  MURDER: [{ content: "Khám nghiệm hiện trường vụ án giết người", traces: "Vết máu dạng phun trên tường; dấu vết đường vân tay trên tay nắm cửa" }],
  THEFT: [
    { content: "Khám nghiệm hiện trường vụ trộm cắp tài sản tại cửa hàng", traces: "Ổ khoá bị cắt; dấu vết giày trên nền gạch; camera ghi nhận 2 đối tượng" },
    { content: "Khám nghiệm hiện trường vụ mất trộm xe máy", traces: "Dấu vết bẻ khoá cổ xe; mảnh nhựa ốp khoá rơi tại chỗ" },
  ],
  OTHER: [{ content: "Khám nghiệm hiện trường vụ cháy kho hàng", traces: "Điểm cháy đầu tiên gần ổ cắm điện; thu mẫu tro tại 3 vị trí" }],
};
const PROGRESS_DONE = ["DONE_HANDOVER", "DONE_HANDOVER", "DONE_CONTACTED", "DONE_NOT_CONTACTED"] as const;

const CORPSE_FIRST = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Vũ", "Đỗ", "Ngô", "Dương", "Lý"];
const CORPSE_MID = ["Văn", "Thị", "Minh", "Đức", "Thanh", "Hữu", "Ngọc", "Quang"];
const CORPSE_LAST = ["Hùng", "Lan", "Tuấn", "Hoa", "Dũng", "Phương", "Long", "Hạnh", "Sơn", "Thảo", "Phúc", "Vy"];
const AUTOPSY_SUMMARY = [
  "Tử vong do đa chấn thương sau tai nạn giao thông",
  "Tử vong do ngạt nước, phát hiện tại kênh",
  "Tử vong chưa rõ nguyên nhân, trưng cầu giám định",
  "Tử vong do chấn thương sọ não",
  "Tử vong do treo cổ, không phát hiện dấu hiệu tác động",
  "Tử vong do điện giật trong lúc sửa chữa",
];

(async () => {
  const uri = process.env.URL_MONGODB;
  const devEmail = (process.env.DEV_ACCOUNT_EMAIL || "daihung.dev@gmail.com").trim().toLowerCase();
  if (!uri) throw new Error("Thiếu URL_MONGODB trong .env");

  await mongoose.connect(uri);
  console.log("✅ Đã kết nối MongoDB");

  const dev = await User.findOne({ email: devEmail, role: "dev" });
  if (!dev) throw new Error(`Không tìm thấy tài khoản dev ${devEmail}. Chạy npm run setup:dev-account trước.`);
  const devId = dev._id as Types.ObjectId;

  // ---------- 1. Xoá vùng test cũ (chỉ isTest = true) ----------
  console.log("1. Xoá dữ liệu test cũ");
  const db = mongoose.connection.db!;
  for (const model of [Task, Notification, ProfessionalCase, AutopsyCase]) {
    const r = await db.collection(model.collection.name).deleteMany({ isTest: true });
    console.log(`  - ${model.modelName}: ${r.deletedCount}`);
  }
  const removedUsers = await User.deleteMany({ role: "dev", email: { $regex: `${SEED_DOMAIN.replace(".", "\\.")}$` } });
  console.log(`  - Tài khoản mẫu: ${removedUsers.deletedCount}`);

  if (process.argv.includes("--clear")) {
    console.log("🧹 Đã xoá vùng test (--clear), không tạo lại.");
    await mongoose.disconnect();
    process.exit(0);
  }

  // ---------- 2. Cán bộ mẫu ----------
  console.log("2. Tạo cán bộ mẫu");
  const unusable = await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10);
  const officers = await User.insertMany(
    OFFICERS.map((o, i) => ({
      email: `canbo${String(i + 1).padStart(2, "0")}${SEED_DOMAIN}`,
      password: unusable,
      provider: "local",
      isEmailVerified: true,
      status: "approved",
      role: "dev",
      name: o.name,
      rank: o.rank,
      position: o.position,
      gender: o.gender,
      phoneNumber: `09${int(10000000, 99999999)}`,
      dateOfBirth: new Date(int(1985, 2001), int(0, 11), int(1, 28)),
      approvedAt: new Date(),
    })),
  );
  const officerIds = officers.map((o) => o._id as Types.ObjectId);
  const everyone = [devId, ...officerIds];
  console.log(`  - ${officers.length} cán bộ`);

  const now = new Date();
  const today = startOfDay(now);
  const months = Array.from({ length: MONTHS_BACK }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (MONTHS_BACK - 1 - i), 1);
    return { month: d.getMonth() + 1, year: d.getFullYear(), isCurrent: i === MONTHS_BACK - 1 };
  });

  // ---------- 3. Nhiệm vụ ----------
  console.log("3. Tạo nhiệm vụ");
  const tasks: Record<string, unknown>[] = [];
  for (const { month, year, isCurrent } of months) {
    const count = isCurrent ? 18 : 14;
    const lastDay = daysInMonth(year, month);
    for (let i = 0; i < count; i++) {
      const tpl = pick(TASK_TEMPLATES);
      const deadline = at(year, month, int(isCurrent ? Math.max(1, now.getDate() - 6) : 3, lastDay), 17, 0);
      const createdAt = addDays(deadline, -int(4, 12));
      const assignees = pickMany(chance(0.25) ? everyone : officerIds, int(1, 3));
      const isPast = deadline < today;

      // Trạng thái hợp lý theo hạn
      let status: string;
      if (!isPast) status = pick(["ACTIVE", "ACTIVE", "ACTIVE", "PENDING_APPROVAL", "COMPLETED"]);
      else if (isCurrent) status = pick(["OVERDUE", "OVERDUE", "COMPLETED", "PENDING_APPROVAL"]);
      else status = pick(["COMPLETED", "COMPLETED", "COMPLETED", "COMPLETED", "COMPLETED", "OVERDUE", "CANCELLED"]);

      const doneAt = (late: boolean) => addDays(deadline, late ? int(1, 3) : -int(0, 3));
      const completedAt = status === "COMPLETED" ? doneAt(chance(0.15)) : undefined;
      const assignments = assignees.map((userId) => {
        if (status === "COMPLETED" || status === "PENDING_APPROVAL") {
          const at2 = completedAt || addDays(deadline, -int(0, 2));
          return { userId, status: "DONE", acceptedAt: addDays(createdAt, 1), completedAt: at2 };
        }
        if (status === "ACTIVE" || status === "OVERDUE") {
          return chance(0.6)
            ? { userId, status: "ACCEPTED", acceptedAt: addDays(createdAt, int(0, 2)) }
            : { userId, status: "PENDING" };
        }
        return { userId, status: "PENDING" };
      });

      tasks.push({
        isTest: true,
        title: tpl.title.replace("{m}", String(month)),
        description: tpl.description,
        category: tpl.category,
        deadline,
        assignments,
        status,
        createdBy: chance(0.7) ? devId : pick(officerIds),
        ...(status === "COMPLETED" ? { approvedBy: devId, approvedAt: completedAt, completedAt } : {}),
        ...(status === "CANCELLED" ? { cancelledAt: addDays(createdAt, 2) } : {}),
        createdAt: createdAt > now ? addDays(now, -int(0, 3)) : createdAt,
        updatedAt: now,
      });
    }
  }
  // Vài nhiệm vụ tạo mới trong 2 tuần gần đây cho biểu đồ "Nhiệm vụ tạo mới"
  for (let i = 0; i < 10; i++) {
    const tpl = pick(TASK_TEMPLATES);
    const createdAt = addDays(now, -int(0, 13));
    tasks.push({
      isTest: true,
      title: tpl.title.replace("{m}", String(now.getMonth() + 1)),
      description: tpl.description,
      category: tpl.category,
      deadline: addDays(today, int(3, 20)),
      assignments: pickMany(officerIds, int(1, 2)).map((userId) => ({ userId, status: "PENDING" })),
      status: "ACTIVE",
      createdBy: devId,
      createdAt,
      updatedAt: createdAt,
    });
  }
  const insertedTasks = await db.collection(Task.collection.name).insertMany(tasks);
  const taskIds = Object.values(insertedTasks.insertedIds) as Types.ObjectId[];
  console.log(`  - ${tasks.length} nhiệm vụ`);

  // ---------- 4. Hồ sơ nghiệp vụ ----------
  console.log("4. Tạo hồ sơ nghiệp vụ");
  let proCount = 0;
  for (const { month, year, isCurrent } of months) {
    const lastDay = isCurrent ? Math.max(1, now.getDate()) : daysInMonth(year, month);
    const n = isCurrent ? Math.max(6, int(8, 12)) : int(12, 18);
    const items = Array.from({ length: n }, () => {
      const caseType = pick(CASE_TYPES);
      const tpl = pick(CASE_CONTENT[caseType]);
      const workDate = at(year, month, int(1, lastDay), int(6, 22), pick([0, 15, 30, 45]));
      const deadline = addDays(startOfDay(workDate), int(5, 15));
      const pending = isCurrent ? chance(0.55) : chance(0.1);
      const completedAt = pending ? undefined : addDays(deadline, chance(0.15) ? int(1, 4) : -int(0, 4));
      const imageCount = chance(0.8) ? int(8, 60) : 0;
      return {
        _id: new Types.ObjectId(),
        workDate,
        content: `${tpl.content} tại ${pick(WARDS)}`,
        traces: tpl.traces,
        officers: pickMany(officerIds, int(1, 3)),
        caseType,
        unit: pick(UNITS),
        note: chance(0.3) ? "Đã trưng cầu giám định" : "",
        progress: pending ? "PENDING" : pick(PROGRESS_DONE),
        imageCount,
        hasImages: imageCount > 0,
        submissionDeadline: deadline,
        participants: chance(0.5) ? "Viện kiểm sát nhân dân, Cơ quan CSĐT" : "",
        completedAt,
        createdBy: chance(0.6) ? devId : pick(officerIds),
        createdAt: workDate,
        updatedAt: now,
      };
    }).sort((a, b) => a.workDate.getTime() - b.workDate.getTime());
    proCount += items.length;
    await db.collection(ProfessionalCase.collection.name).insertOne({
      isTest: true,
      caseMonth: month,
      caseYear: year,
      caseCode: `HS-${String(month).padStart(2, "0")}-${year}`,
      mainContent: items,
      createdAt: at(year, month, 1),
      updatedAt: now,
    });
  }
  console.log(`  - ${proCount} hồ sơ trong ${months.length} tháng`);

  // ---------- 5. Khám nghiệm tử thi ----------
  console.log("5. Tạo khám nghiệm tử thi");
  let auCount = 0;
  for (const { month, year, isCurrent } of months) {
    const lastDay = isCurrent ? Math.max(1, now.getDate()) : daysInMonth(year, month);
    const n = isCurrent ? int(3, 5) : int(6, 9);
    const items = Array.from({ length: n }, () => {
      const executionDate = at(year, month, int(1, lastDay), int(7, 20), pick([0, 30]));
      const form = chance(0.6) ? "EXTERNAL" : "INTERNAL";
      return {
        _id: new Types.ObjectId(),
        executionDate,
        corpseName: `${pick(CORPSE_FIRST)} ${pick(CORPSE_MID)} ${pick(CORPSE_LAST)}`,
        birthYear: int(1950, 2005),
        form,
        timeCategory: pick(["UNDER_48H", "UNDER_48H", "UNDER_48H", "FROM_48H_TO_7D", "OVER_7D"]),
        summary: pick(AUTOPSY_SUMMARY),
        officers: pickMany(officerIds, int(1, 2)),
        hasAssignment: chance(0.85),
        unit: pick(UNITS),
        paymentAmount: form === "INTERNAL" ? pick([3_500_000, 4_000_000, 5_000_000]) : pick([1_500_000, 2_000_000, 2_500_000]),
        paymentStatus: isCurrent ? (chance(0.35) ? "PAID" : "UNPAID") : chance(0.85) ? "PAID" : "UNPAID",
        participants: "Giám định viên pháp y, đại diện gia đình",
        createdBy: devId,
        createdAt: executionDate,
        updatedAt: now,
      };
    }).sort((a, b) => a.executionDate.getTime() - b.executionDate.getTime());
    auCount += items.length;
    await db.collection(AutopsyCase.collection.name).insertOne({
      isTest: true,
      caseMonth: month,
      caseYear: year,
      caseCode: `HS-${String(month).padStart(2, "0")}-${year}`,
      mainContent: items,
      createdAt: at(year, month, 1),
      updatedAt: now,
    });
  }
  console.log(`  - ${auCount} vụ trong ${months.length} tháng`);

  // ---------- 6. Thông báo ----------
  console.log("6. Tạo thông báo");
  const cur = months[months.length - 1];
  const recentTasks = tasks.slice(-24).map((t, i) => ({ ...t, _id: taskIds[taskIds.length - 24 + i] }));
  const notifTemplates = [
    (t: Record<string, unknown>) => ({ type: "TASK_ASSIGNED", title: "Bạn được giao nhiệm vụ mới", body: String(t.title), data: { taskId: String(t._id) } }),
    (t: Record<string, unknown>) => ({ type: "TASK_NEED_APPROVAL", title: "Nhiệm vụ chờ phê duyệt", body: `"${t.title}" đã được báo cáo hoàn thành`, data: { taskId: String(t._id) } }),
    (t: Record<string, unknown>) => ({ type: "TASK_REMINDER", title: "Nhắc hạn nhiệm vụ", body: `"${t.title}" sắp đến hạn`, data: { taskId: String(t._id) } }),
    (t: Record<string, unknown>) => ({ type: "TASK_APPROVED", title: "Nhiệm vụ đã được phê duyệt", body: String(t.title), data: { taskId: String(t._id) } }),
    (t: Record<string, unknown>) => ({ type: "TASK_ACCEPTED", title: "Cán bộ đã nhận nhiệm vụ", body: String(t.title), data: { taskId: String(t._id) } }),
  ];
  const notifications: Record<string, unknown>[] = [];
  for (let i = 0; i < 26; i++) {
    const createdAt = new Date(now.getTime() - int(5, 60 * 24 * 12) * 60_000);
    let n: { type: string; title: string; body: string; data: Record<string, unknown> };
    if (i % 5 === 3) {
      n = { type: "PROFESSIONAL_CREATED", title: "Hồ sơ nghiệp vụ mới", body: `Đã thêm hồ sơ vào HS-${String(cur.month).padStart(2, "0")}-${cur.year}`, data: { month: cur.month, year: cur.year } };
    } else if (i % 7 === 5) {
      n = { type: "AUTOPSY_CREATED", title: "Khám nghiệm tử thi mới", body: "Đã thêm 1 vụ khám nghiệm tử thi", data: { month: cur.month, year: cur.year } };
    } else if (i % 9 === 8) {
      n = { type: "PROFESSIONAL_DEADLINE_SET", title: "Đặt hạn nộp hồ sơ", body: "Hồ sơ của bạn đã được đặt hạn nộp", data: { month: cur.month, year: cur.year } };
    } else {
      n = pick(notifTemplates)(pick(recentTasks));
    }
    const recipient = i < 16 ? devId : pick(officerIds);
    notifications.push({ isTest: true, userId: recipient, ...n, isRead: i > 5 && chance(0.6), createdAt, updatedAt: createdAt });
  }
  await db.collection(Notification.collection.name).insertMany(notifications);
  console.log(`  - ${notifications.length} thông báo`);

  console.log("🎉 Xong. Đăng nhập tài khoản dev để xem dữ liệu mẫu.");
  await mongoose.disconnect();
  process.exit(0);
})().catch(async (err) => {
  console.error("❌", err.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
