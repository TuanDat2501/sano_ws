import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authOptions } from "@/lib/auth";

// src/app/api/kpi/lock/route.ts
// Chốt/mở khóa KPI và ghi lịch sử cùng một transaction.
// Snapshot LOCKED đầu tiên được bảo toàn để xuất Excel theo KPI tại lần chốt đầu.
export async function POST(req: Request) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const currentUser = session.user as {
            id?: string;
            role?: string;
        };
        if (!["ADMIN", "BAN_GIAM_DOC", "HR"].includes(currentUser.role || "")) {
            return NextResponse.json({ error: "Chỉ Admin/HR mới có quyền khóa KPI" }, { status: 403 });
        }
        if (!currentUser.id) {
            return NextResponse.json({ error: "Không xác định được người khóa KPI" }, { status: 401 });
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

        const userWhere: Prisma.UserWhereInput = {
            isActive: true,
            role: { notIn: ["ADMIN", "BAN_GIAM_DOC", "HR", "KE_TOAN"] },
            ...(teamId !== "ALL" ? { teamId } : {}),
        };

        // Các truy vấn không cần tính nguyên tử được thực hiện trước transaction.
        const [users, editor] = await Promise.all([
            prisma.user.findMany({ where: userWhere, select: { id: true } }),
            prisma.user.findUnique({
                where: { id: currentUser.id },
                select: { fullName: true, username: true },
            }),
        ]);
        if (!editor) {
            return NextResponse.json({ error: "Không tìm thấy người thực hiện" }, { status: 401 });
        }
        const userIds = users.map(user => user.id);
        if (userIds.length === 0) {
            return NextResponse.json({ success: true, updated: 0, created: 0 });
        }
        const editorId = currentUser.id;
        const editorName = editor.fullName?.trim() || editor.username?.trim() || editorId;

        // Có retry khi 2 người đồng thời khóa cùng một kỳ (P2034 / deadlock).
        const execute = () => prisma.$transaction(async tx => {
            const existingKpis = await tx.weeklyKPI.findMany({
                where: { userId: { in: userIds }, year, month, weekNumber },
                select: {
                    id: true, userId: true, isLocked: true, hasBeenLocked: true,
                    targetValue: true, targetDetails: true,
                },
            });

            const existingUserIds = new Set(existingKpis.map(row => row.userId));
            const missingUserIds = userIds.filter(id => !existingUserIds.has(id));
            const statusChanged = existingKpis.filter(row => row.isLocked !== isLocked);

            // Một UPDATE cho toàn bộ nhân sự đã có KPI; chỉ đổi trạng thái nếu khác.
            let updated = 0;
            if (statusChanged.length > 0) {
                const batch = await tx.weeklyKPI.updateMany({
                    where: {
                        id: { in: statusChanged.map(row => row.id) },
                        isLocked: !isLocked,
                    },
                    data: {
                        isLocked,
                        ...(isLocked ? { hasBeenLocked: true } : {}),
                    },
                });
                if (batch.count !== statusChanged.length) {
                    // Buộc rollback, không ghi log lệch trạng thái khi có thay đổi đồng thời.
                    throw new Error("KPI_CONCURRENT_CHANGE");
                }
                updated += batch.count;
            }

            // Sửa dữ liệu cũ không nhất quán: isLocked=true nhưng hasBeenLocked=false.
            // Đây không phải một lần chốt mới nên không phát sinh log LOCKED.
            if (isLocked) {
                const inconsistentRows = existingKpis.filter(row => row.isLocked && !row.hasBeenLocked);
                if (inconsistentRows.length > 0) {
                    const repaired = await tx.weeklyKPI.updateMany({
                        where: { id: { in: inconsistentRows.map(row => row.id) }, hasBeenLocked: false },
                        data: { hasBeenLocked: true },
                    });
                    updated += repaired.count;
                }
            }

            // Snapshot chứa trạng thái hiện tại của từng KPI, ngay tại thời điểm chốt.
            // Không được thay bằng targetDetails sau khi mở khóa và sửa chỉ tiêu.
            const existingHistoryData: Prisma.KpiChangeHistoryCreateManyInput[] = statusChanged.map(row => ({
                weeklyKpiId: row.id,
                editorId,
                editorName,
                action: isLocked ? "LOCKED" : "UNLOCKED",
                beforeState: {
                    isLocked: row.isLocked,
                    hasBeenLocked: row.hasBeenLocked,
                },
                afterState: {
                    isLocked,
                    hasBeenLocked: row.hasBeenLocked || isLocked,
                    targetValue: row.targetValue,
                    targetDetails: row.targetDetails ?? [],
                },
                changes: [isLocked ? "Chốt KPI tuần" : "Mở khóa KPI tuần"],
            }));

            let created = 0;
            if (missingUserIds.length > 0) {
                const insert = await tx.weeklyKPI.createMany({
                    data: missingUserIds.map(userId => ({
                        userId, year, month, weekNumber,
                        targetValue: 0,
                        targetDetails: [],
                        isLocked,
                        hasBeenLocked: isLocked,
                    })),
                    skipDuplicates: true,
                });
                created = insert.count;
                if (created !== missingUserIds.length) {
                    // Trong môi trường đồng thời, retry thay vì gán nhầm LOCKED cho người khác.
                    throw new Error("KPI_CONCURRENT_CHANGE");
                }
            }

            let historyData = existingHistoryData;
            if (isLocked && missingUserIds.length > 0) {
                const createdRows = await tx.weeklyKPI.findMany({
                    where: { userId: { in: missingUserIds }, year, month, weekNumber },
                    select: { id: true, targetValue: true, targetDetails: true },
                });
                if (createdRows.length !== created) throw new Error("KPI_CONCURRENT_CHANGE");
                historyData = historyData.concat(createdRows.map(row => ({
                    weeklyKpiId: row.id,
                    editorId,
                    editorName,
                    action: "LOCKED",
                    beforeState: { isLocked: false, hasBeenLocked: false },
                    afterState: {
                        isLocked: true,
                        hasBeenLocked: true,
                        targetValue: row.targetValue,
                        targetDetails: row.targetDetails ?? [],
                    },
                    changes: ["Chốt KPI tuần"],
                })));
            }

            if (historyData.length > 0) {
                await tx.kpiChangeHistory.createMany({ data: historyData });
            }
            return { updated, created };
        }, {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            maxWait: 10000,
            timeout: 30000,
        });

        let result: { updated: number; created: number } | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                result = await execute();
                break;
            } catch (error) {
                const retryable =
                    (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") ||
                    (error instanceof Error && error.message === "KPI_CONCURRENT_CHANGE");
                if (!retryable || attempt === 2) throw error;
            }
        }

        return NextResponse.json({
            success: true,
            message: isLocked ? "Đã chốt KPI tuần" : "Đã mở khóa KPI tuần",
            ...result,
        });
    } catch (error) {
        console.error("LỖI KHÓA KPI:", error);
        return NextResponse.json({ error: "Lỗi hệ thống khi thay đổi trạng thái khóa KPI" }, { status: 500 });
    }
}
