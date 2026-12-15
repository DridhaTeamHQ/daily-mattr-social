import * as React from "react";
import { CheckCircle2, Gift, Layers, Users } from "lucide-react";

import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { getMasterOverview } from "@/lib/admin/master";
import { requireAdmin } from "@/lib/admin/queries";
import { createClient } from "@/lib/supabase/server";
import { cn, formatDate, formatNumber } from "@/lib/utils";

export const metadata = { title: "Master · all runs" };

export const dynamic = "force-dynamic";

/**
 * Every run of the programme side by side, and added up.
 *
 * Reached from "Master · all runs" in the version picker. It does not change
 * which run the rest of the console reads — it is a page of its own, so the
 * other screens keep meaning exactly one run.
 */
export default async function MasterPage() {
  await requireAdmin();
  const supabase = await createClient();
  const { runs, totals, ambassadors, versions } = await getMasterOverview(supabase);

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
            Downloads and completed tasks per run, and combined. Sorted by total
            downloads.
          </CardDescription>
        </CardHeader>
        <CardBody className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-[13px]">
            <thead>
              <tr className="text-[12px] uppercase tracking-wide text-ink-soft">
                <th rowSpan={2} className="border-b border-gray-200 py-2 pr-3 text-left align-bottom font-bold">
                  Ambassador
                </th>
                <th rowSpan={2} className="border-b border-gray-200 py-2 pr-3 text-left align-bottom font-bold">
                  Batch
                </th>
                {runs.map((run) => (
                  <th
                    key={run.version.id}
                    colSpan={2}
                    className="border-l border-gray-200 px-3 pt-2 text-center font-extrabold text-ink"
                  >
                    {run.version.label}
                  </th>
                ))}
                <th colSpan={2} className="border-l border-gray-200 bg-gray-50 px-3 pt-2 text-center font-extrabold text-ink">
                  All runs
                </th>
              </tr>
              <tr className="border-b border-gray-200 text-[11px] uppercase tracking-wide text-ink-soft">
                {[...runs.map((run) => String(run.version.id)), "total"].map((key) => (
                  <React.Fragment key={key}>
                    <th
                      className={cn(
                        "border-l border-gray-200 px-3 pb-2 text-right font-bold",
                        key === "total" && "bg-gray-50",
                      )}
                    >
                      Downloads
                    </th>
                    <th className={cn("pb-2 pr-3 text-right font-bold", key === "total" && "bg-gray-50")}>
                      Tasks done
                    </th>
                  </React.Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {ambassadors.map((person) => (
                <tr key={person.id} className="border-b border-gray-100">
                  <td className="py-2 pr-3">
                    <div className="font-bold text-ink">{person.name}</div>
                    {person.college && (
                      <div className="text-[12px] text-ink-soft">{person.college}</div>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-ink-soft">{person.batch}</td>
                  {runs.map((run) => {
                    const cell = person.byRun.get(run.version.id);
                    return (
                      <React.Fragment key={run.version.id}>
                        <td className="border-l border-gray-100 px-3 py-2 text-right tabular-nums">
                          {cell ? formatNumber(cell.downloads) : <span className="text-ink-soft">—</span>}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {cell ? (
                            <>
                              {cell.completed}
                              <span className="text-ink-soft"> of {cell.assigned}</span>
                            </>
                          ) : (
                            <span className="text-ink-soft">—</span>
                          )}
                        </td>
                      </React.Fragment>
                    );
                  })}
                  <td className="border-l border-gray-100 bg-gray-50 px-3 py-2 text-right font-bold tabular-nums">
                    {formatNumber(person.downloads)}
                  </td>
                  <td className="bg-gray-50 py-2 pr-3 text-right tabular-nums">
                    <span className="font-bold">{person.completed}</span>
                    <span className="text-ink-soft"> of {person.assigned} ({person.completionPct}%)</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[12px] text-ink-soft">
            “Tasks done” reads tasks completed <strong>of</strong> tasks assigned in
            that run. A dash means the ambassador had nothing in that run.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
