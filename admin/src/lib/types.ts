export interface Admin {
  id: number;
  username: string;
  display_name: string;
}

export interface LoginResponse {
  token: string;
  token_type: string;
  expires_in: number;
  admin: Admin;
}

export type StudentStatus = "active" | "inactive";

export interface Student {
  id: number;
  student_id: string;
  full_name: string;
  email: string | null;
  department: string | null;
  year: string | null;
  status: StudentStatus;
  face_count: number;
  created_at: string;
  updated_at: string;
}

export interface StudentList {
  items: Student[];
  total: number;
  page: number;
  limit: number;
  total_active: number;
  total_inactive: number;
}

export interface StudentCard {
  id: number;
  student_id: string;
  full_name: string;
  department: string | null;
  year: string | null;
}

export interface OverviewTotals {
  active_students: number;
  present_today: number;
  on_campus_now: number;
  sessions_today: number;
  completed_today: number;
  avg_duration_seconds: number | null;
  avg_duration_label: string | null;
}

export interface WeeklyDay {
  date: string;
  day_label: string;
  day_number: number;
  present: number;
  sessions: number;
  is_selected: boolean;
}

export interface ActivityEvent {
  event_id: number;
  type: "check_in" | "check_out";
  occurred_at: string;
  time: string;
  date: string;
  date_label: string;
  student: StudentCard;
}

export interface OnCampusEntry {
  session_id: number;
  date: string;
  check_in_at: string;
  check_in_time: string;
  student: StudentCard;
}

export interface Overview {
  date: string;
  date_label: string;
  timezone: string;
  timezone_abbrev: string;
  generated_at: string;
  generated_time: string;
  totals: OverviewTotals;
  weekly: WeeklyDay[];
  recent_activity: ActivityEvent[];
  on_campus: OnCampusEntry[];
}

export interface AttendanceItem {
  session_id: number;
  date: string;
  date_label: string;
  student: StudentCard;
  check_in_at: string;
  check_out_at: string | null;
  check_in_time: string;
  check_out_time: string | null;
  duration_seconds: number | null;
  duration_label: string | null;
  status: "open" | "closed";
}

export interface AttendanceSummary {
  sessions: number;
  students: number;
  avg_duration_seconds: number | null;
  avg_duration_label: string | null;
}

export interface AttendanceReport {
  items: AttendanceItem[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  summary: AttendanceSummary;
  range: { from: string; to: string };
  timezone: string;
  timezone_abbrev: string;
}

export interface AttendanceQuery {
  from?: string;
  to?: string;
  student_id?: string;
  search?: string;
  status?: "all" | "open" | "closed";
  page?: number;
  limit?: number;
}

export interface AttendanceReportRow {
  student: StudentCard;
  status: StudentStatus;
  sessions: number;
  days_present: number;
  completed_sessions: number;
  open_sessions: number;
  on_campus: boolean;
  total_seconds: number;
  total_duration_label: string;
  avg_seconds: number | null;
  avg_duration_label: string | null;
  last_seen_at: string | null;
  last_seen_date: string | null;
  last_seen_date_label: string | null;
  last_seen_time: string | null;
}

export interface AttendanceReportSummary {
  students: number;
  present_students: number;
  sessions: number;
  completed_sessions: number;
  open_sessions: number;
  total_seconds: number;
  total_duration_label: string;
  avg_seconds: number | null;
  avg_duration_label: string | null;
}

export interface StudentAttendanceReport {
  items: AttendanceReportRow[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  summary: AttendanceReportSummary;
  range: { from: string; to: string };
  timezone: string;
  timezone_abbrev: string;
}

export type GroupReportBy = "department" | "year";

export interface GroupAttendanceRow {
  label: string;
  students: number;
  active_students: number;
  present_students: number;
  sessions: number;
  completed_sessions: number;
  open_sessions: number;
  total_seconds: number;
  total_duration_label: string;
  avg_seconds: number | null;
  avg_duration_label: string | null;
}

export interface GroupAttendanceSummary extends AttendanceReportSummary {
  groups: number;
  active_students: number;
}

export interface GroupAttendanceReport {
  group_by: GroupReportBy;
  items: GroupAttendanceRow[];
  summary: GroupAttendanceSummary;
  range: { from: string; to: string };
  timezone: string;
  timezone_abbrev: string;
}

export interface StudentReportQuery {
  from?: string;
  to?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface ReportRangeQuery {
  from?: string;
  to?: string;
}

export interface StudentInput {
  student_id: string;
  full_name: string;
  email: string;
  department: string;
  year: string;
}

export interface StudentUpdateInput {
  full_name: string;
  email: string | null;
  department: string | null;
  year: string | null;
  status?: StudentStatus;
}

export interface ScanAttendance {
  session_id: number;
  date: string;
  check_in_at: string;
  check_out_at: string | null;
  check_in_time: string;
  check_out_time: string | null;
  duration_seconds: number | null;
  duration_label: string | null;
  status: "open" | "closed";
}

export interface ScanResponse {
  result: "success" | "unrecognized" | "no_face" | "multiple_faces" | "face_too_small" | "invalid_image";
  message: string;
  duplicate?: boolean;
  action?: "check_in" | "check_out";
  student?: StudentCard;
  attendance?: ScanAttendance;
  similarity?: number;
}
