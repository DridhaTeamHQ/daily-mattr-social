import * as React from "react";
import Link from "next/link";
import { CheckCircle2, FileSpreadsheet, Gift, Layers, Users } from "lucide-react";

import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import {
  filterMasterAmbassadors,
  getMasterOverview,
  readMasterFilters,
} from "@/lib/admin/master";
import { requireAdmin } from "@/lib/admin/queries";
import { ParamSelect } from "@/components/param-select";
import { SearchBox } from "@/components/search-box";
import { createClient } from "@/lib/supabase/server";
import { cn, formatDate, formatNumber, initials } from "@/lib/utils";

const AVATAR_TONES = [
  "bg-sky-100 text-sky-700",
  "bg-violet-100 text-violet-700",
  "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
  "bg-teal-100 text-teal-700",
  "bg-indigo-100 text-indigo-700",
  "bg-fuchsia-100 text-fuchsia-700",
];

function percent(part: number, whole: number): number {
  return whole ? Math.round((part * 100) / whole) : 0;
}

/** Same colour for the same name as on the Ambassadors list. */
function avatarTone(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export const metadata = { title: "Master · all runs" };

export const dynamic = "force-dynamic";

/**
 * Every run of the programme side by side, and added up.
 *
 * Reached from "Master · all runs" in the version picker. It does not change
 * which run the rest of the console reads — it is a page of its own, so the
 * other screens keep meaning exactly one run.
 */
export default async function MasterPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; batch?: string; status?: string }>;
}) {
  await requireAdmin();
  const [supabase, params] = await Promise.all([createClient(), searchParams]);
  const { runs, totals, ambassadors: everyone, versions } =
    await getMasterOverview(supabase);

  const filters = readMasterFilters(params);
  const { query, batch, status } = filters;
  const ambassadors = filterMasterAmbassadors(everyone, filters);

  // The export carries the same filters, so the file is what is on screen.
  const exportParams = new URLSearchParams();
  if (query) exportParams.set("q", query);
  if (batch) exportParams.set("batch", batch);
  if (status) exportParams.set("status", status);
  const exportHref = `/admin/master/export${exportParams.size ? `?${exportParams}` : ""}`;

  // Batch choices with how many people each holds, under the status already
  // picked, so the counts in the dropdown match what choosing it would show.
  const batchCounts = new Map<string, number>();
  for (const person of everyone) {
    if (status && person.status !== status) continue;
    batchCounts.set(person.batch, (batchCounts.get(person.batch) ?? 0) + 1);
  }
  if (batch && !batchCounts.has(batch)) batchCounts.set(batch, 0);
  const batchOptions = [...batchCounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([value, count]) => ({ value, count }));

  const statusOptions = (["active", "suspended"] as const).map((value) => ({
    value,
    label: value === "active" ? "Active" : "Suspended",
    count: everyone.filter(
      (p) => p.status === value && (!batch || p.batch === batch),
    ).length,
  }));
  const filtering = Boolean(query || batch || status);
  const suspendedCount = everyone.filter((p) => p.status === "suspended").length;

  return (
    <div className="space-y-6">
      <header>
        <div className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-wide text-ink-soft">
          <Layers className="size-3.5" aria-hidden /> Master
        </div>
        <h1 className="mt-1 text-[26px] font-extrabold text-ink">All runs combined</h1>
        <p className="mt-1 text-[14px] text-ink-soft">
          Downloads and task completion across{" "}
          {versions.map((v) => v.label).join(", ")} — each run measured on its own,
          then added up.
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat
          label="Downloads"
          value={formatNumber(totals.downloads)}
          sub="Confirmed, all runs"
          icon={Gift}
          tone="invite"
        />
        <Stat
          label="Tasks completed"
          value={formatNumber(totals.completed)}
          sub={`of ${formatNumber(totals.assigned)} assigned · ${totals.completionPct}%`}
          icon={CheckCircle2}
          tone="poll"
        />
        <Stat
          label="Ambassadors"
          value={formatNumber(totals.ambassadors)}
          sub="Active in at least one run"
          icon={Users}
          tone="rank"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>By run</CardTitle>
          <CardDescription>
            Each row is the same figure that run shows when picked in the top bar.
          </CardDescription>
        </CardHeader>
        <CardBody className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13.5px]">
            <thead>
              <tr className="border-b border-gray-200 text-left text-[12px] uppercase tracking-wide text-ink-soft">
                <th className="py-2 pr-3 font-bold">Run</th>
                <th className="py-2 pr-3 font-bold">Dates</th>
                <th className="py-2 pr-3 text-right font-bold">Downloads</th>
                <th className="py-2 pr-3 text-right font-bold">Tasks done</th>
                <th className="py-2 pr-3 text-right font-bold">Assigned</th>
                <th className="py-2 pr-3 text-right font-bold">Completion</th>
                <th className="py-2 text-right font-bold">Ambassadors</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.version.id} className="border-b border-gray-100">
                  <td className="py-2.5 pr-3 font-bold text-ink">
                    {run.version.label}
                    {run.version.isActive && (
                      <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                        current
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-ink-soft">
                    {run.version.startedAt ? formatDate(run.version.startedAt) : "—"}
                    {" → "}
                    {run.version.endedAt ? formatDate(run.version.endedAt) : "now"}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(run.downloads)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(run.completed)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(run.assigned)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{run.completionPct}%</td>
                  <td className="py-2.5 text-right tabular-nums">{formatNumber(run.ambassadors)}</td>
                </tr>
              ))}
              <tr className="font-extrabold text-ink">
                <td className="py-2.5 pr-3">Total</td>
                <td className="py-2.5 pr-3" />
                <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(totals.downloads)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(totals.completed)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{formatNumber(totals.assigned)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{totals.completionPct}%</td>
                <td className="py-2.5 text-right tabular-nums">{formatNumber(totals.ambassadors)}</td>
              </tr>
            </tbody>
          </table>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>By ambassador</CardTitle>
          <CardDescription>
            Every active and suspended ambassador ({formatNumber(everyone.length)},
            of whom {formatNumber(suspendedCount)} suspended), with downloads and
            task completion per run and combined. Sorted by total downloads.
          </CardDescription>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <SearchBox
              placeholder="Search by name, batch or referral code…"
              className="w-full max-w-md"
            />
            <ParamSelect
              param="batch"
              label="Batch"
              any="All batches"
              value={batch}
              options={batchOptions}
            />
            <ParamSelect
              param="status"
              label="Status"
              any="Active & suspended"
              value={status}
              options={statusOptions}
            />
            {/* Built fresh on every click, with the filters above applied. */}
            <a
              href={exportHref}
              download
              className="ml-auto inline-flex shrink-0 items-center gap-2 rounded-lg border border-gray-300 bg-surface px-3.5 py-2 text-[13px] font-extrabold text-ink hover:bg-canvas-sunk"
            >
              <FileSpreadsheet className="size-4" aria-hidden />
              Export data
            </a>
          </div>
          {filtering && (
            <p className="mt-2 text-[12.5px] text-ink-soft">
              Showing {formatNumber(ambassadors.length)} of{" "}
              {formatNumber(everyone.length)} ambassadors.
            </p>
          )}
        </CardHeader>
        <CardBody className="overflow-x-auto">
          <table className="w-full table-fixed text-[12.5px]">
            <colgroup>
              <col className="w-[22%]" />
              <col className="w-[19%]" />
              <col className="w-[9%]" />
              {[...runs, null].flatMap((run, i) => [
                <col key={`d${i}`} />,
                <col key={`t${i}`} />,
              ])}
            </colgroup>
            <thead>
              <tr className="text-[11px] uppercase tracking-wide text-ink-soft">
                <th rowSpan={2} className="border-b border-gray-200 py-2 pr-2 text-left align-bottom font-bold">
                  Ambassador
                </th>
                <th rowSpan={2} className="border-b border-gray-200 py-2 pr-2 text-left align-bottom font-bold">
                  Phone &amp; email
                </th>
                <th rowSpan={2} className="border-b border-gray-200 py-2 pr-2 text-left align-bottom font-bold">
                  Code
                </th>
                {runs.map((run) => (
                  <th
                    key={run.version.id}
                    colSpan={2}
                    className="border-l border-gray-200 px-2 pt-2 text-center text-[12px] font-extrabold text-ink"
                  >
                    {run.version.label}
                  </th>
                ))}
                <th colSpan={2} className="border-l border-gray-200 bg-gray-50 px-2 pt-2 text-center text-[12px] font-extrabold text-ink">
                  All runs
                </th>
              </tr>
              <tr className="border-b border-gray-200 text-[10px] uppercase text-ink-soft">
                {[...runs.map((run) => String(run.version.id)), "total"].map((key) => (
                  <React.Fragment key={key}>
                    <th
                      title="Downloads"
                      className={cn(
                        "border-l border-gray-200 px-2 pb-2 text-right font-bold",
                        key === "total" && "bg-gray-50",
                      )}
                    >
                      Downl.
                    </th>
                    <th className={cn("pb-2 pr-2 text-right font-bold", key === "total" && "bg-gray-50")}>
                      Tasks
                    </th>
                  </React.Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {ambassadors.map((person) => (
                <tr key={person.id} className="border-b border-gray-100">
                  <td className="py-2 pr-2">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className={cn(
                          "grid size-7 shrink-0 place-items-center rounded-full text-[10px] font-extrabold",
                          avatarTone(person.name || person.email),
                        )}
                      >
                        {initials(person.name || person.email)}
                      </span>
                      <div className="min-w-0">
                        <Link
                          href={`/admin/ambassadors/${person.id}`}
                          title={person.name}
                          className="block truncate text-[13px] font-extrabold text-ink hover:text-brand hover:underline"
                        >
                          {person.name || "—"}
                        </Link>
                        <p className="flex items-center gap-1 truncate text-[11.5px] text-ink-soft">
                          <span className="truncate">{person.city}</span>
                          {person.status === "suspended" && (
                            <span className="shrink-0 rounded-full bg-rose-50 px-1.5 py-px text-[10px] font-bold text-rose-700">
                              Suspended
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="py-2 pr-2 text-[12px]">
                    {person.phone ? (
                      <a href={`tel:${person.phone}`} className="block truncate font-semibold text-ink hover:text-brand">
                        {person.phone}
                      </a>
                    ) : (
                      <span className="block text-ink-faint">No phone</span>
                    )}
                    {person.email && (
                      <a
                        href={`mailto:${person.email}`}
                        title={person.email}
                        className="block truncate text-[11.5px] text-ink-soft hover:text-brand"
                      >
                        {person.email}
                      </a>
                    )}
                  </td>
                  <td className="py-2 pr-2">
                    {person.code && (
                      <code className="block truncate font-mono text-[11px] font-semibold text-ink-soft">
                        {person.code}
                      </code>
                    )}
                    <span className="block truncate text-[11.5px] text-ink-soft">{person.batch}</span>
                  </td>
                  {runs.map((run) => {
                    const cell = person.byRun.get(run.version.id);
                    return (
                      <React.Fragment key={run.version.id}>
                        <td className="border-l border-gray-100 px-2 py-2 text-right tabular-nums">
                          {cell ? formatNumber(cell.downloads) : <span className="text-ink-soft">—</span>}
                        </td>
                        <td className="py-2 pr-2 text-right tabular-nums">
                          {cell && cell.assigned > 0 ? (
                            `${percent(cell.completed, cell.assigned)}%`
                          ) : (
                            <span className="text-ink-soft">—</span>
                          )}
                        </td>
                      </React.Fragment>
                    );
                  })}
                  <td className="border-l border-gray-100 bg-gray-50 px-2 py-2 text-right font-bold tabular-nums">
                    {formatNumber(person.downloads)}
                  </td>
                  <td className="bg-gray-50 py-2 pr-2 text-right tabular-nums">
                    {person.assigned > 0 ? (
                      <span className="font-bold">{person.completionPct}%</span>
                    ) : (
                      <span className="text-ink-soft">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {ambassadors.length === 0 && (
                <tr>
                  <td colSpan={3 + (runs.length + 1) * 2} className="py-8 text-center text-ink-soft">
                    Nobody matches these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="mt-3 text-[12px] text-ink-soft">
            “Downl.” is downloads. “Tasks” is the share of tasks assigned in that run that were
            completed. A dash means the ambassador had nothing in that run.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
