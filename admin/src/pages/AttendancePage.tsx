import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Search,
  X,
} from "lucide-react";

import { ErrorPanel } from "../components/Feedback";
import { useToast } from "../context/ToastContext";
import * as api from "../lib/api";
import { classLine, errorMessage, pluralize } from "../lib/format";
import type { AttendanceReport } from "../lib/types";

const PAGE_SIZE = 10;
type StatusFilter = "all" | "open" | "closed";

function normalizeStatus(value: string | null): StatusFilter {
  return value === "open" || value === "closed" ? value : "all";
}

function normalizePage(value: string | null): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

function ReportRowsSkeleton() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((row) => (
        <tr key={row} className="skeleton-row">
          <td>
            <div className="skeleton skeleton--line" style={{ width: "55%" }} />
            <div className="skeleton skeleton--line skeleton--short" />
          </td>
          <td>
            <div className="skeleton skeleton--line" style={{ width: "70%" }} />
          </td>
          <td>
            <div className="skeleton skeleton--line skeleton--short" />
          </td>
          <td>
            <div className="skeleton skeleton--line skeleton--short" />
          </td>
          <td>
            <div className="skeleton skeleton--line skeleton--short" />
          </td>
          <td>
            <div className="skeleton skeleton--chip" />
          </td>
        </tr>
      ))}
    </>
  );
}

export function AttendancePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();

  const fromParam = searchParams.get("from") ?? "";
  const toParam = searchParams.get("to") ?? "";
  const searchParam = searchParams.get("search") ?? "";
  const statusParam = normalizeStatus(searchParams.get("status"));
  const pageParam = normalizePage(searchParams.get("page"));
  const studentIdParam = searchParams.get("student_id") ?? "";

  const [searchInput, setSearchInput] = useState(searchParam);
  const [data, setData] = useState<AttendanceReport | null>(null);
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
    if (searchInput === searchParam) return;
    const timer = window.setTimeout(() => {
      updateParams({ search: searchInput.trim() || null, page: null });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, searchParam, updateParams]);

  const rangeError =
    fromParam && toParam && fromParam > toParam
      ? "The start date must be on or before the end date."
      : null;

  const queryKey = `${fromParam}|${toParam}|${searchParam}|${statusParam}|${pageParam}|${studentIdParam}|${reloadKey}`;

  useEffect(() => {
    if (rangeError) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .fetchAttendance({
        from: fromParam || undefined,
        to: toParam || undefined,
        student_id: studentIdParam || undefined,
        search: searchParam || undefined,
        status: statusParam,
        page: pageParam,
        limit: PAGE_SIZE,
      })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((caught) => {
        if (!cancelled) {
          setData(null);
          setError(errorMessage(caught));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [queryKey, rangeError, fromParam, toParam, studentIdParam, searchParam, statusParam, pageParam]);

  const resetFilters = () => {
    setSearchInput("");
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const hasFilters =
    Boolean(fromParam || toParam || searchParam || studentIdParam) ||
    statusParam !== "all" ||
    pageParam > 1;

  const fromValue = fromParam || data?.range.from || "";
  const toValue = toParam || data?.range.to || "";

  const handleExport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const { blob, filename } = await api.downloadAttendanceCsv({
        from: fromValue || undefined,
        to: toValue || undefined,
        student_id: studentIdParam || undefined,
        search: searchParam || undefined,
        status: statusParam,
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      showToast("Attendance report exported as CSV.");
    } catch (caught) {
      showToast(errorMessage(caught), "error");
    } finally {
      setExporting(false);
    }
  };

  const total = data?.total ?? 0;
  const pages = data?.pages ?? 1;
  const start = total === 0 ? 0 : (pageParam - 1) * PAGE_SIZE + 1;
  const end = Math.min(total, pageParam * PAGE_SIZE);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Attendance</h1>
          <p className="page-sub">Every check-in and check-out, in one ledger.</p>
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

      <div className="sheet report-filters" role="search" aria-label="Filter attendance">
        <div className="filter-field">
          <label htmlFor="attendance-from">From</label>
          <input
            id="attendance-from"
            type="date"
            value={fromValue}
            max={toValue || undefined}
            onChange={(event) => updateParams({ from: event.target.value || null, page: null })}
          />
        </div>
        <div className="filter-field">
          <label htmlFor="attendance-to">To</label>
          <input
            id="attendance-to"
            type="date"
            value={toValue}
            min={fromValue || undefined}
            onChange={(event) => updateParams({ to: event.target.value || null, page: null })}
          />
        </div>

        <div className="filter-field filter-field--search">
          <label htmlFor="attendance-search">Student</label>
          <div className="search-box">
            <Search size={17} strokeWidth={1.8} aria-hidden="true" />
            <input
              id="attendance-search"
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Name or student ID"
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

        <div className="filter-field">
          <label htmlFor="attendance-status">Status</label>
          <select
            id="attendance-status"
            value={statusParam}
            onChange={(event) =>
              updateParams({ status: event.target.value === "all" ? null : event.target.value, page: null })
            }
          >
            <option value="all">All statuses</option>
            <option value="open">On campus</option>
            <option value="closed">Completed</option>
          </select>
        </div>

        {hasFilters ? (
          <button type="button" className="text-link report-filters__reset" onClick={resetFilters}>
            Reset filters
          </button>
        ) : null}

        {studentIdParam ? (
          <button
            type="button"
            className="filter-chip"
            onClick={() => updateParams({ student_id: null, page: null })}
            aria-label="Remove student filter"
          >
            Student filter applied
            <X size={14} strokeWidth={2} aria-hidden="true" />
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
          title="Attendance could not load"
          message={error}
          onRetry={() => setReloadKey((value) => value + 1)}
        />
      ) : null}

      {!rangeError && !error ? (
        <>
          <section className="sheet report-summary" aria-label="Report summary">
            <div className="report-summary__figure">
              <span className="report-summary__label">Sessions</span>
              <strong className="figure">{data ? data.summary.sessions : "…"}</strong>
            </div>
            <div className="report-summary__figure">
              <span className="report-summary__label">Students</span>
              <strong className="figure">{data ? data.summary.students : "…"}</strong>
            </div>
            <div className="report-summary__figure">
              <span className="report-summary__label">Average visit</span>
              <strong className="figure">
                {data ? data.summary.avg_duration_label ?? "n/a" : "…"}
              </strong>
            </div>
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

          <section className="sheet table-sheet" aria-labelledby="attendance-table-heading">
            <h2 id="attendance-table-heading" className="visually-hidden">
              Attendance records
            </h2>

            {!loading && data && data.items.length === 0 ? (
              <div className="table-empty">
                <span className="table-empty__icon" aria-hidden="true">
                  <CalendarDays size={24} strokeWidth={1.6} />
                </span>
                <h3>{hasFilters ? "No attendance records for these filters" : "No attendance recorded yet"}</h3>
                <p>
                  {hasFilters
                    ? "Try a wider date range, another status, or clear the filters."
                    : "Once students scan in from the mobile scanner, their sessions will appear here."}
                </p>
                {hasFilters ? (
                  <button type="button" className="btn btn--card" onClick={resetFilters}>
                    Reset filters
                  </button>
                ) : (
                  <Link to="/students" className="btn btn--card">
                    Go to students
                  </Link>
                )}
              </div>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="data-table attendance-table" aria-busy={loading}>
                    <thead>
                      <tr>
                        <th scope="col">Student</th>
                        <th scope="col">Date</th>
                        <th scope="col">Check in</th>
                        <th scope="col">Check out</th>
                        <th scope="col">Duration</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loading || !data ? (
                        <ReportRowsSkeleton />
                      ) : (
                        data.items.map((item) => (
                          <tr key={item.session_id}>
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
                            </td>
                            <td data-label="Date">
                              <span className="figure">{item.date_label}</span>
                            </td>
                            <td data-label="Check in">
                              <span className="figure">{item.check_in_time}</span>
                            </td>
                            <td data-label="Check out">
                              {item.check_out_time ? (
                                <span className="figure">{item.check_out_time}</span>
                              ) : (
                                <span className="cell-secondary">Not yet</span>
                              )}
                            </td>
                            <td data-label="Duration">
                              {item.duration_label ? (
                                <span className="figure">{item.duration_label}</span>
                              ) : (
                                <span className="cell-secondary">Pending</span>
                              )}
                            </td>
                            <td data-label="Status">
                              <span className={`tag${item.status === "open" ? " tag--coral" : " tag--success"}`}>
                                {item.status === "open" ? "On campus" : "Completed"}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="table-foot">
                  <p className="table-foot__count">
                    {data && total > 0
                      ? `Showing ${start} to ${end} of ${pluralize(total, "session")}`
                      : loading
                        ? "Loading sessions…"
                        : "No sessions to show"}
                  </p>
                  {pages > 1 ? (
                    <nav className="pagination" aria-label="Attendance pages">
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
                        Page {pageParam} of {pages}
                      </span>
                      <button
                        type="button"
                        className="btn btn--card btn--compact"
                        disabled={pageParam >= pages || loading}
                        onClick={() => updateParams({ page: String(pageParam + 1) })}
                      >
                        Next
                        <ChevronRight size={16} strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </nav>
                  ) : null}
                </div>
              </>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
