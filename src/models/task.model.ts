import mongoose, { Schema } from "mongoose";
import { testScopePlugin } from "../plugins/testScope.plugin";
import {
  GD_CATEGORIES,
  ITask,
  TASK_LEVELS,
  TM_CATEGORIES,
} from "../interfaces/task.interface";

// =======================
// 🔹 Assignment Schema
// =======================

const AssignmentSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    status: {
      type: String,
      enum: ["PENDING", "ACCEPTED", "DONE"],
      default: "PENDING",
    },

    acceptedAt: Date,
    completedAt: Date,
  },
  { _id: false },
);

// =======================
// 🔹 Task Schema
// =======================

const TaskSchema = new Schema<ITask>(
  {
    title: {
      type: String,
      required: true,
    },

    description: String,

    // TM = Công tác tham mưu, tổng hợp · GD = Trợ lý giám định
    // (dữ liệu cũ không có trường này → coi là TM)
    module: {
      type: String,
      enum: ["TM", "GD"],
      default: "TM",
    },

    category: {
      type: String,
      enum: [...TM_CATEGORIES, ...GD_CATEGORIES],
      required: true,
    },

    // Cấp tham mưu (TM)
    level: {
      type: String,
      enum: TASK_LEVELS,
    },

    // Đơn vị trưng cầu (GD)
    requestingUnit: {
      type: String,
      trim: true,
      maxlength: 200,
    },

    deadline: {
      type: Date,
      required: true,
    },

    // 🔥 Dropbox folder
    attachments: {
      type: String,
    },

    assignments: {
      type: [AssignmentSchema],
      default: [],
    },

    status: {
      type: String,
      enum: ["ACTIVE", "PENDING_APPROVAL", "COMPLETED", "CANCELLED", "OVERDUE"],
      default: "ACTIVE",
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    approvedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    approvedAt: Date,

    lastReminderAt: {
      type: Date,
    },

    completedAt: Date,
    cancelledAt: Date,
  },
  {
    timestamps: true,
  },
);

// =======================
// 🔥 Index
// =======================

// 🔥 Tách dữ liệu tài khoản dev/test
TaskSchema.plugin(testScopePlugin);

TaskSchema.index({ deadline: 1 });
TaskSchema.index({ "assignments.userId": 1 });
TaskSchema.index({ module: 1, deadline: 1 });

export const Task = mongoose.model<ITask>("Task", TaskSchema);
