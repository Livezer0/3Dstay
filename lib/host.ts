import "server-only";
import { RepoError, type Repo } from "@/lib/repo";
import type { Unit } from "@/lib/types";

export async function requireHost(repo: Repo): Promise<string> {
  const hostId = await repo.currentHostId();
  if (!hostId) throw new RepoError("unauthenticated", "Sign in to manage your units");
  return hostId;
}

export async function requireOwnedUnit(repo: Repo, unitId: string): Promise<Unit> {
  const hostId = await requireHost(repo);
  const own = (await repo.listUnitsByHost(hostId)).find((u) => u.id === unitId);
  if (own) return own;
  if (await repo.getUnit(unitId)) throw new RepoError("forbidden", "You don't manage this unit");
  throw new RepoError("not_found", "Unit not found");
}
