import type {
  Admin,
  AttendanceQuery,
  AttendanceReport,
  GroupAttendanceReport,
  GroupReportBy,
  LoginResponse,
  Overview,
  ReportRangeQuery,
  Student,
  StudentAttendanceReport,
  StudentInput,
  StudentList,
  StudentReportQuery,
  StudentUpdateInput,
} from "./types";

export const TOKEN_KEY = "rollcall.admin.token";
const API_BASE = "/api";

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function errorFromResponse(status: number, data: unknown): ApiError {
  const detail = (data as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") {
    return new ApiError(status, "error", detail);
  }
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const shaped = detail as { code?: string; message?: string };
    return new ApiError(status, shaped.code ?? "error", shaped.message ?? "That request could not be completed.");
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { loc?: unknown[]; msg?: string };
    const field = Array.isArray(first.loc) ? String(first.loc[first.loc.length - 1]) : "field";
    return new ApiError(status, "validation_error", `Check the ${field} value and try again.`);
  }
  if (status >= 500) {
    return new ApiError(status, "server_error", "The server ran into a problem. Please try again.");
  }
  return new ApiError(status, "error", "That request could not be completed. Please try again.");
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const isForm = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (options.body && !isForm && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch {
    throw new ApiError(0, "network_error", "Cannot reach the server. Check that it is running and try again.");
  }

  if (response.status === 204) return undefined as T;

  let data: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && token && !path.startsWith("/auth/login")) {
      localStorage.removeItem(TOKEN_KEY);
      window.dispatchEvent(new Event("rollcall:unauthorized"));
    }
    throw errorFromResponse(response.status, data);
  }
  return data as T;
}

function queryString(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function login(username: string, password: string): Promise<LoginResponse> {
  return request<LoginResponse>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export function fetchMe(): Promise<Admin> {
  return request<Admin>("/auth/me");
}

export function changePassword(currentPassword: string, newPassword: string): Promise<{ message: string }> {
  return request<{ message: string }>("/auth/change-password", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
}

export function listStudents(params: {
  search?: string;
  status?: string;
  page?: number;
  limit?: number;
}): Promise<StudentList> {
  return request<StudentList>(`/students${queryString(params)}`);
}

export function getStudent(id: number): Promise<Student> {
  return request<Student>(`/students/${id}`);
}

function buildStudentForm(input: StudentInput, photo: Blob, filename = "student-face.jpg"): FormData {
  const form = new FormData();
  form.set("student_id", input.student_id.trim());
  form.set("full_name", input.full_name.trim());
  form.set("email", input.email.trim());
  form.set("department", input.department.trim());
  form.set("year", input.year.trim());
  form.set("photo", photo, filename);
  return form;
}

export function createStudent(input: StudentInput, photo: Blob): Promise<Student> {
  return request<Student>("/students", {
    method: "POST",
    body: buildStudentForm(input, photo),
  });
}

export function updateStudent(id: number, input: StudentUpdateInput): Promise<Student> {
  return request<Student>(`/students/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function replaceStudentFace(id: number, photo: Blob): Promise<Student> {
  const form = new FormData();
  form.set("photo", photo, "student-face.jpg");
  return request<Student>(`/students/${id}/face`, {
    method: "PUT",
    body: form,
  });
}

export function deleteStudent(id: number): Promise<void> {
  return request<void>(`/students/${id}`, { method: "DELETE" });
}

export function fetchOverview(): Promise<Overview> {
  return request<Overview>("/reports/overview");
}

export function fetchAttendance(params: AttendanceQuery): Promise<AttendanceReport> {
  return request<AttendanceReport>(`/reports/attendance${queryString({ ...params })}`);
}

async function downloadCsv(
  path: string,
  params: Record<string, string | number | undefined | null>,
  fallbackFilename: string
): Promise<{ blob: Blob; filename: string }> {
  const token = getToken();
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}${queryString(params)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
  } catch {
    throw new ApiError(0, "network_error", "Cannot reach the server. Check that it is running and try again.");
  }
  if (!response.ok) {
    let data: unknown = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (response.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      window.dispatchEvent(new Event("rollcall:unauthorized"));
    }
    throw errorFromResponse(response.status, data);
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="?([^"]+)"?/.exec(disposition);
  return { blob: await response.blob(), filename: match?.[1] ?? fallbackFilename };
}

export function downloadAttendanceCsv(params: AttendanceQuery): Promise<{ blob: Blob; filename: string }> {
  return downloadCsv("/reports/attendance.csv", { ...params }, "attendance.csv");
}

export type ReportKind = "student" | "department" | "year";

export function fetchStudentReport(params: StudentReportQuery): Promise<StudentAttendanceReport> {
  return request<StudentAttendanceReport>(`/reports/by-student${queryString({ ...params })}`);
}

export function fetchGroupReport(
  groupBy: GroupReportBy,
  params: ReportRangeQuery
): Promise<GroupAttendanceReport> {
  return request<GroupAttendanceReport>(`/reports/by-${groupBy}${queryString({ ...params })}`);
}

export function downloadReportCsv(
  kind: ReportKind,
  params: StudentReportQuery
): Promise<{ blob: Blob; filename: string }> {
  return downloadCsv(
    `/reports/by-${kind}.csv`,
    {
      from: params.from,
      to: params.to,
      search: kind === "student" ? params.search : undefined,
    },
    `attendance_by_${kind}.csv`
  );
}
