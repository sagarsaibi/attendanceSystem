import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  GraduationCap,
  Loader2,
  Search,
  Users,
  X,
} from "lucide-react";

import { ErrorPanel } from "../components/Feedback";
import { useToast } from "../context/ToastContext";
import * as api from "../lib/api";
import type { ReportKind } from "../lib/api";
import { classLine, errorMessage, pluralize } from "../lib/format";
import type { GroupAttendanceReport, StudentAttendanceReport } from "../lib/types";

const PAGE_SIZE = 10;
type ReportTab = "student" | "department" | "year";
const TAB_VALUES: ReportTab[] = ["student", "department", "year"];
const TAB_LABELS: Record<ReportTab, string> = {
  student: "By student",
  department: "By department",
  year: "By year",
};
const TABLE_TITLES: Record<ReportTab, string> = {
  student: "Attendance by student",
  department: "Attendance by department",
  year: "Attendance by year",
};

type LoadedReport =
  | { kind: "student"; data: StudentAttendanceReport }
  | { kind: "group"; data: GroupAttendanceReport };

function normalizeTab(value: string | null): ReportTab {
  return value === "department" || value === "year" ? value : "student";
}

function normalizePage(value: string | null): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

function SkeletonRows() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((row) => (
        <tr key={row} className="skeleton-row">
          {[0, 1, 2, 3, 4, 5].map((cell) => (
            <td key={cell}>
              <div className="skeleton skeleton--line" style={{ width: cell === 0 ? "58%" : "46%" }} />
              {cell === 0 ? <div className="skeleton skeleton--line skeleton--short" /> : null}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

function SummaryFigure({
  label,
  value,
  sub,
}: {
  label: string;
  value: string | number;
  sub?: string | null;
}) {
  return (
    <div className="report-summary__figure">
      <span className="report-summary__label">{label}</span>
      <strong className="figure">{value}</strong>
      {sub ? <span className="report-summary__sub">{sub}</span> : null}
    </div>
  );
}

export function ReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();

  const tab = normalizeTab(searchParams.get("tab"));
  const fromParam = searchParams.get("from") ?? "";
  const toParam = searchParams.get("to") ?? "";
  const searchParam = tab === "student" ? searchParams.get("search") ?? "" : "";
  const pageParam = tab === "student" ? normalizePage(searchParams.get("page")) : 1;

  const [searchInput, setSearchInput] = useState(searchParam);
  const [loaded, setLoaded] = useState<LoadedReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setSearchInput(searchParam);
  }, [searchParam]);

  const updateParams = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === "") next.delete(key);
        else next.set(key, value);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  useEffect(() => {
    if (tab !== "student" || searchInput === searchParam) return;
    const timer = window.setTimeout(() => {
      updateParams({ search: searchInput.trim() || null, page: null });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, searchParam, tab, updateParams]);

  const rangeError =
    fromParam && toParam && fromParam > toParam
      ? "The start date must be on or before the end date."
      : null;

  useEffect(() => {
    if (rangeError) {
      setLoaded(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setLoaded(null);
    const queryFrom = fromParam || undefined;
    const queryTo = toParam || undefined;

    const request =
      tab === "student"
        ? api
            .fetchStudentReport({
              from: queryFrom,
              to: queryTo,
              search: searchParam || undefined,
              page: pageParam,
              limit: PAGE_SIZE,
            })
            .then((result): LoadedReport => ({ kind: "student", data: result }))
        : api
            .fetchGroupReport(tab, { from: queryFrom, to: queryTo })
            .then((result): LoadedReport => ({ kind: "group", data: result }));

    request
      .then((result) => {
        if (!cancelled) setLoaded(result);
      })
      .catch((caught) => {
        if (!cancelled) {
          setLoaded(null);
          setError(errorMessage(caught));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, fromParam, toParam, searchParam, pageParam, reloadKey, rangeError]);

  const selectTab = (next: ReportTab) => {
    if (next === tab) return;
    setSearchInput("");
    updateParams({ tab: next === "student" ? null : next, search: null, page: null });
  };

  const resetFilters = () => {
    setSearchInput("");
    updateParams({ from: null, to: null, search: null, page: null });
  };

  const data = loaded?.data ?? null;
  const summary = data?.summary ?? null;
  const groupSummary = loaded?.kind === "group" ? loaded.data.summary : null;
  const rowCount = data ? data.items.length : 0;
  const isEmpty = !loading && data !== null && rowCount === 0;
  const hasFilters = Boolean(fromParam || toParam || searchParam) || pageParam > 1;
  const fromValue = fromParam || data?.range.from || "";
  const toValue = toParam || data?.range.to || "";
  const EmptyIcon = tab === "student" ? Users : tab === "department" ? Building2 : GraduationCap;

  const studentTotal = loaded?.kind === "student" ? loaded.data.total : 0;
  const studentPages = loaded?.kind === "student" ? loaded.data.pages : 1;
  const studentStart = studentTotal === 0 ? 0 : (pageParam - 1) * PAGE_SIZE + 1;
  const studentEnd = Math.min(studentTotal, pageParam * PAGE_SIZE);

  const handleExport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const kind: ReportKind = tab;
      const { blob, filename } = await api.downloadReportCsv(kind, {
        from: fromValue || undefined,
        to: toValue || undefined,
        search: tab === "student" ? searchParam || undefined : undefined,
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      showToast("Report exported as CSV.");
    } catch (caught) {
      showToast(errorMessage(caught), "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Reports</h1>
          <p className="page-sub">Attendance totals by student, department and year for any date range.</p>
        </div>
        <div className="page-head__actions">
          <button
            type="button"
            className="btn btn--card"
            onClick={() => void handleExport()}
            disabled={!data || loading || exporting || Boolean(rangeError)}
          >
            {exporting ? (
              <Loader2 className="spin" size={16} aria-hidden="true" />
            ) : (
              <Download size={16} strokeWidth={1.8} aria-hidden="true" />
            )}
            {exporting ? "Exporting…" : "Export CSV"}
          </button>
        </div>
      </header>

      <div className="reports-tabs">
        <div className="segmented" role="group" aria-label="Group attendance report by">
          {TAB_VALUES.map((value) => (
            <button
              key={value}
              type="button"
              className={`segmented__item${tab === value ? " is-active" : ""}`}
              aria-pressed={tab === value}
              onClick={() => selectTab(value)}
            >
              {TAB_LABELS[value]}
            </button>
          ))}
        </div>
        <p className="reports-tabs__note">
          {tab === "student"
            ? "Visits, time on campus and last seen for every registered student."
            : tab === "department"
              ? "The same attendance totals rolled up by department."
              : "The same attendance totals rolled up by year or class."}
        </p>
      </div>

      <div className="sheet report-filters" role="search" aria-label="Filter attendance report">
        <div className="filter-field">
          <label htmlFor="report-from">From</label>
          <input
            id="report-from"
            type="date"
            value={fromValue}
            max={toValue || undefined}
            onChange={(event) => updateParams({ from: event.target.value || null, page: null })}
          />
        </div>
        <div className="filter-field">
          <label htmlFor="report-to">To</label>
          <input
            id="report-to"
            type="date"
            value={toValue}
            min={fromValue || undefined}
            onChange={(event) => updateParams({ to: event.target.value || null, page: null })}
          />
        </div>

        {tab === "student" ? (
          <div className="filter-field filter-field--search">
            <label htmlFor="report-search">Student</label>
            <div className="search-box">
              <Search size={17} strokeWidth={1.8} aria-hidden="true" />
              <input
                id="report-search"
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Name, student ID or email"
                autoComplete="off"
              />
              {searchInput ? (
                <button
                  type="button"
                  className="search-box__clear"
                  aria-label="Clear student search"
                  onClick={() => setSearchInput("")}
                >
                  <X size={15} strokeWidth={2} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {hasFilters ? (
          <button type="button" className="text-link report-filters__reset" onClick={resetFilters}>
            Reset filters
          </button>
        ) : null}
      </div>

      {rangeError ? (
        <ErrorPanel
          title="Check the date range"
          message={rangeError}
          retryLabel="Reset dates"
          onRetry={() => updateParams({ from: null, to: null, page: null })}
        />
      ) : null}

      {error && !rangeError ? (
        <ErrorPanel
          title="Report could not load"
          message={error}
          onRetry={() => setReloadKey((value) => value + 1)}
        />
      ) : null}

      {!rangeError && !error ? (
        <>
          <section className="sheet report-summary" aria-label="Report summary">
            {groupSummary ? (
              <SummaryFigure
                label="Groups"
                value={summary ? groupSummary.groups : "…"}
                sub={summary ? pluralize(groupSummary.groups, tab === "department" ? "department" : "year group") : null}
              />
            ) : null}
            <SummaryFigure
              label={groupSummary ? "Students present" : "Students"}
              value={summary ? summary.present_students : "…"}
              sub={
                summary
                  ? groupSummary
                    ? `of ${pluralize(summary.students, "registered student")}`
                    : `of ${pluralize(summary.students, "student")} matched`
                  : null
              }
            />
            <SummaryFigure
              label="Sessions"
              value={summary ? summary.sessions : "…"}
              sub={
                summary
                  ? `${summary.completed_sessions} completed${
                      summary.open_sessions > 0 ? `, ${summary.open_sessions} on campus` : ""
                    }`
                  : null
              }
            />
            <SummaryFigure
              label="Time on campus"
              value={summary ? summary.total_duration_label : "…"}
              sub={summary ? "completed visits" : null}
            />
            <SummaryFigure
              label="Average visit"
              value={summary ? summary.avg_duration_label ?? "n/a" : "…"}
              sub={summary ? "per completed visit" : null}
            />
            <p className="report-summary__range">
              <CalendarDays size={16} strokeWidth={1.8} aria-hidden="true" />
              {data ? (
                <span>
                  {data.range.from} to {data.range.to}. Times shown in {data.timezone_abbrev}.
                </span>
              ) : (
                <span>Loading date range…</span>
              )}
            </p>
          </section>

          {!loading && data && summary && summary.sessions === 0 && rowCount > 0 ? (
            <div className="inline-note inline-note--info" role="status">
              <span>
                No visits were recorded between {data.range.from} and {data.range.to}. Every row below shows zero.
              </span>
            </div>
          ) : null}

          <section className="sheet table-sheet" aria-labelledby="reports-table-heading">
            <h2 id="reports-table-heading" className="visually-hidden">
              {TABLE_TITLES[tab]}
            </h2>

            {isEmpty && data ? (
              <div className="table-empty">
                <span className="table-empty__icon" aria-hidden="true">
                  <EmptyIcon size={24} strokeWidth={1.6} />
                </span>
                {tab === "student" && searchParam ? (
                  <>
                    <h3>No students match this search</h3>
                    <p>Try a different name, student ID or email, or clear the search.</p>
                    <button type="button" className="btn btn--card" onClick={resetFilters}>
                      Clear search
                    </button>
                  </>
                ) : (
                  <>
                    <h3>No students registered yet</h3>
                    <p>
                      Register students with a face photo and their attendance totals will appear here for any date
                      range.
                    </p>
                    <Link to="/students" className="btn btn--card">
                      Go to students
                    </Link>
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="table-wrap">
                  {tab === "student" ? (
                    <table className="data-table reports-table" aria-busy={loading}>
                      <thead>
                        <tr>
                          <th scope="col">Student</th>
                          <th scope="col">Sessions</th>
                          <th scope="col">Days present</th>
                          <th scope="col">Time on campus</th>
                          <th scope="col">Average visit</th>
                          <th scope="col">Last seen</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loading || loaded?.kind !== "student" ? (
                          <SkeletonRows />
                        ) : (
                          loaded.data.items.map((item) => (
                            <tr key={item.student.id}>
                              <td data-label="Student">
                                <Link to={`/students/${item.student.id}/edit`} className="cell-link">
                                  {item.student.full_name}
                                </Link>
                                <p className="cell-secondary">
                                  {item.student.student_id}
                                  {classLine(item.student.department, item.student.year)
                                    ? `, ${classLine(item.student.department, item.student.year)}`
                                    : ""}
                                </p>
                                {item.status === "inactive" ? (
                                  <span className="tag reports-row-note">Inactive</span>
                                ) : null}
                              </td>
                              <td data-label="Sessions">
                                <span className="reports-inline">
                                  <span className="figure">{item.sessions}</span>
                                  {item.on_campus ? <span className="tag tag--coral">On campus</span> : null}
                                </span>
                              </td>
                              <td data-label="Days present">
                                <span className="figure">{item.days_present}</span>
                              </td>
                              <td data-label="Time on campus">
                                {item.completed_sessions > 0 ? (
                                  <span className="figure">{item.total_duration_label}</span>
                                ) : item.on_campus ? (
                                  <span className="cell-secondary">In progress</span>
                                ) : (
                                  <span className="cell-secondary">Not yet</span>
                                )}
                              </td>
                              <td data-label="Average visit">
                                {item.avg_duration_label ? (
                                  <span className="figure">{item.avg_duration_label}</span>
                                ) : (
                                  <span className="cell-secondary">n/a</span>
                                )}
                              </td>
                              <td data-label="Last seen">
                                {item.last_seen_time && item.last_seen_date_label ? (
                                  <div>
                                    <span className="figure">{item.last_seen_time}</span>
                                    <p className="cell-secondary">{item.last_seen_date_label}</p>
                                  </div>
                                ) : (
                                  <span className="cell-secondary">Not yet</span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  ) : (
                    <table className="data-table reports-table" aria-busy={loading}>
                      <thead>
                        <tr>
                          <th scope="col">{tab === "department" ? "Department" : "Year"}</th>
                          <th scope="col">Students present</th>
                          <th scope="col">Registered</th>
                          <th scope="col">Sessions</th>
                          <th scope="col">Time on campus</th>
                          <th scope="col">Average visit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {loading || loaded?.kind !== "group" ? (
                          <SkeletonRows />
                        ) : (
                          loaded.data.items.map((item) => (
                            <tr key={item.label}>
                              <td data-label={tab === "department" ? "Department" : "Year"}>
                                <span className="cell-primary">{item.label}</span>
                                <p className="cell-secondary">
                                  {item.active_students} active {item.active_students === 1 ? "student" : "students"}
                                </p>
                              </td>
                              <td data-label="Students present">
                                <span className="figure">{item.present_students}</span>
                              </td>
                              <td data-label="Registered">
                                <span className="figure">{item.students}</span>
                              </td>
                              <td data-label="Sessions">
                                <div>
                                  <span className="figure">{item.sessions}</span>
                                  {item.open_sessions > 0 ? (
                                    <p className="cell-secondary">{item.open_sessions} on campus now</p>
                                  ) : null}
                                </div>
                              </td>
                              <td data-label="Time on campus">
                                {item.completed_sessions > 0 ? (
                                  <span className="figure">{item.total_duration_label}</span>
                                ) : item.open_sessions > 0 ? (
                                  <span className="cell-secondary">In progress</span>
                                ) : (
                                  <span className="cell-secondary">Not yet</span>
                                )}
                              </td>
                              <td data-label="Average visit">
                                {item.avg_duration_label ? (
                                  <span className="figure">{item.avg_duration_label}</span>
                                ) : (
                                  <span className="cell-secondary">n/a</span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="table-foot">
                  {tab === "student" ? (
                    <>
                      <p className="table-foot__count">
                        {loaded?.kind === "student"
                          ? studentTotal > 0
                            ? `Showing ${studentStart} to ${studentEnd} of ${pluralize(studentTotal, "student")}`
                            : "No students to show"
                          : loading
                            ? "Loading students…"
                            : "No students to show"}
                      </p>
                      {studentPages > 1 ? (
                        <nav className="pagination" aria-label="Report pages">
                          <button
                            type="button"
                            className="btn btn--card btn--compact"
                            disabled={pageParam <= 1 || loading}
                            onClick={() =>
                              updateParams({ page: pageParam - 1 <= 1 ? null : String(pageParam - 1) })
                            }
                          >
                            <ChevronLeft size={16} strokeWidth={1.8} aria-hidden="true" />
                            Previous
                          </button>
                          <span className="pagination__label figure">
                            Page {pageParam} of {studentPages}
                          </span>
                          <button
                            type="button"
                            className="btn btn--card btn--compact"
                            disabled={pageParam >= studentPages || loading}
                            onClick={() => updateParams({ page: String(pageParam + 1) })}
                          >
                            Next
                            <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" />
                          </button>
                        </nav>
                      ) : null}
                    </>
                  ) : (
                    <p className="table-foot__count">
                      {loaded?.kind === "group"
                        ? `${pluralize(loaded.data.items.length, tab === "department" ? "department" : "year group")} in this report`
                        : loading
                          ? "Loading report…"
                          : "No groups to show"}
                    </p>
                  )}
                </div>
              </>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
