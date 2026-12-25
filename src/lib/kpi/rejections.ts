import { prisma } from "@/lib/prisma";
import { TaskLogAction } from "@prisma/client";
import type { KpiLog } from "./engine";

const REJECTION_ACTIONS: TaskLogAction[] = [
  TaskLogAction.REJECT_TASK,
  TaskLogAction.REJECT_CONTENT,
  TaskLogAction.REJECT_ANIMATION,
  TaskLogAction.REJECT_EDIT,
];

/** Truy vấn Reject của mọi người thực hiện, kể cả quản lý khác người nộp bài.
 * Chỉ áp dụng Reject xảy ra trong khoảng đang được tính KPI như logic V1.
 */
export async function getPeriodRejections(
  taskIds: string[], start: Date, end: Date
): Promise<KpiLog[]> {
  const ids = [...new Set(taskIds)].filter(Boolean);
  if (!ids.length) return [];
  const rows = await prisma.taskLog.findMany({
    where: {
      taskId: { in: ids },
      action: { in: REJECTION_ACTIONS },
      createdAt: { gte: start, lte: end },
    },
    select: {
      id: true, taskId: true, userId: true, action: true,
      details: true, jobCategory: true, createdAt: true,
    },
  });
  return rows.map(row => ({ ...row, action: String(row.action), task: null }));
}
