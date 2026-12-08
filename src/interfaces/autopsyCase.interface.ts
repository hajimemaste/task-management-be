import { ObjectId } from "mongoose";

export type AutopsyForm = "EXTERNAL" | "INTERNAL";

export type TimeCategory = "UNDER_48H" | "FROM_48H_TO_7D" | "OVER_7D";

export type PaymentStatus = "PAID" | "UNPAID";

export const AUTOPSY_FORM_LABEL = {
  EXTERNAL: "Khám ngoài",
  INTERNAL: "Khám trong",
};

export const TIME_CATEGORY_LABEL = {
  UNDER_48H: "Dưới 48h",
  FROM_48H_TO_7D: "Từ 48h đến 7 ngày",
  OVER_7D: "Trên 7 ngày",
};

/** Đơn vị phối hợp (chọn 1) */
export type CoordinatingUnit = "DOH_FORENSIC" | "PC09";

export const COORDINATING_UNIT_LABEL: Record<CoordinatingUnit, string> = {
  DOH_FORENSIC: "Trung tâm pháp y Sở Y tế",
  PC09: "Pháp y PC09",
};

/** Hồ sơ thanh toán — 4 ô tích X */
export interface IPaymentDocs {
  report: boolean; // Biên bản KNTT
  decision: boolean; // QĐ trưng cầu
  conclusion: boolean; // KLGĐ
  assignmentList: boolean; // DS phân công (thay cho hasAssignment cũ)
}

export const PAYMENT_DOC_LABEL: Record<keyof IPaymentDocs, string> = {
  report: "Biên bản KNTT",
  decision: "QĐ trưng cầu",
  conclusion: "KLGĐ",
  assignmentList: "DS phân công",
};

/** @deprecated web không còn dùng — giữ cho app mobile bản cũ */
export const PAYMENT_STATUS_LABEL = {
  PAID: "Đã thanh toán",
  UNPAID: "Chưa thanh toán",
};

export interface IAutopsyItem {
  _id?: ObjectId;

  executionDate: Date; // ngày thực hiện

  // tử thi
  corpseName: string;
  birthYear: number;

  // hình thức
  form: AutopsyForm;
  timeCategory: TimeCategory;

  // nội dung
  summary: string;

  // cán bộ
  officers: ObjectId[];

  // phân công — cũ, đồng bộ theo paymentDocs.assignmentList để app mobile bản cũ vẫn hiển thị
  hasAssignment: boolean;

  coordinatingUnit?: CoordinatingUnit | null;
  paymentDocs?: IPaymentDocs;

  // đơn vị
  unit: string;

  // thanh toán
  paymentAmount?: number;
  paymentStatus: PaymentStatus;

  participants?: string;

  createdBy: ObjectId;

  createdAt?: Date;
  updatedAt?: Date;
}

export interface IAutopsyCase extends Document {
  /** Dữ liệu của tài khoản dev/test (xem testScope.plugin) */
  isTest?: boolean;
  caseMonth: number;
  caseYear: number;
  caseCode: string;

  mainContent: IAutopsyItem[];

  createdAt?: Date;
  updatedAt?: Date;
}
