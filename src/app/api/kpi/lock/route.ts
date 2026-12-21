import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";

// app/api/kpi/lock/route.ts
// Giữ đúng phạm vi nhân sự của API cũ, bổ sung lịch sử và hasBeenLocked.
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

        // Toàn bộ thay đổi trạng thái và lịch sử trong một transaction.
        const result = await prisma.$transaction(async tx => {
            const existingKpis = await tx.weeklyKPI.findMany({
                where: { userId: { in: userIds }, year, month, weekNumber },
                select: { id: true, userId: true, isLocked: true, hasBeenLocked: true, targetValue: true, targetDetails: true },
            });
            const existingUserIds = new Set(existingKpis.map(row => row.userId));
            const missingUserIds = userIds.filter(id => !existingUserIds.has(id));
            const editorId = currentUser.id ? String(currentUser.id) : null;
            const editor = editorId ? await tx.user.findUnique({ where: { id: editorId }, select: { fullName: true, username: true } }) : null;
            const editorName = editor?.fullName?.trim() || editor?.username?.trim() || "Hệ thống";
            let updated = 0;

            for (const row of existingKpis) {
                const nextHasBeenLocked = row.hasBeenLocked || isLocked;
                if (row.isLocked === isLocked && row.hasBeenLocked === nextHasBeenLocked) continue;

                await tx.weeklyKPI.update({
                    where: { id: row.id },
                    data: { isLocked, hasBeenLocked: nextHasBeenLocked },
                });
                updated++;

                if (row.isLocked !== isLocked) {
                    await tx.kpiChangeHistory.create({
                        data: {
                            weeklyKpiId: row.id,
                            editorId,
                            editorName,
                            action: isLocked ? "LOCKED" : "UNLOCKED",
                            beforeState: { isLocked: row.isLocked, hasBeenLocked: row.hasBeenLocked },
                            afterState: { isLocked, hasBeenLocked: nextHasBeenLocked, targetValue: row.targetValue, targetDetails: row.targetDetails },
                            changes: [isLocked ? "Chốt KPI tuần" : "Mở khóa KPI tuần"],
                        },
                    });
                }
            }

            // Bảo toàn chức năng của API cũ: khóa cả nhân sự chưa được giao KPI.
            // Dùng createMany + skipDuplicates để tránh trùng unique user_time_unique.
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
            }

            // Khi tạo mới ở trạng thái khóa, cũng ghi một sự kiện chốt tuần.
            // Không tạo lịch sử UNLOCKED cho bản ghi mới vốn chưa từng được khóa.
            if (isLocked && missingUserIds.length > 0) {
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
                            afterState: { isLocked: true, hasBeenLocked: true, targetValue: 0, targetDetails: [] },
                            changes: ["Chốt KPI tuần"],
                        })),
                    });
                }
            }

            return { updated, created: missingUserIds.length };
        });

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
