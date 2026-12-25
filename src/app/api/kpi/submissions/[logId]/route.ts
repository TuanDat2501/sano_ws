import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { TaskLogAction } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import { getCountedJob } from "@/lib/kpi/engine";
import { getKpiDeletionPermission } from "@/lib/kpi/submission-permissions";
import { getAvailableWeeksInMonth, getWeekDateRangeByMonth } from "@/lib/kpi/dates";

export const dynamic = "force-dynamic";

function getVietnamYearMonth(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "numeric",
  }).formatToParts(date);
  const value = (kind: string) => Number(parts.find(part => part.type === kind)?.value);
  return { year: value("year"), month: value("month") };
}

export async function DELETE(_req: Request, context: { params: Promise<{ logId: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    const actorId = String((session?.user as any)?.id || "");
    if (!session?.user || !actorId) return NextResponse.json({ error: "Vui lòng đăng nhập lại" }, { status: 401 });

    const { logId } = await context.params;
    if (!logId || logId.length > 200) return NextResponse.json({ error: "ID báo cáo không hợp lệ" }, { status: 400 });

    const chosen = await prisma.taskLog.findUnique({
      where: { id: logId },
      include: { task: { select: { id: true, isReject: true } } },
    });
    if (!chosen) return NextResponse.json({ error: "Báo cáo không tồn tại hoặc đã được thu hồi" }, { status: 404 });
    const permission = await getKpiDeletionPermission(actorId, chosen.userId);
    if (!permission.allowed) {
      return NextResponse.json({ error: "Bạn chỉ được xóa KPI của mình hoặc nhân sự trong team mình quản lý" }, { status: 403 });
    }
    // KPI thuộc về người nộp; actorId chỉ dùng kiểm tra quyền và lưu dấu vết.
    const ownerId = chosen.userId;

    const chosenJob = getCountedJob(chosen);
    if (!chosenJob) return NextResponse.json({ error: "Không phải báo cáo KPI hợp lệ" }, { status: 400 });

    const { year, month } = getVietnamYearMonth(chosen.createdAt);
    const matchingWeek = getAvailableWeeksInMonth(year, month).find(w => {
      const { start, end } = getWeekDateRangeByMonth(year, month, w);
      return chosen.createdAt >= start && chosen.createdAt <= end;
    });
    if (!matchingWeek) return NextResponse.json({ error: "Không xác định được tuần KPI của báo cáo" }, { status: 400 });

    const { start, end } = getWeekDateRangeByMonth(year, month, matchingWeek);
    const result = await prisma.$transaction(async tx => {
      // isLocked/hasBeenLocked chỉ khóa việc chỉnh TARGET, không khóa thu hồi TaskLog KPI.
      // Quyền SELF/TEAM/ALL đã được xác thực phía server trước transaction.
      const sameTaskLogs = await tx.taskLog.findMany({
        where: {
          userId: ownerId, taskId: chosen.taskId, action: TaskLogAction.DAILY_REPORT,
          createdAt: { gte: start, lte: end },
        },
        include: { task: { select: { id: true, isReject: true } } },
      });
      const toRemove = sameTaskLogs.filter(log =>
        chosenJob === "MANUAL" ? log.id === chosen.id : getCountedJob(log) === chosenJob
      );
      if (!toRemove.some(log => log.id === chosen.id)) {
        return { error: "Báo cáo đã thay đổi, vui lòng tải lại trang", status: 409 };
      }

      const ids = toRemove.map(log => log.id);
      const removed = await tx.taskLog.deleteMany({ where: { id: { in: ids }, userId: ownerId } });
      if (removed.count !== ids.length) throw new Error("Các báo cáo đã thay đổi trong lúc thu hồi");

      // Giữ dấu vết thao tác trong TaskLog, nhưng action UPDATE_LINK không tính KPI.
      await tx.taskLog.create({
        data: {
          taskId: chosen.taskId, userId: ownerId, action: TaskLogAction.UPDATE_LINK,
          jobCategory: chosen.jobCategory,
          // TaskLog.details có thể là VARCHAR(191); giữ nhật ký ngắn để tránh lỗi DB.
          details: `KPI_REVOKED: ${chosenJob}; ${year}-${month} W${matchingWeek}; actor=${actorId}; n=${ids.length}; log=${chosen.id}`.slice(0, 190),
        },
      });
      return { success: true, removed: removed.count, year, month, weekNumber: matchingWeek, jobCategory: chosenJob, revokedBy: actorId, ownerId };
    }, { maxWait: 10000, timeout: 15000 });

    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result);
  } catch (error) {
    console.error("KPI DELETE SUBMISSION:", error);
    return NextResponse.json({ error: "Không thể thu hồi KPI; vui lòng thử lại" }, { status: 500 });
  }
}
