import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { TaskLogAction } from "@prisma/client";

export const dynamic = "force-dynamic";

const ZONE = "Asia/Ho_Chi_Minh";
const dateFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit"
});

function dateKeyVN(date: Date): string {
    const parts = dateFormatter.formatToParts(date);
    const get = (type: string) => parts.find(p => p.type === type)?.value || "";
    return `${get("year")}-${get("month")}-${get("day")}`;
}

// Boundaries are explicit UTC+7, regardless of the server's timezone.
function dayBoundary(raw: string | null, isEnd: boolean): Date | null {
    const day = raw || dateKeyVN(new Date());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const parsed = new Date(`${day}T${isEnd ? "23:59:59.999" : "00:00:00.000"}+07:00`);
    return Number.isFinite(parsed.getTime()) && dateKeyVN(parsed) === day ? parsed : null;
}

// Typed as Prisma enum values, rather than string[], for Prisma `action: { in: ... }`.
const REJECT_ACTIONS: TaskLogAction[] = [
    TaskLogAction.REJECT_TASK,
    TaskLogAction.REJECT_CONTENT,
    TaskLogAction.REJECT_ANIMATION,
    TaskLogAction.REJECT_EDIT,
];
const REJECT_ACTION_SET: ReadonlySet<string> = new Set(REJECT_ACTIONS);

function legacyProgressOnly(log: { jobCategory: string | null; details: string | null }): boolean {
    const job = String(log.jobCategory || "").toUpperCase();
    const details = String(log.details || "").toLowerCase();
    // Cùng quy tắc với API PATCH Task: EDIT chỉ hoàn thành khi nộp Video Render,
    // PUBLISH hoàn thành khi nộp Thumbnail HOẶC Link Video Đã Đăng (YT).
    // Không coi DAILY_REPORT cũ từ Audio/PRJ là sản phẩm hoàn thành.
    // Thumbnail thuộc PUBLISH; Thumbnail bị ghi nhầm EDIT trước đây không tính EDIT.
    if (job === "EDIT") return !details.includes("video render");
    if (job === "PUBLISH") return !(details.includes("đã đăng") || details.includes("publishlink") || details.includes("thumbnail") || details.includes("thumb"));
    return false;
}

function displayLink(log: any, task: any): { name: string; url: string } {
    const detail = String(log.details || "").toLowerCase();
    const title = task.title || "Task";
    const fallback = `/tasks?taskId=${encodeURIComponent(task.id)}`;
    if (REJECT_ACTION_SET.has(String(log.action || "").toUpperCase())) {
        return { name: `[Làm lại] ${title}`, url: task.videoLink || task.roughProjectLink || task.animationLink || task.scriptLink || fallback };
    }
    const fields: Array<[string[], string, string]> = [
        [["text eng"], "Text ENG", "englishScriptLink"],
        [["audio"], "Audio", "audioLink"],
        [["bố cục"], "Bố cục", "storyboardLink"],
        [["thumbnail", "thumb"], "Thumb", "thumbnailLink"],
        [["prj thô"], "PRJ Thô", "roughProjectLink"],
        [["dựng chính", "link project", "prj chính"], "PRJ Chính", "linkProject"],
        [["chuyển động"], "Chuyển động", "animationLink"],
        [["video render"], "Video", "videoLink"],
        [["đã đăng"], "Đã đăng", "publishLink"],
        [["kịch bản"], "Kịch bản", "scriptLink"],
    ];
    for (const [terms, label, field] of fields) {
        if (terms.some(term => detail.includes(term))) {
            return { name: `[${label}] ${title}`, url: task[field] || fallback };
        }
    }
    const category = String(log.jobCategory || "").toUpperCase();
    const byCategory: Record<string, [string, string[]]> = {
        CONTENT: ["Kịch bản", ["scriptLink", "storyboardLink"]],
        EDIT: ["Video", ["videoLink"]],
        ANIMATION: ["Chuyển động", ["animationLink"]],
        PUBLISH: ["Đã đăng / Thumbnail", ["thumbnailLink", "publishLink"]],
    };
    const match = byCategory[category];
    if (match) {
        const url = match[1].map(field => task[field]).find(Boolean) || fallback;
        return { name: `[${match[0]}] ${title}`, url };
    }
    return { name: `[Cập nhật] ${title}`, url: fallback };
}

type LinkItem = { name: string; url: string; channelName: string; taskId: string };
type DayReport = { hasReported: boolean; kpiCount: number; links: LinkItem[] };

export async function GET(request: Request) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const currentUser = session.user as any;
        const hasPermission = currentUser.permissions?.includes("MENU_DAILY_REPORT") ||
            ["ADMIN", "BAN_GIAM_DOC"].includes(currentUser.role);
        if (!hasPermission) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

        const { searchParams } = new URL(request.url);
        const startDate = dayBoundary(searchParams.get("startDate"), false);
        const endDate = dayBoundary(searchParams.get("endDate"), true);
        if (!startDate || !endDate || startDate > endDate) {
            return NextResponse.json({ error: "Khoảng ngày không hợp lệ (YYYY-MM-DD)" }, { status: 400 });
        }

        const productionUsers = await prisma.user.findMany({
            where: { isActive: true, team: { department: { name: { contains: "Sản xuất" } } } },
            select: { id: true, fullName: true, avatarUrl: true, team: { select: { name: true } }, role: true }
        });
        const userIds = productionUsers.map(user => user.id);

        // UPDATE_LINK is fetched only for compatibility and auditing; it must not
        // appear as a submitted product in Daily Report.
        // Reject actions are used to exclude rejected submissions for the selected period.
        const taskLogs = userIds.length ? await prisma.taskLog.findMany({
            where: {
                userId: { in: userIds },
                createdAt: { gte: startDate, lte: endDate },
                action: { in: ["DAILY_REPORT", "UPDATE_LINK", ...REJECT_ACTIONS] }
            },
            include: {
                task: { select: {
                    id: true, title: true, isReject: true, linkContent: true, scriptLink: true,
                    englishScriptLink: true, storyboardLink: true, audioLink: true,
                    thumbnailLink: true, videoLink: true, publishLink: true,
                    linkProject: true, roughProjectLink: true, animationLink: true,
                    channel: { select: { name: true } }
                } }
            },
            orderBy: { createdAt: "asc" }
        }) : [];

        const logsByUser = new Map<string, typeof taskLogs>();
        for (const log of taskLogs) {
            const list = logsByUser.get(log.userId) || [];
            list.push(log);
            logsByUser.set(log.userId, list);
        }

        // Reject may be issued by a manager who is NOT part of productionUsers.
        // Query rejects for the displayed Tasks, regardless of the actor's userId.
        const taskIds = [...new Set(taskLogs.map(log => log.taskId))];
        const rejectionLogs = taskIds.length ? await prisma.taskLog.findMany({
            where: {
                taskId: { in: taskIds },
                createdAt: { gte: startDate, lte: endDate },
                action: { in: [...REJECT_ACTIONS] }
            },
            select: { taskId: true, jobCategory: true, action: true }
        }) : [];

        // Match existing /api/kpi behavior: reject a task/job reported in this period.
        const rejected = new Set<string>();
        for (const log of rejectionLogs) {
            const action = String(log.action || "").toUpperCase();
            if (!REJECT_ACTION_SET.has(action)) continue;
            let job = String(log.jobCategory || "").toUpperCase();
            if (!job || job === "GENERAL") {
                job = action === "REJECT_CONTENT" ? "CONTENT" :
                    action === "REJECT_ANIMATION" ? "ANIMATION" :
                    action === "REJECT_EDIT" ? "EDIT" : "GENERAL";
            }
            rejected.add(`${log.taskId}_${job}`);
        }

        const reportData = productionUsers.map(user => {
            const dailyReports: Record<string, DayReport> = {};
            const countedJobsByDay = new Map<string, Set<string>>();
            const seenLinksByDay = new Map<string, Set<string>>();

            for (const log of logsByUser.get(user.id) || []) {
                const task = log.task;
                if (!task || String(log.details || "").includes("gỡ/xóa")) continue;

                // Daily Report = sản phẩm đã nộp, không phải nhật ký dán link tiến độ.
                // Loại UPDATE_LINK (Audio/Project...) và các DAILY_REPORT cũ do
                // API trước đây từng tạo sai cho Audio / PRJ thô / PRJ chính.
                // Thumbnail PUBLISH là sản phẩm hợp lệ, không bị lọc.
                if (log.action !== TaskLogAction.DAILY_REPORT || legacyProgressOnly(log)) continue;

                const date = dateKeyVN(log.createdAt);
                if (!dailyReports[date]) dailyReports[date] = { hasReported: true, kpiCount: 0, links: [] };

                const category = String(log.jobCategory || "").toUpperCase();
                const isCounted = log.action === "DAILY_REPORT" &&
                    ["CONTENT", "EDIT", "ANIMATION", "PUBLISH"].includes(category) &&
                    !task.isReject &&
                    !rejected.has(`${task.id}_${category}`) && !rejected.has(`${task.id}_GENERAL`);

                if (isCounted) {
                    if (!countedJobsByDay.has(date)) countedJobsByDay.set(date, new Set());
                    countedJobsByDay.get(date)!.add(`${task.id}_${category}`);
                }

                const { name, url } = displayLink(log, task);
                const link: LinkItem = {
                    name, url, channelName: task.channel?.name || "Chưa chọn kênh", taskId: task.id
                };
                const fingerprint = JSON.stringify(link);
                if (!seenLinksByDay.has(date)) seenLinksByDay.set(date, new Set());
                if (!seenLinksByDay.get(date)!.has(fingerprint)) {
                    dailyReports[date].links.push(link);
                    seenLinksByDay.get(date)!.add(fingerprint);
                }
            }

            for (const [date, report] of Object.entries(dailyReports)) {
                report.kpiCount = countedJobsByDay.get(date)?.size || 0;
            }
            return {
                id: user.id, fullName: user.fullName, role: user.role,
                teamName: user.team?.name || "N/A", avatarUrl: user.avatarUrl,
                dailyReports
            };
        });

        return NextResponse.json(reportData, { status: 200 });
    } catch (error) {
        console.error(">>> [DAILY REPORT ERROR]:", error);
        return NextResponse.json({ error: "Server Error" }, { status: 500 });
    }
}
