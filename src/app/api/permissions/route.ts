import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// Giữ nguyên dữ liệu GET: { MENU_KPI: { ADMIN: true, LEADER: false } }
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const permissions = await prisma.permission.findMany({
      select: { moduleId: true, role: true, isAllowed: true },
    });
    const matrix: Record<string, Record<string, boolean>> = Object.create(null);
    for (const row of permissions) {
      if (!Object.prototype.hasOwnProperty.call(matrix, row.moduleId)) {
        matrix[row.moduleId] = Object.create(null);
      }
      matrix[row.moduleId][row.role] = row.isAllowed;
    }
    return NextResponse.json(matrix, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("[PERMISSIONS GET]", error);
    return NextResponse.json({ error: "Lỗi tải quyền" }, { status: 500 });
  }
}

type PermissionInput = { role: string; moduleId: string; isAllowed: boolean };

function parseMatrix(value: unknown): PermissionInput[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const modules = Object.entries(value as Record<string, unknown>);
  if (!modules.length || modules.length > 500) return null;
  const result: PermissionInput[] = [];
  for (const [moduleId, roleValues] of modules) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(moduleId)) return null;
    if (!roleValues || typeof roleValues !== "object" || Array.isArray(roleValues)) return null;
    const roles = Object.entries(roleValues as Record<string, unknown>);
    if (!roles.length || roles.length > 100) return null;
    for (const [role, isAllowed] of roles) {
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(role) || typeof isAllowed !== "boolean") return null;
      result.push({ role, moduleId, isAllowed });
      if (result.length > 10000) return null;
    }
  }
  return result;
}

// Chỉ ADMIN mới được thay đổi ma trận. Chỉ sửa quyền được gửi lên;
// không xóa quyền khác và không thay id của bản ghi đã có.
export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    const actorId = String((session?.user as { id?: string } | undefined)?.id || "");
    if (!session?.user || !actorId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const actor = await prisma.user.findUnique({
      where: { id: actorId },
      select: { role: true, isActive: true },
    });
    if (!actor?.isActive || actor.role !== "ADMIN") {
      return NextResponse.json({ error: "Chỉ Admin được thay đổi phân quyền" }, { status: 403 });
    }

    const raw: unknown = await req.json().catch(() => null);
    const rows = parseMatrix(raw);
    if (!rows) {
      return NextResponse.json({ error: "Ma trận phân quyền không hợp lệ hoặc rỗng" }, { status: 400 });
    }

    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.permission.findMany({
        select: { id: true, role: true, moduleId: true, isAllowed: true },
      });
      const byKey = new Map(current.map(p => [JSON.stringify([p.role, p.moduleId]), p]));
      const idsToEnable: string[] = [];
      const idsToDisable: string[] = [];
      const missing: PermissionInput[] = [];
      for (const row of rows) {
        const existing = byKey.get(JSON.stringify([row.role, row.moduleId]));
        if (!existing) missing.push(row);
        else if (existing.isAllowed !== row.isAllowed) {
          (row.isAllowed ? idsToEnable : idsToDisable).push(existing.id);
        }
      }
      // Hai batch thay vì cập nhật lần lượt từng ô quyền.
      if (idsToEnable.length) await tx.permission.updateMany({
        where: { id: { in: idsToEnable } }, data: { isAllowed: true },
      });
      if (idsToDisable.length) await tx.permission.updateMany({
        where: { id: { in: idsToDisable } }, data: { isAllowed: false },
      });
      if (missing.length) await tx.permission.createMany({
        data: missing, skipDuplicates: true,
      });
      return { updated: idsToEnable.length + idsToDisable.length, added: missing.length };
    }, { maxWait: 10000, timeout: 15000 });

    return NextResponse.json({
      message: "Lưu phân quyền thành công", ...result,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[PERMISSIONS POST]", error);
    return NextResponse.json({ error: "Lỗi lưu cấu hình phân quyền trên Server" }, { status: 500 });
  }
}
