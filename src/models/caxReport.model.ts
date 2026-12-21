import mongoose, { Schema } from "mongoose";
import { testScopePlugin } from "../plugins/testScope.plugin";

/**
 * SỐ LIỆU CAX (Công an xã báo cáo số vụ khám nghiệm hiện trường) — mỗi năm 1 bản ghi.
 * Luồng: web xuất file mẫu (mỗi tháng 1 sheet) → gửi các xã nhập → tải file lên → lưu ở đây.
 * Ô số liệu lưu dạng danh sách {w: phường/xã, t: mã loại vụ, n: số vụ} — không phụ thuộc thứ tự cột.
 */
export interface ICaxCell {
  w: string;
  t: string;
  n: number;
}

export interface ICaxMonth {
  month: number; // 1–12
  /** 0 / không có = dữ liệu cũ theo tháng; 1–4 = Tuần 1–4 trong tháng */
  week?: number;
  cells: ICaxCell[];
  notes: string;
  fileName?: string;
  uploadedBy?: mongoose.Types.ObjectId;
  uploadedAt?: Date;
}

export interface ICaxReport {
  year: number;
  title: string;
  /** Loại vụ (dòng) và phường/xã (cột) dùng trong mẫu của năm, đúng thứ tự hiển thị */
  caseTypes: string[];
  wards: string[];
  /** Phường/xã đã có cán bộ KTHS — tô đỏ cột trên bảng tổng */
  ktWards: string[];
  months: ICaxMonth[];
  updatedBy?: mongoose.Types.ObjectId;
  isTest?: boolean;
}

const CellSchema = new Schema<ICaxCell>(
  {
    w: { type: String, required: true },
    t: { type: String, required: true },
    n: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const MonthSchema = new Schema<ICaxMonth>(
  {
    month: { type: Number, required: true, min: 1, max: 12 },
    week: { type: Number, default: 0, min: 0, max: 4 },
    cells: { type: [CellSchema], default: [] },
    notes: { type: String, default: "", maxlength: 5000 },
    fileName: { type: String, default: "" },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User" },
    uploadedAt: { type: Date },
  },
  { _id: false },
);

const CaxReportSchema = new Schema<ICaxReport>(
  {
    year: { type: Number, required: true },
    title: { type: String, default: "", trim: true, maxlength: 200 },
    caseTypes: { type: [String], default: [] },
    wards: { type: [String], default: [] },
    ktWards: { type: [String], default: [] },
    months: { type: [MonthSchema], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

CaxReportSchema.plugin(testScopePlugin);
CaxReportSchema.index({ year: 1, isTest: 1 }, { unique: true });

export const CaxReport = mongoose.model<ICaxReport>("CaxReport", CaxReportSchema);
