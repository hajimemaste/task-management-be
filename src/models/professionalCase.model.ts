import mongoose, { Schema } from "mongoose";
import { testScopePlugin } from "../plugins/testScope.plugin";
import { IProfessionalCase, PROCEDURES } from "../interfaces/professionalCase.interface";

const officerRefs = {
  type: [{ type: Schema.Types.ObjectId, ref: "User" }],
  default: [],
};

/** Cán bộ làm hồ sơ — mỗi mục chọn nhiều cán bộ */
const RecordOfficersSchema = new Schema(
  {
    report: officerRefs, // Biên bản KNHT
    diagram: officerRefs, // Sơ đồ HT
    photos: officerRefs, // Bản ảnh
  },
  { _id: false },
);

const CaseItemSchema = new Schema(
  {
    workDate: { type: Date, required: true },

    content: { type: String, required: true },
    traces: { type: String, default: "" },

    officers: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    // 20 loại cố định (CASE_TYPES) — kiểm tra trong service (assertCaseType), không dùng enum
    // để bản ghi cũ lỡ mang mã CUSTOM_n (bản 2026-12-08 từng đồng bộ loại vụ với CAX) vẫn lưu được
    caseType: {
      type: String,
      required: true,
    },

    // Thủ tục thực hiện (tích chọn nhiều): thực nghiệm điều tra, dựng lại hiện trường, khám xét…
    procedures: {
      type: [{ type: String, enum: PROCEDURES }],
      default: [],
    },

    // Hỗ trợ / Trực tiếp tiến hành (vụ cũ để trống)
    involvement: {
      type: String,
      enum: ["SUPPORT", "DIRECT", null],
      default: null,
    },

    recordOfficers: {
      type: RecordOfficersSchema,
      default: undefined,
    },

    unit: { type: String, default: "" },
    // Địa bàn xảy ra vụ việc (1 trong 40 phường/xã — danh sách khách gửi), để xuất số liệu theo địa bàn
    ward: { type: String, default: "", trim: true, maxlength: 100 },
    note: { type: String, default: "" },

    progress: {
      type: String,
      enum: [
        "DONE_HANDOVER",
        "DONE_CONTACTED",
        "DONE_NOT_CONTACTED",
        "PENDING",
      ],
      default: "PENDING",
    },

    imageCount: { type: Number, default: 0 },
    hasImages: { type: Boolean, default: false },

    participants: {
      type: String,
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    submissionDeadline: {
      type: Date,
      default: null,
    },

    lastReminderAt: {
      type: Date,
    },

    completedAt: Date,
  },
  {
    timestamps: true,
  },
);

// 🔥 Schema chính (1 tháng)
const ProfessionalCaseSchema = new Schema<IProfessionalCase>(
  {
    caseMonth: {
      type: Number,
      required: true,
      index: true,
    },

    caseYear: {
      type: Number,
      required: true,
      index: true,
    },

    caseCode: {
      type: String,
      required: true,
    },

    mainContent: {
      type: [CaseItemSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  },
);

// 🔥 Tách dữ liệu tài khoản dev/test: mỗi tháng có 1 hồ sơ thật + 1 hồ sơ test
ProfessionalCaseSchema.plugin(testScopePlugin);
ProfessionalCaseSchema.index({ caseMonth: 1, caseYear: 1, isTest: 1 }, { unique: true });

export const ProfessionalCase = mongoose.model<IProfessionalCase>(
  "ProfessionalCase",
  ProfessionalCaseSchema,
);
