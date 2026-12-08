import mongoose, { Schema } from "mongoose";
import { testScopePlugin } from "../plugins/testScope.plugin";

/** Cài đặt hệ thống dạng key → value (VD: closedYear — năm đã chốt sổ) */
export interface ISetting {
  key: string;
  value: unknown;
  updatedBy?: mongoose.Types.ObjectId;
  isTest?: boolean;
}

const SettingSchema = new Schema<ISetting>(
  {
    key: { type: String, required: true },
    value: { type: Schema.Types.Mixed },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

// Tài khoản dev có cài đặt riêng (chốt sổ trên dữ liệu test không khoá dữ liệu thật)
SettingSchema.plugin(testScopePlugin);
SettingSchema.index({ key: 1, isTest: 1 }, { unique: true });

export const Setting = mongoose.model<ISetting>("Setting", SettingSchema);
