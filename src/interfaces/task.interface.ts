import { Document, ObjectId } from "mongoose";

/** Module: TM = Công tác tham mưu, tổng hợp · GD = Trợ lý giám định */
export type TaskModule = "TM" | "GD";

export const TM_CATEGORIES = [
  "PARTY",
  "MASS",
  "DISCIPLINE",
  "LOGISTICS",
  "PROPAGANDA", // Tuyên truyền và chuyển đổi số
  "OTHER",
] as const;

/** Lĩnh vực giám định (module GD) */
export const GD_CATEGORIES = [
  "GD_FINGERPRINT", // GĐ đường vân
  "GD_MECHANICAL", // GĐ cơ học
  "GD_WEAPON", // GĐ vũ khí
] as const;

export type TaskCategory =
  | (typeof TM_CATEGORIES)[number]
  | (typeof GD_CATEGORIES)[number];

/** Cấp tham mưu (module TM) */
export const TASK_LEVELS = ["TEAM", "DEPARTMENT", "CATP", "BUREAU"] as const;
export type TaskLevel = (typeof TASK_LEVELS)[number];

export type TaskStatus =
  | "ACTIVE"
  | "PENDING_APPROVAL"
  | "COMPLETED"
  | "CANCELLED"
  | "OVERDUE";

export type AssignmentStatus = "PENDING" | "ACCEPTED" | "DONE";

export interface ITaskAssignment {
  userId: ObjectId;

  status: AssignmentStatus;

  acceptedAt?: Date;
  completedAt?: Date;
}

export interface ITask extends Document {
  /** Dữ liệu của tài khoản dev/test (xem testScope.plugin) */
  isTest?: boolean;
  title: string;
  description?: string;

  /** Thiếu = TM (dữ liệu cũ) */
  module?: TaskModule;

  category: TaskCategory;

  /** Cấp tham mưu — chỉ module TM */
  level?: TaskLevel;

  /** Đơn vị trưng cầu — chỉ module GD */
  requestingUnit?: string;

  deadline: Date;

  attachments?: string;

  assignments: ITaskAssignment[];

  status: TaskStatus;

  createdBy: ObjectId;

  // 🔥 ai xác nhận
  approvedBy?: ObjectId;
  approvedAt?: Date;

  lastReminderAt?: Date;

  completedAt?: Date;
  cancelledAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}
