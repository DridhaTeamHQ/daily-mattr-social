import {
  filterMasterAmbassadors,
  getMasterOverview,
  readMasterFilters,
} from "@/lib/admin/master";
import { requireAdmin } from "@/lib/admin/queries";
import { xlsxWorkbookResponse, type WorkbookSheet } from "@/lib/admin/xlsx";
import { createClient } from "@/lib/supabase/server";

/**
 * The Master page as a spreadsheet: every run side by side and combined.
 *
 * Takes the page's own search, batch and status from the querystring, so the
 * file holds exactly the rows that were on screen when Export was pressed.
 * Built fresh from the database on every click.
 */

export const dynamic = "force-dynamic";

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

function day(value: string | null | undefined): string {
  return value ? dayFormat.format(new Date(value)) : "";
}

function pct(part: number, whole: number): number | string {
  return whole ? Math.round((part * 100) / whole) : "";
}

export async function GET(request: Request) {
  // Its own guard: this file carries every ambassador's contact details.
  await requireAdmin();

  const supabase = await createClient();
  const { runs, totals, ambassadors: everyone } = await getMasterOverview(supabase);

  const url = new URL(request.url);
  const filters = readMasterFilters({
    q: url.searchParams.get("q"),
    batch: url.searchParams.get("batch"),
    status: url.searchParams.get("status"),
  });
  const ambassadors = filterMasterAmbassadors(everyone, filters);

  const ambassadorHeader = [
    "Name",
    "Phone",
    "Email",
    "Referral code",
    "City",
    "Batch",
    "Status",
    ...runs.flatMap((run) => [
      `${run.version.label} downloads`,
      `${run.version.label} tasks %`,
    ]),
    "All runs downloads",
    "All runs tasks %",
  ];

  const ambassadorRows = ambassadors.map((person) => [
    person.name,
    person.phone ?? "",
    person.email,
    person.code,
    person.city ?? "",
    person.batch,
    person.status === "suspended" ? "Suspended" : "Active",
    ...runs.flatMap((run) => {
      const cell = person.byRun.get(run.version.id);
      return cell ? [cell.downloads, pct(cell.completed, cell.assigned)] : ["", ""];
    }),
    person.downloads,
    pct(person.completed, person.assigned),
  ]);

  const sheets: WorkbookSheet[] = [
    {
      name: "Ambassadors",
      header: ambassadorHeader,
      rows: ambassadorRows,
    },
    {
      name: "By run",
      header: [
        "Run",
        "Started",
        "Ended",
        "Downloads",
        "Tasks done",
        "Tasks assigned",
        "Tasks %",
        "Ambassadors",
      ],
      rows: [
        ...runs.map((run) => [
          run.version.label + (run.version.isActive ? " (current)" : ""),
          day(run.version.startedAt),
          day(run.version.endedAt),
          run.downloads,
          run.completed,
          run.assigned,
          run.completionPct,
          run.ambassadors,
        ]),
        [
          "Total",
          "",
          "",
          totals.downloads,
          totals.completed,
          totals.assigned,
          totals.completionPct,
          totals.ambassadors,
        ],
      ],
    },
  ];

  const filename = `dailymattr-master-${day(new Date().toISOString())}.xlsx`;
  return xlsxWorkbookResponse(filename, sheets);
}
