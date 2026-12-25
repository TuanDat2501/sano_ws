import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import { getWeekDateRangeByMonth } from "@/lib/kpi/dates";
import { calculateKpiForUser, getCountedJob, selectProductionLogs } from "@/lib/kpi/engine";

// Dong bo khoang ngay KPI voi /api/kpi (tuan cat theo bien thang, UTC+7).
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
                        user: { select: { fullName: true, role: true } },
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

            // Chọn log hợp lệ theo vị trí từng nhân sự, thay vì dùng setting mặc định
            // cho cả Team (quan trọng khi KPI_POSITION_SETTINGS có override).
            const groupedManagerLogs = new Map<string, typeof managerLogs7DaysRaw>();
            for (const log of managerLogs7DaysRaw) {
                const group = groupedManagerLogs.get(log.userId) || [];
                group.push(log);
                groupedManagerLogs.set(log.userId, group);
            }
            const validLogs7Days = Array.from(groupedManagerLogs.values()).flatMap(userLogs =>
                selectProductionLogs(
                    userLogs.filter(log => new Date(log.createdAt) >= sevenDaysAgo),
                    { position: userLogs[0]?.user?.role }
                )
            );

            const logsThisWeek = validLogs7Days.filter(log => new Date(log.createdAt) >= startOfWeek && new Date(log.createdAt) <= endOfWeek);
            const rawLogsThisWeek = managerLogs7DaysRaw.filter((log: any) => new Date(log.createdAt) >= startOfWeek && new Date(log.createdAt) <= endOfWeek);

            let sumPercent = 0;
            let validKpiUsers = 0;

            kpiRecords.forEach((k: any) => {
                const userLogs = rawLogsThisWeek.filter((log: any) => log.userId === k.userId);
                const kpiRes = calculateKpiForUser(userLogs, k.targetValue || 0, k.targetDetails, { position: k.user?.role });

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

            const validLogs7Days = selectProductionLogs(
                myLogs7DaysRaw.filter((log: any) => new Date(log.createdAt) >= sevenDaysAgo),
                { position: role }
            );

            const rawLogsThisWeek = myLogs7DaysRaw.filter(log => new Date(log.createdAt) >= startOfWeek && new Date(log.createdAt) <= endOfWeek);
            const kpiRes = calculateKpiForUser(rawLogsThisWeek, myKpiThisWeek?.targetValue || 0, myKpiThisWeek?.targetDetails, { position: role });

            const uniqueTasksAllTime = new Set<string>();
            myLogsAllTimeRaw.forEach((log: any) => {
                // Query chi lay DAILY_REPORT, khong co thong tin task: xet theo details + category.
                const jobCat = getCountedJob({ ...log, action: 'DAILY_REPORT', task: { isReject: false } }, { position: role });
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