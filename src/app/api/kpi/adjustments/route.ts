import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type TargetLine = {
    channelId?: string | null;
    channelName?: string | null;
    jobCategory?: string | null;
    job?: string | null;
    duration?: number | null;
    isRework?: boolean | null;
    targetCount?: number | null;
};
type KpiState = { targetValue: number; targetDetails: TargetLine[] };
type HistoryRow = {
    action: string;
    beforeState: unknown;
    afterState: unknown;
    createdAt: Date;
    id: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
}
function snapshot(value: unknown): KpiState | null {
    const obj = asRecord(value);
    if (!obj || !Array.isArray(obj.targetDetails)) return null;
    const count = Number(obj.targetValue);
    if (!Number.isFinite(count)) return null;
    return { targetValue: count, targetDetails: obj.targetDetails as TargetLine[] };
}
function keyOf(row: TargetLine): string {
    // Trùng quy tắc gom dòng của Excel (theo kênh hiển thị).
    const name = String(row.channelName || "Khác").trim().replace(/\s+/g, " ").toLocaleLowerCase("vi");
    const job = String(row.jobCategory || row.job || "CONTENT").toUpperCase();
    const duration = Number(row.duration) || 0;
    const rework = job === "PUBLISH" ? false : Boolean(row.isRework);
    return JSON.stringify([name, job, duration, rework]);
}
function groupTargets(rows: TargetLine[]) {
    const groups = new Map<string, { key: string; channelId: string; channelName: string; jobCategory: string; duration: number; isRework: boolean; count: number }>();
    for (const row of rows) {
        const key = keyOf(row);
        const job = String(row.jobCategory || row.job || "CONTENT").toUpperCase();
        const existing = groups.get(key);
        if (existing) { existing.count += Number(row.targetCount) || 0; continue; }
        groups.set(key, {
            key, channelId: String(row.channelId || ""), channelName: String(row.channelName || "Khác"),
            jobCategory: job, duration: Number(row.duration) || 0,
            isRework: job === "PUBLISH" ? false : Boolean(row.isRework), count: Number(row.targetCount) || 0,
        });
    }
    return groups;
}
function initialLockSnapshot(histories: HistoryRow[]): { state: KpiState | null; source: string; lockedAt: string | null } {
    const ordered = [...histories].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    const firstLockIndex = ordered.findIndex(h => h.action === "LOCKED");
    const firstLock = firstLockIndex < 0 ? null : ordered[firstLockIndex];
    if (firstLock) {
        // Snapshot mới lưu ngay trong sự kiện LOCKED là nguồn chính xác nhất.
        const embedded = snapshot(firstLock.afterState);
        if (embedded) return { state: embedded, source: "LOCKED_SNAPSHOT", lockedAt: firstLock.createdAt.toISOString() };
        // Dữ liệu cũ: trạng thái mới nhất ngay trước hoặc bằng lúc LOCKED.
        for (let i = firstLockIndex - 1; i >= 0; i--) {
            const fromEdit = snapshot(ordered[i].afterState);
            if (fromEdit) return { state: fromEdit, source: "PRELOCK_HISTORY", lockedAt: firstLock.createdAt.toISOString() };
        }
        // Nếu không có event giao/sửa trước lock, first POSTLOCK_EDIT.beforeState
        // có thể phản ánh giá trị tại lock, nhưng chỉ dùng nếu không có edit khác chen giữa.
        const after = ordered.slice(firstLockIndex + 1);
        for (const event of after) {
            if (["POSTLOCK_EDIT", "PRELOCK_EDIT"].includes(event.action)) {
                const preEdit = snapshot(event.beforeState);
                if (preEdit) return { state: preEdit, source: "FIRST_POSTLOCK_BEFORE", lockedAt: firstLock.createdAt.toISOString() };
                break;
            }
        }
        return { state: null, source: "MISSING_FIRST_LOCK_SNAPSHOT", lockedAt: firstLock.createdAt.toISOString() };
    }
    // Nếu bản ghi đã từng khóa nhưng lịch sử LOCKED bị thiếu: lấy trạng thái
    // trước lần sửa sau chốt đầu tiên (đây là phép khôi phục, không khẳng định chính xác).
    const firstPost = ordered.find(h => h.action === "POSTLOCK_EDIT");
    // Không có LOCKED thì không đủ cơ sở chứng minh bản ghi sửa đầu tiên
    // diễn ra ngay sau lần chốt đầu. Không xuất số gốc suy đoán.
    return { state: null,
        source: firstPost ? "REVIEW_POSTLOCK_BEFORE_NO_LOCK_EVENT" : "MISSING_FIRST_LOCK_HISTORY",
        lockedAt: null };
}

export async function GET(req: Request) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const user = session.user as { id?: string; role?: string; teamId?: string; permissions?: string[] };
        const permitted = ["ADMIN", "BAN_GIAM_DOC", "HR", "KE_TOAN", "LEADER"].includes(user.role || "") || user.permissions?.includes("MENU_KPI");
        if (!permitted) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

        const params = new URL(req.url).searchParams;
        const year = Number(params.get("year"));
        const month = Number(params.get("month"));
        const week = Number(params.get("week"));
        const teamId = params.get("teamId") || "ALL";
        if (!Number.isInteger(year) || year < 2000 || year > 2100 ||
            !Number.isInteger(month) || month < 1 || month > 12 ||
            !Number.isInteger(week) || week < 1 || week > 5) {
            return NextResponse.json({ error: "Kỳ KPI không hợp lệ" }, { status: 400 });
        }
        const canAll = ["ADMIN", "BAN_GIAM_DOC", "HR", "KE_TOAN"].includes(user.role || "");
        const canTeamFilter = canAll || user.permissions?.includes("MENU_TEAMS");
        if (!canAll && !canTeamFilter && !user.teamId) return NextResponse.json({ error: "Thiếu Team" }, { status: 403 });
        // Không cho Leader xem team ngoài phạm vi, kể cả khi có tham số teamId.
        if (!canAll && teamId !== "ALL" && teamId !== user.teamId) return NextResponse.json({ error: "Không có quyền xem team này" }, { status: 403 });
        const whereUser = canAll
            ? (teamId === "ALL" ? {} : { teamId })
            : { teamId: user.teamId };
        const users = await prisma.user.findMany({ where: { ...whereUser, isActive: true }, select: { id: true } });
        const userIds = users.map(u => u.id);
        const weeklyRows = await prisma.weeklyKPI.findMany({
            where: { year, month, weekNumber: week, userId: { in: userIds } },
            select: {
                userId: true, targetValue: true, targetDetails: true, isLocked: true, hasBeenLocked: true,
                histories: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, action: true, createdAt: true, beforeState: true, afterState: true } },
            },
        });
        const adjustments = weeklyRows.map(row => {
            const baseline = initialLockSnapshot(row.histories);
            const current = groupTargets(Array.isArray(row.targetDetails) ? row.targetDetails as TargetLine[] : []);
            const original = baseline.state ? groupTargets(baseline.state.targetDetails) : groupTargets([]);
            const keys = new Set([...original.keys(), ...current.keys()]);
            const lines = [...keys].map(key => {
                const a = original.get(key);
                const b = current.get(key);
                const info = b || a!;
                return {
                    ...info,
                    originalCount: baseline.state ? (a?.count ?? 0) : null,
                    adjustmentCount: baseline.state ? (b?.count ?? 0) - (a?.count ?? 0) : null,
                    adjustedCount: b?.count ?? 0,
                };
            });
            return {
                userId: row.userId, year, month, weekNumber: week,
                baselineStatus: baseline.state ? "AVAILABLE" : row.hasBeenLocked || row.isLocked ? "MISSING" : "NOT_LOCKED",
                baselineSource: baseline.source,
                firstLockedAt: baseline.lockedAt,
                originalTargetValue: baseline.state?.targetValue ?? null,
                currentTargetValue: row.targetValue,
                adjustmentTotal: baseline.state ? row.targetValue - baseline.state.targetValue : null,
                lines,
            };
        });
        return NextResponse.json({ year, month, weekNumber: week, adjustments });
    } catch (error) {
        console.error("KPI ADJUSTMENTS ERROR", error);
        return NextResponse.json({ error: "Lỗi tải KPI điều chỉnh" }, { status: 500 });
    }
}
