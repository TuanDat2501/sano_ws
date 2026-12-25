import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getKpiDeletionPermission } from "@/lib/kpi/submission-permissions";

export const dynamic = "force-dynamic";

/**
 * GET /api/kpi/submissions/permissions?ownerId=...
 * Kiểm tra phạm vi xóa của người đang đăng nhập đối với một nhân sự.
 * API DELETE phải tự kiểm tra lại cùng quyền này; GET chỉ dành cho UI.
 */
export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    const actorId = String((session?.user as { id?: string } | undefined)?.id || "");
    if (!session?.user || !actorId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ownerId = new URL(request.url).searchParams.get("ownerId")?.trim() || "";
    if (!ownerId || ownerId.length > 200) {
      return NextResponse.json({ error: "ownerId không hợp lệ" }, { status: 400 });
    }

    const permission = await getKpiDeletionPermission(actorId, ownerId);
    return NextResponse.json(permission, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[KPI SUBMISSIONS PERMISSIONS GET]", error);
    return NextResponse.json({ error: "Không thể kiểm tra quyền xóa KPI" }, { status: 500 });
  }
}
