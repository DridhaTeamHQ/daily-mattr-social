import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getCompletionByAmbassador } from "@/lib/admin/completion";
import { resolvePeriod } from "@/lib/admin/period";
import { cohortLabel, getCohort } from "@/lib/admin/scope";
import { listVersions, type ProgrammeVersion } from "@/lib/programme-version";

/**
 * The Master view: every run of the programme at once.
 *
 * Everything else in the admin console reads one run, picked in the top bar.
 * This reads all of them and adds them up, for the one question the per-run
 * screens cannot answer on their own — "how many downloads and how much task
 * completion has the programme produced, ever".
 *
 * Each run is still measured by itself, with the same
 * `getCompletionByAmbassador` the Analytics page uses, and only then summed.
 * Totals are never computed from a query without a version filter, so a run
 * cannot be counted twice and the per-run rows always add up to the total.
 */

export type RunWindow = { id: number; start: Date; end: Date | null };

/**
 * Each run's time window.
 *
 * Opening a run moves every campaign, survey and submission into it
 * (migration 0053), so the `version` column says nothing about when a task
 * ran. Tasks are placed by when they started instead: a run covers from its
 * start up to the next run's start. The first run also takes anything
 * earlier, and the current run anything later. Downloads are never moved, so
 * they keep their own `version`.
 */
export function runWindows(versions: ProgrammeVersion[]): RunWindow[] {
  return versions.map((v, i) => ({
    id: v.id,
    start: i === 0 || !v.startedAt ? new Date(0) : new Date(v.startedAt),
    end:
      i === versions.length - 1
        ? null
        : versions[i + 1].startedAt
          ? new Date(versions[i + 1].startedAt!)
          : v.endedAt
            ? new Date(v.endedAt)
            : null,
  }));
}

export type MasterRun = {
  version: ProgrammeVersion;
  /** Counted installs recorded in this run. */
  downloads: number;
  /** Ambassadors with a task open or a download in this run. */
  ambassadors: number;
  campaigns: number;
  /** Tasks (campaign tasks and surveys) open to people, summed over people. */
  assigned: number;
  /** Of those, the ones done: approved uploads and filled surveys. */
  completed: number;
  completionPct: number;
  pendingReview: number;
};

export type MasterAmbassador = {
  id: string;
  name: string;
  college: string | null;
  batch: string;
  /** Per run, keyed by version id. Absent where they did nothing in it. */
  byRun: Map<number, { downloads: number; completed: number; assigned: number }>;
  downloads: number;
  completed: number;
  assigned: number;
  completionPct: number;
};

export type MasterOverview = {
  versions: ProgrammeVersion[];
  runs: MasterRun[];
  totals: Omit<MasterRun, "version" | "ambassadors"> & { ambassadors: number };
  ambassadors: MasterAmbassador[];
};

function pct(part: number, whole: number): number {
  return whole ? Math.round((part * 100) / whole) : 0;
}

export async function getMasterOverview(
  supabase: SupabaseClient,
): Promise<MasterOverview> {
  const versions = await listVersions();
  const windows = runWindows(versions);
  const cohort = await getCohort(null, null, null);
  const period = resolvePeriod("total");

  const perRun = await Promise.all(
    versions.map(async (version, i) => {
      const [data, { count }] = await Promise.all([
        getCompletionByAmbassador(supabase, {
          cohort,
          period,
          version: version.id,
          window: windows[i],
        }),
        // Every counted install in the run, not only those of people still
        // active — the same figure the Overview's Installs tile shows.
        supabase
          .from("referral_conversions")
          .select("id", { count: "exact", head: true })
          .eq("status", "counted")
          .eq("version", version.id),
      ]);
      return { version, data, downloads: count ?? 0 };
    }),
  );

  const people = new Map<string, MasterAmbassador>();

  const runs: MasterRun[] = perRun.map(({ version, data, downloads }) => {
    // Someone who joined in V3 is not a 0% in V1.
    const measured = data.ranked.filter(
      (row) => row.total > 0 || row.downloads > 0,
    );

    for (const row of measured) {
      const person =
        people.get(row.id) ??
        ({
          id: row.id,
          name: row.full_name,
          college: row.college,
          batch: cohortLabel("batch", row.batch ?? ""),
          byRun: new Map(),
          downloads: 0,
          completed: 0,
          assigned: 0,
          completionPct: 0,
        } satisfies MasterAmbassador);
      person.byRun.set(version.id, {
        downloads: row.downloads,
        completed: row.approved,
        assigned: row.total,
      });
      person.downloads += row.downloads;
      person.completed += row.approved;
      person.assigned += row.total;
      people.set(row.id, person);
    }

    return {
      version,
      downloads,
      ambassadors: measured.length,
      campaigns: data.activeCampaigns.length,
      assigned: data.availableAssignments,
      completed: data.completedTasks,
      completionPct: data.completionPct,
      pendingReview: data.pendingReview,
    };
  });

  const ambassadors = [...people.values()]
    .map((person) => ({
      ...person,
      completionPct: pct(person.completed, person.assigned),
    }))
    .sort(
      (a, b) =>
        b.downloads - a.downloads ||
        b.completed - a.completed ||
        a.name.localeCompare(b.name),
    );

  const sum = (pick: (run: MasterRun) => number) =>
    runs.reduce((n, run) => n + pick(run), 0);
  const assigned = sum((r) => r.assigned);
  const completed = sum((r) => r.completed);

  return {
    versions,
    runs,
    totals: {
      downloads: sum((r) => r.downloads),
      // People, not person-runs: somebody active in all three is one person.
      ambassadors: ambassadors.length,
      campaigns: sum((r) => r.campaigns),
      assigned,
      completed,
      completionPct: pct(completed, assigned),
      pendingReview: sum((r) => r.pendingReview),
    },
    ambassadors,
  };
}
