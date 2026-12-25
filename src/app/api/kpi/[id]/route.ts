import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";
import { calculateKpiForUser } from "@/lib/kpi/engine";
import { getWeekDateRangeByMonth } from "@/lib/kpi/dates";
import { getPeriodRejections } from "@/lib/kpi/rejections";

export const dynamic = "force-dynamic";

export async function GET(req: Request, context: any) {
    try {
        const session = await getServerSession(authOptions);
        if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const resolvedParams = await context.params;
        const requestedUserId = resolvedParams.id;

        const { searchParams } = new URL(req.url);
        const year = Number(searchParams.get("year") || new Date().getFullYear());
        const month = Number(searchParams.get("month") || (new Date().getMonth() + 1));
        const weekIndex = Number(searchParams.get("week") || "1");
        if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(weekIndex)) return NextResponse.json({ error: "Kỳ KPI không hợp lệ" }, { status: 400 });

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

        const rejectionLogs = await getPeriodRejections(
            allLogs.map(log => log.taskId), start, end
        );
        const targetValue = kpiRecord?.targetValue || 0;
        const result = calculateKpiForUser(
            [...allLogs, ...rejectionLogs],
            targetValue,
            kpiRecord?.targetDetails
        );
        const allUserLogs = [...result.logs].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );

        return NextResponse.json({
            userId: user.id,
            fullName: user.fullName,
            role: user.role,
            teamName: user.team?.name || "Chưa có team",
            targetValue, 
            actualValue: result.actualCount, 
            percent: result.percent, 
            logs: allUserLogs,
            targetDetails: result.targetDetails, 
            totalTargetMinutes: result.totalTargetMinutes, 
            totalActualMinutes: result.totalActualMinutes,
            avatarUrl: user.avatarUrl || null
        });

    } catch (error) {
        console.error("LỖI API KPI CÁ NHÂN:", error);
        return NextResponse.json({ error: "Lỗi Server" }, { status: 500 });
    }
}