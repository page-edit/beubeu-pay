import { getAuthUserId } from "@convex-dev/auth/server";
import type { QueryCtx, MutationCtx } from "./_generated/server";

/** Returns the current user document, or null when signed out. */
export async function getCurrentUserDoc(ctx: QueryCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) return null;
  return await ctx.db.get(userId);
}

/** Throws unless the signed-in user has unlocked admin mode. */
export async function requireAdmin(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Connexion requise");
  const rows = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", `admin:${userId}`))
    .collect();
  if (rows.length === 0) throw new Error("Accès admin requis");
  return userId;
}

/** Throws unless the signed-in user has an active Premium access. */
export async function requirePremium(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Connexion requise");
  const user = await ctx.db.get(userId);
  if (!user?.premiumUntil || user.premiumUntil < Date.now()) {
    throw new Error("Premium requis");
  }
  return user;
}
