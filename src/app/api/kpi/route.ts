import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import { getWeekDateRangeByMonth, getAvailableWeeksInMonth } from "@/lib/kpi/dates";
import { calculateKpiForUser } from "@/lib/kpi/engine";

// 🚀 HÀM TÍNH TUẦN CHUẨN CẮT BIÊN THÁNG (Đồng bộ tuyệt đối với Lịch Việt Nam: Thứ 2 - Chủ Nhật)
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
    try {
        const session = await getServerSession(authOptions);
        if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const currentUser = session.user as any;
        const { searchParams } = new URL(req.url);
        const teamId = searchParams.get("teamId");
        const year = parseInt(searchParams.get("year") || String(new Date().getFullYear()));
        const month = parseInt(searchParams.get("month") || String(new Date().getMonth() + 1));
        const weekIndex = parseInt(searchParams.get("week") || "1");

        let userWhere: any = {
            isActive: true,
            role: { notIn: ["ADMIN", "BAN_GIAM_DOC", "HR", "KE_TOAN"] }
        };

        const canFilterTeam = currentUser.permissions?.includes("MENU_TEAMS") || ["ADMIN", "BAN_GIAM_DOC", "KE_TOAN"].includes(currentUser.role);

        if (currentUser.role === "ADMIN" || canFilterTeam || currentUser.role === "LEADER") {
            if (teamId && teamId !== "ALL") userWhere.teamId = teamId;
        } else {
            if (!teamId || teamId === "ALL") return NextResponse.json({ error: "Thiếu Team ID" }, { status: 400 });
            userWhere.teamId = teamId;
        }

        const usersRaw = await prisma.user.findMany({
            where: userWhere,
            select: {
                id: true, fullName: true, role: true, avatarUrl: true,
                team: { select: { name: true } },
                channelMemberships: { select: { channelId: true, roleOnChannel: true } }
            }
        });

        const users = usersRaw.filter(u => u.team?.name !== "Nhân sự" && u.team?.name !== "HR");
        if (users.length === 0) return NextResponse.json({ weekData: { year, month, weekIndex }, kpiList: [] });

        const userIds = users.map(u => u.id);

        const calculateKpiForWeek = async (targetWeek: number) => {
            const { start, end } = getWeekDateRangeByMonth(year, month, targetWeek);

            const [allKpis, allLogs] = await Promise.all([
                prisma.weeklyKPI.findMany({
                    where: { userId: { in: userIds }, year, month, weekNumber: targetWeek },
                    include: { histories: { orderBy: { createdAt: "desc" }, select: { id: true, action: true, editorName: true, changes: true, createdAt: true } } }
                }),
                prisma.taskLog.findMany({
                    where: {
                        userId: { in: userIds },
                        createdAt: { gte: start, lte: end }
                    },
                    select: {
                        id: true, action: true, details: true, jobCategory: true, createdAt: true, taskId: true, userId: true,
                        task: {
                            select: {
                                // 🚀 Lấy cờ isReject lên để lọc rác
                                id: true, title: true, status: true, duration: true, editExtraDuration: true, isRework: true, channelId: true, isReject: true,
                                scriptLink: true, englishScriptLink: true, storyboardLink: true, audioLink: true, thumbnailLink: true, videoLink: true, publishLink: true, roughProjectLink: true,
                                channel: { select: { id: true, name: true } }
                            }
                        }
                    }
                })
            ]);

            return users.map(user => {
                const kpiRecord = allKpis.find(k => k.userId === user.id);
                const rawUserLogs = allLogs.filter(l => l.userId === user.id);

                // KPI Engine: một nguồn tính KPI dùng chung với Dashboard.
                const calculation = calculateKpiForUser(rawUserLogs, kpiRecord?.targetValue || 0, kpiRecord?.targetDetails);
                const { percent, actualCount, targetDetails, totalTargetMinutes, totalActualMinutes } = calculation;
                const allUserLogs = [...calculation.logs].sort((a, b) =>
                    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
                const targetValue = kpiRecord?.targetValue || 0;

                return {
                    userId: user.id, fullName: user.fullName, role: user.role, teamName: user.team?.name || "Chưa có team",
                    targetValue, actualValue: actualCount, percent, logs: allUserLogs,
                    targetDetails, totalTargetMinutes, totalActualMinutes,
                    note: kpiRecord?.note || "", isLocked: kpiRecord?.isLocked || false,
                    hasBeenLocked: kpiRecord?.hasBeenLocked || kpiRecord?.isLocked || false,
                    kpiHistory: kpiRecord?.histories || [],
                    oldTargetValue: kpiRecord?.oldTargetValue || null, avatarUrl: user.avatarUrl || null,
                    cappedActualMinutesForPercent: totalActualMinutes
                };
            });
        };

        if (weekIndex !== 0) {
            const kpiData = await calculateKpiForWeek(weekIndex);
            kpiData.sort((a, b) => b.percent - a.percent);
            const { start, end } = getWeekDateRangeByMonth(year, month, weekIndex);
            return NextResponse.json({ weekData: { year, month, weekIndex, startDate: start, endDate: end }, kpiList: kpiData });
        } else {
            const totalWeeksInMonth = getAvailableWeeksInMonth(year, month);
            const allWeeksData = await Promise.all(totalWeeksInMonth.map(w => calculateKpiForWeek(w)));

            const monthlyKpiData = users.map(user => {
                let monthTargetValue = 0;
                let monthActualValue = 0;
                let monthTotalTargetMinutes = 0;
                let monthCappedActualMinutes = 0;
                let monthTotalActualMinutes = 0;
                let allLogs: any[] = [];
                let isAnyWeekLocked = false;

                let weeklyPercents: Record<number, number> = {};

                allWeeksData.forEach((weekData, index) => {
                    const weekNum = index + 1;
                    const userWeekKpi = weekData.find((k: any) => k.userId === user.id);
                    if (userWeekKpi) {
                        monthTargetValue += userWeekKpi.targetValue;
                        monthActualValue += userWeekKpi.actualValue;
                        monthTotalTargetMinutes += userWeekKpi.totalTargetMinutes;
                        monthCappedActualMinutes += userWeekKpi.cappedActualMinutesForPercent;
                        monthTotalActualMinutes += userWeekKpi.totalActualMinutes;
                        allLogs = [...allLogs, ...userWeekKpi.logs];
                        if (userWeekKpi.isLocked) isAnyWeekLocked = true;

                        weeklyPercents[weekNum] = userWeekKpi.percent;
                    } else {
                        weeklyPercents[weekNum] = 0;
                    }
                });

                allLogs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

                let monthPercent = 0;
                if (monthTotalTargetMinutes > 0) {
                    monthPercent = Math.round((monthTotalActualMinutes / monthTotalTargetMinutes) * 100);
                } else if (monthTargetValue > 0) {
                    monthPercent = Math.round((monthActualValue / monthTargetValue) * 100);
                }

                return {
                    userId: user.id, fullName: user.fullName, role: user.role, teamName: user.team?.name || "Chưa có team",
                    targetValue: monthTargetValue,
                    actualValue: monthActualValue,
                    percent: monthPercent,
                    logs: allLogs,
                    targetDetails: [],
                    totalTargetMinutes: monthTotalTargetMinutes,
                    totalActualMinutes: monthTotalActualMinutes,
                    note: "Hiển thị chế độ Tổng cả tháng",
                    isLocked: isAnyWeekLocked,
                    oldTargetValue: null,
                    avatarUrl: user.avatarUrl || null,
                    weeklyPercents
                };
            });

            monthlyKpiData.sort((a, b) => b.percent - a.percent);

            const monthStart = getWeekDateRangeByMonth(year, month, 1).start;
            const monthEnd = getWeekDateRangeByMonth(year, month, totalWeeksInMonth[totalWeeksInMonth.length - 1]).end;

            return NextResponse.json({ weekData: { year, month, weekIndex: 0, startDate: monthStart, endDate: monthEnd }, kpiList: monthlyKpiData });
        }

    } catch (error) {
        console.error("LỖI API KPI GET:", error);
        return NextResponse.json({ error: "Lỗi hệ thống" }, { status: 500 });
    }
}

// Lịch sử cũ trước migration vẫn giữ nguyên trong DB.note để Drawer hiển thị.
// API nhận ghi chú thủ công; không nhận log giả mạo từ frontend.
function extractManualNote(raw: unknown): string {
    const text = typeof raw === "string" ? raw.trim() : "";
    const match = /\[\d{2}:\d{2}\s+\d{2}[-/]\d{2}(?:[-/]\d{4})?\s*-\s*[^\]\r\n]+\]:?/.exec(text);
    return match ? text.slice(0, match.index).trim() : text;
}

type TargetLine = {
    channelId?: string; channelName?: string; jobCategory?: string; job?: string;
    isRework?: boolean; duration?: number; targetCount?: number;
};

function summarizeTargetChanges(oldTarget: number, oldDetails: TargetLine[], newTarget: number, newDetails: TargetLine[]) {
    type Group = { label: string; count: number; minutes: number; durations: Map<number, number> };
    const group = (rows: TargetLine[]) => {
        const result = new Map<string, Group>();
        for (const row of rows) {
            const channelName = String(row.channelName || "Kênh chung");
            const channelKey = String(row.channelId || channelName);
            const job = String(row.jobCategory || row.job || "GENERAL");
            const isRework = Boolean(row.isRework);
            const key = JSON.stringify([channelKey, job, isRework]);
            const item = result.get(key) || {
                label: `${channelName} (${job}, ${isRework ? "Sửa" : "Mới"})`,
                count: 0, minutes: 0, durations: new Map<number, number>(),
            };
            const count = Number(row.targetCount) || 0;
            const duration = Number(row.duration) || 0;
            item.count += count;
            item.minutes += count * duration;
            item.durations.set(duration, (item.durations.get(duration) || 0) + count);
            result.set(key, item);
        }
        return result;
    };
    const oldMap = group(oldDetails);
    const newMap = group(newDetails);
    const changes: string[] = [];
    const format = (m: Map<number, number>) => [...m.entries()]
        .filter(([, n]) => n > 0).sort(([a], [b]) => a - b)
        .map(([minutes, count]) => `${count} bài × ${minutes} phút`).join(" + ") || "Không có";
    for (const key of new Set([...oldMap.keys(), ...newMap.keys()])) {
        const a = oldMap.get(key);
        const b = newMap.get(key);
        const label = b?.label || a?.label || "Chỉ tiêu";
        if ((a?.count || 0) !== (b?.count || 0)) {
            changes.push(`${label}: Số bài ${a?.count || 0} → ${b?.count || 0}`);
        }
        const aDur = a?.durations || new Map<number, number>();
        const bDur = b?.durations || new Map<number, number>();
        if ([...new Set([...aDur.keys(), ...bDur.keys()])]
            .some(d => (aDur.get(d) || 0) !== (bDur.get(d) || 0))) {
            changes.push(`${label}: Thời lượng ${format(aDur)} → ${format(bDur)}`);
        }
        if ((a?.minutes || 0) !== (b?.minutes || 0)) {
            changes.push(`${label}: Tổng phút giao ${a?.minutes || 0} → ${b?.minutes || 0} phút`);
        }
    }
    if (oldTarget !== newTarget && !changes.some(c => c.includes("Số bài"))) {
        changes.push(`Tổng chỉ tiêu: ${oldTarget} → ${newTarget} bài`);
    }
    return changes;
}

export async function POST(req: Request) {
    try {
        const session = await getServerSession(authOptions);
        if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const currentUser = session.user as any;
        const hasPermission = currentUser?.permissions?.includes("MENU_KPI") || ["ADMIN", "LEADER"].includes(currentUser?.role);
        if (!hasPermission) return NextResponse.json({ error: "Không có quyền giao KPI" }, { status: 403 });

        const body = await req.json();
        const { userId, year, month, weekNumber, targetValue, targetDetails, note } = body;
        const pYear = Number(year);
        const pMonth = Number(month);
        const pWeek = Number(weekNumber);
        const pTarget = Number(targetValue);
        if (typeof userId !== "string" || !userId ||
            !Number.isInteger(pYear) || pYear < 2000 || pYear > 2100 ||
            !Number.isInteger(pMonth) || pMonth < 1 || pMonth > 12 ||
            !Number.isInteger(pWeek) || pWeek < 1 || pWeek > 5 ||
            !Number.isInteger(pTarget) || pTarget < 0 ||
            !Array.isArray(targetDetails ?? [])) {
            return NextResponse.json({ error: "Dữ liệu KPI không hợp lệ" }, { status: 400 });
        }

        const cleanedDetails: TargetLine[] = (targetDetails || []).map((row: TargetLine) => ({
            channelId: row.channelId || "",
            channelName: row.channelName || "",
            jobCategory: row.jobCategory || row.job || "CONTENT",
            isRework: Boolean(row.isRework),
            duration: Number(row.duration) || 0,
            targetCount: Number(row.targetCount) || 0,
        }));
        if (cleanedDetails.some(d => !Number.isInteger(d.targetCount) || d.targetCount! < 0 ||
            !Number.isFinite(d.duration) || d.duration! < 0)) {
            return NextResponse.json({ error: "Số lượng hoặc thời lượng không hợp lệ" }, { status: 400 });
        }

        const isAdminOrHR = ["ADMIN", "BAN_GIAM_DOC", "HR"].includes(currentUser?.role);
        const editorId = String(currentUser.id || "");
        const editorName = String(currentUser.fullName || "Hệ thống");

        // Transaction giúp ghi KPI và lịch sử cùng thành công hoặc cùng rollback.
        // Nếu có nhiều request ghi đồng thời cho cùng KPI, nên dùng isolation Serializable/optimistic version.
        const saved = await prisma.$transaction(async (tx) => {
            const existing = await tx.weeklyKPI.findUnique({
                where: { user_time_unique: { userId, year: pYear, month: pMonth, weekNumber: pWeek } },
            });
            if (existing?.isLocked && !isAdminOrHR) {
                throw new Error("KPI_LOCKED");
            }

            // Không ghi đè/xóa log cũ từng được nối vào note.
            const existingNote = String(existing?.note || "");
            const legacyHistoryStart = existingNote.search(/\[\d{2}:\d{2}\s+\d{2}[-/]\d{2}(?:[-/]\d{4})?\s*-\s*[^\]\r\n]+\]:?/);
            const legacyHistory = legacyHistoryStart >= 0 ? existingNote.slice(legacyHistoryStart).trim() : "";
            const manualNote = note === undefined ? extractManualNote(existingNote) : extractManualNote(note);
            const finalNote = [manualNote, legacyHistory].filter(Boolean).join("\n\n") || null;

            const beforeDetails = Array.isArray(existing?.targetDetails) ? existing.targetDetails as unknown as TargetLine[] : [];
            const beforeState = existing ? { targetValue: existing.targetValue, targetDetails: beforeDetails } : null;
            const afterState = { targetValue: pTarget, targetDetails: cleanedDetails };
            const changes = existing
                ? summarizeTargetChanges(existing.targetValue, beforeDetails, pTarget, cleanedDetails)
                : summarizeTargetChanges(0, [], pTarget, cleanedDetails);
            const priorLocked = Boolean(existing?.hasBeenLocked || existing?.isLocked);

            const record = existing
                ? await tx.weeklyKPI.update({
                    where: { id: existing.id },
                    data: {
                        targetValue: pTarget,
                        oldTargetValue: existing.targetValue !== pTarget ? existing.targetValue : existing.oldTargetValue,
                        targetDetails: cleanedDetails,
                        note: finalNote,
                        // Không reset hasBeenLocked khi mở khóa.
                    },
                })
                : await tx.weeklyKPI.create({
                    data: {
                        userId, year: pYear, month: pMonth, weekNumber: pWeek,
                        targetValue: pTarget, targetDetails: cleanedDetails, note: finalNote
                    },
                });

            // Luôn ghi lần giao đầu và các thay đổi thật sự, kể cả trước chốt.
            // Mọi lần sửa sau khi đã từng chốt được gắn POSTLOCK_EDIT, dù đang mở khóa.
            if (!existing || changes.length > 0) {
                await tx.kpiChangeHistory.create({
                    data: {
                        weeklyKpiId: record.id,
                        editorId: editorId || null,
                        editorName,
                        action: !existing ? "CREATED" : priorLocked ? "POSTLOCK_EDIT" : "PRELOCK_EDIT",
                        beforeState: beforeState as any,
                        afterState: afterState as any,
                        changes,
                    }
                });
            }
            return record;
        });
        return NextResponse.json({ message: "Giao KPI thành công", data: saved }, { status: 200 });
    } catch (error) {
        if (error instanceof Error && error.message === "KPI_LOCKED") {
            return NextResponse.json({ error: "Tuần này đã bị chốt KPI, không thể chỉnh sửa!" }, { status: 403 });
        }
        console.error("LỖI GÁN KPI:", error);
        return NextResponse.json({ error: "Lỗi hệ thống" }, { status: 500 });
    }
}
