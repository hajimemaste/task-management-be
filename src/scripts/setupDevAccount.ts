/**
 * Chuẩn bị vùng dữ liệu test + tạo / cập nhật tài khoản dev.
 * Chạy MỘT lần sau khi deploy bản backend có testScope.plugin (chạy lại nhiều lần vẫn an toàn).
 *
 *   DEV_ACCOUNT_EMAIL=... DEV_ACCOUNT_PASSWORD=... npm run setup:dev-account
 *
 * Việc script làm:
 * 1. Bỏ ràng buộc unique cũ (caseMonth, caseYear) của hồ sơ chuyên môn / pháp y
 *    → mỗi tháng được có 1 hồ sơ thật + 1 hồ sơ test (unique mới: caseMonth, caseYear, isTest)
 * 2. Đánh dấu toàn bộ dữ liệu hiện có là dữ liệu thật (isTest = false)
 * 3. Tạo index mới theo schema (chỉ tạo thêm, không xoá index khác)
 * 4. Tạo tài khoản role = "dev" (hoặc cập nhật mật khẩu nếu đã là tài khoản dev)
 */
import "dotenv/config";
import mongoose, { Model } from "mongoose";
import bcrypt from "bcrypt";
import { User } from "../models/user.model";
import { Task } from "../models/task.model";
import { Notification } from "../models/notification.model";
import { ProfessionalCase } from "../models/professionalCase.model";
import { AutopsyCase } from "../models/autopsyCase.model";

const OLD_MONTH_INDEX = "caseMonth_1_caseYear_1";

const dropIndexIfExists = async (model: Model<any>, name: string) => {
  const indexes = await model.collection.indexes();
  if (indexes.some((i) => i.name === name)) {
    await model.collection.dropIndex(name);
    console.log(`  - ${model.modelName}: đã bỏ index cũ ${name}`);
  }
};

(async () => {
  const uri = process.env.URL_MONGODB;
  const email = process.env.DEV_ACCOUNT_EMAIL?.trim().toLowerCase();
  const password = process.env.DEV_ACCOUNT_PASSWORD;
  const name = process.env.DEV_ACCOUNT_NAME?.trim() || "Dev / Test";

  if (!uri) throw new Error("Thiếu URL_MONGODB trong .env");
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new Error("Thiếu hoặc sai DEV_ACCOUNT_EMAIL");
  if (!password || password.length < 6) throw new Error("DEV_ACCOUNT_PASSWORD phải có ít nhất 6 ký tự");

  await mongoose.connect(uri);
  console.log("✅ Đã kết nối MongoDB");

  // 1. Ràng buộc unique theo tháng
  console.log("1. Cập nhật ràng buộc hồ sơ theo tháng");
  await dropIndexIfExists(ProfessionalCase, OLD_MONTH_INDEX);
  await dropIndexIfExists(AutopsyCase, OLD_MONTH_INDEX);

  // 2. Dữ liệu hiện có = dữ liệu thật (ghi rõ isTest nên plugin không can thiệp)
  console.log("2. Đánh dấu dữ liệu hiện có là dữ liệu thật");
  for (const model of [Task, Notification, ProfessionalCase, AutopsyCase] as Model<any>[]) {
    const r = await model.updateMany({ isTest: { $exists: false } }, { $set: { isTest: false } });
    console.log(`  - ${model.modelName}: ${r.modifiedCount} bản ghi`);
  }

  // 3. Index mới (createIndexes chỉ tạo thêm, không xoá index khác)
  console.log("3. Tạo index mới");
  for (const model of [Task, Notification, ProfessionalCase, AutopsyCase] as Model<any>[]) {
    await model.createIndexes();
  }

  // 4. Tài khoản dev
  console.log("4. Tài khoản dev");
  const existing = await User.findOne({ email });
  const hash = await bcrypt.hash(password, 10);

  if (existing && existing.role !== "dev") {
    // Không tự biến tài khoản thật thành tài khoản test (sẽ làm mất thống kê của họ)
    throw new Error(`${email} đã là tài khoản ${existing.role}. Dùng email khác cho tài khoản dev.`);
  }

  if (existing) {
    existing.password = hash;
    existing.status = "approved";
    existing.isEmailVerified = true;
    await existing.save();
    console.log(`  - Đã cập nhật mật khẩu tài khoản dev ${email}`);
  } else {
    await User.create({
      email,
      password: hash,
      name,
      role: "dev",
      provider: "local",
      isEmailVerified: true,
      status: "approved",
    });
    console.log(`  - Đã tạo tài khoản dev ${email}`);
  }

  console.log("🎉 Xong");
  await mongoose.disconnect();
  process.exit(0);
})().catch(async (err) => {
  console.error("❌", err.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
