import { NextFunction, Request, Response } from "express";
import {
  updateProfileService,
  getProfileService,
  getActiveUsersService,
  getUserProfileService,
  saveFCMTokenService,
  removeFCMTokenService,
  getFullStatisticsAggregate,
  getStatisticsPeriod,
  getDashboardData,
  getMyStatisticsAggregate,
  getLateItemsService,
  getCompletedItemsService,
} from "../services/user.service";
import * as taskService from "../services/task.service";
import * as professionalService from "../services/professionalCase.service";
import * as autopsyService from "../services/autopsyCase.service";
import { deleteMyAccountService, getUsersByStatusService } from "../services/auth.service";

/**
 * ✏️ Cập nhật profile
 */
export const updateProfileController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user!.id.toString();

    const user = await updateProfileService(userId, req.body);

    res.status(200).json({
      message: "Update profile successfully",
      data: user,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 👤 Lấy profile của user đang đăng nhập
 */
export const getProfileController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user!.id.toString();

    const user = await getProfileService(userId);

    res.status(200).json({
      message: "Get profile successfully",
      data: user,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 👥 Lấy danh sách user đang hoạt động
 */
export const getActiveUsersController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const users = await getActiveUsersService();

    res.status(200).json({
      message: "Get active users successfully",
      data: users,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * 👀 Xem profile của user khác
 */
export const getUserProfileController = async (
  req: Request<{ id: string }>,
  res: Response,
  next: NextFunction,
) => {
  try {
    const { id } = req.params;

    const user = await getUserProfileService(id);

    res.status(200).json({
      message: "Get user profile successfully",
      data: user,
    });
  } catch (error) {
    next(error);
  }
};

export const saveFCMToken = async (req: Request, res: Response) => {
  const userId = req.user!.id.toString();
  const { token } = req.body;

  await saveFCMTokenService(userId, token);

  res.json({ success: true });
};

export const removeFCMToken = async (req: Request, res: Response) => {
  const userId = req.user!.id.toString();
  const { token } = req.body;

  await removeFCMTokenService(userId, token);

  res.json({ success: true });
};

// =========================
// 🔥 GET FULL STATISTICS
// =========================
export const getFullStatisticsController = async (
  req: Request,
  res: Response,
) => {
  try {
    const { month, year } = req.query;

    const data = await getFullStatisticsAggregate(Number(month), Number(year));

    res.status(200).json({
      success: true,
      ...data,
    });
  } catch (err: any) {
    console.error("❌ Get statistics error:", err);

    res.status(err.status || 500).json({
      success: false,
      message: err.message || "Get statistics failed",
    });
  }
};

/** Thống kê nhiều kỳ trong 1 lần gọi: ?mode=months&from=YYYY-MM&to=YYYY-MM | ?mode=range&from=YYYY-MM-DD&to=YYYY-MM-DD */
export const getStatisticsPeriodController = async (req: Request, res: Response) => {
  try {
    const { mode, from, to } = req.query;
    const data = await getStatisticsPeriod(String(mode || ""), String(from || ""), String(to || ""));
    res.status(200).json({ success: true, ...data });
  } catch (err: any) {
    console.error("❌ Get statistics period error:", err);
    res.status(err.status || 500).json({ success: false, message: err.message || "Get statistics failed" });
  }
};

/**
 * Trang Tổng quan: gộp 6 API thành 1 lần gọi (server chạy song song).
 * Web tách kết quả vào cache của từng API cũ → các trang khác dùng lại, không gọi lại.
 * ?month&year&scope=admin|mine (scope=admin chỉ có tác dụng với admin/dev)
 */
export const getDashboardBundleController = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id.toString();
    const role = req.user!.role.toString();
    const now = new Date();
    const month = Number(req.query.month) || now.getMonth() + 1;
    const year = Number(req.query.year) || now.getFullYear();
    const asAdmin = (role === "admin" || role === "dev") && req.query.scope !== "mine";

    const [dashboard, statistics, tasks, professional, autopsy, pendingUsers] = await Promise.all([
      getDashboardData(userId, role),
      getFullStatisticsAggregate(month, year),
      asAdmin ? taskService.getAllTasks(month, year) : taskService.getMyTasks(userId, month, year),
      professionalService.filterCaseItems({ month, year }),
      autopsyService.filterCaseItems({ month, year }),
      asAdmin ? getUsersByStatusService("pending", { id: userId, email: req.user!.email }) : Promise.resolve(null),
    ]);

    res.status(200).json({
      success: true,
      data: { month, year, dashboard, statistics: { success: true, ...statistics }, tasks, professional, autopsy, pendingUsers },
    });
  } catch (err: any) {
    console.error("❌ Dashboard bundle error:", err);
    res.status(err.status || 500).json({ success: false, message: err.message || "Dashboard failed" });
  }
};

export const getMyCompletedTasksController = async (
  req: Request,
  res: Response,
) => {
  try {
    const userId = req.user!.id.toString();

    const tasks = await getMyStatisticsAggregate(userId);

    res.status(200).json({
      success: true,
      data: tasks,
    });
  } catch (err: any) {
    console.error("❌ Get completed tasks error:", err);

    res.status(500).json({
      success: false,
      message: err.message || "Get completed tasks failed",
    });
  }
};

export const getCompletedTasksByUserController = async (
  req: Request,
  res: Response,
) => {
  try {
    const { userId } = req.params;

    const tasks = await getMyStatisticsAggregate(userId.toString());

    res.status(200).json({
      success: true,
      data: tasks,
    });
  } catch (err: any) {
    console.error("❌ Get user tasks error:", err);

    res.status(err.status || 500).json({
      success: false,
      message: err.message || "Get tasks failed",
    });
  }
};

export const getDashboardController = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id.toString();
    const role = req.user!.role.toString();

    const data = await getDashboardData(userId, role);

    res.status(200).json({
      success: true,
      data,
    });
  } catch (err) {
    console.error("❌ Dashboard error:", err);

    res.status(500).json({
      success: false,
      message: "Get dashboard failed",
    });
  }
};

export const getCompletedItemsController = async (req: Request, res: Response) => {
  try {
    const { userId, mode, month, year, from, to } = req.query;
    const data = await getCompletedItemsService({
      userId: userId ? String(userId) : undefined,
      mode: mode ? String(mode) : undefined,
      month: month ? Number(month) : undefined,
      year: year ? Number(year) : undefined,
      from: from ? String(from) : undefined,
      to: to ? String(to) : undefined,
    });
    res.status(200).json({ success: true, data });
  } catch (err: any) {
    console.error("❌ Completed items error:", err);
    res.status(err.status || 500).json({
      success: false,
      message: err.message || "Get completed items failed",
    });
  }
};

export const getLateItemsController = async (req: Request, res: Response) => {
  try {
    const { userId, mode, month, year, from, to } = req.query;
    const data = await getLateItemsService({
      requesterId: req.user!.id.toString(),
      requesterRole: req.user!.role.toString(),
      userId: userId ? String(userId) : undefined,
      mode: mode ? String(mode) : undefined,
      month: month ? Number(month) : undefined,
      year: year ? Number(year) : undefined,
      from: from ? String(from) : undefined,
      to: to ? String(to) : undefined,
    });
    res.status(200).json({ success: true, data });
  } catch (err: any) {
    console.error("❌ Late items error:", err);
    res.status(err.status || 500).json({
      success: false,
      message: err.message || "Get late items failed",
    });
  }
};

/**
 * 🗑️ Người dùng tự xoá tài khoản của mình
 */
export const deleteMyAccountController = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result = await deleteMyAccountService(req.user!.id.toString(), req.body?.password);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};
