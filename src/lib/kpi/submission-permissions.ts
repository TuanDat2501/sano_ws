import { prisma } from "@/lib/prisma";

export type KpiDeletionPermission = {
  allowed: boolean;
  scope: "SELF" | "TEAM" | "ALL" | "NONE";
};

/** Kiểm tra server-side; tuyệt đối không tin role/teamId được gửi từ browser. */
export async function getKpiDeletionPermission(actorId: string, ownerId: string): Promise<KpiDeletionPermission> {
  if (!actorId || !ownerId) return { allowed: false, scope: "NONE" };
  const users = await prisma.user.findMany({
    where: { id: { in: [actorId, ownerId] } },
    select: { id: true, role: true, isTeamLeader: true, teamId: true, isActive: true },
  });
  const actor = users.find(user => user.id === actorId);
  const owner = users.find(user => user.id === ownerId);
  if (!actor || !owner || !actor.isActive) return { allowed: false, scope: "NONE" };
  if (["HR", "ADMIN", "BAN_GIAM_DOC"].includes(String(actor.role))) {
    return { allowed: true, scope: "ALL" };
  }
  if (actor.id === owner.id) return { allowed: true, scope: "SELF" };
  if ((actor.role === "LEADER" || actor.isTeamLeader) && actor.teamId && owner.teamId === actor.teamId) {
    return { allowed: true, scope: "TEAM" };
  }
  return { allowed: false, scope: "NONE" };
}
