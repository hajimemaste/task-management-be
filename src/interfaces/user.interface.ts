import { Document, ObjectId } from "mongoose";
import { IFirebaseUpload } from "./firebase.interface";

export type AuthProvider = "local" | "google";
export type AccountStatus = "pending" | "approved" | "rejected" | "disabled";
export type UserRole = "user" | "admin" | "dev";

export interface IUser extends Document {
  email: string;
  password?: string;

  provider: AuthProvider;
  firebaseUid?: string;

  isEmailVerified: boolean;
  status: AccountStatus;

  otp?: string;
  otpExpiredAt?: Date;

  resetPasswordOtp?: string;
  resetPasswordOtpExpiredAt?: Date;

  // Thông tin cơ bản
  name: string;
  avatar?: IFirebaseUpload;
  gender?: number;
  dateOfBirth?: Date;
  phoneNumber?: string;
  position?: string;
  rank?: string;

  role: UserRole;
  fcmTokens?: string[];

  approvedBy?: string;
  approvedAt?: Date;
  deletedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
  comparePassword(candidatePassword: string): Promise<boolean>;
}

export interface IUpdateProfile {
  name?: string;
  avatar?: IFirebaseUpload;
  gender?: number;
  dateOfBirth?: Date;
  phoneNumber?: string;
  position?: string;
  rank?: string;
}
