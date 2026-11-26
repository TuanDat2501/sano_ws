import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
    try {
        const session = await getServerSession(authOptions);
        if (!session) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const currentUser = session.user as any;
        if (!["ADMIN", "BAN_GIAM_DOC", "HR"].includes(currentUser?.role)) {
            return NextResponse.json({ error: "Chỉ Admin/HR mới có quyền khóa KPI" }, { status: 403 });
        }

        const body = await req.json();
        const year = Number(body.year);
        const month = Number(body.month);
        const weekNumber = Number(body.weekNumber);
        const isLocked = body.isLocked;
        const teamId = body.teamId == null || body.teamId === "" ? "ALL" : body.teamId;

        if (
            !Number.isInteger(year) || year < 2000 || year > 2100 ||
            !Number.isInteger(month) || month < 1 || month > 12 ||
            !Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 5 ||
            typeof isLocked !== "boolean" ||
            (teamId !== "ALL" && (typeof teamId !== "string" || !teamId.trim()))
        ) {
            return NextResponse.json({ error: "Tham số khóa KPI không hợp lệ" }, { status: 400 });
        }

        const userWhere: any = {
            isActive: true,
            role: { notIn: ["ADMIN", "BAN_GIAM_DOC", "HR", "KE_TOAN"] },
        };
        if (teamId !== "ALL") userWhere.teamId = teamId;

        const users = await prisma.user.findMany({
            where: userWhere,
            select: { id: true },
        });
        const userIds = users.map(user => user.id);
        if (userIds.length === 0) {
            return NextResponse.json({ success: true, updated: 0, created: 0 });
        }

        const result = await prisma.$transaction(async tx => {
            const existingKpis = await tx.weeklyKPI.findMany({
                where: { userId: { in: userIds }, year, month, weekNumber },
                select: { id: true, userId: true, isLocked: true, hasBeenLocked: true },
            });

            const existingUserIds = new Set(existingKpis.map(row => row.userId));
            const missingUserIds = userIds.filter(id => !existingUserIds.has(id));
            const editorId = currentUser.id ? String(currentUser.id) : null;
            const editorName = String(currentUser.name || currentUser.fullName || "Hệ thống");

            const rowsToUpdate = existingKpis.filter(
                row => row.isLocked !== isLocked || (!row.hasBeenLocked && isLocked)
            );
            const rowsChangedLock = existingKpis.filter(row => row.isLocked !== isLocked);

            // 1. Update hàng loạt thay vì chạy vòng lặp for
            if (rowsToUpdate.length > 0) {
                await tx.weeklyKPI.updateMany({
                    where: { id: { in: rowsToUpdate.map(r => r.id) } },
                    data: isLocked
                        ? { isLocked: true, hasBeenLocked: true }
                        : { isLocked: false },
                });
            }

            // 2. Ghi lịch sử hàng loạt
            if (rowsChangedLock.length > 0) {
                await tx.kpiChangeHistory.createMany({
                    data: rowsChangedLock.map(row => ({
                        weeklyKpiId: row.id,
                        editorId,
                        editorName,
                        action: isLocked ? "LOCKED" : "UNLOCKED",
                        beforeState: { isLocked: row.isLocked, hasBeenLocked: row.hasBeenLocked },
                        afterState: { isLocked, hasBeenLocked: row.hasBeenLocked || isLocked },
                        changes: [isLocked ? "Chốt KPI tuần" : "Mở khóa KPI tuần"],
                    })),
                });
            }

            // 3. Tạo mới cho nhân sự chưa có bản ghi WeeklyKPI
            if (missingUserIds.length > 0) {
                await tx.weeklyKPI.createMany({
                    data: missingUserIds.map(userId => ({
                        userId,
                        year,
                        month,
                        weekNumber,
                        targetValue: 0,
                        isLocked,
                        hasBeenLocked: isLocked,
                    })),
                    skipDuplicates: true,
                });

                if (isLocked) {
                    const newRows = await tx.weeklyKPI.findMany({
                        where: { userId: { in: missingUserIds }, year, month, weekNumber },
                        select: { id: true },
                    });
                    if (newRows.length > 0) {
                        await tx.kpiChangeHistory.createMany({
                            data: newRows.map(row => ({
                                weeklyKpiId: row.id,
                                editorId,
                                editorName,
                                action: "LOCKED",
                                beforeState: { isLocked: false, hasBeenLocked: false },
                                afterState: { isLocked: true, hasBeenLocked: true },
                                changes: ["Chốt KPI tuần"],
                            })),
                        });
                    }
                }
            }

            return { updated: rowsToUpdate.length, created: missingUserIds.length };
        }, { maxWait: 10000, timeout: 15000 });

        return NextResponse.json({
            success: true,
            message: isLocked ? "Đã chốt KPI tuần" : "Đã mở khóa KPI tuần",
            ...result,
        });
    } catch (error) {
        console.error("LỖI KHÓA KPI:", error);
        return NextResponse.json({ error: "Lỗi hệ thống" }, { status: 500 });
    }
}