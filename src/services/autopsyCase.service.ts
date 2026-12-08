import mongoose, { Types } from "mongoose";
import { assertNotMaster } from "../utils/master";
import { AutopsyCase } from "../models/autopsyCase.model";
import {
  AUTOPSY_FORM_LABEL,
  AutopsyForm,
  COORDINATING_UNIT_LABEL,
  CoordinatingUnit,
  IAutopsyItem,
  TIME_CATEGORY_LABEL,
  TimeCategory,
} from "../interfaces/autopsyCase.interface";
import { ApiError } from "../utils/ApiError";

/** "DS phân công" trong Hồ sơ thanh toán thay cho hasAssignment cũ → ghi cả 2 để app mobile bản cũ vẫn đúng */
const syncAssignment = (data: Partial<IAutopsyItem>) => {
  if (data.paymentDocs && typeof data.paymentDocs.assignmentList === "boolean") {
    data.hasAssignment = data.paymentDocs.assignmentList;
  }
  return data;
};
import { pickFields } from "../utils/pick";
import { sendNotificationToMany } from "./notification.service";
import ExcelJS from "exceljs";
import { User } from "../models/user.model";
import { assertEditable, assertOpenDate } from "./archive.service";

/** Biên bản còn thiếu hồ sơ thanh toán = việc chưa xong (năm đã chốt sổ vẫn được bổ sung) */
const missingPaymentDocs = (i: Partial<IAutopsyItem>) => {
  const d = i.paymentDocs;
  return !d || !(d.report && d.decision && d.conclusion && d.assignmentList);
};

/** Field client được phép gửi khi thêm / sửa dòng (không có createdBy, completedAt, submissionDeadline...) */
const ITEM_FIELDS = [
  "executionDate",
  "corpseName",
  "birthYear",
  "form",
  "timeCategory",
  "summary",
  "officers",
  "hasAssignment",
  "coordinatingUnit",
  "paymentDocs",
  "unit",
  "participants",
  "paymentAmount",
  "paymentStatus",
] as const;

// =======================
// 🔹 1. Lấy hồ sơ theo ID
// =======================

export const getCaseById = async (id: string) => {
  const doc = await AutopsyCase.findById(id).populate(
    "mainContent.officers",
    "name",
  );

  if (!doc) {
    throw new ApiError(404, "Hồ sơ không tồn tại");
  }

  doc.mainContent.sort(
    (a, b) =>
      new Date(b.executionDate).getTime() - new Date(a.executionDate).getTime(),
  );

  return doc;
};

// =======================
// 🔹 2. Lấy toàn bộ hồ sơ + auto create tháng
// =======================

export const getAllCases = async (onlyYear?: number) => {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();

  await AutopsyCase.findOneAndUpdate(
    { caseMonth: month, caseYear: year },
    {
      $setOnInsert: {
        caseCode: `HS-${month.toString().padStart(2, "0")}-${year}`,
        mainContent: [],
      },
    },
    { upsert: true },
  );

  // Web gửi ?year= để chỉ tải 1 năm; app mobile cũ không gửi → trả tất cả
  return AutopsyCase.find(onlyYear ? { caseYear: onlyYear } : {})
    .sort({ caseYear: -1, caseMonth: -1 })
    .lean();
};

// =======================
// 🔹 3. Tạo hồ sơ
// =======================

export const createCase = async ({
  caseMonth,
  caseYear,
}: {
  caseMonth: number;
  caseYear: number;
}) => {
  const existed = await AutopsyCase.findOne({ caseMonth, caseYear });

  if (existed) {
    throw new ApiError(400, "Hồ sơ tháng này đã tồn tại");
  }

  const caseCode = `HS-${caseMonth.toString().padStart(2, "0")}-${caseYear}`;

  return AutopsyCase.create({
    caseMonth,
    caseYear,
    caseCode,
    mainContent: [],
  });
};

// =======================
// 🔹 4. Get or create tháng
// =======================

export const getOrCreateMonthlyCase = async (date: Date) => {
  const month = date.getMonth() + 1;
  const year = date.getFullYear();

  let doc = await AutopsyCase.findOne({
    caseMonth: month,
    caseYear: year,
  });

  if (!doc) {
    doc = await createCase({ caseMonth: month, caseYear: year });
  }

  return doc;
};

// =======================
// 🔹 5. Thêm dòng
// =======================

export const addCaseItem = async ({
  executionDate,
  data,
  userId,
}: {
  executionDate: Date;
  data: Partial<IAutopsyItem>;
  userId: string;
}) => {
  data = syncAssignment(pickFields(data, ITEM_FIELDS) as Partial<IAutopsyItem>);

  if (!executionDate) {
    throw new ApiError(400, "Thiếu ngày thực hiện");
  }

  await assertOpenDate(executionDate);

  // "Người ký biên bản" = cán bộ chọn trong danh sách (officers) + tên tự nhập (participants)
  if (data.officers !== undefined && !Array.isArray(data.officers)) {
    throw new ApiError(400, "Danh sách cán bộ không hợp lệ");
  }
  data.officers = data.officers || [];
  await assertNotMaster(data.officers);
  if (!data.officers.length && !data.participants?.trim()) {
    throw new ApiError(400, "Cần ít nhất 1 người ký biên bản");
  }

  const doc = await getOrCreateMonthlyCase(executionDate);

  const newItem = {
    ...data,
    executionDate,
    createdBy: new Types.ObjectId(userId),
  };

  const updatedDoc = await AutopsyCase.findByIdAndUpdate(
    doc._id,
    { $push: { mainContent: newItem } },
    { new: true },
  );

  if (!updatedDoc) {
    throw new ApiError(500, "Tạo dòng thất bại");
  }

  // 🔔 notification
  const notifyUserIds = data.officers
    .map((id) => id.toString())
    .filter((id) => id !== userId);

  if (notifyUserIds.length) {
    await sendNotificationToMany({
      userIds: notifyUserIds,
      title: "Có hồ sơ khám nghiệm mới",
      body: data.summary || "Bạn được thêm vào hồ sơ khám nghiệm",
      type: "AUTOPSY_CREATED",
      data: {
        caseId: doc._id.toString(),
        type: "AUTOPSY_CREATED",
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
}: {
  itemId: string;
  data: Partial<IAutopsyItem>;
  userId: string;
}) => {
  data = syncAssignment(pickFields(data, ITEM_FIELDS) as Partial<IAutopsyItem>);

  const doc = await AutopsyCase.findOne({
    "mainContent._id": itemId,
  });

  if (!doc) {
    throw new ApiError(404, "Dòng dữ liệu không tồn tại");
  }

  const oldItem = doc.mainContent.find((i) => i._id?.toString() === itemId);

  if (!oldItem) {
    throw new ApiError(404, "Không tìm thấy dữ liệu");
  }

  // Năm đã chốt sổ: chỉ biên bản còn thiếu hồ sơ thanh toán mới được sửa tiếp
  await assertEditable(oldItem.executionDate, { unfinished: missingPaymentDocs(oldItem) });
  await assertNotMaster(Array.isArray(data.officers) ? data.officers : [], oldItem.officers || []);
  if (
    data.executionDate &&
    new Date(data.executionDate).getTime() !== new Date(oldItem.executionDate).getTime()
  ) {
    await assertOpenDate(data.executionDate);
  }

  const updateData: any = {};

  Object.keys(data).forEach((key) => {
    updateData[`mainContent.$.${key}`] = (data as any)[key];
  });

  const updatedDoc = await AutopsyCase.findOneAndUpdate(
    { "mainContent._id": new Types.ObjectId(itemId) },
    { $set: updateData },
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

  const newOfficers = data.officers
    ? data.officers.map((id) => id.toString())
    : oldItem.officers.map((id) => id.toString());

  const notifyUserIds = [...new Set(newOfficers)].filter((id) => id !== userId);

  if (notifyUserIds.length) {
    await sendNotificationToMany({
      userIds: notifyUserIds,
      title: "Hồ sơ khám nghiệm được cập nhật",
      body: data.summary || oldItem.summary || "Đã có chỉnh sửa",
      type: "AUTOPSY_UPDATED",
      data: {
        caseId: doc._id.toString(),
        type: "AUTOPSY_UPDATED",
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
  const doc = await AutopsyCase.findOne({
    "mainContent._id": itemId,
  });

  if (!doc) {
    throw new ApiError(404, "Dòng dữ liệu không tồn tại");
  }

  const oldItem = doc.mainContent.find((i) => i._id?.toString() === itemId);

  if (!oldItem) {
    throw new ApiError(404, "Không tìm thấy dữ liệu");
  }

  await assertEditable(oldItem.executionDate, { remove: true });

  const updatedDoc = await AutopsyCase.findOneAndUpdate(
    { "mainContent._id": new Types.ObjectId(itemId) },
    {
      $pull: {
        mainContent: { _id: new Types.ObjectId(itemId) },
      },
    },
    { new: true },
  );

  if (!updatedDoc) {
    throw new ApiError(500, "Xoá thất bại");
  }

  const notifyUserIds = [
    ...new Set(oldItem.officers.map((id) => id.toString())),
  ].filter((id) => id !== userId);

  if (notifyUserIds.length) {
    await sendNotificationToMany({
      userIds: notifyUserIds,
      title: "Hồ sơ khám nghiệm bị xoá",
      body: oldItem.summary || "Một hồ sơ đã bị xoá",
      type: "AUTOPSY_DELETED",
      data: {
        caseId: doc._id.toString(),
        type: "AUTOPSY_DELETED",
        name: doc.caseCode.toString(),
        month: doc.caseMonth.toString(),
        year: doc.caseYear.toString(),
      },
    });
  }

  return updatedDoc;
};

// =======================
// 🔹 8. Filter
// =======================

export const filterCaseItems = async ({
  month,
  year,
  keyword,
  officerIds,
  form,
  timeCategory,
  hasAssignment,
  paymentStatus,
  fromDate,
  toDate,
}: any) => {
  const match: any = {};
  if (month) match.caseMonth = month;
  if (year) match.caseYear = year;

  const pipeline: any[] = [{ $match: match }, { $unwind: "$mainContent" }];

  const itemMatch: any = {};

  if (keyword) {
    itemMatch.$or = [
      { "mainContent.corpseName": { $regex: keyword, $options: "i" } },
      { "mainContent.summary": { $regex: keyword, $options: "i" } },
      { "mainContent.unit": { $regex: keyword, $options: "i" } },
    ];
  }

  if (form?.length) {
    itemMatch["mainContent.form"] = { $in: form };
  }

  if (timeCategory?.length) {
    itemMatch["mainContent.timeCategory"] = { $in: timeCategory };
  }

  if (paymentStatus?.length) {
    itemMatch["mainContent.paymentStatus"] = { $in: paymentStatus };
  }

  if (officerIds?.length) {
    itemMatch["mainContent.officers"] = {
      $in: officerIds.map((id: string) => new Types.ObjectId(id)),
    };
  }

  if (typeof hasAssignment === "boolean") {
    itemMatch["mainContent.hasAssignment"] = hasAssignment;
  }

  if (fromDate || toDate) {
    itemMatch["mainContent.executionDate"] = {};
    if (fromDate) itemMatch["mainContent.executionDate"].$gte = fromDate;
    if (toDate) itemMatch["mainContent.executionDate"].$lte = toDate;
  }

  if (Object.keys(itemMatch).length) {
    pipeline.push({ $match: itemMatch });
  }

  pipeline.push({
    $lookup: {
      from: "users",
      localField: "mainContent.officers",
      foreignField: "_id",
      as: "officerDocs",
    },
  });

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

  pipeline.push({
    $sort: { "mainContent.executionDate": 1 },
  });

  pipeline.push({
    $replaceRoot: {
      newRoot: "$mainContent",
    },
  });

  return AutopsyCase.aggregate(pipeline);
};

// =======================
// 🔹 9. Xuất excel
// =======================
export const exportAutopsyExcel = async (id: string, res: any) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new Error("ID không hợp lệ");
  }

  const caseItem = await AutopsyCase.findById(id)
    .populate("mainContent.officers", "name") // 👈 lấy tên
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
    { header: "NGÀY", key: "executionDate", width: 15 },
    { header: "TỬ THI", key: "corpse", width: 25 },
    { header: "HÌNH THỨC", key: "form", width: 15 },
    { header: "THỜI GIAN", key: "timeCategory", width: 20 },
    { header: "NỘI DUNG", key: "summary", width: 30 },
    { header: "NGƯỜI KÝ BIÊN BẢN", key: "signers", width: 32 },
    { header: "ĐƠN VỊ", key: "unit", width: 20 },
    { header: "ĐƠN VỊ PHỐI HỢP", key: "coordinatingUnit", width: 22 },
    { header: "BIÊN BẢN KNTT", key: "docReport", width: 11 },
    { header: "QĐ TRƯNG CẦU", key: "docDecision", width: 11 },
    { header: "KLGĐ", key: "docConclusion", width: 9 },
    { header: "DS PHÂN CÔNG", key: "docAssignment", width: 11 },
    { header: "SỐ TIỀN", key: "paymentAmount", width: 15 },
  ];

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
  // 🔥 SORT THEO executionDate
  // =======================
  const sortedData = [...caseItem.mainContent].sort((a: any, b: any) => {
    return (
      new Date(a.executionDate).getTime() - new Date(b.executionDate).getTime()
    );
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
      executionDate: formatDate(item.executionDate),
      corpse: `${item.corpseName} (${item.birthYear})`,
      form: AUTOPSY_FORM_LABEL[item.form as AutopsyForm] || item.form,
      timeCategory:
        TIME_CATEGORY_LABEL[item.timeCategory as TimeCategory] ||
        item.timeCategory,
      summary: item.summary,
      // Người ký biên bản = cán bộ đã chọn + tên tự nhập
      signers: [
        ...(item.officers || []).map((o: any) => o?.name),
        item.participants?.trim(),
      ]
        .filter(Boolean)
        .join(", "),

      unit: item.unit,
      coordinatingUnit: item.coordinatingUnit
        ? COORDINATING_UNIT_LABEL[item.coordinatingUnit as CoordinatingUnit]
        : "",
      docReport: item.paymentDocs?.report ? "X" : "",
      docDecision: item.paymentDocs?.decision ? "X" : "",
      docConclusion: item.paymentDocs?.conclusion ? "X" : "",
      // vụ cũ chưa có paymentDocs → lấy theo "Danh sách phân công" cũ
      docAssignment: (item.paymentDocs?.assignmentList ?? item.hasAssignment) ? "X" : "",
      paymentAmount: item.paymentAmount || 0,
    });
  });

  // =======================
  // STYLE ROW
  // =======================
  sheet.eachRow((row, rowNumber) => {
    row.alignment = { vertical: "middle", wrapText: true };
    if (rowNumber === 1) return;
    row.getCell("stt").alignment = { horizontal: "center", vertical: "middle" };
    row.getCell("executionDate").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("timeCategory").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("docAssignment").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("unit").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    row.getCell("paymentAmount").alignment = {
      horizontal: "center",
      vertical: "middle",
    };
    ["coordinatingUnit", "docReport", "docDecision", "docConclusion"].forEach(
      (key) =>
        (row.getCell(key).alignment = {
          horizontal: "center",
          vertical: "middle",
        }),
    );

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
    `attachment; filename=autopsy-${caseItem.caseMonth}-${caseItem.caseYear}.xlsx`,
  );

  await workbook.xlsx.write(res);
  res.end();
};
