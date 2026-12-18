import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { LogIn, LogOut, RefreshCw, UserPlus, Users } from "lucide-react";

import { ErrorPanel } from "../components/Feedback";
import * as api from "../lib/api";
import { classLine, errorMessage, getInitials, pluralize } from "../lib/format";
import type { Overview } from "../lib/types";

function DashboardSkeleton() {
  return (
    <div className="dash-skeleton" aria-busy="true" aria-label="Loading today's overview">
      <div className="skeleton skeleton--title" />
      <div className="dash-top">
        <div className="sheet skeleton-sheet">
          <div className="skeleton skeleton--line" style={{ width: "32%" }} />
          <div className="skeleton-figures">
            {[0, 1, 2, 3].map((item) => (
              <div key={item}>
                <div className="skeleton skeleton--line" style={{ width: "60%" }} />
                <div className="skeleton skeleton--figure" />
                <div className="skeleton skeleton--line" style={{ width: "45%" }} />
              </div>
            ))}
          </div>
        </div>
        <div className="sheet skeleton-sheet">
          <div className="skeleton skeleton--line" style={{ width: "45%" }} />
          <div className="skeleton skeleton--chart" />
        </div>
      </div>
      <div className="dash-bottom">
        <div className="sheet skeleton-sheet">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="skeleton skeleton--row" />
          ))}
        </div>
        <div className="sheet skeleton-sheet">
          {[0, 1, 2].map((item) => (
            <div key={item} className="skeleton skeleton--row" />
          ))}
        </div>
      </div>
    </div>
  );
}

export function DashboardPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async (mode: "initial" | "refresh") => {
    if (mode === "initial") setLoading(true);
    else setRefreshing(true);
    try {
      const overview = await api.fetchOverview();
      if (!mounted.current) return;
      setData(overview);
      setError(null);
    } catch (caught) {
      if (mounted.current) setError(errorMessage(caught));
    } finally {
      if (mounted.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void load("initial");
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load("refresh");
    }, 15000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load("refresh");
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  if (loading && !data) return <DashboardSkeleton />;

  if (error && !data) {
    return (
      <div className="page">
        <header className="page-head">
          <div>
            <h1>Today's roll</h1>
            <p className="page-sub">Live attendance for today.</p>
          </div>
        </header>
        <ErrorPanel
          title="Today's overview could not load"
          message={error}
          onRetry={() => void load("initial")}
        />
      </div>
    );
  }

  if (!data) return null;

  const { totals } = data;
  const isEmpty = totals.active_students === 0 && data.recent_activity.length === 0;
  const maxPresent = Math.max(1, ...data.weekly.map((day) => day.present));
  const weeklyLabel = data.weekly
    .map((day) => `${day.day_label} ${day.day_number}: ${pluralize(day.present, "student")} present`)
    .join(". ");
  const onCampus = data.on_campus.slice(0, 8);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Today's roll</h1>
          <p className="page-sub">
            {data.date_label}. Times shown in {data.timezone_abbrev}.
          </p>
        </div>
        <div className="page-head__actions">
          <button
            type="button"
            className="btn btn--card"
            onClick={() => void load("refresh")}
            disabled={refreshing}
          >
            <RefreshCw className={refreshing ? "spin" : undefined} size={16} strokeWidth={1.8} aria-hidden="true" />
            Refresh
          </button>
          <Link to="/students/new" className="btn btn--ink">
            <UserPlus size={17} strokeWidth={1.8} aria-hidden="true" />
            Register student
          </Link>
        </div>
      </header>

      {error ? (
        <div className="inline-note inline-note--error" role="alert">
          <span>Could not refresh: {error}</span>
          <button type="button" className="text-link" onClick={() => void load("refresh")}>
            Try again
          </button>
        </div>
      ) : null}

      {isEmpty ? (
        <section className="sheet onboarding-sheet">
          <span className="onboarding-sheet__icon" aria-hidden="true">
            <Users size={26} strokeWidth={1.6} />
          </span>
          <h2>No active students on the roll yet</h2>
          <p>
            Register a student with one clear face photo. Once their face is on file, they can scan in and out
            from the mobile scanner and every visit lands on this page.
          </p>
          <div className="onboarding-sheet__actions">
            <Link to="/students/new" className="btn btn--ink">
              <UserPlus size={17} strokeWidth={1.8} aria-hidden="true" />
              Register the first student
            </Link>
            <Link to="/students" className="btn btn--card">
              View all students
            </Link>
          </div>
        </section>
      ) : (
        <>
          <div className="dash-top">
            <section className="sheet pulse-sheet" aria-labelledby="pulse-heading">
              <div className="sheet__head">
                <div>
                  <h2 id="pulse-heading">The day so far</h2>
                  <p className="sheet__meta">Updates automatically every 15 seconds.</p>
                </div>
                <span className="sheet__asof">
                  As of {data.generated_time} {data.timezone_abbrev}
                </span>
              </div>

              <dl className="pulse-figures">
                <div className="pulse-figure">
                  <dt>Present today</dt>
                  <dd className="figure">{totals.present_today}</dd>
                  <p>
                    of {pluralize(totals.active_students, "active student")}
                  </p>
                </div>
                <div className="pulse-figure">
                  <dt>On campus now</dt>
                  <dd className="figure">{totals.on_campus_now}</dd>
                  <p>open check-ins</p>
                </div>
                <div className="pulse-figure">
                  <dt>Sessions today</dt>
                  <dd className="figure">{totals.sessions_today}</dd>
                  <p>{totals.completed_today} completed</p>
                </div>
                <div className="pulse-figure">
                  <dt>Average visit</dt>
                  <dd className="figure">{totals.avg_duration_label ?? "n/a"}</dd>
                  <p>for completed visits today</p>
                </div>
              </dl>
            </section>

            <section className="sheet week-sheet" aria-labelledby="week-heading">
              <div className="sheet__head">
                <div>
                  <h2 id="week-heading">Last 7 days</h2>
                  <p className="sheet__meta">Students present each day.</p>
                </div>
              </div>

              <div className="week-chart" role="img" aria-label={`Students present each day. ${weeklyLabel}.`}>
                {data.weekly.map((day) => (
                  <div key={day.date} className={`week-col${day.is_selected ? " is-selected" : ""}`}>
                    <span className="week-col__value figure">{day.present > 0 ? day.present : ""}</span>
                    <div className="week-col__track">
                      <div
                        className="week-col__bar"
                        style={{ height: `${day.present > 0 ? Math.max(10, (day.present / maxPresent) * 100) : 3}%` }}
                      />
                    </div>
                    <span className="week-col__day">{day.is_selected ? "Today" : day.day_label}</span>
                    <span className="week-col__date figure">{day.day_number}</span>
                  </div>
                ))}
              </div>
              {data.weekly.every((day) => day.sessions === 0) ? (
                <p className="sheet__footnote">No attendance recorded in the last seven days yet.</p>
              ) : null}
            </section>
          </div>

          <div className="dash-bottom">
            <section className="sheet roll-sheet" aria-labelledby="roll-heading">
              <div className="sheet__head">
                <div>
                  <h2 id="roll-heading">Recent scans</h2>
                  <p className="sheet__meta">The latest check-ins and check-outs across the scanner.</p>
                </div>
                <Link to="/attendance" className="text-link">
                  Open attendance
                </Link>
              </div>

              {data.recent_activity.length === 0 ? (
                <div className="mini-empty">
                  <h3>No scans yet</h3>
                  <p>
                    Open the scanner on the mobile device and point it at a registered student's face. Check-ins
                    and check-outs will appear here right away.
                  </p>
                </div>
              ) : (
                <ul className="roll-list">
                  {data.recent_activity.slice(0, 8).map((event) => {
                    const checkedIn = event.type === "check_in";
                    const Icon = checkedIn ? LogIn : LogOut;
                    return (
                      <li key={event.event_id} className="roll-row">
                        <span
                          className={`roll-row__icon${checkedIn ? " roll-row__icon--in" : ""}`}
                          aria-hidden="true"
                        >
                          <Icon size={16} strokeWidth={1.9} />
                        </span>
                        <div className="roll-row__who">
                          <p className="roll-row__name">{event.student.full_name}</p>
                          <p className="roll-row__meta">
                            {event.student.student_id}
                            {classLine(event.student.department, event.student.year)
                              ? `, ${classLine(event.student.department, event.student.year)}`
                              : ""}
                          </p>
                        </div>
                        <div className="roll-row__when">
                          <span className="figure">{event.time}</span>
                          <span>{event.date === data.date ? "Today" : event.date_label}</span>
                        </div>
                        <span className={`tag${checkedIn ? " tag--coral" : ""}`}>
                          {checkedIn ? "Checked in" : "Checked out"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="sheet campus-sheet" aria-labelledby="campus-heading">
              <div className="sheet__head">
                <div>
                  <h2 id="campus-heading">On campus now</h2>
                  <p className="sheet__meta">Checked in and not yet checked out.</p>
                </div>
                <span className="count-tag figure">{data.on_campus.length}</span>
              </div>

              {data.on_campus.length === 0 ? (
                <div className="mini-empty">
                  <h3>No one is on campus right now</h3>
                  <p>The first check-in of the day will show up here until that student checks out.</p>
                </div>
              ) : (
                <>
                  <ul className="campus-list">
                    {onCampus.map((entry) => (
                      <li key={entry.session_id} className="campus-row">
                        <span className="avatar" aria-hidden="true">
                          {getInitials(entry.student.full_name)}
                        </span>
                        <div className="campus-row__who">
                          <p className="campus-row__name">{entry.student.full_name}</p>
                          <p className="campus-row__meta">
                            {entry.student.student_id}
                            {classLine(entry.student.department, entry.student.year)
                              ? `, ${classLine(entry.student.department, entry.student.year)}`
                              : ""}
                          </p>
                        </div>
                        <div className="campus-row__since">
                          <span className="figure">{entry.check_in_time}</span>
                          <span>since</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {data.on_campus.length > onCampus.length ? (
                    <Link to="/attendance?status=open" className="text-link campus-sheet__more">
                      View all {data.on_campus.length} on campus
                    </Link>
                  ) : null}
                </>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
