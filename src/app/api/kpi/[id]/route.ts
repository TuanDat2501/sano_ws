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

export async function GET(req: Request, context: any) {
    try {
        const session = await getServerSession(authOptions);
        if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const resolvedParams = await context.params;
        const requestedUserId = resolvedParams.id;

        const { searchParams } = new URL(req.url);
        const year = parseInt(searchParams.get("year") || String(new Date().getFullYear()));
        const month = parseInt(searchParams.get("month") || String(new Date().getMonth() + 1));
        const weekIndex = parseInt(searchParams.get("week") || "1");

        const user = await prisma.user.findUnique({
            where: { id: requestedUserId },
            select: {
                id: true,
                fullName: true,
                role: true,
                avatarUrl: true,
                team: { select: { name: true } },
                channelMemberships: {
                    select: { channelId: true, roleOnChannel: true }
                }
            }
        });

        if (!user) return NextResponse.json({ error: "Không tìm thấy nhân sự" }, { status: 404 });

        const { start, end } = getWeekDateRangeByMonth(year, month, weekIndex);

        const [kpiRecord, allLogs] = await Promise.all([
            prisma.weeklyKPI.findFirst({
                where: { userId: user.id, year, month, weekNumber: weekIndex }
            }),
            prisma.taskLog.findMany({
                where: {
                    userId: user.id,
                    createdAt: { gte: start, lte: end }
                },
                select: {
                    id: true,
                    action: true,
                    details: true,
                    jobCategory: true, 
                    createdAt: true,
                    taskId: true,
                    userId: true,
                    task: {
                        select: {
                            // 🚀 CÓ isReject ĐỂ TRỪ KPI NGAY TỪ GỐC
                            id: true, title: true, status: true, duration: true, editExtraDuration: true, isRework: true, channelId: true, isReject: true,
                            scriptLink: true, englishScriptLink: true, storyboardLink: true, audioLink: true, thumbnailLink: true, videoLink: true, publishLink: true, roughProjectLink: true, animationLink: true,
                            channel: { select: { id: true, name: true } }
                        }
                    }
                }
            })
        ]);

        // ========================================================
        // 🚀 BƯỚC 1: LỌC BỎ CÁC BÀI BỊ REJECT HOẶC YÊU CẦU LÀM LẠI
        // ========================================================
        const rejectedLogs = allLogs.filter(log =>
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

        const validUserLogs = allLogs.filter(log => {
            if (String(log.action || "").toUpperCase() !== "DAILY_REPORT") return false;
            
            // 🚀 Chặn ngay lập tức nếu Task đã bị đánh cờ Reject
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

        const mappedLogs = validUserLogs.map(log => {
            return { ...log, typeStr: "Báo cáo", isCounted: false };
        });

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
        const targetDetailsRaw = kpiRecord?.targetDetails;
        let targetDetails: any[] = [];
        try {
            if (targetDetailsRaw) targetDetails = typeof targetDetailsRaw === 'string' ? JSON.parse(targetDetailsRaw) : targetDetailsRaw;
        } catch (e) { }

        let percent = 0;
        let totalTargetMinutes = 0;
        let totalActualMinutes = 0;
        let actualCount = uniqueTasks.size;

        if (targetDetails && targetDetails.length > 0) {
            
            // ========================================================
            // 🚀 BƯỚC 2: TÍNH % KPI (CHIA THEO PHÚT) VÀ KHỚP VỚI CHỈ TIÊU CHI TIẾT
            // ========================================================
            
            targetDetails.forEach(t => {
                t.actualCount = 0;
                t.actualMinutes = 0;
                totalTargetMinutes += (Number(t.targetCount) || 0) * (Number(t.duration) || 0);
            });

            uniqueTasks.forEach((task, uniqueKey) => {
                const jobCategory = uniqueKey.split('_').pop() || 'CONTENT';
                const channelId = task.channel?.id;
                const isReworkTask = Boolean(task.isRework);
                
                // Giữ 1 bài/Task/khâu; chỉ EDIT cộng thêm số phút nối bài cũ.
                const baseDuration = Math.max(0, Number(task.duration) || 0);
                const extraEditDuration = jobCategory === 'EDIT'
                    ? Math.max(0, Number(task.editExtraDuration) || 0)
                    : 0;
                const actualTaskDuration = baseDuration + extraEditDuration;

                // 🚀 LỌC KPI THÔNG MINH (SMART FILTER)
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

                // Phút thực tế luôn tính từ Task, không thay bằng thời lượng KPI được giao.
                // EDIT = duration + editExtraDuration; các khâu khác = duration.
                const tDuration = actualTaskDuration;

                // ĐẾM SỐ LƯỢNG VÀO "CHỈ TIÊU CHI TIẾT" NẾU CÓ GIAO
                if (matchedTarget) {
                    matchedTarget.actualCount = (matchedTarget.actualCount || 0) + 1;
                    matchedTarget.actualMinutes = (matchedTarget.actualMinutes || 0) + tDuration;
                }

                // CỘNG PHÚT VÀO TỔNG THỰC TẾ
                totalActualMinutes += tDuration;
            });

            // 3. Tính % KPI (Tổng tiến độ) = Lấy Tổng Thực Tế / Tổng Mục Tiêu
            percent = totalTargetMinutes > 0 ? Math.round((totalActualMinutes / totalTargetMinutes) * 100) : 0;
        } else {
            percent = targetValue > 0 ? Math.round((actualCount / targetValue) * 100) : 0;
        }

        return NextResponse.json({
            userId: user.id,
            fullName: user.fullName,
            role: user.role,
            teamName: user.team?.name || "Chưa có team",
            targetValue, 
            actualValue: actualCount, 
            percent, 
            logs: allUserLogs,
            targetDetails, 
            totalTargetMinutes, 
            totalActualMinutes,
            avatarUrl: user.avatarUrl || null
        });

    } catch (error) {
        console.error("LỖI API KPI CÁ NHÂN:", error);
        return NextResponse.json({ error: "Lỗi Server" }, { status: 500 });
    }
}