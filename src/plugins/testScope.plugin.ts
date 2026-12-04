import { Query, Schema } from "mongoose";
import { getScope, recordScopeFilter } from "../utils/requestContext";

/**
 * Plugin tách dữ liệu test cho một collection:
 * - thêm trường isTest
 * - mọi truy vấn / aggregate trong request đều tự lọc theo phạm vi (xem requestContext)
 * - bản ghi tạo mới tự gắn isTest theo phạm vi
 *
 * Trong request luôn áp phạm vi (ghi đè isTest nếu có); chỉ cron / script (không có ngữ cảnh)
 * mới tự chọn isTest.
 */
const QUERY_HOOKS = [
  "countDocuments",
  "deleteMany",
  "deleteOne",
  "distinct",
  "find",
  "findOne",
  "findOneAndDelete",
  "findOneAndReplace",
  "findOneAndUpdate",
  "replaceOne",
  "updateMany",
  "updateOne",
] as const;

export const testScopePlugin = (schema: Schema) => {
  schema.add({ isTest: { type: Boolean, default: false, index: true } });

  for (const hook of QUERY_HOOKS) {
    schema.pre(hook, function (this: Query<unknown, unknown>) {
      const filter = recordScopeFilter();
      if (!filter) return;
      this.where(filter);
    });
  }

  schema.pre("aggregate", function () {
    const filter = recordScopeFilter();
    if (!filter) return;
    this.pipeline().unshift({ $match: filter });
  });

  schema.pre("save", function () {
    if (!this.isNew) return;
    const scope = getScope();
    if (scope) this.set("isTest", scope === "test");
  });

  schema.pre("insertMany", function (next: () => void, docs: unknown) {
    const scope = getScope();
    const list = Array.isArray(docs) ? docs : [docs];
    for (const doc of list as Record<string, unknown>[]) {
      if (doc && doc.isTest === undefined && scope) doc.isTest = scope === "test";
    }
    next();
  });
};
