import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { TaskLogAction } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import { getCountedJob, selectKpiLogs } from "@/lib/kpi/engine";
import type { KpiJob, KpiLog } from "@/lib/kpi/engine";
import { getPeriodRejections } from "@/lib/kpi/rejections";
import { getAvailableWeeksInMonth, getWeekDateRangeByMonth } from "@/lib/kpi/dates";

export const dynamic = "force-dynamic";

// Ngày của Daily Report luôn lấy theo Việt Nam, không phụ thuộc timezone máy chủ.
const vnFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
});
function vnDay(date: Date): string {
  const parts = vnFormatter.formatToParts(date);
  const get = (type: string) => parts.find(p => p.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function parseDay(raw: string | null, end = false): Date | null {
  const day = raw ?? vnDay(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T${end ? "23:59:59.999" : "00:00:00.000"}+07:00`);
  return Number.isFinite(date.getTime()) && vnDay(date) === day ? date : null;
}

// Được dùng DUY NHẤT để đặt nhãn loại link trong popup.
// Quyết định cộng KPI thuộc về selectKpiLogs() trong KPI Engine.
const LINK_KIND_RULES: ReadonlyArray<readonly [string, RegExp, string]> = [
  ["SCRIPT", /kịch\s*bản|kich\s*ban/i, "Kịch bản"],
  ["STORYBOARD", /bố\s*cục|bo\s*cuc/i, "Bố cục"],
  ["TEXT_ENG", /text\s*eng|english\s*script/i, "Text ENG"],
  ["AUDIO", /audio|âm\s*thanh|am\s*thanh/i, "Audio"],
  ["PRJ_ROUGH", /prj\s*thô|prj\s*tho|rough\s*project/i, "PRJ Thô"],
  ["PRJ_MAIN", /prj\s*chính|prj\s*chinh|dựng\s*chính|dung\s*chinh|link\s*project/i, "PRJ Chính"],
  ["VIDEO", /video\s*render/i, "Video"],
  ["ANIMATION", /chuyển\s*động|chuyen\s*dong/i, "Chuyển động"],
  ["THUMB", /thumbnail|thumb/i, "Thumb"],
  ["PUBLISH", /đã\s*đăng|da\s*dang/i, "Đã đăng"],
  ["MANUAL", /gán\s*thủ\s*công|gan\s*thu\s*cong/i, "Thủ công"],
];
const LINK_FIELDS: Record<string, string[]> = {
  SCRIPT: ["scriptLink", "linkContent"], STORYBOARD: ["storyboardLink"],
  TEXT_ENG: ["englishScriptLink"], AUDIO: ["audioLink"],
  PRJ_ROUGH: ["roughProjectLink"], PRJ_MAIN: ["linkProject"], VIDEO: ["videoLink"],
  ANIMATION: ["animationLink"], THUMB: ["thumbnailLink"], PUBLISH: ["publishLink"],
};
const JOB_FALLBACK: Record<KpiJob, string> = {
  CONTENT: "Kịch bản", EDIT: "Video", ANIMATION: "Chuyển động",
  PUBLISH: "Đã đăng", MANUAL: "Thủ công",
};
function linkKind(details: string | null | undefined, job: KpiJob): { kind: string; label: string } {
  const content = String(details || "").toLocaleLowerCase("vi");
  for (const [kind, regex, label] of LINK_KIND_RULES) {
    if (regex.test(content)) return { kind, label };
  }
  return { kind: `JOB_${job}`, label: JOB_FALLBACK[job] };
}
function submissionKey(log: { userId: string; taskId: string; id: string }, job: KpiJob, kind: string): string {
  return job === "MANUAL" ? `MANUAL:${log.id}` : JSON.stringify([log.userId, log.taskId, job, kind]);
}
type DailyLink = {
  name: string; url: string; channelName: string; taskId: string;
  isResubmission: boolean; isCounted: boolean; jobCategory: KpiJob;
};
type DailyCell = {
  hasReported: boolean; hasNewReport: boolean; kpiCount: number;
  resubmissionCount: number; links: DailyLink[];
};

export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const actor = session.user as { role?: string; permissions?: string[] };
    if (!(["ADMIN", "BAN_GIAM_DOC"].includes(String(actor.role)) ||
      actor.permissions?.includes("MENU_DAILY_REPORT"))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const params = new URL(request.url).searchParams;
    const start = parseDay(params.get("startDate"));
    const end = parseDay(params.get("endDate"), true);
    if (!start || !end || start > end || end.getTime() - start.getTime() > 1000 * 60 * 60 * 24 * 62) {
      return NextResponse.json({ error: "Khoảng ngày không hợp lệ (tối đa 62 ngày)" }, { status: 400 });
    }

    const users = await prisma.user.findMany({
      where: { isActive: true, team: { department: { name: { contains: "Sản xuất" } } } },
      select: { id: true, fullName: true, avatarUrl: true, role: true, team: { select: { name: true } } },
    });
    if (users.length === 0) return NextResponse.json([], { headers: { "Cache-Control": "no-store" } });
    const userIds = users.map(u => u.id);

    // 1. Chỉ những DAILY_REPORT thực sự được xem là ứng viên KPI.
    const monthLogs = await prisma.taskLog.findMany({
      where: { userId: { in: userIds }, action: TaskLogAction.DAILY_REPORT,
        createdAt: { gte: start, lte: end } },
      select: {
        id: true, userId: true, taskId: true, action: true, jobCategory: true,
        details: true, createdAt: true,
        task: { select: {
          id: true, title: true, duration: true, editExtraDuration: true,
          isReject: true, isRework: true, channelId: true,
          scriptLink: true, linkContent: true, storyboardLink: true, englishScriptLink: true,
          audioLink: true, roughProjectLink: true, linkProject: true, videoLink: true,
          animationLink: true, thumbnailLink: true, publishLink: true,
          channel: { select: { id: true, name: true } },
        } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    // 2. Sử dụng Engine của chính dự án để tính từng tuần, KHÔNG dùng Set/regex
    //    khác để quyết định KPI. Reject do quản lý khác thực hiện cũng được đưa vào.
    const validWeeks: Array<{ start: Date; end: Date }> = [];
    // Tạo danh sách tháng bằng năm/tháng Việt Nam, tránh vòng lặp UTC lệch tháng.
    const [fromYear, fromMonth] = vnDay(start).split("-").map(Number);
    const [toYear, toMonth] = vnDay(end).split("-").map(Number);
    for (let year = fromYear, month = fromMonth;
      year < toYear || (year === toYear && month <= toMonth);
      month++) {
      for (const week of getAvailableWeeksInMonth(year, month)) {
        const bounds = getWeekDateRangeByMonth(year, month, week);
        if (bounds.end >= start && bounds.start <= end) validWeeks.push(bounds);
      }
      if (month === 12) { year++; month = 0; }
    }
    const rejectionLogs = monthLogs.length
      ? await getPeriodRejections([...new Set(monthLogs.map(l => l.taskId))], start, end) : [];
    const userPositions = new Map(users.map(user => [user.id, String(user.role)]));
    const countedLogIds = new Set<string>();
    for (const week of validWeeks) {
      const rejectedThisWeek = rejectionLogs.filter(log => {
        const t = new Date(log.createdAt).getTime();
        return t >= week.start.getTime() && t <= week.end.getTime();
      });
      for (const user of users) {
        const logs = monthLogs.filter(log => log.userId === user.id &&
          log.createdAt >= week.start && log.createdAt <= week.end);
        if (!logs.length) continue;
        const engineLogs = selectKpiLogs(
          [...logs, ...rejectedThisWeek] as KpiLog[],
          { position: userPositions.get(user.id) },
        );
        for (const log of engineLogs) if (log.isCounted) countedLogIds.add(log.id);
      }
    }

    // 3. Ngày nộp đầu tiên của từng Task + người + JOB + LOẠI LINK,
    //    giúp xác định nộp lại ngày khác, kể cả khi đã nộp tháng trước.
    const prior = monthLogs.length ? await prisma.taskLog.findMany({
      where: { userId: { in: userIds }, taskId: { in: [...new Set(monthLogs.map(l => l.taskId))] },
        action: TaskLogAction.DAILY_REPORT, createdAt: { lt: start } },
      select: { id: true, userId: true, taskId: true, details: true, jobCategory: true, action: true, createdAt: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }) : [];
    const firstDayByKey = new Map<string, string>();
    for (const log of prior) {
      const job = getCountedJob({ ...log, task: { isReject: false } },
        { position: userPositions.get(log.userId) });
      if (!job) continue;
      const key = submissionKey(log, job, linkKind(log.details, job).kind);
      if (!firstDayByKey.has(key)) firstDayByKey.set(key, vnDay(log.createdAt));
    }

    // 4. Trả đúng shape đã được frontend Daily Report sử dụng.
    const reports = new Map<string, Record<string, DailyCell>>(users.map(u => [u.id, {}]));
    const seenLinkByDay = new Map<string, Set<string>>();
    const repeatedKindByDay = new Map<string, Set<string>>();
    for (const log of monthLogs) {
      const position = userPositions.get(log.userId);
      // Nhận diện ứng viên bằng Engine, KHÔNG tự sửa jobCategory hoặc action.
      // isReject được bỏ qua chỉ để HIỂN THỊ bài đã nộp; việc cộng KPI vẫn do Engine quyết định.
      const job = getCountedJob({ ...log, task: { isReject: false } }, { position });
      if (!job) continue;
      const day = vnDay(log.createdAt);
      const cellMap = reports.get(log.userId)!;
      const cell = cellMap[day] ||= {
        hasReported: true, hasNewReport: false, kpiCount: 0, resubmissionCount: 0, links: [],
      };
      const { kind, label } = linkKind(log.details, job);
      const key = submissionKey(log, job, kind);
      const firstDay = firstDayByKey.get(key);
      const isResubmission = job !== "MANUAL" && firstDay !== undefined && firstDay !== day;
      if (firstDay === undefined) firstDayByKey.set(key, day);
      const counted = countedLogIds.has(log.id);
      // Daily Report chỉ xem lần nộp MỚI là báo cáo mới.
      // Engine là nguồn duy nhất xác định eligibility, dedupe và Reject;
      // nhãn nộp lại khác ngày không được cộng hàng thống kê.
      if (counted && !isResubmission) cell.kpiCount++;
      const dayKey = `${log.userId}:${day}`;
      if (isResubmission) {
        const repeated = repeatedKindByDay.get(dayKey) || new Set<string>();
        repeated.add(key);
        repeatedKindByDay.set(dayKey, repeated);
      }
      // Link hiện tại nằm trong Task, TaskLog không lưu snapshot của link cũ.
      const task = log.task;
      const fallback = `/tasks?taskId=${encodeURIComponent(task.id)}`;
      const fields = LINK_FIELDS[kind] || [];
      const url = fields.map(field => (task as any)[field]).find(Boolean) || fallback;
      const item: DailyLink = {
        name: `[${label}] ${task.title || "Task"}`,
        url, channelName: task.channel?.name || "Chưa gắn kênh", taskId: task.id,
        isResubmission, isCounted: counted, jobCategory: job,
      };
      // Cùng loại link sửa nhiều lần trong ngày: popup chỉ hiển thị một dòng.
      const seen = seenLinkByDay.get(dayKey) || new Set<string>();
      if (!seen.has(key)) {
        seen.add(key);
        cell.links.push(item);
      }
      seenLinkByDay.set(dayKey, seen);
    }
    return NextResponse.json(users.map(user => {
      const dailyReports = reports.get(user.id)!;
      for (const [day, cell] of Object.entries(dailyReports)) {
        cell.resubmissionCount = repeatedKindByDay.get(`${user.id}:${day}`)?.size || 0;
        cell.hasNewReport = cell.kpiCount > 0;
      }
      return { id: user.id, fullName: user.fullName, role: user.role,
        teamName: user.team?.name || "N/A", avatarUrl: user.avatarUrl, dailyReports };
    }), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[DAILY REPORT / KPI ENGINE]:", error);
    return NextResponse.json({ error: "Lỗi tải báo cáo ngày" }, { status: 500 });
  }
}
