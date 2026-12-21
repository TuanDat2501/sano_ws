import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";

// Dong bo khoang ngay KPI voi /api/kpi (tuan cat theo bien thang, UTC+7).
function getWeekDateRangeByMonth(year: number, month: number, weekNumber: number) {
    const totalDays = new Date(year, month, 0, 12, 0, 0).getDate();
    const firstDayOfMonth = new Date(year, month - 1, 1, 12, 0, 0);
    const startDayOfWeek = firstDayOfMonth.getDay();
    const isFirstDaySunday = startDayOfWeek === 0;

    let startDay = isFirstDaySunday ? 2 : 1;
    let endDay = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);
    if (weekNumber > 1) {
        const firstWeekEnd = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);
        startDay = firstWeekEnd + (weekNumber - 2) * 7 + 1;
        endDay = startDay + 6;
    }
    endDay = Math.min(endDay, totalDays);
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
        start: new Date(`${year}-${pad(month)}-${pad(startDay)}T00:00:00+07:00`),
        end: new Date(`${year}-${pad(month)}-${pad(endDay)}T23:59:59.999+07:00`)
    };
}

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
    try {
        const session = await getServerSession(authOptions);
        if (!session || !session.user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const currentUser = session.user as any;
        const role = currentUser.role;
        const userId = currentUser.id;
        const teamId = currentUser.teamId;

        const isTopManagement = ["ADMIN", "BAN_GIAM_DOC", "HR", "KE_TOAN"].includes(role);
        const isLeader = role === "LEADER";
        const isManager = isTopManagement || isLeader;

        // 1. KHỬ MÚI GIỜ SERVER, ÉP CHUẨN GIỜ VIỆT NAM (UTC+7)
        const now = new Date();
        const localTime = now.getTime();
        const localOffset = now.getTimezoneOffset() * 60000;
        const vietnamTime = new Date(localTime + localOffset + (3600000 * 7));

        let year = vietnamTime.getFullYear();
        let month = vietnamTime.getMonth() + 1;
        const date = vietnamTime.getDate();

        const firstDayOfMonth = new Date(year, month - 1, 1, 12, 0, 0);
        const startDayOfWeek = firstDayOfMonth.getDay();

        const isFirstDaySunday = startDayOfWeek === 0;
        const firstWeekEnd = isFirstDaySunday ? 8 : 1 + (7 - startDayOfWeek);

        let currentWeekNum = 1;

        // 2. LOGIC ÉP TUẦN TƯƠNG TỰ BÊN FRONTEND (Mùng 1 Chủ Nhật -> Tính vào tháng trước)
        if (isFirstDaySunday && date === 1) {
            const prevMonthDate = new Date(year, month - 2, 1, 12, 0, 0);
            year = prevMonthDate.getFullYear();
            month = prevMonthDate.getMonth() + 1;

            const prevTotalDays = new Date(year, month, 0, 12, 0, 0).getDate();
            const prevFirstDayOfWeek = prevMonthDate.getDay();
            const prevIsFirstDaySunday = prevFirstDayOfWeek === 0;
            const prevFirstWeekEnd = prevIsFirstDaySunday ? 8 : 1 + (7 - prevFirstDayOfWeek);

            const remainingDays = prevTotalDays - prevFirstWeekEnd;
            currentWeekNum = 1 + (remainingDays > 0 ? Math.ceil(remainingDays / 7) : 0);
        } else if (date > firstWeekEnd) {
            currentWeekNum = 2 + Math.floor((date - firstWeekEnd - 1) / 7);
        }

        // 3. DÙNG ĐÚNG KHOẢNG TUẦN CỦA /api/kpi, KHÔNG LẤY THỨ HAI CỦA TUẦN LIÊN TỤC.
        const { start: startOfWeek, end: endOfWeek } = getWeekDateRangeByMonth(year, month, currentWeekNum);

        // Lùi 7 ngày chuẩn theo giờ Việt Nam
        const sevenDaysAgo = new Date(vietnamTime);
        sevenDaysAgo.setDate(vietnamTime.getDate() - 7);
        sevenDaysAgo.setHours(0, 0, 0, 0);

        // Load du log cho ca KPI tuan va bieu do 7 ngay.
        const logsFromDate = new Date(Math.min(startOfWeek.getTime(), sevenDaysAgo.getTime()));

        // 4. GENERATE CHART KHÔNG BỊ LỆCH NGÀY
        const generateEmpty7DaysChart = () => {
            const chartTemplate = [];
            for (let i = 6; i >= 0; i--) {
                const d = new Date(vietnamTime);
                d.setDate(vietnamTime.getDate() - i);
                const dateStr = d.toLocaleDateString('vi-VN', {
                    day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh'
                }).replace('/', '-');
                chartTemplate.push({ date: dateStr, done: 0 });
            }
            return chartTemplate;
        };

        // Phan loai bao cao KPI theo quy tac Task + Daily Report hien tai.
        // Audio/PRJ: tien do. Video Render: EDIT. Thumbnail/YouTube: PUBLISH.
        const getCountedJob = (log: any): string | null => {
            if (String(log.action || '').toUpperCase() !== 'DAILY_REPORT') return null;
            if (!log.task || log.task.isReject) return null;
            const detail = String(log.details || '').toLowerCase();
            if (detail.includes('gỡ/xóa') || detail.includes('go/xoa')) return null;
            if (/prj thô|prj tho|project|dựng chính|dung chinh|audio|âm thanh|am thanh/.test(detail)) return null;
            const category = String(log.jobCategory || '').toUpperCase();
            // Log cu co the luu EDIT cho Thumbnail: khong tinh EDIT.
            if (/thumbnail|thumb/.test(detail)) return category === 'PUBLISH' || !category ? 'PUBLISH' : null;
            if (/video render/.test(detail)) return category === 'EDIT' || !category ? 'EDIT' : null;
            if (/đã đăng|da dang|video đã đăng|video da dang/.test(detail)) return category === 'PUBLISH' || !category ? 'PUBLISH' : null;
            if (/kịch bản|kich ban|bố cục|bo cuc/.test(detail)) return category === 'CONTENT' || !category ? 'CONTENT' : null;
            if (/chuyển động|chuyen dong/.test(detail)) return category === 'ANIMATION' || !category ? 'ANIMATION' : null;
            if (/gán thủ công|gan thu cong/.test(detail)) return category === 'MANUAL' ? 'MANUAL' : null;
            // Khong suy doan tu jobCategory neu khong biet truong link: tranh tinh log cu sai.
            return null;
        };

        const selectProductionLogs = (allLogs: any[]) => {
            const seen = new Set<string>();
            return [...allLogs]
                .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
                .filter(log => {
                    const category = getCountedJob(log);
                    if (!category) return false;
                    const key = category === 'MANUAL'
                        ? String(log.id)
                        : `${log.userId}_${log.taskId}_${category}`;
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                });
        };

        // 🚀 HÀM TÍNH TOÁN KPI ĐỒNG BỘ 100% VỚI /api/kpi
        const calculateKpiForUser = (userLogs: any[], targetValue: number, targetDetailsRaw: any) => {
            // 1. Lọc bỏ các bài bị Reject
            const rejectedLogs = userLogs.filter(log =>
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

            const validUserLogs = userLogs.filter(log => {
                const currentJob = getCountedJob(log);
                if (!currentJob) return false;
                if (rejectedTaskJobs.has(`${log.taskId}_${currentJob}`) ||
                    rejectedTaskJobs.has(`${log.taskId}_GENERAL`)) return false;
                return true;
            });

            const uniqueTasks = new Map<string, any>();
            // Bao cao dau tien trong tuan dai dien cho Task/khau.
            for (const log of [...validUserLogs].sort((a, b) =>
                new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())) {
                const jobCategory = getCountedJob(log);
                if (!jobCategory) continue;
                const uniqueKey = jobCategory === 'MANUAL'
                    ? `${log.id}_MANUAL` : `${log.taskId}_${jobCategory}`;
                if (!uniqueTasks.has(uniqueKey)) uniqueTasks.set(uniqueKey, log.task);
            }

            let targetDetails: any[] = [];
            try {
                if (targetDetailsRaw) targetDetails = typeof targetDetailsRaw === 'string' ? JSON.parse(targetDetailsRaw) : targetDetailsRaw;
            } catch (e) {}

            let percent = 0;
            let totalTargetMinutes = 0;
            let totalActualMinutes = 0;
            let actualCount = uniqueTasks.size;

            if (targetDetails && targetDetails.length > 0) {
                targetDetails.forEach(t => {
                    t.actualCount = 0;
                    t.actualMinutes = 0;
                    totalTargetMinutes += (Number(t.targetCount) || 0) * (Number(t.duration) || 0);
                });

                uniqueTasks.forEach((task, uniqueKey) => {
                    const jobCategory = uniqueKey.split('_').pop() || 'CONTENT';
                    const channelId = task.channel?.id;
                    const isReworkTask = Boolean(task.isRework);
                    // Dong bo /api/kpi: EDIT va PUBLISH cong phut noi bai cu.
                    // Van chi tinh 1 bai cho moi Task/khau (uniqueTasks khong thay doi).
                    const baseTaskDuration = Math.max(0, Number(task.duration) || 0);
                    const extraJoinedDuration = (jobCategory === 'EDIT' || jobCategory === 'PUBLISH')
                        ? Math.max(0, Number(task.editExtraDuration) || 0)
                        : 0;
                    const actualTaskDuration = baseTaskDuration + extraJoinedDuration;

                    const findSmartTarget = (isChannelSpecific: boolean) => {
                        const baseFilter = (t: any) => {
                            const matchChannel = isChannelSpecific ? (t.channelId === channelId) : (!t.channelId || t.channelId === "");
                            const matchJob = (t.jobCategory || 'CONTENT') === jobCategory;
                            const matchRework = jobCategory === 'PUBLISH' ? true : Boolean(t.isRework) === isReworkTask;
                            return matchChannel && matchJob && matchRework;
                        };

                        let found = targetDetails.find(t => baseFilter(t) && Number(t.duration) === actualTaskDuration && (t.actualCount || 0) < Number(t.targetCount));
                        if (!found) found = targetDetails.find(t => baseFilter(t) && Number(t.duration) === actualTaskDuration);
                        if (!found) found = targetDetails.find(t => baseFilter(t) && (t.actualCount || 0) < Number(t.targetCount));
                        if (!found) found = targetDetails.find(t => baseFilter(t));
                        return found;
                    };

                    let matchedTarget = findSmartTarget(true) || findSmartTarget(false);
                    const realDuration = Math.max(0, actualTaskDuration);

                    if (matchedTarget) {
                        matchedTarget.actualCount = (matchedTarget.actualCount || 0) + 1;
                        matchedTarget.actualMinutes = (matchedTarget.actualMinutes || 0) + realDuration;
                    }

                    // Cộng cả sản phẩm làm thêm ngoài chỉ tiêu giống /api/kpi
                    totalActualMinutes += realDuration;
                });

                percent = totalTargetMinutes > 0 ? Math.round((totalActualMinutes / totalTargetMinutes) * 100) : 0;
            } else {
                percent = targetValue > 0 ? Math.round((actualCount / targetValue) * 100) : 0;
            }

            return { percent, actualCount, targetDetails };
        };

        if (isManager) {
            let teamUserIds: string[] = [];
            if (!isTopManagement) {
                const teamUsers = await prisma.user.findMany({
                    where: { teamId: teamId, isActive: true },
                    select: { id: true }
                });
                teamUserIds = teamUsers.map(u => u.id);
            }
            const taskFilter = isTopManagement ? {} : {
                teamId: teamId
            };

            const userCondition = isTopManagement ? {} : { userId: { in: teamUserIds } };

            const [
                countChoKichBan,
                countDuyetKichBan,
                countDangDung,
                countChoDang,
                countHoanThanh,
                managerLogs7DaysRaw,
                kpiRecords
            ] = await Promise.all([
                prisma.task.count({ where: { ...taskFilter, isClosed: false, status: { in: ["TODO", "CONTENT_DOING"] } } }),
                prisma.task.count({ where: { ...taskFilter, isClosed: false, status: "CONTENT_REVIEW" } }),
                prisma.task.count({ where: { ...taskFilter, isClosed: false, status: { in: ["EDIT_DOING"] } } }),
                prisma.task.count({ where: { ...taskFilter, isClosed: false, status: { in: ["EDIT_REVIEW"] } } }),
                prisma.task.count({ where: { ...taskFilter, isClosed: false, status: "DONE" } }),
                prisma.taskLog.findMany({
                    where: {
                        createdAt: { gte: logsFromDate },
                        ...userCondition
                    },
                    orderBy: { createdAt: 'desc' },
                    select: {
                        id: true, action: true, details: true, jobCategory: true, createdAt: true, taskId: true, userId: true,
                        user: { select: { fullName: true } },
                        task: {
                            select: {
                                id: true, title: true, duration: true, editExtraDuration: true, channelId: true, isRework: true, isReject: true,
                                channel: { select: { id: true } }
                            }
                        }
                    }
                }),
                prisma.weeklyKPI.findMany({
                    where: {
                        year: year,
                        month: month,
                        weekNumber: currentWeekNum,
                        ...userCondition
                    },
                    include: {
                        user: { select: { fullName: true, role: true } }
                    }
                })
            ]);

            const validLogs7Days = selectProductionLogs(managerLogs7DaysRaw.filter((log: any) =>
                new Date(log.createdAt) >= sevenDaysAgo));

            const logsThisWeek = validLogs7Days.filter(log => new Date(log.createdAt) >= startOfWeek && new Date(log.createdAt) <= endOfWeek);
            const rawLogsThisWeek = managerLogs7DaysRaw.filter((log: any) => new Date(log.createdAt) >= startOfWeek && new Date(log.createdAt) <= endOfWeek);

            let sumPercent = 0;
            let validKpiUsers = 0;

            kpiRecords.forEach((k: any) => {
                const userLogs = rawLogsThisWeek.filter((log: any) => log.userId === k.userId);
                const kpiRes = calculateKpiForUser(userLogs, k.targetValue || 0, k.targetDetails);

                if (k.targetValue > 0 || (kpiRes.targetDetails && kpiRes.targetDetails.length > 0)) {
                    sumPercent += kpiRes.percent;
                    validKpiUsers++;
                }
            });

            const avgKpiPercent = validKpiUsers > 0 ? Math.round(sumPercent / validKpiUsers) : 0;

            const chartDataArray = generateEmpty7DaysChart();
            validLogs7Days.forEach(log => {
                const dateStr = new Date(log.createdAt).toLocaleDateString('vi-VN', {
                    day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh'
                }).replace('/', '-');

                const existingDay = chartDataArray.find(d => d.date === dateStr);
                if (existingDay) {
                    existingDay.done++;
                }
            });

            const mappedLogsThisWeek = logsThisWeek.map((log: any) => {
                return { ...log, typeStr: "Báo cáo ngày", isCounted: !!log.isCounted };
            });

            return NextResponse.json({
                role: "MANAGER",
                dbRole: role,
                isTopManagement,
                stats: {
                    choKichBan: countChoKichBan,
                    duyetKichBan: countDuyetKichBan,
                    dangDung: countDangDung,
                    choDang: countChoDang,
                    hoanThanh: countHoanThanh,
                    kpiPercent: avgKpiPercent
                },
                logs: mappedLogsThisWeek,
                kpis: kpiRecords,
                chartData: chartDataArray
            });
        }

        else {
            const [
                myActiveTasks,
                myLogsAllTimeRaw,
                myLogs7DaysRaw,
                myKpiThisWeek
            ] = await Promise.all([
                prisma.task.findMany({
                    where: {
                        isClosed: false,
                        OR: [
                            { contentId: userId, OR: [{ scriptLink: { equals: "" } }, { scriptLink: null }] },
                            { editorId: userId, OR: [{ videoLink: { equals: "" } }, { videoLink: null }] },
                            { animatorId: userId, OR: [{ animationLink: { equals: "" } }, { animationLink: null }] },
                            { publisherId: userId, OR: [{ publishLink: { equals: "" } }, { publishLink: null }] }
                        ]
                    },
                    select: { id: true, title: true, createdAt: true }
                }),
                prisma.taskLog.findMany({
                    where: {
                        userId: userId,
                        action: "DAILY_REPORT"
                    },
                    select: { id: true, taskId: true, jobCategory: true, details: true }
                }),
                prisma.taskLog.findMany({
                    where: {
                        userId: userId,
                        createdAt: { gte: logsFromDate }
                    },
                    orderBy: { createdAt: 'desc' },
                    select: {
                        id: true, action: true, details: true, jobCategory: true, createdAt: true, taskId: true, userId: true,
                        task: {
                            select: {
                                id: true, title: true, duration: true, editExtraDuration: true, channelId: true, isRework: true, isReject: true,
                                channel: { select: { id: true } }
                            }
                        }
                    }
                }),
                prisma.weeklyKPI.findFirst({
                    where: {
                        userId: userId,
                        year: year,
                        month: month,
                        weekNumber: currentWeekNum
                    }
                })
            ]);

            const validLogs7Days = selectProductionLogs(myLogs7DaysRaw.filter((log: any) =>
                new Date(log.createdAt) >= sevenDaysAgo));

            const rawLogsThisWeek = myLogs7DaysRaw.filter(log => new Date(log.createdAt) >= startOfWeek && new Date(log.createdAt) <= endOfWeek);
            const kpiRes = calculateKpiForUser(rawLogsThisWeek, myKpiThisWeek?.targetValue || 0, myKpiThisWeek?.targetDetails);

            const uniqueTasksAllTime = new Set<string>();
            myLogsAllTimeRaw.forEach((log: any) => {
                // Query chi lay DAILY_REPORT, khong co thong tin task: xet theo details + category.
                const jobCat = getCountedJob({ ...log, action: 'DAILY_REPORT', task: { isReject: false } });
                if (jobCat) uniqueTasksAllTime.add(jobCat === 'MANUAL'
                    ? `MANUAL_${log.id || log.taskId}` : `${log.taskId}_${jobCat}`);
            });

            const chartDataArray = generateEmpty7DaysChart();
            validLogs7Days.forEach(log => {
                const dateStr = new Date(log.createdAt).toLocaleDateString('vi-VN', {
                    day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh'
                }).replace('/', '-');

                const existingDay = chartDataArray.find(d => d.date === dateStr);
                if (existingDay) {
                    existingDay.done++;
                }
            });

            const mappedRecentLogs = validLogs7Days.map((log: any) => {
                return { ...log, typeStr: "Báo cáo ngày", isCounted: !!log.isCounted };
            });

            return NextResponse.json({
                role: "EMPLOYEE",
                dbRole: role,
                stats: {
                    pendingTasks: myActiveTasks,
                    lifetimeLogs: uniqueTasksAllTime.size,
                    kpiPercent: kpiRes.percent,
                    targetThisWeek: myKpiThisWeek?.targetValue || 0,
                    actualThisWeek: kpiRes.actualCount,
                    targetDetails: kpiRes.targetDetails
                },
                recentLogs: mappedRecentLogs,
                chartData: chartDataArray
            });
        }
    } catch (error) {
        console.error("LỖI API DASHBOARD:", error);
        return NextResponse.json({ error: "Lỗi hệ thống" }, { status: 500 });
    }
}