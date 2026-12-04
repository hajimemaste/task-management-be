/**
 * Sao chép TOÀN BỘ dữ liệu thật sang một database riêng để test (mặc định: <tên db>-test).
 *
 *   npm run sandbox:clone
 *   SANDBOX_DB_NAME=ten-khac npm run sandbox:clone
 *
 * - Database thật chỉ được ĐỌC; database đích bị xoá sạch rồi chép lại mỗi lần chạy
 * - Bỏ fcmTokens (không bắn push tới điện thoại thật) và mã OTP trong bản sao
 * - Bỏ dữ liệu isTest = true (vùng test cũ) để bản sao chỉ có dữ liệu thật
 * - Chạy backend trên bản sao với SANDBOX_DB=true (xem README)
 */
import "dotenv/config";
import mongoose from "mongoose";

const BATCH = 1000;

const sanitize: Record<string, (doc: Record<string, unknown>) => Record<string, unknown>> = {
  users: (u) => {
    const { otp: _o, otpExpiredAt: _oe, resetPasswordOtp: _r, resetPasswordOtpExpiredAt: _re, ...rest } = u;
    return { ...rest, fcmTokens: [] };
  },
};

(async () => {
  const uri = process.env.URL_MONGODB;
  if (!uri) throw new Error("Thiếu URL_MONGODB trong .env");

  await mongoose.connect(uri);
  const client = mongoose.connection.getClient();
  const source = mongoose.connection.db!; // db trong URL_MONGODB
  const targetName = process.env.SANDBOX_DB_NAME || `${source.databaseName}-test`;
  if (targetName === source.databaseName) throw new Error("Database đích trùng database thật — dừng lại.");
  const target = client.db(targetName);

  console.log(`📥 Nguồn (chỉ đọc): ${source.databaseName}`);
  console.log(`📤 Đích (xoá & chép lại): ${targetName}`);

  const collections = (await source.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((n) => !n.startsWith("system."));

  for (const name of collections) {
    await target.collection(name).drop().catch(() => {}); // chưa có thì bỏ qua
    const fix = sanitize[name];
    const cursor = source.collection(name).find({ isTest: { $ne: true } });
    let batch: Record<string, unknown>[] = [];
    let total = 0;
    for await (const doc of cursor) {
      batch.push(fix ? fix(doc) : doc);
      if (batch.length >= BATCH) {
        await target.collection(name).insertMany(batch, { ordered: false });
        total += batch.length;
        batch = [];
      }
    }
    if (batch.length) {
      await target.collection(name).insertMany(batch, { ordered: false });
      total += batch.length;
    }

    // Chép index (trừ _id)
    const indexes = await source.collection(name).indexes();
    for (const idx of indexes) {
      if (idx.name === "_id_") continue;
      const { key, v: _v, ns: _ns, ...options } = idx as Record<string, unknown> & { key: Record<string, 1 | -1> };
      await target.collection(name).createIndex(key, options).catch((e) => console.warn(`  ⚠️ index ${idx.name}: ${e.message}`));
    }
    console.log(`  - ${name}: ${total}`);
  }

  console.log("🎉 Xong. Chạy backend với database này + SANDBOX_DB=true để test.");
  await mongoose.disconnect();
  process.exit(0);
})().catch((err) => {
  console.error("❌", err.message || err);
  process.exit(1);
});
