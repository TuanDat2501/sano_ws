import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";

// 🚀 HÀM TÍNH TUẦN CHUẨN CẮT BIÊN THÁNG (Đồng bộ tuyệt đối với Lịch Việt Nam: Thứ 2 - Chủ Nhật)
function getWeekDateRangeByMonth(year: number, month: number, weekNumber: number) {
    // Dùng giờ trưa (12:00:00) để lấy đúng số ngày, tránh lệch múi giờ
    const totalDays = new Date(year, month, 0, 12, 0, 0).getDate();
    const firstDayOfMonth = new Date(year, month - 1, 1, 12, 0, 0);
    const startDayOfWeek = firstDayOfMonth.getDay();

    const isFirstDaySunday = startDayOfWeek === 0;

    // Nếu mùng 1 là Chủ Nhật -> Tuần 1 bắt đầu từ mùng 2 (Thứ Hai) đến mùng 8 (Chủ Nhật)
    let startDay = isFirstDaySunday ? 2 : 1;
    let endDay = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);

    if (weekNumber > 1) {
        const firstWeekEnd = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);
        startDay = firstWeekEnd + (weekNumber - 2) * 7 + 1;
        endDay = startDay + 6;
    }

    endDay = Math.min(endDay, totalDays);

    const pad = (num: number) => num.toString().padStart(2, '0');

    // Ép cứng múi giờ Việt Nam (+07:00) cho truy vấn DB
    const startOfWeek = new Date(`${year}-${pad(month)}-${pad(startDay)}T00:00:00+07:00`);
    const endOfWeek = new Date(`${year}-${pad(month)}-${pad(endDay)}T23:59:59.999+07:00`);

    return { start: startOfWeek, end: endOfWeek };
}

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

                // ========================================================
                // 🚀 BƯỚC 1: LỌC BỎ CÁC BÀI BỊ REJECT HOẶC YÊU CẦU LÀM LẠI
                // ========================================================
                const rejectedLogs = rawUserLogs.filter(log =>
                    ["REJECT_TASK", "REJECT_CONTENT", "REJECT_ANIMATION", "REJECT_EDIT"].includes(String(log.action || "").toUpperCase())
                );

                const rejectedTaskJobs = new Set<string>();
                rejectedLogs.forEach(rLog => {
                    let rJobCategory = rLog.jobCategory;
                    if (!rJobCategory) {
                        if (rLog.action === "REJECT_CONTENT") rJobCategory = "CONTENT";
                        else if (rLog.action === "REJECT_ANIMATION") rJobCategory = "ANIMATION";
                        else if (rLog.action === "REJECT_EDIT") rJobCategory = "EDIT";
                        else rJobCategory = "GENERAL";
                    }
                    rejectedTaskJobs.add(`${rLog.taskId}_${rJobCategory}`);
                });

                const validUserLogs = rawUserLogs.filter(log => {
                    if (String(log.action || "").toUpperCase() !== "DAILY_REPORT") return false;

                    // Chặn thẳng nếu task đang bị cờ isReject
                    if (log.task?.isReject) return false;

                    let currentJob = log.jobCategory;
                    if (!currentJob) {
                        const txt = String(log.details || "").toLowerCase();
                        if (txt.includes("gán thủ công")) currentJob = "MANUAL";
                        else if (txt.includes("kịch bản") || txt.includes("bố cục")) currentJob = "CONTENT";
                        else if (txt.includes("prj thô") || txt.includes("link project") || txt.includes("audio") || txt.includes("âm thanh") || txt.includes("video render")) currentJob = "EDIT";
                        else if (txt.includes("chuyển động")) currentJob = "ANIMATION";
                        else if (txt.includes("đã đăng") || txt.includes("thumbnail")) currentJob = "PUBLISH";
                        else currentJob = "GENERAL";
                    }

                    if (rejectedTaskJobs.has(`${log.taskId}_${currentJob}`) || rejectedTaskJobs.has(`${log.taskId}_GENERAL`)) {
                        return false;
                    }
                    return true;
                });

                const mappedLogs = validUserLogs.map(log => ({ ...log, typeStr: "Báo cáo", isCounted: false }));
                const uniqueTasks = new Map<string, any>();

                mappedLogs.forEach(log => {
                    if (!log.task) return;
                    let jobCategory = (log as any).jobCategory;

                    if (!jobCategory) {
                        const combinedText = String(log.details || "").toLowerCase();
                        if (combinedText.includes("gán thủ công")) jobCategory = "MANUAL";
                        else if (combinedText.includes("kịch bản") || combinedText.includes("bố cục")) jobCategory = "CONTENT";
                        else if (combinedText.includes("prj thô") || combinedText.includes("link project") || combinedText.includes("audio") || combinedText.includes("âm thanh") || combinedText.includes("video render")) jobCategory = "EDIT";
                        else if (combinedText.includes("chuyển động")) jobCategory = "ANIMATION";
                        else if (combinedText.includes("đã đăng") || combinedText.includes("thumbnail")) jobCategory = "PUBLISH";
                        else jobCategory = "GENERAL";
                    }

                    if (jobCategory && jobCategory !== 'GENERAL') {
                        const uniqueKey = jobCategory === 'MANUAL' ? `${log.id}_MANUAL` : `${log.taskId}_${jobCategory}`;
                        if (!uniqueTasks.has(uniqueKey)) {
                            uniqueTasks.set(uniqueKey, log.task);
                            log.isCounted = true;
                        }
                    }
                });

                const allUserLogs = [...mappedLogs].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
                const targetValue = kpiRecord?.targetValue || 0;
                let targetDetails: any[] = [];
                try { if (kpiRecord?.targetDetails) targetDetails = typeof kpiRecord.targetDetails === 'string' ? JSON.parse(kpiRecord.targetDetails) : kpiRecord.targetDetails; } catch (e) { }

                let percent = 0;
                let totalTargetMinutes = 0;
                let totalActualMinutes = 0;
                let actualCount = uniqueTasks.size;

                if (targetDetails && targetDetails.length > 0) {
                    // 1. Tính tổng số phút mục tiêu (Target)
                    targetDetails.forEach(t => {
                        t.actualCount = 0;
                        t.actualMinutes = 0;
                        totalTargetMinutes += (Number(t.targetCount) || 0) * (Number(t.duration) || 0);
                    });

                    // 2. Quét tất cả các task đã làm
                    uniqueTasks.forEach((task, uniqueKey) => {
                        const jobCategory = uniqueKey.split('_').pop() || 'CONTENT';
                        const channelId = task.channel?.id;
                        const isReworkTask = Boolean(task.isRework);
                        const baseTaskDuration = Math.max(0, Number(task.duration) || 0);
                        // EDIT được cộng đủ phút nối bài cũ, vẫn chỉ tính 1 bài/Task/khâu.
                        // CONTENT, ANIMATION và PUBLISH giữ nguyên task.duration.
                        const extraJoinedDuration =
                            ['EDIT', 'PUBLISH'].includes(jobCategory)
                                ? Math.max(0, Number(task.editExtraDuration) || 0)
                                : 0;
                        const actualTaskDuration =baseTaskDuration + extraJoinedDuration;

                        // 🚀 BƯỚC 2: LỌC KPI THÔNG MINH (SMART FILTER CÂN CẢ 2 BÀI GIỐNG NHAU KHÁC PHÚT)
                        const findSmartTarget = (isChannelSpecific: boolean) => {
                            const baseFilter = (t: any) => {
                                const matchChannel = isChannelSpecific ? (t.channelId === channelId) : (!t.channelId || t.channelId === "");
                                const matchJob = (t.jobCategory || 'CONTENT') === jobCategory;

                                // 🚀 ĐẶC QUYỀN QUẢN LÝ KÊNH: Bỏ qua kiểm tra Mới/Sửa, khớp tất cả
                                const matchRework = jobCategory === 'PUBLISH' ? true : Boolean(t.isRework) === isReworkTask;

                                return matchChannel && matchJob && matchRework;
                            };

                            let found = targetDetails.find(t => baseFilter(t) && Number(t.duration) === actualTaskDuration && (t.actualCount || 0) < Number(t.targetCount));
                            if (!found) found = targetDetails.find(t => baseFilter(t) && Number(t.duration) === actualTaskDuration);
                            if (!found) found = targetDetails.find(t => baseFilter(t) && (t.actualCount || 0) < Number(t.targetCount));
                            if (!found) found = targetDetails.find(t => baseFilter(t));

                            return found;
                        };

                        let matchedTarget = findSmartTarget(true);
                        if (!matchedTarget) {
                            matchedTarget = findSmartTarget(false);
                        }

                        // Thời lượng thực tế tính theo khâu: EDIT = duration + editExtraDuration.
                        // target.duration chỉ là thời lượng tiêu chuẩn để tính số phút được giao.
                        // Smart Filter ưu tiên khớp tổng phút EDIT; nếu không khớp vẫn fallback theo khâu/kênh.
                        const realDuration = Math.max(0, actualTaskDuration);

                        if (matchedTarget) {
                            matchedTarget.actualCount = (matchedTarget.actualCount || 0) + 1;
                            // Cộng đúng phút thực tế vào từng nhóm chỉ tiêu chi tiết.
                            matchedTarget.actualMinutes = (matchedTarget.actualMinutes || 0) + realDuration;
                        }

                        // Bao gồm cả sản phẩm làm thêm không có chỉ tiêu tương ứng.
                        totalActualMinutes += realDuration;
                    });

                    // 3. Tính % KPI (Tổng tiến độ) = Lấy Tổng Thực Tế / Tổng Mục Tiêu
                    percent = totalTargetMinutes > 0 ? Math.round((totalActualMinutes / totalTargetMinutes) * 100) : 0;
                } else {
                    percent = targetValue > 0 ? Math.round((actualCount / targetValue) * 100) : 0;
                }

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
            const totalWeeksInMonth = [1, 2, 3, 4, 5];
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
            const monthEnd = getWeekDateRangeByMonth(year, month, 5).end;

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
