import bcrypt from "bcrypt";
import { DEV_ROLE, isTestScope } from "../utils/requestContext";
import jwt from "jsonwebtoken";
import { User } from "../models/user.model";
import { ApiError } from "../utils/ApiError";
import admin from "../configs/firebase.config";
import { generateOTP } from "../utils/otp.util";
import { isMasterEmail } from "../utils/master";
import { invalidateAccountCache } from "../middlewares/auth.middleware";
import { deleteFile } from "../utils/firebase.utils";
import {
  sendApproveAccountEmail,
  sendOTPEmail,
  sendRejectAccountEmail,
} from "../utils/sendMail";

// ========================= LOGIN =========================

export const loginService = async (email: string, password: string) => {
  // 1. Tìm user theo email
  const user = await User.findOne({ email });

  if (!user) {
    throw new ApiError(400, "Email hoặc mật khẩu không đúng");
  }

  // 2. Check provider (google không login bằng password)
  if (user.provider !== "local") {
    throw new ApiError(400, "Tài khoản này đăng nhập bằng Google");
  }

  // 3. Check email đã verify OTP chưa
  if (!user.isEmailVerified) {
    throw new ApiError(403, "Email chưa được xác thực");
  }

  // 4. Check admin đã duyệt chưa
  if (user.status === "pending") {
    throw new ApiError(403, "Tài khoản đang chờ quản trị viên phê duyệt");
  }

  if (user.status === "rejected") {
    throw new ApiError(403, "Tài khoản đã bị từ chối");
  }

  if (user.status === "disabled") {
    throw new ApiError(403, "Tài khoản đã bị vô hiệu hoá");
  }

  // 5. Check password đúng không
  const isMatch = await bcrypt.compare(password, user.password || "");

  if (!isMatch) {
    throw new ApiError(400, "Email hoặc mật khẩu không đúng");
  }

  // 6. Tạo JWT
  const accessToken = jwt.sign(
    {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    process.env.JWT_SECRET!,
    { expiresIn: "30d" },
  );

  const refreshToken = jwt.sign(
    {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    process.env.JWT_REFRESH_SECRET!,
    { expiresIn: "30d" },
  );

  return {
    accessToken,
    refreshToken,
  };
};

// ========================= LOGIN/REGISTER GOOGLE =========================

export const googleLoginService = async (firebaseToken: string) => {
  // 1. Verify Firebase ID Token
  const decodedToken = await admin.auth().verifyIdToken(firebaseToken);

  const { uid, email, name, picture } = decodedToken;

  if (!email) {
    throw new ApiError(400, "Email không tồn tại");
  }

  // 2. Check user tồn tại chưa
  let user = await User.findOne({ email });

  // 3. Nếu chưa có → tạo mới (pending)
  if (!user) {
    user = await User.create({
      email,
      name,
      avatar: {
        secure_url: picture,
        public_id: "google-avatar",
        resource_type: "image",
        original_filename: "google_avatar",
      },
      provider: "google",
      isEmailVerified: true,
      firebaseUid: uid,
      status: "pending",
      role: "user",
    });

    return {
      pending: true,
      message: "Tài khoản đã đăng ký, đang chờ admin phê duyệt",
    };
  }

  // 4. Nếu tồn tại nhưng không phải google
  if (user.provider !== "google") {
    throw new ApiError(400, "Email này đã đăng ký bằng tài khoản & mật khẩu");
  }

  // 5. Check admin duyệt chưa
  if (user.status === "pending") {
    throw new ApiError(403, "Tài khoản đang chờ quản trị viên phê duyệt");
  }

  if (user.status === "rejected") {
    throw new ApiError(403, "Tài khoản đã bị từ chối");
  }

  if (user.status === "disabled") {
    throw new ApiError(403, "Tài khoản đã bị vô hiệu hoá");
  }

  // 6. Tạo JWT
  const accessToken = jwt.sign(
    {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    process.env.JWT_SECRET!,
    { expiresIn: "30d" },
  );

  const refreshToken = jwt.sign(
    {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    process.env.JWT_REFRESH_SECRET!,
    { expiresIn: "30d" },
  );

  return {
    accessToken,
    refreshToken,
  };
};

// ========================= REFRESH ACCESS TOKEN =========================

export const refreshAccessTokenService = async (refreshToken: string) => {
  if (!refreshToken || typeof refreshToken !== "string") {
    throw new ApiError(401, "Refresh token required");
  }

  let decoded: any;

  try {
    decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET!);
  } catch {
    throw new ApiError(401, "Refresh token invalid");
  }

  const user = await User.findById(decoded.id);

  if (!user) {
    throw new ApiError(401, "User not found");
  }

  if (!user.isEmailVerified) {
    throw new ApiError(403, "Email chưa được xác thực");
  }

  if (user.status === "pending") {
    throw new ApiError(403, "Tài khoản đang chờ quản trị viên phê duyệt");
  }

  if (user.status === "rejected") {
    throw new ApiError(403, "Tài khoản đã bị từ chối");
  }

  if (user.status === "disabled") {
    throw new ApiError(403, "Tài khoản đã bị vô hiệu hoá");
  }

  const newAccessToken = jwt.sign(
    {
      id: user._id.toString(),
      email: user.email,
      role: user.role,
    },
    process.env.JWT_SECRET!,
    { expiresIn: "15m" },
  );

  return {
    accessToken: newAccessToken,
  };
};

// ========================= REGISTER =========================

export const registerService = async (
  email: string,
  password: string,
  name: string,
) => {
  const existingUser = await User.findOne({ email });

  const hashedPassword = await bcrypt.hash(password, 10);
  const otp = generateOTP();
  const otpExpiredAt = new Date(Date.now() + 5 * 60 * 1000);

  // ✅ Case 1: Email đã tồn tại và đã verify
  if (existingUser && existingUser.isEmailVerified) {
    throw new ApiError(400, "Email đã tồn tại");
  }

  // ✅ Case 2: Email tồn tại nhưng chưa verify -> update
  if (existingUser && !existingUser.isEmailVerified) {
    existingUser.password = hashedPassword;
    existingUser.otp = otp;
    existingUser.otpExpiredAt = otpExpiredAt;
    existingUser.status = "pending";
    existingUser.name = name;

    await existingUser.save();
  }

  // ✅ Case 3: Chưa tồn tại -> tạo mới
  if (!existingUser) {
    await User.create({
      email,
      password: hashedPassword,
      provider: "local",
      otp,
      name,
      otpExpiredAt,
      isEmailVerified: false,
      status: "pending",
      role: "user",
    });
  }

  await sendOTPEmail(email, otp);

  return {
    message: "Đã gửi OTP về email",
  };
};

export const verifyOTPService = async (email: string, otp: string) => {
  const user = await User.findOne({ email });

  if (!user) {
    throw new ApiError(404, "Email không tồn tại");
  }

  // ✅ đã verify rồi thì không cần verify nữa
  if (user.isEmailVerified) {
    throw new ApiError(400, "Email đã được xác thực");
  }

  if (user.status === "rejected") {
    throw new ApiError(403, "Tài khoản đã bị từ chối");
  }

  if (user.status === "disabled") {
    throw new ApiError(403, "Tài khoản đã bị vô hiệu hoá");
  }

  // ❌ chưa có OTP
  if (!user.otp || !user.otpExpiredAt) {
    throw new ApiError(400, "OTP không hợp lệ");
  }

  // ❌ OTP sai
  if (user.otp !== otp) {
    throw new ApiError(400, "OTP không đúng");
  }

  // ❌ OTP hết hạn
  if (user.otpExpiredAt < new Date()) {
    throw new ApiError(400, "OTP đã hết hạn");
  }

  // ✅ Verify thành công
  user.isEmailVerified = true;
  user.status = "pending";
  user.otp = undefined;
  user.otpExpiredAt = undefined;

  await user.save();

  return {
    message:
      "Xác thực email thành công. Vui lòng chờ admin phê duyệt tài khoản",
  };
};

export const resendOTPService = async (email: string) => {
  const user = await User.findOne({ email });

  if (!user) {
    throw new ApiError(404, "Email không tồn tại");
  }

  // ❌ Đã verify rồi thì không gửi nữa
  if (user.isEmailVerified) {
    throw new ApiError(400, "Email đã được xác thực");
  }

  if (user.status === "rejected") {
    throw new ApiError(403, "Tài khoản đã bị từ chối");
  }

  if (user.status === "disabled") {
    throw new ApiError(403, "Tài khoản đã bị vô hiệu hoá");
  }

  // ❌ OTP vẫn còn hạn -> không cho resend (anti spam)
  if (user.otpExpiredAt && user.otpExpiredAt > new Date()) {
    throw new ApiError(
      429,
      "OTP vẫn còn hiệu lực, vui lòng kiểm tra email hoặc thử lại sau",
    );
  }

  // ✅ Tạo OTP mới
  const newOtp = generateOTP();

  user.otp = newOtp;
  user.otpExpiredAt = new Date(Date.now() + 5 * 60 * 1000); // 5 phút

  await user.save();

  await sendOTPEmail(email, newOtp);

  return {
    message: "Đã gửi lại OTP về email",
  };
};

// ========================= ADMIN =========================

/**
 * Tài khoản dev/test: admin nhìn thấy nhưng không quản lý được;
 * tài khoản dev cũng không được quản lý tài khoản thật.
 */
const assertManageable = (user: { role?: string; email?: string }, actorEmail?: string) => {
  if (user.role === DEV_ROLE) {
    throw new ApiError(403, "Tài khoản dev/test không thể quản lý");
  }
  if (isTestScope()) {
    throw new ApiError(403, "Tài khoản dev/test không quản lý được tài khoản thật");
  }
  // Tài khoản master không ai quản lý được; tài khoản admin chỉ master quản lý
  if (isMasterEmail(user.email)) {
    throw new ApiError(403, "Không thể thao tác trên tài khoản master");
  }
  if (user.role === "admin" && !isMasterEmail(actorEmail)) {
    throw new ApiError(403, "Chỉ tài khoản master mới quản lý được tài khoản admin");
  }
};

export const approveUserService = async (userId: string, adminId: string, actorEmail?: string) => {
  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "User không tồn tại");
  }

  assertManageable(user, actorEmail);

  // ❌ chưa verify mail thì không cho duyệt
  if (!user.isEmailVerified) {
    throw new ApiError(400, "User chưa xác thực email");
  }

  // ❌ đã duyệt rồi
  if (user.status === "approved") {
    throw new ApiError(400, "User đã được duyệt");
  }

  if (user.status === "rejected") {
    throw new ApiError(403, "Tài khoản đã bị từ chối");
  }

  if (user.status === "disabled") {
    throw new ApiError(403, "Tài khoản đã bị vô hiệu hoá");
  }

  user.status = "approved";
  user.approvedBy = adminId;
  user.approvedAt = new Date();

  await user.save();

  await sendApproveAccountEmail(user.email, user.name);

  return {
    message: "Duyệt tài khoản thành công",
  };
};

export const disableUserService = async (userId: string, adminId: string, actorEmail?: string) => {
  if (userId === adminId) {
    throw new ApiError(404, "Không thể vô hiệu hoá chính mình");
  }

  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "User không tồn tại");
  }

  assertManageable(user, actorEmail);

  if (user.status === "disabled") {
    throw new ApiError(400, "User đã bị vô hiệu hoá");
  }

  user.status = "disabled";
  user.approvedBy = adminId;
  user.approvedAt = new Date();

  await user.save();
  invalidateAccountCache(userId);

  return {
    message: "Đã vô hiệu hoá tài khoản",
  };
};

export const enableUserService = async (userId: string, actorEmail?: string) => {
  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "User không tồn tại");
  }

  assertManageable(user, actorEmail);

  if (user.status !== "disabled") {
    throw new ApiError(400, "User không ở trạng thái bị khoá");
  }

  if (user.deletedAt) {
    throw new ApiError(400, "Tài khoản đã bị người dùng xoá, không thể kích hoạt lại");
  }

  user.status = "approved";

  await user.save();

  return {
    message: "Đã kích hoạt lại tài khoản",
  };
};

export const rejectUserService = async (userId: string, adminId: string, actorEmail?: string) => {
  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "User không tồn tại");
  }

  assertManageable(user, actorEmail);

  if (user.status === "rejected") {
    throw new ApiError(400, "User đã bị từ chối trước đó");
  }

  await sendRejectAccountEmail(user.email, user.name);

  if (user.firebaseUid) {
    try {
      await admin.auth().deleteUser(user.firebaseUid);
    } catch (error) {
      console.error("Delete Firebase user error:", error);
    }
  }

  // xoá user trong database
  await User.findByIdAndDelete(userId);
  invalidateAccountCache(userId);

  return {
    message: "Đã từ chối và xoá tài khoản",
  };
};

export const getUsersByStatusService = async (
  status?: "pending" | "approved" | "rejected" | "disabled" | "all",
  actor?: { id: string; email: string },
) => {
  // Admin thật thấy cả tài khoản dev (chỉ xem); tài khoản dev chỉ thấy tài khoản dev.
  // Master thấy thêm các tài khoản admin khác (để phân quyền), trừ chính mình.
  const master = !isTestScope() && isMasterEmail(actor?.email);
  const filter: any = {
    ...(master ? { _id: { $ne: actor!.id } } : { role: isTestScope() ? DEV_ROLE : { $ne: "admin" } }),
    isEmailVerified: true,
    status: { $ne: "disabled" },
  };

  // "all": mọi trạng thái kể cả đã khoá (trang Quản lý tài khoản — 1 lần gọi thay cho 2)
  if (status === "all") delete filter.status;
  else if (status) filter.status = status;

  const users = await User.find(filter)
    .select(
      "-password -otp -otpExpiredAt -resetPasswordOtp -resetPasswordOtpExpiredAt",
    )
    .sort({ createdAt: -1 })
    .lean();

  return users;
};

// ========================= PHÂN QUYỀN (MASTER) =========================

export const changeUserRoleService = async (userId: string, role: unknown, actorId: string) => {
  if (role !== "admin" && role !== "user") {
    throw new ApiError(400, "Quyền không hợp lệ (chỉ admin hoặc user)");
  }
  if (userId === actorId) {
    throw new ApiError(400, "Không thể tự đổi quyền của chính mình");
  }

  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(404, "User không tồn tại");
  }
  if (user.role === DEV_ROLE) {
    throw new ApiError(403, "Tài khoản dev/test không thể phân quyền");
  }
  if (isMasterEmail(user.email)) {
    throw new ApiError(403, "Không thể đổi quyền tài khoản master");
  }
  if (user.status !== "approved") {
    throw new ApiError(400, "Chỉ phân quyền cho tài khoản đang hoạt động");
  }
  if (user.role === role) {
    throw new ApiError(400, role === "admin" ? "Tài khoản đã là admin" : "Tài khoản đã là user");
  }

  user.role = role;
  await user.save();
  invalidateAccountCache(userId);

  return {
    message: role === "admin" ? `Đã cấp quyền admin cho ${user.name}` : `Đã chuyển ${user.name} về quyền user`,
  };
};

// ========================= FORGOT PASSWORD =========================
export const forgotPasswordService = async (email: string) => {
  const user = await User.findOne({ email });

  if (!user) {
    throw new ApiError(404, "Email không tồn tại");
  }

  if (!user.isEmailVerified || user.status !== "approved") {
    throw new ApiError(403, "Tài khoản chưa được kích hoạt");
  }

  // ❌ OTP reset vẫn còn hạn
  if (
    user.resetPasswordOtpExpiredAt &&
    user.resetPasswordOtpExpiredAt > new Date()
  ) {
    throw new ApiError(429, "OTP vẫn còn hiệu lực, vui lòng kiểm tra email");
  }

  const otp = generateOTP();

  user.resetPasswordOtp = otp;
  user.resetPasswordOtpExpiredAt = new Date(Date.now() + 5 * 60 * 1000);

  await user.save();

  await sendOTPEmail(email, otp);

  return {
    message: "Đã gửi OTP reset mật khẩu",
  };
};

export const resetPasswordService = async (
  email: string,
  otp: string,
  newPassword: string,
) => {
  const user = await User.findOne({ email });

  if (!user) {
    throw new ApiError(404, "Email không tồn tại");
  }

  if (!user.resetPasswordOtp || !user.resetPasswordOtpExpiredAt) {
    throw new ApiError(400, "OTP không hợp lệ");
  }

  if (user.resetPasswordOtp !== otp) {
    throw new ApiError(400, "OTP không đúng");
  }

  if (user.resetPasswordOtpExpiredAt < new Date()) {
    throw new ApiError(400, "OTP đã hết hạn");
  }

  const hashedPassword = await bcrypt.hash(newPassword, 10);

  user.password = hashedPassword;
  user.resetPasswordOtp = undefined;
  user.resetPasswordOtpExpiredAt = undefined;

  await user.save();

  return {
    message: "Đặt lại mật khẩu thành công",
  };
};

export const resendResetPasswordOtpService = async (email: string) => {
  const user = await User.findOne({ email });

  if (!user) {
    throw new ApiError(404, "Email không tồn tại");
  }

  if (!user.isEmailVerified || user.status !== "approved") {
    throw new ApiError(403, "Tài khoản chưa được kích hoạt");
  }

  // ❌ OTP reset vẫn còn hạn
  if (
    user.resetPasswordOtpExpiredAt &&
    user.resetPasswordOtpExpiredAt > new Date()
  ) {
    throw new ApiError(
      429,
      "OTP vẫn còn hiệu lực, vui lòng kiểm tra email hoặc thử lại sau",
    );
  }

  const newOtp = generateOTP();

  user.resetPasswordOtp = newOtp;
  user.resetPasswordOtpExpiredAt = new Date(Date.now() + 5 * 60 * 1000);

  await user.save();

  await sendOTPEmail(email, newOtp);

  return {
    message: "Đã gửi lại OTP reset mật khẩu",
  };
};

export const checkResetPasswordOtpService = async (
  email: string,
  otp: string,
) => {
  const user = await User.findOne({ email });

  if (!user) {
    throw new ApiError(404, "Email không tồn tại");
  }

  if (!user.resetPasswordOtp || !user.resetPasswordOtpExpiredAt) {
    throw new ApiError(400, "OTP không hợp lệ");
  }

  if (user.resetPasswordOtpExpiredAt < new Date()) {
    throw new ApiError(400, "OTP đã hết hạn");
  }

  if (user.resetPasswordOtp !== otp) {
    throw new ApiError(400, "OTP không đúng");
  }

  return {
    message: "OTP hợp lệ",
  };
};

// ========================= CHANGE PASSWORD =========================
export const changePasswordService = async (
  userId: string,
  oldPassword: string,
  newPassword: string,
) => {
  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "User không tồn tại");
  }

  if (!user.password) {
    throw new ApiError(400, "Tài khoản không hỗ trợ đổi mật khẩu");
  }

  const isMatch = await bcrypt.compare(oldPassword, user.password);

  if (!isMatch) {
    throw new ApiError(400, "Mật khẩu cũ không đúng");
  }

  const isSame = await bcrypt.compare(newPassword, user.password);

  if (isSame) {
    throw new ApiError(400, "Mật khẩu mới không được trùng mật khẩu cũ");
  }

  const hashedPassword = await bcrypt.hash(newPassword, 10);

  user.password = hashedPassword;

  await user.save();

  return {
    message: "Đổi mật khẩu thành công",
  };
};

// ========================= SELF DELETE ACCOUNT =========================

/**
 * Người dùng tự xoá tài khoản (yêu cầu App Store 5.1.1(v)).
 * Không xoá bản ghi để công việc / hồ sơ của đơn vị vẫn giữ liên kết,
 * nhưng toàn bộ thông tin cá nhân bị ẩn danh và tài khoản không thể đăng nhập lại.
 */
export const deleteMyAccountService = async (userId: string, password?: unknown) => {
  const user = await User.findById(userId);

  if (!user || user.deletedAt) {
    throw new ApiError(404, "Tài khoản không tồn tại");
  }

  if (isMasterEmail(user.email)) {
    throw new ApiError(403, "Không thể xoá tài khoản quản trị gốc");
  }

  if (user.role === "admin") {
    const otherAdmins = await User.countDocuments({
      _id: { $ne: user._id },
      role: "admin",
      status: "approved",
    });
    if (otherAdmins === 0) {
      throw new ApiError(400, "Bạn là quản trị viên duy nhất, hãy chuyển quyền cho người khác trước khi xoá tài khoản");
    }
  }

  // Tài khoản có mật khẩu phải xác nhận lại mật khẩu
  if (user.password) {
    if (typeof password !== "string" || !password) {
      throw new ApiError(400, "Vui lòng nhập mật khẩu để xác nhận");
    }
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      throw new ApiError(400, "Mật khẩu không đúng");
    }
  }

  if (user.avatar?.public_id) {
    try {
      await deleteFile(user.avatar.public_id);
    } catch (error) {
      console.error("Delete avatar error:", error);
    }
  }

  if (user.firebaseUid) {
    try {
      await admin.auth().deleteUser(user.firebaseUid);
    } catch (error) {
      console.error("Delete Firebase user error:", error);
    }
  }

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        name: "Tài khoản đã xoá",
        email: `deleted-${user._id}@deleted.local`,
        status: "disabled",
        fcmTokens: [],
        isEmailVerified: false,
        deletedAt: new Date(),
      },
      $unset: {
        password: 1,
        firebaseUid: 1,
        avatar: 1,
        gender: 1,
        dateOfBirth: 1,
        phoneNumber: 1,
        position: 1,
        rank: 1,
        otp: 1,
        otpExpiredAt: 1,
        resetPasswordOtp: 1,
        resetPasswordOtpExpiredAt: 1,
      },
    },
  );
  invalidateAccountCache(userId);

  return { message: "Đã xoá tài khoản" };
};
