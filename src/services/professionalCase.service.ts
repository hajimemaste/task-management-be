import mongoose, { Types } from "mongoose";
import { assertNotMaster } from "../utils/master";
import { ProfessionalCase } from "../models/professionalCase.model";
import {
  CASE_TYPES,
  CASE_TYPE_LABEL,
  CASE_INVOLVEMENT_LABEL,
  CASE_PROGRESS_LABEL,
  CaseInvolvement,
  CaseProgress,
  ICaseItem,
  PROCEDURES,
  PROCEDURE_LABEL,
  Procedure,
} from "../interfaces/professionalCase.interface";
import { ApiError } from "../utils/ApiError";
import { pickFields } from "../utils/pick";
import { sendNotificationToMany } from "../services/notification.service";
import ExcelJS from "exceljs";
import { User } from "../models/user.model";
import { assertEditable, assertOpenDate } from "./archive.service";
import { DAY_MS, formatVnDate, vnParts, vnStartOfDay } from "../utils/vnDate";

const DEFAULT_DEADLINE_DAYS = 5;

/**
 * Tab Chuyên môn chỉ dùng 20 loại vụ cố định — loại vụ thêm mới ở tab Số liệu CAX KHÔNG đồng bộ sang đây
 * (khách yêu cầu 2026-12-08). Model không dùng enum để bản ghi cũ (nếu có mã CUSTOM_n) vẫn lưu được.
 */
const assertCaseType = (code: unknown) => {
  if (typeof code !== "string" || !(CASE_TYPES as readonly string[]).includes(code)) {
    throw new ApiError(400, "Loại vụ việc không hợp lệ");
  }
};

/** Thủ tục thực hiện: mảng mã hợp lệ, bỏ trùng */
const normalizeProcedures = (v: unknown): Procedure[] => {
  if (v === null) return [];
  if (!Array.isArray(v) || v.some((x) => !(PROCEDURES as readonly string[]).includes(x))) {
    throw new ApiError(400, "Thủ tục thực hiện không hợp lệ");
  }
  return [...new Set(v as Procedure[])];
};

/** Field client được phép gửi khi thêm / sửa dòng (không có createdBy, completedAt, submissionDeadline...) */
const ITEM_FIELDS = [
  "workDate",
  "content",
  "traces",
  "officers",
  "caseType",
  "procedures",
  "involvement",
  "recordOfficers",
  "unit",
  "note",
  "progress",
  "imageCount",
  "hasImages",
  "participants",
  "ward",
] as const;

// =======================
// 🔹 1. Lấy hồ sơ theo ID
// =======================

export const getCaseById = async (id: string) => {
  const doc = await ProfessionalCase.findById(id).populate(
    "mainContent.officers",
    "name",
  );

  if (!doc) {
    throw new ApiError(404, "Hồ sơ không tồn tại");
  }

  // 🔥 sort mới nhất trước (theo workDate)
  doc.mainContent.sort(
    (a, b) => new Date(b.workDate).getTime() - new Date(a.workDate).getTime(),
  );

  return doc;
};

// =======================
// 🔹 2. Lấy toàn bộ hồ sơ
// =======================

export const getAllCases = async (year?: number) => {
  const now = new Date();

  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();

  // =======================
  // 🔹 1. Check tồn tại
  // =======================

  const existed = await ProfessionalCase.findOne({
    caseMonth: currentMonth,
    caseYear: currentYear,
  });

  // =======================
  // 🔹 2. Nếu chưa có → tạo mới
  // =======================

  if (!existed) {
    const caseCode = `HS-${currentMonth
      .toString()
      .padStart(2, "0")}-${currentYear}`;

    await ProfessionalCase.create({
      caseMonth: currentMonth,
      caseYear: currentYear,
      caseCode,
      mainContent: [],
    });
  }

  // =======================
  // 🔹 3. Trả về toàn bộ list
  // =======================

  // Web gửi ?year= để chỉ tải 1 năm (đỡ nặng khi dữ liệu nhiều năm); app mobile cũ không gửi → trả tất cả
  return ProfessionalCase.find(year ? { caseYear: year } : {})
    .sort({ caseYear: -1, caseMonth: -1 })
    .lean();
};

// =======================
// 🔹 3. Tạo hồ sơ (manual)
// =======================

export const createCase = async ({
  caseMonth,
  caseYear,
}: {
  caseMonth: number;
  caseYear: number;
}) => {
  const existed = await ProfessionalCase.findOne({
    caseMonth,
    caseYear,
  });

  if (existed) {
    throw new ApiError(400, "Hồ sơ tháng này đã tồn tại");
  }

  const caseCode = `HS-${caseMonth.toString().padStart(2, "0")}-${caseYear}`;

  return ProfessionalCase.create({
    caseMonth,
    caseYear,
    caseCode,
    mainContent: [],
  });
};

// =======================
// 🔹 4. Lấy hoặc tạo hồ sơ theo tháng
// =======================

export const getOrCreateMonthlyCase = async (date: Date) => {
  const { month, year } = vnParts(date);

  let doc = await ProfessionalCase.findOne({
    caseMonth: month,
    caseYear: year,
  });

  if (!doc) {
    doc = await createCase({
      caseMonth: month,
      caseYear: year,
    });
  }

  return doc;
};

// =======================
// 🔹 5. Thêm dòng
// =======================

export const addCaseItem = async ({
  workDate,
  data,
  userId,
  userRole,
}: {
  workDate: Date;
  data: Partial<ICaseItem> & { submissionDeadline?: string | Date | null };
  userId: string;
  userRole?: string;
}) => {
  const isAdmin = userRole === "admin" || userRole === "dev";
  const rawDeadline = data?.submissionDeadline;
  data = pickFields(data, ITEM_FIELDS) as Partial<ICaseItem>;

  if (!workDate) {
    throw new ApiError(400, "Thiếu ngày làm");
  }

  await assertOpenDate(workDate);
  assertCaseType(data.caseType);
  if (data.procedures !== undefined) data.procedures = normalizeProcedures(data.procedures);

  if (!data.officers || !Array.isArray(data.officers)) {
    throw new ApiError(400, "Danh sách cán bộ không hợp lệ");
  }
  await assertNotMaster([
    ...data.officers,
    ...(data.recordOfficers?.report || []),
    ...(data.recordOfficers?.diagram || []),
    ...(data.recordOfficers?.photos || []),
  ]);

  // =======================
  // 🔹 1. Lấy hồ sơ tháng
  // =======================
  const doc = await getOrCreateMonthlyCase(workDate);

  const DONE_PROGRESS = [
    "DONE_HANDOVER",
    "DONE_CONTACTED",
    "DONE_NOT_CONTACTED",
  ];

  const isDone = data.progress && DONE_PROGRESS.includes(data.progress);

  const defaultDeadline = new Date(vnStartOfDay(workDate).getTime() + DEFAULT_DEADLINE_DAYS * DAY_MS);
  const submissionDeadline =
    isAdmin && rawDeadline ? vnStartOfDay(rawDeadline) : defaultDeadline;

  const newItem = {
    ...data,
    workDate,
    submissionDeadline,
    createdBy: new Types.ObjectId(userId),
    completedAt: isDone ? new Date() : undefined,
  };

  // =======================
  // 🔹 2. Lưu DB
  // =======================
  const updatedDoc = await ProfessionalCase.findByIdAndUpdate(
    doc._id,
    {
      $push: { mainContent: newItem },
    },
    { new: true },
  );

  if (!updatedDoc) {
    throw new ApiError(500, "Tạo dòng dữ liệu thất bại");
  }

  // =======================
  // 🔔 3. Gửi notification
  // =======================

  const officers = data.officers.map((id) => id.toString());

  // ❌ loại bỏ người tạo
  const notifyUserIds = officers.filter((id) => id !== userId);

  if (notifyUserIds.length) {
    await sendNotificationToMany({
      userIds: notifyUserIds,
      title: "Có hồ sơ mới",
      body: data.content || "Bạn được thêm vào hồ sơ mới",
      type: "PROFESSIONAL_CREATED",
      data: {
        caseId: doc._id.toString(),
        type: "PROFESSIONAL_CREATED",
        name: doc.caseCode.toString(),
        month: doc.caseMonth.toString(),
        year: doc.caseYear.toString(),
      },
    });
  }

  const newAddedItem =
    updatedDoc.mainContent[updatedDoc.mainContent.length - 1];

  await updatedDoc.populate({
    path: "mainContent.officers",
    select: "name",
  });

  return newAddedItem;
};

// =======================
// 🔹 6. Update dòng
// =======================

export const updateCaseItem = async ({
  itemId,
  data,
  userId,
  userRole,
}: {
  itemId: string;
  data: Partial<ICaseItem> & { submissionDeadline?: string | Date | null };
  userId: string;
  userRole?: string;
}) => {
  const isAdmin = userRole === "admin" || userRole === "dev";
  const rawDeadline = data?.submissionDeadline;
  data = pickFields(data, ITEM_FIELDS) as Partial<ICaseItem>;
  if (data.caseType !== undefined) assertCaseType(data.caseType);
  if (data.procedures !== undefined) data.procedures = normalizeProcedures(data.procedures);

  // =======================
  // 🔹 1. Tìm document chứa item
  // =======================

  const doc = await ProfessionalCase.findOne({
    "mainContent._id": itemId,
  });

  if (!doc) {
    throw new ApiError(404, "Dòng dữ liệu không tồn tại");
  }

  // =======================
  // 🔹 2. Lấy item cũ
  // =======================

  const oldItem = doc.mainContent.find(
    (item) => item._id?.toString() === itemId,
  );

  if (!oldItem) {
    throw new ApiError(404, "Không tìm thấy dữ liệu");
  }

  // Năm đã chốt sổ: chỉ hồ sơ còn "Đang chờ" mới được sửa tiếp
  await assertEditable(oldItem.workDate, { unfinished: oldItem.progress === "PENDING" });
  await assertNotMaster(
    [
      ...(Array.isArray(data.officers) ? data.officers : []),
      ...(data.recordOfficers?.report || []),
      ...(data.recordOfficers?.diagram || []),
      ...(data.recordOfficers?.photos || []),
    ],
    [
      ...(oldItem.officers || []),
      ...(oldItem.recordOfficers?.report || []),
      ...(oldItem.recordOfficers?.diagram || []),
      ...(oldItem.recordOfficers?.photos || []),
    ],
  );
  if (data.workDate && new Date(data.workDate).getTime() !== new Date(oldItem.workDate).getTime()) {
    await assertOpenDate(data.workDate);
  }

  // =======================
  // 🔹 3. Build update object
  // =======================

  const updateData: any = {};

  Object.keys(data).forEach((key) => {
    updateData[`mainContent.$.${key}`] = (data as any)[key];
  });

  if (isAdmin && rawDeadline !== undefined) {
    updateData["mainContent.$.submissionDeadline"] = rawDeadline
      ? vnStartOfDay(rawDeadline)
      : null;
  }

  const DONE_PROGRESS = [
    "DONE_HANDOVER",
    "DONE_CONTACTED",
    "DONE_NOT_CONTACTED",
  ];

  const oldProgress = oldItem.progress;
  const newProgress = data.progress;

  // 🔥 chỉ set khi từ chưa DONE → DONE
  if (
    newProgress &&
    DONE_PROGRESS.includes(newProgress) &&
    !DONE_PROGRESS.includes(oldProgress || "")
  ) {
    updateData["mainContent.$.completedAt"] = new Date();
  }

  // 🔁 (optional) nếu từ DONE → không DONE thì clear
  if (
    newProgress &&
    !DONE_PROGRESS.includes(newProgress) &&
    DONE_PROGRESS.includes(oldProgress || "")
  ) {
    updateData["mainContent.$.completedAt"] = null;
  }

  // =======================
  // 🔹 4. Update DB
  // =======================

  const updatedDoc = await ProfessionalCase.findOneAndUpdate(
    {
      "mainContent._id": new Types.ObjectId(itemId),
    },
    {
      $set: updateData,
    },
    { new: true, runValidators: true },
  );

  if (!updatedDoc) {
    throw new ApiError(500, "Cập nhật thất bại");
  }

  const updatedItem = updatedDoc.mainContent.find(
    (item) => item._id?.toString() === itemId,
  );

  if (!updatedItem) {
    throw new ApiError(500, "Không tìm thấy item sau update");
  }

  // =======================
  // 🔔 5. Xử lý officers
  // =======================

  // officers mới (nếu có update)
  const newOfficers = data.officers
    ? data.officers.map((id) => id.toString())
    : oldItem.officers.map((id) => id.toString());

  // loại bỏ user hiện tại
  const notifyUserIds = [...new Set(newOfficers)].filter((id) => id !== userId);

  // =======================
  // 🔔 6. Gửi notification
  // =======================

  if (notifyUserIds.length) {
    await sendNotificationToMany({
      userIds: notifyUserIds,
      title: "Hồ sơ được cập nhật",
      body: data.content || oldItem.content || "Hồ sơ đã được chỉnh sửa",
      type: "PROFESSIONAL_UPDATED",
      data: {
        caseId: doc._id.toString(),
        type: "PROFESSIONAL_UPDATED",
        name: doc.caseCode.toString(),
        month: doc.caseMonth.toString(),
        year: doc.caseYear.toString(),
      },
    });
  }

  const officersData = await User.find({
    _id: { $in: updatedItem.officers },
  }).select("name");

  const officers = officersData.map((user) => ({
    id: user._id.toString(),
    name: user.name,
  }));

  const populatedItem = {
    ...JSON.parse(JSON.stringify(updatedItem)),
    officers,
  };

  return populatedItem;
};

// =======================
// 🔹 7. Xoá dòng
// =======================

export const deleteCaseItem = async ({
  itemId,
  userId,
}: {
  itemId: string;
  userId: string;
}) => {
  // =======================
  // 🔹 1. Tìm document chứa item
  // =======================

  const doc = await ProfessionalCase.findOne({
    "mainContent._id": itemId,
  });

  if (!doc) {
    throw new ApiError(404, "Dòng dữ liệu không tồn tại");
  }

  // =======================
  // 🔹 2. Lấy item cũ (trước khi xoá)
  // =======================

  const oldItem = doc.mainContent.find(
    (item) => item._id?.toString() === itemId,
  );

  if (!oldItem) {
    throw new ApiError(404, "Không tìm thấy dữ liệu");
  }

  await assertEditable(oldItem.workDate, { remove: true });

  // =======================
  // 🔹 3. Xoá khỏi DB
  // =======================

  const updatedDoc = await ProfessionalCase.findOneAndUpdate(
    {
      "mainContent._id": new Types.ObjectId(itemId),
    },
    {
      $pull: {
        mainContent: { _id: new Types.ObjectId(itemId) },
      },
    },
    { new: true },
  );

  if (!updatedDoc) {
    throw new ApiError(500, "Xoá dữ liệu thất bại");
  }

  // =======================
  // 🔔 4. Lấy officers
  // =======================

  const officers = oldItem.officers.map((id) => id.toString());

  // ❌ loại bỏ người xoá
  const notifyUserIds = [...new Set(officers)].filter((id) => id !== userId);

  // =======================
  // 🔔 5. Gửi notification
  // =======================

  if (notifyUserIds.length) {
    await sendNotificationToMany({
      userIds: notifyUserIds,
      title: "Hồ sơ bị xoá",
      body: oldItem.content || "Một hồ sơ đã bị xoá",
      type: "PROFESSIONAL_DELETED",
      data: {
        caseId: doc._id.toString(),
        type: "PROFESSIONAL_DELETED",
        name: doc.caseCode.toString(),
        month: doc.caseMonth.toString(),
        year: doc.caseYear.toString(),
      },
    });
  }

  return updatedDoc;
};

// =======================
// 🔹 8. Filter / search dòng
// =======================

export const filterCaseItems = async ({
  month,
  year,
  keyword,
  caseTypes,
  progressList,
  officerIds,
  fromDate,
  toDate,
  hasImages,
}: {
  month?: number;
  year?: number;
  keyword?: string;

  caseTypes?: string[];
  progressList?: string[];
  officerIds?: string[];

  fromDate?: Date;
  toDate?: Date;

  hasImages?: boolean;
}) => {
  const match: any = {};

  if (month) match.caseMonth = month;
  if (year) match.caseYear = year;

  const pipeline: any[] = [{ $match: match }, { $unwind: "$mainContent" }];

  const itemMatch: any = {};

  // 🔍 KEYWORD
  if (keyword) {
    itemMatch.$or = [
      { "mainContent.content": { $regex: keyword, $options: "i" } },
      { "mainContent.traces": { $regex: keyword, $options: "i" } },
      { "mainContent.unit": { $regex: keyword, $options: "i" } },
    ];
  }

  // 📌 CASE TYPE
  if (caseTypes?.length) {
    itemMatch["mainContent.caseType"] = { $in: caseTypes };
  }

  // 📌 PROGRESS
  if (progressList?.length) {
    itemMatch["mainContent.progress"] = { $in: progressList };
  }

  // 👤 OFFICERS
  if (officerIds?.length) {
    itemMatch["mainContent.officers"] = {
      $in: officerIds.map((id) => new Types.ObjectId(id)),
    };
  }

  // 📅 DATE
  if (fromDate || toDate) {
    itemMatch["mainContent.workDate"] = {};
    if (fromDate) itemMatch["mainContent.workDate"].$gte = fromDate;
    if (toDate) itemMatch["mainContent.workDate"].$lte = toDate;
  }

  // 🖼 HAS IMAGES
  if (typeof hasImages === "boolean") {
    itemMatch["mainContent.hasImages"] = hasImages;
  }

  if (Object.keys(itemMatch).length) {
    pipeline.push({ $match: itemMatch });
  }

  // =======================
  // 🔥 POPULATE officers bằng $lookup
  // =======================

  pipeline.push({
    $lookup: {
      from: "users", // ⚠️ tên collection
      localField: "mainContent.officers",
      foreignField: "_id",
      as: "officerDocs",
    },
  });

  // =======================
  // 🔥 MAP lại officers chỉ lấy name
  // =======================

  pipeline.push({
    $addFields: {
      "mainContent.officers": {
        $map: {
          input: "$officerDocs",
          as: "o",
          in: {
            _id: "$$o._id",
            name: "$$o.name",
          },
        },
      },
    },
  });

  // =======================
  // SORT
  // =======================

  pipeline.push({
    $sort: {
      "mainContent.workDate": 1,
    },
  });

  // =======================
  // 🔥 CHỈ TRẢ mainContent
  // =======================

  pipeline.push({
    $replaceRoot: {
      newRoot: "$mainContent",
    },
  });

  return ProfessionalCase.aggregate(pipeline);
};

// =======================
// 🔹 9. Xuất excel
// =======================

export const exportProfessionalExcel = async (id: string, res: any) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new Error("ID không hợp lệ");
  }

  const caseItem = await ProfessionalCase.findById(id)
    .populate("mainContent.officers", "name") // 👈 lấy tên
    .populate("mainContent.recordOfficers.report", "name")
    .populate("mainContent.recordOfficers.diagram", "name")
    .populate("mainContent.recordOfficers.photos", "name")
    .lean();

  if (!caseItem) {
    throw new Error("Không tìm thấy hồ sơ");
  }

  const workbook = new ExcelJS.Workbook();
  const sheetName = `${caseItem.caseMonth}-${caseItem.caseYear}`;
  const sheet = workbook.addWorksheet(sheetName);

  // ✅ HEADER IN HOA
  sheet.columns = [
    { header: "STT", key: "stt", width: 6 },
    { header: "NGÀY LÀM", key: "workDate", width: 15 },
    { header: "HỖ TRỢ / TRỰC TIẾP", key: "involvement", width: 14 },
    { header: "NỘI DUNG VỤ VIỆC", key: "content", width: 90 },
    { header: "DẤU VẾT", key: "traces", width: 30 },
    { header: "CÁN BỘ THAM GIA", key: "participants", width: 30 },
    { header: "CÁN BỘ THỰC HIỆN", key: "officers", width: 30 },
    { header: "GHI CHÚ", key: "note", width: 25 },
    { header: "LOẠI VỤ VIỆC", key: "caseType", width: 15 },
    { header: "THỦ TỤC THỰC HIỆN", key: "procedures", width: 26 },
    { header: "ĐƠN VỊ", key: "unit", width: 20 },
    { header: "ĐỊA BÀN", key: "ward", width: 20 },
    { header: "TIẾN ĐỘ", key: "progress", width: 20 },
    { header: "ĐỀ XUẤT ẢNH", key: "imageCount", width: 20 },
    { header: "BIÊN BẢN KNHT", key: "recReport", width: 24 },
    { header: "SƠ ĐỒ HT", key: "recDiagram", width: 24 },
    { header: "BẢN ẢNH", key: "recPhotos", width: 24 },
  ];

  const names = (list?: any[]) =>
    (list || [])
      .map((o: any) => o?.name)
      .filter(Boolean)
      .join(", ");

  // ✅ STYLE HEADER
  const headerRow = sheet.getRow(1);
  headerRow.height = 30;

  headerRow.eachCell((cell) => {
    cell.font = { bold: true };
    cell.alignment = {
      vertical: "middle",
      horizontal: "center",
      wrapText: true,
    };

    cell.border = {
      top: { style: "medium" },
      left: { style: "medium" },
      bottom: { style: "medium" },
      right: { style: "medium" },
    };
  });

  // =======================
  // 🔥 SORT THEO workDate
  // =======================
  const sortedData = [...caseItem.mainContent].sort((a: any, b: any) => {
    return new Date(a.workDate).getTime() - new Date(b.workDate).getTime();
  });

  // =======================
  // 🔥 FORMAT DATE dd/mm/yyyy
  // =======================
  const formatDate = (date: Date) => {
    if (!date) return "";
    const d = new Date(date);
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  };

  // =======================
  // DATA
  // =======================
  sortedData.forEach((item: any, index: number) => {
    sheet.addRow({
      stt: index + 1,
      workDate: formatDate(item.workDate),
      involvement: item.involvement
        ? CASE_INVOLVEMENT_LABEL[item.involvement as CaseInvolvement]
        : "",
      content: item.content,
      traces: item.traces,
      participants: item.participants,

      // ✅ officers → tên
      officers: item.officers
        ?.map((o: any) => o?.name)
        .filter(Boolean)
        .join(", "),

      note: item.note,
      caseType: (CASE_TYPE_LABEL as Record<string, string>)[item.caseType] ?? item.caseType,
      procedures: ((item.procedures || []) as Procedure[]).map((p) => PROCEDURE_LABEL[p] ?? p).join(", "),
      unit: item.unit,
      ward: item.ward || "",
      progress: CASE_PROGRESS_LABEL[item.progress as CaseProgress],
      imageCount: item.hasImages ? item.imageCount.toString() : "-",
      recReport: names(item.recordOfficers?.report),
      recDiagram: names(item.recordOfficers?.diagram),
      recPhotos: names(item.recordOfficers?.photos),
    });
  });

  // =======================
  // STYLE ROW
  // =======================
  sheet.eachRow((row, rowNumber) => {
    row.alignment = { vertical: "middle", wrapText: true };
    if (rowNumber === 1) return;
    // 👉 căn giữa STT + ngày
    row.getCell("stt").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("workDate").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("involvement").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("caseType").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("unit").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("progress").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("imageCount").alignment = {
      horizontal: "center",
      vertical: "middle",
    };

    row.eachCell((cell) => {
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
    });
  });

  // Freeze header
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  // Response
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );

  res.setHeader(
    "Content-Disposition",
    `attachment; filename=case-${caseItem.caseMonth}-${caseItem.caseYear}.xlsx`,
  );

  await workbook.xlsx.write(res);
  res.end();
};

export const setSubmissionDeadline = async ({
  caseId,
  itemId,
  submissionDeadline,
}: {
  caseId: string;
  itemId: string;
  submissionDeadline: Date;
}) => {
  const caseDoc = await ProfessionalCase.findById(caseId);

  if (!caseDoc) {
    throw new ApiError(404, "Hồ sơ không tồn tại");
  }

  const item: ICaseItem = (caseDoc.mainContent as any).id(itemId);

  if (!item) {
    throw new ApiError(404, "Dòng dữ liệu không tồn tại");
  }

  await assertEditable(item.workDate, { unfinished: item.progress === "PENDING" });

  const normalizedDeadline = vnStartOfDay(submissionDeadline);
  item.submissionDeadline = normalizedDeadline;

  const deadlineStr = formatVnDate(normalizedDeadline);

  await caseDoc.save();

  const officers = [...new Set(item.officers.map((id) => id.toString()))];

  try {
    await sendNotificationToMany({
      userIds: officers,
      title: "Cập nhật hạn nộp hồ sơ",
      body: `Hồ sơ "${item.content}" có hạn nộp: ${deadlineStr}`,
      type: "PROFESSIONAL_DEADLINE_SET",
      data: {
        caseId: caseDoc._id.toString(),
        type: "PROFESSIONAL_DEADLINE_SET",
        name: caseDoc.caseCode.toString(),
        month: caseDoc.caseMonth.toString(),
        year: caseDoc.caseYear.toString(),
      },
    });
  } catch (err) {
    console.error("Send notification failed:", err);
  }

  return item;
};
