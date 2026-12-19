from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.attendance_service import toggle_attendance
from app.config import Settings
from app.main import create_app
from app.time_utils import format_duration, get_zone, local_date_str, now_utc, parse_iso

from .conftest import FIXTURES, base_settings, login, register_student, scan


def test_health_and_admin_bootstrap(client: TestClient):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["models_ready"] is True
    assert health.json()["timezone"] == "Asia/Kolkata"
    assert health.json()["database"] == client.app.state.db.backend

    assert client.get("/api/auth/me").status_code == 401
    bad = client.post("/api/auth/login", json={"username": "admin", "password": "wrong"})
    assert bad.status_code == 401
    assert bad.json()["detail"]["code"] == "invalid_credentials"

    headers = login(client)
    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["username"] == "admin"
    assert me.json()["display_name"] == "Test Administrator"


def test_standalone_scanner_is_served_outside_admin(make_client, tmp_path):
    user_dist = tmp_path / "scanner-dist"
    (user_dist / "assets").mkdir(parents=True)
    (user_dist / "index.html").write_text(
        "<!doctype html><title>Rollcall Scanner</title>", encoding="utf-8"
    )
    (user_dist / "assets" / "scanner-abc.js").write_text("window.__scanner = true;", encoding="utf-8")
    (user_dist / "favicon.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg'></svg>", encoding="utf-8")

    client = make_client(user_dist=user_dist)
    for path in ("/user", "/user/"):
        page = client.get(path)
        assert page.status_code == 200
        assert "Rollcall Scanner" in page.text
        assert "Rollcall Admin" not in page.text

    asset = client.get("/user/assets/scanner-abc.js")
    assert asset.status_code == 200 and "__scanner" in asset.text
    assert client.get("/user/favicon.svg").status_code == 200

    # Unknown scanner paths fall back to the scanner's own page, never the admin SPA.
    fallback = client.get("/user/anything")
    assert fallback.status_code == 200
    assert "Rollcall Scanner" in fallback.text

    # Old admin-scoped URL redirects to the standalone scanner.
    for legacy in ("/admin/user", "/admin/user/"):
        response = client.get(legacy, follow_redirects=False)
        assert response.status_code in (302, 307)
        assert response.headers["location"] == "/user"


def test_scanner_reports_when_not_built(client: TestClient):
    response = client.get("/user")
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "scanner_not_built"


def test_change_password(client: TestClient):
    headers = login(client)
    wrong = client.post(
        "/api/auth/change-password",
        headers=headers,
        json={"current_password": "nope", "new_password": "new-password-456"},
    )
    assert wrong.status_code == 400
    assert wrong.json()["detail"]["code"] == "wrong_password"

    short = client.post(
        "/api/auth/change-password",
        headers=headers,
        json={"current_password": "test-password-123", "new_password": "short"},
    )
    assert short.status_code == 422

    ok = client.post(
        "/api/auth/change-password",
        headers=headers,
        json={"current_password": "test-password-123", "new_password": "new-password-456"},
    )
    assert ok.status_code == 200
    assert login(client, "new-password-456")
    old = client.post("/api/auth/login", json={"username": "admin", "password": "test-password-123"})
    assert old.status_code == 401


def test_register_list_update_face_and_delete(client: TestClient):
    headers = login(client)

    created = register_student(client, headers)
    assert created.status_code == 201, created.text
    student = created.json()
    assert student["student_id"] == "CS-001"
    assert student["full_name"] == "Barack Obama"
    assert student["face_count"] == 1
    assert student["status"] == "active"
    student_pk = student["id"]

    duplicate = register_student(client, headers, full_name="Someone Else")
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"]["code"] == "duplicate_student_id"

    bad_id = register_student(client, headers, student_id="!")
    assert bad_id.status_code == 422

    listing = client.get("/api/students", headers=headers)
    assert listing.status_code == 200
    assert listing.json()["total"] == 1
    assert listing.json()["total_active"] == 1
    assert [item["full_name"] for item in listing.json()["items"]] == ["Barack Obama"]

    assert client.get("/api/students?search=zzz", headers=headers).json()["total"] == 0
    assert client.get("/api/students?search=CS-0", headers=headers).json()["total"] == 1

    patched = client.patch(
        f"/api/students/{student_pk}",
        headers=headers,
        json={"full_name": "Barack H. Obama", "department": "Law", "status": "inactive"},
    )
    assert patched.status_code == 200
    assert patched.json()["full_name"] == "Barack H. Obama"
    assert patched.json()["department"] == "Law"
    assert patched.json()["year"] == "3rd Year"
    assert patched.json()["status"] == "inactive"
    assert client.get("/api/students?status=inactive", headers=headers).json()["total"] == 1

    cleared = client.patch(f"/api/students/{student_pk}", headers=headers, json={"email": "", "year": None})
    assert cleared.json()["email"] is None
    assert cleared.json()["year"] is None

    with open(FIXTURES / "obama2.jpg", "rb") as handle:
        replaced = client.put(
            f"/api/students/{student_pk}/face",
            headers=headers,
            files={"photo": ("obama2.jpg", handle, "image/jpeg")},
        )
    assert replaced.status_code == 200
    assert replaced.json()["face_count"] == 1

    deleted = client.delete(f"/api/students/{student_pk}", headers=headers)
    assert deleted.status_code == 204
    assert client.get(f"/api/students/{student_pk}", headers=headers).status_code == 404
    assert client.delete(f"/api/students/{student_pk}", headers=headers).status_code == 404


def test_registration_rejects_photo_without_a_face(client: TestClient):
    headers = login(client)
    blank = io.BytesIO()
    from PIL import Image

    Image.new("RGB", (600, 480), (235, 232, 226)).save(blank, format="JPEG")
    blank.seek(0)
    response = client.post(
        "/api/students",
        headers=headers,
        data={"student_id": "CS-404", "full_name": "No Face"},
        files={"photo": ("blank.jpg", blank, "image/jpeg")},
    )
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "no_face"
    assert client.get("/api/students", headers=headers).json()["total"] == 0


def test_scan_unrecognized_when_nobody_is_registered(client: TestClient):
    response = scan(client)
    assert response.status_code == 200
    assert response.json()["result"] == "unrecognized"


def test_scan_check_in_check_out_toggle(fast_client: TestClient):
    client = fast_client
    headers = login(client)
    student = register_student(client, headers).json()

    first = scan(client, "obama2.jpg")
    assert first.status_code == 200, first.text
    payload = first.json()
    assert payload["result"] == "success"
    assert payload["action"] == "check_in"
    assert payload["duplicate"] is False
    assert payload["student"]["student_id"] == "CS-001"
    assert payload["attendance"]["status"] == "open"
    assert payload["attendance"]["check_out_at"] is None
    assert payload["similarity"] > 0.40

    second = scan(client, "obama2.jpg").json()
    assert second["result"] == "success"
    assert second["action"] == "check_out"
    assert second["attendance"]["status"] == "closed"
    assert second["attendance"]["check_out_time"] is not None

    third = scan(client, "obama2.jpg").json()
    assert third["action"] == "check_in"
    assert third["attendance"]["session_id"] != first.json()["attendance"]["session_id"]

    report = client.get("/api/reports/attendance", headers=headers).json()
    assert report["total"] == 2
    assert {item["status"] for item in report["items"]} == {"open", "closed"}

    overview = client.get("/api/reports/overview", headers=headers).json()
    assert overview["totals"]["active_students"] == 1
    assert overview["totals"]["present_today"] == 1
    assert overview["totals"]["on_campus_now"] == 1
    assert overview["totals"]["sessions_today"] == 2
    assert overview["totals"]["completed_today"] == 1
    assert overview["recent_activity"][0]["type"] == "check_in"
    assert overview["on_campus"][0]["student"]["id"] == student["id"]


def test_repeat_scan_inside_window_does_not_toggle(client: TestClient):
    headers = login(client)
    register_student(client, headers)

    first = scan(client)
    assert first.status_code == 200
    assert first.json()["result"] == "success"
    assert first.json()["action"] == "check_in"

    second = scan(client)
    assert second.status_code == 200
    assert second.json()["duplicate"] is True
    assert second.json()["action"] == "check_in"
    assert second.json()["attendance"]["session_id"] == first.json()["attendance"]["session_id"]
    assert second.json()["attendance"]["check_out_at"] is None


def test_unregistered_and_inactive_students_are_not_matched(fast_client: TestClient):
    client = fast_client
    headers = login(client)
    register_student(client, headers)

    stranger = scan(client, "biden.jpg").json()
    assert stranger["result"] == "unrecognized"

    client.patch(f"/api/students/1", headers=headers, json={"status": "inactive"})
    inactive = scan(client, "obama2.jpg").json()
    assert inactive["result"] == "unrecognized"


def test_kiosk_key_is_enforced(make_client):
    client = make_client(kiosk_key="scanner-secret")
    headers = login(client)
    register_student(client, headers)

    denied = scan(client)
    assert denied.status_code == 401
    assert denied.json()["detail"]["code"] == "invalid_kiosk_key"

    allowed = scan(client, headers={"X-Kiosk-Key": "scanner-secret"})
    assert allowed.status_code == 200
    assert allowed.json()["result"] == "success"


def test_reports_filter_search_export_and_auth(fast_client: TestClient):
    client = fast_client
    headers = login(client)
    register_student(client, headers, student_id="CS-001", full_name="Barack Obama", photo="obama.jpg")
    register_student(
        client,
        headers,
        student_id="PL-002",
        full_name="=Joe Biden",
        email="joe@example.edu",
        department="Political Science",
        photo="biden.jpg",
    )

    assert client.get("/api/reports/attendance").status_code == 401

    scan(client, "obama2.jpg")
    scan(client, "biden.jpg")

    all_rows = client.get("/api/reports/attendance", headers=headers).json()
    assert all_rows["total"] == 2
    assert all_rows["summary"]["students"] == 2
    assert all_rows["pages"] == 1

    open_rows = client.get("/api/reports/attendance?status=open", headers=headers).json()
    assert open_rows["total"] == 2
    closed_rows = client.get("/api/reports/attendance?status=closed", headers=headers).json()
    assert closed_rows["total"] == 0

    search = client.get("/api/reports/attendance?search=PL-002", headers=headers).json()
    assert search["total"] == 1
    assert search["items"][0]["student"]["full_name"] == "=Joe Biden"

    by_student = client.get("/api/reports/attendance?student_id=2", headers=headers).json()
    assert by_student["total"] == 1
    assert by_student["items"][0]["student"]["student_id"] == "PL-002"
    assert by_student["items"][0]["student"]["id"] == 2

    paged = client.get("/api/reports/attendance?limit=1&page=2", headers=headers).json()
    assert paged["total"] == 2
    assert paged["pages"] == 2
    assert len(paged["items"]) == 1

    invalid_range = client.get("/api/reports/attendance?from=2026-12-10&to=2026-12-01", headers=headers)
    assert invalid_range.status_code == 422
    too_wide = client.get("/api/reports/attendance?from=2024-01-01&to=2026-12-31", headers=headers)
    assert too_wide.status_code == 422

    today = now_utc().astimezone(get_zone("Asia/Kolkata")).date()
    old_range = client.get(
        f"/api/reports/attendance?from={today - timedelta(days=10)}&to={today - timedelta(days=9)}",
        headers=headers,
    ).json()
    assert old_range["total"] == 0

    exported = client.get("/api/reports/attendance.csv?search=PL-002", headers=headers)
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/csv")
    assert "attachment; filename=" in exported.headers["content-disposition"]
    rows = list(csv.reader(io.StringIO(exported.content.decode("utf-8-sig"))))
    assert rows[0][0] == "Student ID"
    assert rows[1][0] == "PL-002"
    # Formula-looking cells are neutralised for spreadsheet safety.
    assert rows[1][1] == "'=Joe Biden"
    assert rows[1][-1] == "On campus"

    overview = client.get("/api/reports/overview", headers=headers).json()
    assert overview["totals"]["present_today"] == 2
    assert len(overview["weekly"]) == 7
    assert overview["weekly"][-1]["date"] == today.isoformat()
    assert overview["weekly"][-1]["sessions"] == 2


def test_attendance_reports_by_student_department_and_year(client: TestClient):
    headers = login(client)
    definitions = [
        ("CS-001", "Alice Rao", "Computer Science", "3rd Year, Section A"),
        ("CS-002", "Bob Khan", "Computer Science", "2nd Year, Section B"),
        ("EC-001", "Chitra Iyer", "Electronics", "3rd Year, Section A"),
        ("GEN-001", "Dev Patel", "", ""),
        ("EC-002", "Esha Verma", "Electronics", "3rd Year, Section A"),
    ]
    pks: dict[str, int] = {}
    for student_id, full_name, department, year in definitions:
        response = register_student(
            client,
            headers,
            student_id=student_id,
            full_name=full_name,
            department=department,
            year=year,
        )
        assert response.status_code == 201, response.text
        pks[student_id] = response.json()["id"]

    # Esha is registered but inactive and has no visits in the range.
    assert (
        client.patch(
            f"/api/students/{pks['EC-002']}", headers=headers, json={"status": "inactive"}
        ).status_code
        == 200
    )

    db = client.app.state.db
    created_at = "2026-12-15T04:00:00+00:00"
    sessions = [
        # Alice: two completed visits (1h + 30m) and one open visit across three days.
        (pks["CS-001"], "2026-12-15", "2026-12-15T04:00:00+00:00", "2026-12-15T05:00:00+00:00"),
        (pks["CS-001"], "2026-12-16", "2026-12-16T04:00:00+00:00", "2026-12-16T04:30:00+00:00"),
        (pks["CS-001"], "2026-12-17", "2026-12-17T04:00:00+00:00", None),
        # Bob: one completed 2h visit.
        (pks["CS-002"], "2026-12-15", "2026-12-15T04:00:00+00:00", "2026-12-15T06:00:00+00:00"),
        # Chitra: one completed 1h visit.
        (pks["EC-001"], "2026-12-15", "2026-12-15T04:10:00+00:00", "2026-12-15T05:10:00+00:00"),
        # Alice's November visit is outside the report range and must be ignored.
        (pks["CS-001"], "2026-11-01", "2026-11-01T04:00:00+00:00", "2026-11-01T05:00:00+00:00"),
    ]
    with db.connection() as conn:
        conn.executemany(
            "INSERT INTO attendance_sessions (student_id, attendance_date, check_in_at, check_out_at, "
            "check_in_similarity, check_out_similarity, created_at) VALUES (?, ?, ?, ?, 0.9, 0.9, ?)",
            [(*row, created_at) for row in sessions],
        )

    params = {"from": "2026-12-14", "to": "2026-12-20"}

    # ---------- By student ----------
    response = client.get("/api/reports/by-student", params=params, headers=headers)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["range"] == {"from": "2026-12-14", "to": "2026-12-20"}
    assert data["total"] == 5 and data["pages"] == 1
    assert [row["student"]["student_id"] for row in data["items"]] == [
        "CS-001",
        "CS-002",
        "EC-001",
        "GEN-001",
        "EC-002",
    ]
    alice = data["items"][0]
    assert alice["student"]["full_name"] == "Alice Rao"
    assert alice["status"] == "active"
    assert alice["sessions"] == 3
    assert alice["days_present"] == 3
    assert alice["completed_sessions"] == 2 and alice["open_sessions"] == 1
    assert alice["on_campus"] is True
    assert alice["total_seconds"] == 5400 and alice["total_duration_label"] == "1h 30m"
    assert alice["avg_seconds"] == 2700 and alice["avg_duration_label"] == "45m"
    assert alice["last_seen_date"] == "2026-12-17"
    assert alice["last_seen_time"] == "9:30 AM"
    assert alice["last_seen_date_label"] == "Thu, 17 Dec"
    bob = data["items"][1]
    assert (bob["sessions"], bob["total_seconds"], bob["avg_duration_label"]) == (1, 7200, "2h")
    chitra = data["items"][2]
    assert (chitra["sessions"], chitra["total_seconds"], chitra["avg_duration_label"]) == (1, 3600, "1h")
    dev = data["items"][3]
    assert dev["sessions"] == 0 and dev["total_seconds"] == 0 and dev["avg_seconds"] is None
    assert dev["last_seen_at"] is None and dev["on_campus"] is False
    esha = data["items"][4]
    assert esha["status"] == "inactive" and esha["sessions"] == 0
    assert data["summary"] == {
        "students": 5,
        "present_students": 3,
        "sessions": 5,
        "completed_sessions": 4,
        "open_sessions": 1,
        "total_seconds": 16200,
        "total_duration_label": "4h 30m",
        "avg_seconds": 4050,
        "avg_duration_label": "1h 8m",
    }

    searched = client.get(
        "/api/reports/by-student", params={**params, "search": "ALICE"}, headers=headers
    ).json()
    assert [row["student"]["student_id"] for row in searched["items"]] == ["CS-001"]
    assert searched["summary"]["students"] == 1 and searched["summary"]["sessions"] == 3

    paged = client.get(
        "/api/reports/by-student", params={**params, "page": 2, "limit": 2}, headers=headers
    ).json()
    assert paged["total"] == 5 and paged["pages"] == 3
    assert [row["student"]["student_id"] for row in paged["items"]] == ["EC-001", "GEN-001"]
    # Summary describes the whole filtered report, not just the visible page.
    assert paged["summary"]["students"] == 5 and paged["summary"]["sessions"] == 5

    quiet = client.get(
        "/api/reports/by-student", params={"from": "2026-01-01", "to": "2026-01-02"}, headers=headers
    ).json()
    assert quiet["summary"]["sessions"] == 0 and quiet["summary"]["present_students"] == 0
    assert quiet["summary"]["avg_seconds"] is None and quiet["summary"]["avg_duration_label"] is None
    assert all(row["sessions"] == 0 for row in quiet["items"])

    # ---------- By department ----------
    departments = client.get("/api/reports/by-department", params=params, headers=headers).json()
    assert departments["group_by"] == "department"
    assert [item["label"] for item in departments["items"]] == [
        "Computer Science",
        "Electronics",
        "Not specified",
    ]
    cs, ec, unassigned = departments["items"]
    assert cs == {
        "label": "Computer Science",
        "students": 2,
        "active_students": 2,
        "present_students": 2,
        "sessions": 4,
        "completed_sessions": 3,
        "open_sessions": 1,
        "total_seconds": 12600,
        "total_duration_label": "3h 30m",
        "avg_seconds": 4200,
        "avg_duration_label": "1h 10m",
    }
    assert ec == {
        "label": "Electronics",
        "students": 2,
        "active_students": 1,
        "present_students": 1,
        "sessions": 1,
        "completed_sessions": 1,
        "open_sessions": 0,
        "total_seconds": 3600,
        "total_duration_label": "1h",
        "avg_seconds": 3600,
        "avg_duration_label": "1h",
    }
    assert unassigned == {
        "label": "Not specified",
        "students": 1,
        "active_students": 1,
        "present_students": 0,
        "sessions": 0,
        "completed_sessions": 0,
        "open_sessions": 0,
        "total_seconds": 0,
        "total_duration_label": "0m",
        "avg_seconds": None,
        "avg_duration_label": None,
    }
    assert departments["summary"] == {
        "students": 5,
        "present_students": 3,
        "sessions": 5,
        "completed_sessions": 4,
        "open_sessions": 1,
        "total_seconds": 16200,
        "total_duration_label": "4h 30m",
        "avg_seconds": 4050,
        "avg_duration_label": "1h 8m",
        "groups": 3,
        "active_students": 4,
    }

    # ---------- By year ----------
    years = client.get("/api/reports/by-year", params=params, headers=headers).json()
    assert years["group_by"] == "year"
    assert [item["label"] for item in years["items"]] == [
        "3rd Year, Section A",
        "2nd Year, Section B",
        "Not specified",
    ]
    third, second, no_year = years["items"]
    assert third == {
        "label": "3rd Year, Section A",
        "students": 3,
        "active_students": 2,
        "present_students": 2,
        "sessions": 4,
        "completed_sessions": 3,
        "open_sessions": 1,
        "total_seconds": 9000,
        "total_duration_label": "2h 30m",
        "avg_seconds": 3000,
        "avg_duration_label": "50m",
    }
    assert second == {
        "label": "2nd Year, Section B",
        "students": 1,
        "active_students": 1,
        "present_students": 1,
        "sessions": 1,
        "completed_sessions": 1,
        "open_sessions": 0,
        "total_seconds": 7200,
        "total_duration_label": "2h",
        "avg_seconds": 7200,
        "avg_duration_label": "2h",
    }
    assert no_year["students"] == 1 and no_year["present_students"] == 0
    assert no_year["avg_duration_label"] is None
    assert years["summary"]["groups"] == 3 and years["summary"]["active_students"] == 4

    # ---------- CSV exports ----------
    student_csv = client.get("/api/reports/by-student.csv", params=params, headers=headers)
    assert student_csv.status_code == 200
    assert student_csv.headers["content-type"].startswith("text/csv")
    assert (
        'filename="attendance_by_student_2026-12-14_to_2026-12-20.csv"'
        in student_csv.headers["content-disposition"]
    )
    rows = list(csv.reader(io.StringIO(student_csv.text.lstrip("\ufeff"))))
    assert rows[0][0] == "Student ID" and rows[0][-1] == "Last seen"
    assert rows[1][:4] == ["CS-001", "Alice Rao", "Computer Science", "3rd Year, Section A"]
    assert rows[1][5:10] == ["3", "3", "Yes", "90", "45"]
    assert rows[1][10] == "2026-12-17 9:30 AM"
    assert rows[4][0] == "GEN-001" and rows[4][8] == "0" and rows[4][9] == "" and rows[4][10] == ""

    dept_csv_response = client.get("/api/reports/by-department.csv", params=params, headers=headers)
    assert 'filename="attendance_by_department_2026-12-14_to_2026-12-20.csv"' in dept_csv_response.headers["content-disposition"]
    dept_rows = list(csv.reader(io.StringIO(dept_csv_response.text.lstrip("\ufeff"))))
    assert dept_rows[0][:5] == ["Department", "Students", "Active students", "Students present", "Sessions"]
    assert dept_rows[1][:5] == ["Computer Science", "2", "2", "2", "4"]
    assert dept_rows[1][5:] == ["210", "70"]

    year_csv = list(
        csv.reader(
            io.StringIO(
                client.get("/api/reports/by-year.csv", params=params, headers=headers).text.lstrip("\ufeff")
            )
        )
    )
    assert year_csv[0][0] == "Year" and year_csv[1][0] == "3rd Year, Section A"

    # ---------- Validation and auth ----------
    bad = client.get(
        "/api/reports/by-student", params={"from": "2026-12-20", "to": "2026-12-14"}, headers=headers
    )
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "validation_error"
    too_long = client.get(
        "/api/reports/by-year", params={"from": "2025-01-01", "to": "2026-12-31"}, headers=headers
    )
    assert too_long.status_code == 422
    for path in (
        "/api/reports/by-student",
        "/api/reports/by-department",
        "/api/reports/by-year",
        "/api/reports/by-student.csv",
        "/api/reports/by-department.csv",
        "/api/reports/by-year.csv",
    ):
        assert client.get(path).status_code == 401


def test_toggle_attendance_calculates_duration(make_client):
    client = make_client(duplicate_window_seconds=0)
    headers = login(client)
    register_student(client, headers)
    db = client.app.state.db
    with db.connection() as conn:
        student = dict(conn.execute("SELECT * FROM students WHERE id = 1").fetchone())

    start = datetime(2026, 12, 18, 4, 0, tzinfo=timezone.utc)  # 9:30 AM IST
    end = start + timedelta(hours=2, minutes=15)
    settings = client.app.state.settings

    first = toggle_attendance(db, settings, student, 0.8, now=start)
    assert first.action == "check_in"
    assert first.session["attendance_date"] == "2026-12-18"

    second = toggle_attendance(db, settings, student, 0.8, now=end)
    assert second.action == "check_out"
    assert (parse_iso(second.session["check_out_at"]) - parse_iso(second.session["check_in_at"])) == timedelta(
        hours=2, minutes=15
    )


def test_vercel_requires_database_url(monkeypatch, tmp_path):
    # Vercel functions have a read-only filesystem, so booting without PostgreSQL
    # must fail fast with an actionable message instead of creating a SQLite file.
    monkeypatch.setenv("VERCEL", "1")
    app = create_app(base_settings(tmp_path, database_url=None))
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        with TestClient(app):
            pass


def test_vercel_defaults_upload_limit_to_four_megabytes(monkeypatch):
    monkeypatch.delenv("MAX_UPLOAD_MB", raising=False)
    monkeypatch.setenv("VERCEL", "1")
    assert Settings.from_env().max_upload_mb == 4
    monkeypatch.setenv("MAX_UPLOAD_MB", "3")
    assert Settings.from_env().max_upload_mb == 3
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("MAX_UPLOAD_MB", raising=False)
    assert Settings.from_env().max_upload_mb == 8


def test_duration_formatting():
    assert format_duration(None) is None
    assert format_duration(0) == "0m"
    assert format_duration(59) == "1m"
    assert format_duration(3600) == "1h"
    assert format_duration(8 * 3600 + 6 * 60) == "8h 6m"
    assert local_date_str(datetime(2026, 12, 18, 20, 0, tzinfo=timezone.utc), "Asia/Kolkata") == "2026-12-19"
