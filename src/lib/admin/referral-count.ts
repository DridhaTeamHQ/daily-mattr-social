import "server-only";

import { revalidatePath } from "next/cache";
import { invalidateAdminCache } from "@/lib/cache/admin-generation";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notifications";
import { getActiveVersion } from "@/lib/programme-version";
import { getUnlockAt, isUnlocked } from "@/lib/settings";
import { awardReferralBonus } from "@/lib/rewards-engine";
import { evaluateBadges } from "@/lib/badges";
import type { ActionResult } from "@/lib/admin/guards";

/**
 * Sets an ambassador's confirmed download count for this run, minus the
 * session check.
 *
 * Split out of `setReferralCount` so the Google Sheet sync runs the identical
 * path — the rows, the points, the bonus, the badges and the notification —
 * rather than a second copy of it. It lives outside `actions.ts` on purpose:
 * every export of a "use server" file is a public endpoint, and this one does
 * no auth of its own. Callers check first: the admin action with
 * `assertAdminWrite()`, the sheet route with its shared secret.
 *
 * `actorId` is null when nobody signed in made the change (the sheet).
 */
export async function applyReferralCount(
  profileId: string,
  count: number,
  actorId: string | null,
  via: "admin" | "sheet" = "admin",
): Promise<ActionResult> {
  if (!Number.isInteger(count) || count < 0 || count > 10_000) {
    return { ok: false, message: "Enter a whole number of downloads." };
  }

  const db = createAdminClient();

  const { data: profile } = await db
    .from("profiles")
    .select("referral_code, full_name")
    .eq("id", profileId)
    .maybeSingle();
  if (!profile) return { ok: false, message: "That ambassador no longer exists." };

  // This run's installs only. The number an admin types is the number they
  // are looking at on this run's page, so the rows added or voided to reach
  // it have to be this run's too — otherwise setting a new ambassador to 5
  // would start by voiding five of last run's confirmed downloads.
  const version = await getActiveVersion();
  const perReferral = await referralPoints();

  // Locked means the standings are final. Installs referred after the board
  // shut are not this month's, so nothing new is counted until it reopens.
  // Lowering a count is still allowed — that is a correction.
  const allowAdd = isUnlocked(await getUnlockAt("stipend_unlock_at"));

  // Read, add or void, and the flat point rows all happen in one transaction
  // under a lock on the ambassador (migration 0060). Doing it here in separate
  // requests let two syncs arriving together both add the same difference.
  const { data, error } = await db.rpc("set_referral_count", {
    p_profile_id: profileId,
    p_count: count,
    p_version: version,
    p_points: perReferral,
    p_actor_id: actorId,
    p_allow_add: allowAdd,
  });
  if (error) throw error;
  const result = data?.[0];
  if (!result || result.outcome === "missing") {
    return { ok: false, message: "That ambassador no longer exists." };
  }
  if (result.outcome === "locked") {
    return {
      ok: false,
      message: "The board is locked, so no new installs can be counted. Reopen it to add more.",
    };
  }

  const { added, removed } = result;

  if (added > 0 || removed > 0) {
    // The multiplier uplift is owed on downloads past the threshold, so both
    // directions recompute it: it tops up after an add, and after a removal it
    // takes back the bonus paid on installs that were just voided.
    await awardReferralBonus(profileId, actorId).catch(() => {});
    await evaluateBadges(profileId).catch(() => {});
  }

  if (added > 0) {
    await notify({
      profileId,
      type: "referral_confirmed",
      title: "Installs added",
      body: "Your install count has been updated.",
      href: "/dashboard/referrals",
      meta: { added },
    }).catch(() => {});
  }

  if (removed > 0) {
    // Without this the ambassador only ever hears about additions, and the
    // sum of their notifications drifts above the count they can see.
    await notify({
      profileId,
      type: "referral_confirmed",
      title: `${removed} referral${removed === 1 ? "" : "s"} removed`,
      body: `Your download count was corrected to ${count}.`,
      href: "/dashboard/referrals",
      meta: { removed },
    }).catch(() => {});
  }

  await db.from("audit_log").insert({
    actor_id: actorId,
    action: "referral.set_count",
    entity_type: "profile",
    entity_id: profileId,
    meta: { count, via, before: result.before, added, removed } as never,
  });

  await invalidateAdminCache();
  revalidatePath("/admin/referrals");
  revalidatePath("/dashboard/referrals");
  return {
    ok: true,
    message:
      added === 0 && removed === 0
        ? "No change"
        : `${profile.full_name || "Ambassador"} now shows ${count} download${count === 1 ? "" : "s"}`,
  };
}

/** Points per confirmed download, from settings. */
async function referralPoints(): Promise<number> {
  const { data } = await createAdminClient()
    .from("app_settings")
    .select("value")
    .eq("key", "points.referral")
    .maybeSingle();

  const parsed = Number(data?.value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 100;
}

