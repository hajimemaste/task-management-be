import express, { Request, Response } from "express";
import cors from "cors";
import compression from "compression";
import http from "http";
import { initSocket } from "./socket";

import authRoutes from "./routes/auth.route";
import userRoutes from "./routes/user.route";
import devRoutes from "./routes/dev.route";
import dropboxRoutes from "./routes/dropbox.route";
import notificationRoutes from "./routes/notification.route";
import professionalCaseRoutes from "./routes/professionalCase.route";
import autopsyCaseRoutes from "./routes/autopsyCase.router";
import taskRoutes from "./routes/task.route";
import archiveRoutes from "./routes/archive.route";
import caxRoutes from "./routes/cax.route";
import errorMiddleware from "./middlewares/error.middleware";
import { corsOptions } from "./configs/cors.config";

const app = express();
const server = http.createServer(app);

app.use(cors(corsOptions));
// Nén JSON trả về (danh sách hồ sơ, nhiệm vụ… nhiều chữ) — nhẹ hơn ~70-80% khi truyền
app.use(compression({ threshold: 1024 }));
// 2mb: tải số liệu CAX cả năm (12 tháng × ~800 ô)
app.use(express.json({ limit: "2mb" }));

initSocket(server);

app.get("/", (req: Request, res: Response) => {
  res.send("🚀 API is running");
});

// ✅ Routes
app.use("/api/auth", authRoutes);
// ✅ User
app.use("/api/user", userRoutes);

app.use("/api/dev", devRoutes);
// ✅ Dropbox
app.use("/api/dropbox", dropboxRoutes);
// ✅ Notification
app.use("/api/notifications", notificationRoutes);
// ✅ Professional
app.use("/api/professional-cases", professionalCaseRoutes);
// ✅ Autopsy
app.use("/api/autopsy-cases", autopsyCaseRoutes);
// ✅ Task
app.use("/api/tasks", taskRoutes);
// ✅ Chốt sổ theo năm
app.use("/api/archive", archiveRoutes);

app.use("/api/cax", caxRoutes);

// ❗ Global error handling middleware
app.use(errorMiddleware);

export { app, server };
