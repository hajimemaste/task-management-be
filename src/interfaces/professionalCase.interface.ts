import { Document, ObjectId } from "mongoose";

/** 20 loại vụ việc — theo thứ tự trong mẫu "Số liệu khám nghiệm hiện trường". Mã cũ giữ nguyên. */
export const CASE_TYPES = [
  "MURDER", // Giết người
  "SUICIDE", // Tự tử
  "OTHER_DEATH", // Chết nguyên nhân khác
  "RAPE", // Hiếp dâm, cưỡng dâm
  "CYGTT", // Cố ý gây thương tích
  "ROBBERY", // Cướp tài sản
  "SNATCHING", // Cướp giật
  "THEFT", // Trộm cắp tài sản
  "TNGT", // Tai nạn giao thông
  "OTHER_ACCIDENT", // Tai nạn khác
  "FIRE", // Cháy, nổ
  "PROPERTY_DAMAGE", // Hủy hoại / cố ý làm hư hỏng tài sản
  "ENVIRONMENT", // Tội phạm về môi trường
  "INVESTIGATIVE_EXPERIMENT", // Thực nghiệm điều tra
  "SCENE_RECONSTRUCTION", // Dựng hiện trường
  "OTHER", // Các loại hiện trường khác
  "CHILD_RAPE", // Hiếp dâm trẻ em
  "RESISTING_OFFICER", // Chống người thi hành công vụ
  "DRUG", // Hiện trường về ma túy
  "TNLĐ", // Tai nạn lao động
] as const;

export type CaseType = (typeof CASE_TYPES)[number];

/**
 * Thủ tục thực hiện (tích chọn nhiều) — khách yêu cầu tách "Thực nghiệm điều tra", "Dựng hiện trường"
 * khỏi Loại vụ thành trường riêng. Hai mã loại vụ cũ vẫn giữ trong CASE_TYPES cho dữ liệu cũ / mẫu CAX.
 */
export const PROCEDURES = [
  "INVESTIGATIVE_EXPERIMENT", // Thực nghiệm điều tra
  "SCENE_RECONSTRUCTION", // Dựng lại hiện trường
  "SCENE_IDENTIFICATION", // Xác định hiện trường
  "SEARCH", // Khám xét
  "IDENTIFICATION", // Nhận dạng
  "OTHER", // Thủ tục khác
] as const;

export type Procedure = (typeof PROCEDURES)[number];

export const PROCEDURE_LABEL: Record<Procedure, string> = {
  INVESTIGATIVE_EXPERIMENT: "Thực nghiệm điều tra",
  SCENE_RECONSTRUCTION: "Dựng lại hiện trường",
  SCENE_IDENTIFICATION: "Xác định hiện trường",
  SEARCH: "Khám xét",
  IDENTIFICATION: "Nhận dạng",
  OTHER: "Thủ tục khác",
};

/** Hỗ trợ / Trực tiếp tiến hành */
export type CaseInvolvement = "SUPPORT" | "DIRECT";

export const CASE_INVOLVEMENT_LABEL: Record<CaseInvolvement, string> = {
  SUPPORT: "Hỗ trợ",
  DIRECT: "Trực tiếp",
};

/** Cán bộ làm hồ sơ: Biên bản KNHT / Sơ đồ HT / Bản ảnh */
export interface IRecordOfficers {
  report: ObjectId[];
  diagram: ObjectId[];
  photos: ObjectId[];
}

export type CaseProgress =
  | "DONE_HANDOVER"
  | "DONE_CONTACTED"
  | "DONE_NOT_CONTACTED"
  | "PENDING";

export const CASE_PROGRESS_LABEL = {
  DONE_HANDOVER: "Đã hoàn thành và bàn giao",
  DONE_CONTACTED: "Đã hoàn thành và liên hệ với ĐTV",
  DONE_NOT_CONTACTED: "Đã hoàn thành và chưa liên được với ĐTV",
  PENDING: "Đang chờ",
};

export const CASE_TYPE_LABEL: Record<CaseType, string> = {
  MURDER: "Giết người",
  SUICIDE: "Tự tử",
  OTHER_DEATH: "Chết nguyên nhân khác",
  RAPE: "Hiếp dâm, cưỡng dâm",
  CYGTT: "Cố ý gây thương tích",
  ROBBERY: "Cướp tài sản",
  SNATCHING: "Cướp giật",
  THEFT: "Trộm cắp tài sản",
  TNGT: "Tai nạn giao thông",
  OTHER_ACCIDENT: "Tai nạn khác",
  FIRE: "Cháy, nổ",
  PROPERTY_DAMAGE: "Hủy hoại hoặc cố ý làm hư hỏng tài sản",
  ENVIRONMENT: "Tội phạm về môi trường",
  INVESTIGATIVE_EXPERIMENT: "Thực nghiệm điều tra",
  SCENE_RECONSTRUCTION: "Dựng hiện trường",
  OTHER: "Các loại hiện trường khác",
  CHILD_RAPE: "Hiếp dâm trẻ em",
  RESISTING_OFFICER: "Chống người thi hành công vụ",
  DRUG: "Hiện trường về ma túy",
  TNLĐ: "Tai nạn lao động",
};

export interface ICaseItem {
  _id?: ObjectId;

  workDate: Date;
  content: string;
  traces: string;

  officers: ObjectId[];

  caseType: CaseType;

  /** Thủ tục thực hiện (tích chọn nhiều) */
  procedures?: Procedure[];

  /** Hỗ trợ / Trực tiếp — vụ cũ để trống */
  involvement?: CaseInvolvement | null;

  /** Cán bộ làm hồ sơ */
  recordOfficers?: IRecordOfficers;

  unit: string;
  /** Địa bàn (phường/xã) */
  ward?: string;
  note: string;

  progress: CaseProgress;

  imageCount?: number;
  hasImages?: boolean;

  // 👉 NEW FIELD
  submissionDeadline?: Date;
  participants?: string;
  lastReminderAt?: Date;

  completedAt?: Date;

  createdBy: ObjectId;

  createdAt?: Date;
  updatedAt?: Date;
}

export interface IProfessionalCase extends Document {
  /** Dữ liệu của tài khoản dev/test (xem testScope.plugin) */
  isTest?: boolean;
  caseMonth: number;
  caseYear: number;
  caseCode: string;

  mainContent: ICaseItem[];

  createdAt?: Date;
  updatedAt?: Date;
}
