import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { isOriginAllowed } from "./configs/cors.config";
import { User } from "./models/user.model";

let io: Server;

export const initSocket = (server: any) => {
  io = new Server(server, {
    cors: {
      origin: (origin, callback) => callback(null, isOriginAllowed(origin)),
      credentials: true,
    },
  });

  console.log("🔥 Socket server initialized");

  // 🔐 Xác thực bằng access token (không tin userId client tự gửi):
  // client gửi handshake.auth = { token: "<accessToken>" }
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const secret = process.env.JWT_SECRET;
      if (!token || typeof token !== "string" || !secret) {
        return next(new Error("UNAUTHORIZED"));
      }

      const decoded = jwt.verify(token, secret);
      const userId = typeof decoded === "string" ? undefined : decoded.id;
      if (!userId) return next(new Error("UNAUTHORIZED"));

      const user = await User.findById(userId).select("status").lean();
      if (!user || user.status === "disabled") {
        return next(new Error("UNAUTHORIZED"));
      }

      socket.data.userId = String(userId);
      return next();
    } catch {
      return next(new Error("UNAUTHORIZED"));
    }
  });

  io.on("connection", (socket) => {
    console.log(`🔌 Connected: ${socket.id}`);

    const userId: string | undefined = socket.data.userId;

    if (userId) {
      socket.join(userId);
      console.log(`👤 Auto join room: ${userId}`);
    }

    socket.on("disconnect", () => {
      console.log(`❌ Disconnected: ${socket.id}`);
    });
  });

  return io;
};

export const getIO = () => {
  if (!io) throw new Error("Socket chưa init");
  return io;
};
