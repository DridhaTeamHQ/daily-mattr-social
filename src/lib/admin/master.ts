import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getCompletionByAmbassador } from "@/lib/admin/completion";
import { resolvePeriod } from "@/lib/admin/period";
import { readAll } from "@/lib/admin/read-all";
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
  email: string;
  phone: string | null;
  city: string | null;
  code: string;
  college: string | null;
  batch: string;
  status: "active" | "suspended";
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

/**
 * Team accounts that sit on the ambassador roster but are not ambassadors.
 * Left out of the Master table only; the accounts themselves are untouched.
 * Matched by email where there is one to match, so a student who happens to
 * share a first name is not hidden.
 */
const HIDDEN_EMAILS = new Set(["bharani@tamadamedia.in", "bharani@dailymattr.com"]);
const HIDDEN_NAME_PARTS = ["afzal"];

function isHiddenFromMaster(row: { email: string; full_name: string }): boolean {
  const email = row.email.trim().toLowerCase();
  const name = row.full_name.trim().toLowerCase();
  return (
    HIDDEN_EMAILS.has(email) || HIDDEN_NAME_PARTS.some((part) => name.includes(part))
  );
}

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
          includeSuspended: true,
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

  // Everybody on the programme, active or suspended, with their contact
  // details — listed even when they did nothing in any run, so the table is
  // the whole roster and not only the people who scored.
  const roster = await readAll<{
    id: string;
    full_name: string;
    email: string;
    phone: string | null;
    city: string | null;
    college: string | null;
    batch: string | null;
    referral_code: string;
    status: "active" | "suspended";
  }>(
    (from, to) =>
      supabase
        .from("profiles")
        .select("id, full_name, email, phone, city, college, batch, referral_code, status")
        .eq("role", "ambassador")
        .in("status", ["active", "suspended"])
        .order("id")
        .range(from, to) as never,
    "master.roster",
  );

  const people = new Map<string, MasterAmbassador>(
    roster.filter((row) => !isHiddenFromMaster(row)).map((row) => [
      row.id,
      {
        id: row.id,
        name: row.full_name,
        email: row.email,
        phone: row.phone,
        city: row.city,
        code: row.referral_code,
        college: row.college,
        batch: cohortLabel("batch", row.batch ?? ""),
        status: row.status,
        byRun: new Map(),
        downloads: 0,
        completed: 0,
        assigned: 0,
        completionPct: 0,
      },
    ]),
  );

  const runs: MasterRun[] = perRun.map(({ version, data, downloads }) => {
    // Someone who joined in V3 is not a 0% in V1.
    const measured = data.ranked.filter(
      (row) => row.total > 0 || row.downloads > 0,
    );

    for (const row of measured) {
      const person = people.get(row.id);
      if (!person) continue;
      person.byRun.set(version.id, {
        downloads: row.downloads,
        completed: row.approved,
        assigned: row.total,
      });
      person.downloads += row.downloads;
      person.completed += row.approved;
      person.assigned += row.total;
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
      // People who did something in at least one run, counted once each.
      ambassadors: ambassadors.filter((a) => a.byRun.size > 0).length,
      campaigns: sum((r) => r.campaigns),
      assigned,
      completed,
      completionPct: pct(completed, assigned),
      pendingReview: sum((r) => r.pendingReview),
    },
    ambassadors,
  };
}

export type MasterFilters = {
  query: string;
  batch: string | null;
  status: "active" | "suspended" | null;
};

/** Reads the Master page's search, batch and status out of its querystring. */
export function readMasterFilters(params: {
  q?: string | null;
  batch?: string | null;
  status?: string | null;
}): MasterFilters {
  return {
    query: params.q?.trim() ?? "",
    batch: params.batch?.trim() || null,
    status:
      params.status === "active" || params.status === "suspended"
        ? params.status
        : null,
  };
}

/**
 * The rows the Master table shows under these filters. Shared by the page and
 * its export, so the file always holds exactly what was on screen.
 */
export function filterMasterAmbassadors(
  everyone: MasterAmbassador[],
  { query, batch, status }: MasterFilters,
): MasterAmbassador[] {
  const needle = query.toLowerCase();
  return everyone.filter(
    (person) =>
      (!batch || person.batch === batch) &&
      (!status || person.status === status) &&
      (!needle ||
        [person.name, person.batch, person.code].some((field) =>
          (field ?? "").toLowerCase().includes(needle),
        )),
  );
}
