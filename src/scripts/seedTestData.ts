/**
 * Tạo dữ liệu mẫu giống thật cho VÙNG TEST (tài khoản dev).
 *
 *   npm run seed:test-data            → xoá vùng test cũ rồi tạo lại
 *   npm run seed:test-data -- --clear → chỉ xoá vùng test (không tạo lại)
 *
 * ⚠️ Chỉ chạy khi backend đang chạy trên server đã có testScope.plugin. Backend cũ không lọc isTest
 *    → người dùng thật sẽ thấy dữ liệu mẫu (HS bị nhân đôi, cán bộ mẫu…).
 *
 * - Chỉ đụng tới dữ liệu isTest = true và tài khoản mẫu *@test.local → không ảnh hưởng dữ liệu thật
 * - Mỗi lần chạy: xoá sạch vùng test cũ rồi tạo lại (tài khoản dev đăng nhập được giữ nguyên)
 * - Sinh 3 tháng gần nhất: nhiệm vụ, hồ sơ nghiệp vụ, khám nghiệm tử thi, thông báo
 * - Tài khoản mẫu role = "dev", mật khẩu ngẫu nhiên → không đăng nhập được, chỉ để làm người thực hiện
 */
import "dotenv/config";
import mongoose, { Types } from "mongoose";
import { User } from "../models/user.model";
import { seedTestData } from "../services/demoSeed.service";

(async () => {
  const uri = process.env.URL_MONGODB;
  const devEmail = (process.env.DEV_ACCOUNT_EMAIL || "daihung.dev@gmail.com").trim().toLowerCase();
  if (!uri) throw new Error("Thiếu URL_MONGODB trong .env");

  await mongoose.connect(uri);
  console.log("✅ Đã kết nối MongoDB");

  const dev = await User.findOne({ email: devEmail, role: "dev" });
  if (!dev) throw new Error(`Không tìm thấy tài khoản dev ${devEmail}. Chạy npm run setup:dev-account trước.`);

  const summary = await seedTestData(dev._id as Types.ObjectId, { clearOnly: process.argv.includes("--clear") });
  console.log("🎉 Xong:", JSON.stringify(summary, null, 2));
  await mongoose.disconnect();
  process.exit(0);
})().catch(async (err) => {
  console.error("❌", err.message || err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
