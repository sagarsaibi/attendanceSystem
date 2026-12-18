import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, Pencil, Search, UserPlus, Users, X } from "lucide-react";

import { ErrorPanel } from "../components/Feedback";
import * as api from "../lib/api";
import { classLine, errorMessage, pluralize } from "../lib/format";
import type { StudentList } from "../lib/types";

const PAGE_SIZE = 10;
const STATUS_VALUES = ["all", "active", "inactive"] as const;
type StatusFilter = (typeof STATUS_VALUES)[number];

function normalizeStatus(value: string | null): StatusFilter {
  return value === "active" || value === "inactive" ? value : "all";
}

function normalizePage(value: string | null): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
}

function StudentRowsSkeleton() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((row) => (
        <tr key={row} className="skeleton-row">
          <td>
            <div className="skeleton skeleton--line" style={{ width: "58%" }} />
            <div className="skeleton skeleton--line skeleton--short" />
          </td>
          <td>
            <div className="skeleton skeleton--line skeleton--short" />
          </td>
          <td>
            <div className="skeleton skeleton--line" style={{ width: "72%" }} />
          </td>
          <td>
            <div className="skeleton skeleton--chip" />
          </td>
          <td>
            <div className="skeleton skeleton--chip" />
          </td>
          <td>
            <div className="skeleton skeleton--chip" />
          </td>
        </tr>
      ))}
    </>
  );
}

export function StudentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const searchParam = searchParams.get("search") ?? "";
  const statusParam = normalizeStatus(searchParams.get("status"));
  const pageParam = normalizePage(searchParams.get("page"));

  const [searchInput, setSearchInput] = useState(searchParam);
  const [data, setData] = useState<StudentList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Keep the input in step when the URL changes from elsewhere (clear filters, back button).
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

  // Debounce typing into the URL so filters survive a refresh and back/forward works.
  useEffect(() => {
    if (searchInput === searchParam) return;
    const timer = window.setTimeout(() => {
      updateParams({ search: searchInput.trim() || null, page: null });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, searchParam, updateParams]);

  const queryKey = `${searchParam}|${statusParam}|${pageParam}|${reloadKey}`;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .listStudents({ search: searchParam, status: statusParam, page: pageParam, limit: PAGE_SIZE })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [queryKey, searchParam, statusParam, pageParam]);

  const clearFilters = () => {
    setSearchInput("");
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const hasFilters = Boolean(searchParam) || statusParam !== "all" || pageParam > 1;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const start = total === 0 ? 0 : (pageParam - 1) * PAGE_SIZE + 1;
  const end = Math.min(total, pageParam * PAGE_SIZE);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Students</h1>
          <p className="page-sub">Register faces and keep student records current.</p>
        </div>
        <div className="page-head__actions">
          <Link to="/students/new" className="btn btn--ink">
            <UserPlus size={17} strokeWidth={1.8} aria-hidden="true" />
            Register student
          </Link>
        </div>
      </header>

      <div className="sheet toolbar" role="search" aria-label="Filter students">
        <div className="search-box">
          <Search size={17} strokeWidth={1.8} aria-hidden="true" />
          <label htmlFor="student-search" className="visually-hidden">
            Search students
          </label>
          <input
            id="student-search"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search by name, ID or email"
            autoComplete="off"
          />
          {searchInput ? (
            <button
              type="button"
              className="search-box__clear"
              aria-label="Clear search"
              onClick={() => setSearchInput("")}
            >
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="segmented" role="group" aria-label="Filter by status">
          {STATUS_VALUES.map((value) => (
            <button
              key={value}
              type="button"
              className={`segmented__item${statusParam === value ? " is-active" : ""}`}
              aria-pressed={statusParam === value}
              onClick={() => updateParams({ status: value === "all" ? null : value, page: null })}
            >
              {value === "all" ? "All" : value === "active" ? "Active" : "Inactive"}
            </button>
          ))}
        </div>

        <p className="toolbar__summary">
          {data ? `${data.total_active} active, ${data.total_inactive} inactive` : "Loading count…"}
        </p>
      </div>

      {error && data ? (
        <div className="inline-note inline-note--error" role="alert">
          {error}
        </div>
      ) : null}

      {error && !data && !loading ? (
        <ErrorPanel
          title="Students could not load"
          message={error}
          onRetry={() => setReloadKey((value) => value + 1)}
        />
      ) : null}

      {!error || data ? (
        <section className="sheet table-sheet" aria-labelledby="students-table-heading">
          <h2 id="students-table-heading" className="visually-hidden">
            Student records
          </h2>

          {!loading && data && data.items.length === 0 ? (
            <div className="table-empty">
              <span className="table-empty__icon" aria-hidden="true">
                <Users size={24} strokeWidth={1.6} />
              </span>
              <h3>{hasFilters ? "No students match these filters" : "No students registered yet"}</h3>
              <p>
                {hasFilters
                  ? "Try a different name, student ID or status."
                  : "Register a student with one clear face photo so they can scan in and out."}
              </p>
              {hasFilters ? (
                <button type="button" className="btn btn--card" onClick={clearFilters}>
                  Clear filters
                </button>
              ) : (
                <Link to="/students/new" className="btn btn--ink">
                  <UserPlus size={17} strokeWidth={1.8} aria-hidden="true" />
                  Register student
                </Link>
              )}
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table students-table" aria-busy={loading}>
                  <thead>
                    <tr>
                      <th scope="col">Student</th>
                      <th scope="col">Student ID</th>
                      <th scope="col">Class</th>
                      <th scope="col">Face</th>
                      <th scope="col">Status</th>
                      <th scope="col">
                        <span className="visually-hidden">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading || !data ? (
                      <StudentRowsSkeleton />
                    ) : (
                      data.items.map((student) => (
                        <tr key={student.id}>
                          <td data-label="Student">
                            <p className="cell-primary">{student.full_name}</p>
                            <p className="cell-secondary">{student.email ?? "No email added"}</p>
                          </td>
                          <td data-label="Student ID">
                            <span className="mono">{student.student_id}</span>
                          </td>
                          <td data-label="Class">
                            {classLine(student.department, student.year) ? (
                              <span>{classLine(student.department, student.year)}</span>
                            ) : (
                              <span className="cell-secondary">Not set</span>
                            )}
                          </td>
                          <td data-label="Face">
                            <span className={`tag${student.face_count > 0 ? " tag--success" : " tag--warning"}`}>
                              {student.face_count > 0 ? "Face on file" : "No face"}
                            </span>
                          </td>
                          <td data-label="Status">
                            <span className={`tag${student.status === "active" ? " tag--coral" : ""}`}>
                              {student.status === "active" ? "Active" : "Inactive"}
                            </span>
                          </td>
                          <td data-label="">
                            <div className="row-actions">
                              <Link
                                to={`/students/${student.id}/edit`}
                                className="btn btn--card btn--compact"
                                aria-label={`Edit ${student.full_name}`}
                              >
                                <Pencil size={15} strokeWidth={1.8} aria-hidden="true" />
                                Edit
                              </Link>
                              <Link
                                to={`/attendance?search=${encodeURIComponent(student.student_id)}`}
                                className="text-link row-actions__link"
                                aria-label={`View attendance for ${student.full_name}`}
                              >
                                History
                              </Link>
                            </div>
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
                    ? `Showing ${start} to ${end} of ${pluralize(total, "student")}`
                    : "No students to show"}
                </p>
                {pages > 1 ? (
                  <nav className="pagination" aria-label="Student pages">
                    <button
                      type="button"
                      className="btn btn--card btn--compact"
                      disabled={pageParam <= 1 || loading}
                      onClick={() => updateParams({ page: pageParam - 1 <= 1 ? null : String(pageParam - 1) })}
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
      ) : null}
    </div>
  );
}
