import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, History, Loader2, Save, Trash2 } from "lucide-react";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { FaceCapture } from "../components/FaceCapture";
import { ErrorPanel, InlineNote, SkeletonLine } from "../components/Feedback";
import { useToast } from "../context/ToastContext";
import * as api from "../lib/api";
import { ApiError } from "../lib/api";
import { errorMessage } from "../lib/format";
import type { Student, StudentInput, StudentStatus, StudentUpdateInput } from "../lib/types";

const EMPTY_FORM: StudentInput = {
  student_id: "",
  full_name: "",
  email: "",
  department: "",
  year: "",
};

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,29}$/;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const FACE_ERROR_CODES = ["no_face", "multiple_faces", "face_too_small", "invalid_image", "file_too_large"];

type FieldKey = keyof StudentInput | "photo";
type FieldErrors = Partial<Record<FieldKey, string>>;

function EditorSkeleton() {
  return (
    <div className="editor-grid" aria-busy="true" aria-label="Loading student record">
      <section className="sheet skeleton-sheet">
        <SkeletonLine width="35%" />
        <div className="skeleton-form-grid">
          {[0, 1, 2, 3, 4].map((item) => (
            <div key={item}>
              <SkeletonLine width="28%" />
              <div className="skeleton skeleton--input" />
            </div>
          ))}
        </div>
      </section>
      <section className="sheet skeleton-sheet">
        <SkeletonLine width="40%" />
        <div className="skeleton skeleton--face" />
      </section>
    </div>
  );
}

export function StudentEditorPage() {
  const { studentPk } = useParams();
  const isEdit = Boolean(studentPk);
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [student, setStudent] = useState<Student | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [form, setForm] = useState<StudentInput>(EMPTY_FORM);
  const [status, setStatus] = useState<StudentStatus>("active");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoName, setPhotoName] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!isEdit) {
      setStudent(null);
      setForm(EMPTY_FORM);
      setStatus("active");
      setPhoto(null);
      setPhotoName(null);
      setFieldErrors({});
      setFormError(null);
      setLoadError(null);
      setLoading(false);
      return;
    }

    const numericId = Number(studentPk);
    if (!Number.isInteger(numericId) || numericId < 1) {
      setLoadError("That student could not be found. It may have been removed.");
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api
      .getStudent(numericId)
      .then((record) => {
        if (cancelled) return;
        setStudent(record);
        setForm({
          student_id: record.student_id,
          full_name: record.full_name,
          email: record.email ?? "",
          department: record.department ?? "",
          year: record.year ?? "",
        });
        setStatus(record.status);
        setPhoto(null);
        setPhotoName(null);
        setFieldErrors({});
        setFormError(null);
      })
      .catch((caught) => {
        if (!cancelled) setLoadError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isEdit, studentPk, reloadKey]);

  const setField = (key: keyof StudentInput, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    if (fieldErrors[key]) setFieldErrors((current) => ({ ...current, [key]: undefined }));
    if (formError) setFormError(null);
  };

  const onPhotoChange = (blob: Blob | null, name: string | null) => {
    setPhoto(blob);
    setPhotoName(name);
    if (fieldErrors.photo) setFieldErrors((current) => ({ ...current, photo: undefined }));
    if (formError) setFormError(null);
  };

  const validate = (): boolean => {
    const errors: FieldErrors = {};
    const sid = form.student_id.trim();
    const name = form.full_name.trim();
    const email = form.email.trim();

    if (!isEdit) {
      if (!sid) errors.student_id = "Student ID is required.";
      else if (!ID_PATTERN.test(sid)) {
        errors.student_id = "Use 2 to 30 letters, numbers, dots, dashes or underscores.";
      }
    }
    if (!name) errors.full_name = "Full name is required.";
    else if (name.length < 2) errors.full_name = "Full name must be at least 2 characters.";
    else if (name.length > 80) errors.full_name = "Keep the full name to 80 characters or fewer.";

    if (email && !EMAIL_PATTERN.test(email)) {
      errors.email = "Enter a valid email address, or leave it blank.";
    }
    if (form.department.trim().length > 80) errors.department = "Keep the department to 80 characters or fewer.";
    if (form.year.trim().length > 40) errors.year = "Keep the year or class to 40 characters or fewer.";
    if (!isEdit && !photo) errors.photo = "Add a face photo to register this student.";

    setFieldErrors(errors);
    const firstError = Object.keys(errors)[0];
    if (firstError) {
      const target = document.getElementById(firstError === "photo" ? "face-photo-panel" : `field-${firstError}`);
      target?.focus({ preventScroll: false });
      return false;
    }
    return true;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    if (!validate()) return;

    setSaving(true);
    const input: StudentInput = {
      student_id: form.student_id.trim(),
      full_name: form.full_name.trim(),
      email: form.email.trim(),
      department: form.department.trim(),
      year: form.year.trim(),
    };

    try {
      if (!isEdit) {
        if (!photo) {
          setSaving(false);
          return;
        }
        const created = await api.createStudent(input, photo);
        showToast(`${created.full_name} is now registered.`);
        navigate("/students");
        return;
      }

      if (!student) {
        setSaving(false);
        return;
      }
      const update: StudentUpdateInput = {
        full_name: input.full_name,
        email: input.email || null,
        department: input.department || null,
        year: input.year || null,
        status,
      };
      await api.updateStudent(student.id, update);
      if (photo) {
        try {
          await api.replaceStudentFace(student.id, photo);
        } catch (caught) {
          setFormError(
            `Student details were saved, but the face photo could not be updated: ${errorMessage(caught)}`
          );
          setSaving(false);
          return;
        }
      }
      showToast(photo ? "Student details and face photo updated." : "Student details updated.");
      navigate("/students");
    } catch (caught) {
      const apiError = caught instanceof ApiError ? caught : null;
      if (apiError?.code === "duplicate_student_id") {
        setFieldErrors((current) => ({ ...current, student_id: apiError.message }));
        document.getElementById("field-student_id")?.focus();
      } else if (apiError && FACE_ERROR_CODES.includes(apiError.code)) {
        setFieldErrors((current) => ({ ...current, photo: apiError.message }));
      } else {
        setFormError(errorMessage(caught));
      }
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!student) return;
    setDeleting(true);
    try {
      await api.deleteStudent(student.id);
      setDeleteOpen(false);
      showToast(`${student.full_name} was removed from the roll.`);
      navigate("/students");
    } catch (caught) {
      setDeleting(false);
      setDeleteOpen(false);
      setFormError(errorMessage(caught));
    }
  };

  const backLink = (
    <Link to="/students" className="back-link">
      <ArrowLeft size={16} strokeWidth={1.8} aria-hidden="true" />
      Back to students
    </Link>
  );

  if (isEdit && loadError) {
    return (
      <div className="page">
        {backLink}
        <header className="page-head">
          <div>
            <h1>Edit student</h1>
            <p className="page-sub">Update details or replace the face photo on file.</p>
          </div>
        </header>
        <ErrorPanel
          title="Student record could not load"
          message={loadError}
          onRetry={() => setReloadKey((value) => value + 1)}
        />
      </div>
    );
  }

  return (
    <div className="page">
      {backLink}
      <header className="page-head">
        <div>
          <h1>{isEdit ? "Edit student" : "Register a student"}</h1>
          <p className="page-sub">
            {isEdit && student
              ? `Update details or replace the face photo on file for ${student.full_name}.`
              : "Add student details and one clear face photo. It takes about a minute."}
          </p>
        </div>
        {isEdit && student ? (
          <div className="page-head__actions">
            <Link
              to={`/attendance?search=${encodeURIComponent(student.student_id)}`}
              className="btn btn--card"
            >
              <History size={16} strokeWidth={1.8} aria-hidden="true" />
              View attendance
            </Link>
          </div>
        ) : null}
      </header>

      {isEdit && loading ? (
        <EditorSkeleton />
      ) : (
        <form className="editor-grid" onSubmit={handleSubmit} noValidate>
          <section className="sheet editor-sheet" aria-labelledby="details-heading">
            <div className="sheet__head">
              <div>
                <h2 id="details-heading">Student details</h2>
                <p className="sheet__meta">Shown on reports and in the scanner result.</p>
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="field-student_id">
                  Student ID <span className="req" aria-hidden="true">*</span>
                </label>
                <input
                  id="field-student_id"
                  name="student_id"
                  type="text"
                  value={form.student_id}
                  onChange={(event) => setField("student_id", event.target.value)}
                  readOnly={isEdit}
                  aria-readonly={isEdit || undefined}
                  aria-required={!isEdit || undefined}
                  aria-invalid={Boolean(fieldErrors.student_id)}
                  aria-describedby={fieldErrors.student_id ? "error-student_id" : "hint-student_id"}
                  className={isEdit ? "input--readonly" : undefined}
                  placeholder="e.g. CS-2026-014"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                />
                {fieldErrors.student_id ? (
                  <p className="field-error" id="error-student_id" role="alert">
                    {fieldErrors.student_id}
                  </p>
                ) : (
                  <p className="field-hint" id="hint-student_id">
                    {isEdit
                      ? "Student IDs cannot be changed."
                      : "2 to 30 letters, numbers, dots, dashes or underscores."}
                  </p>
                )}
              </div>

              <div className="field">
                <label htmlFor="field-full_name">
                  Full name <span className="req" aria-hidden="true">*</span>
                </label>
                <input
                  id="field-full_name"
                  name="full_name"
                  type="text"
                  value={form.full_name}
                  onChange={(event) => setField("full_name", event.target.value)}
                  aria-required="true"
                  aria-invalid={Boolean(fieldErrors.full_name)}
                  aria-describedby={fieldErrors.full_name ? "error-full_name" : undefined}
                  placeholder="e.g. Ananya Sharma"
                  autoComplete="name"
                  maxLength={80}
                />
                {fieldErrors.full_name ? (
                  <p className="field-error" id="error-full_name" role="alert">
                    {fieldErrors.full_name}
                  </p>
                ) : null}
              </div>

              <div className="field field--wide">
                <label htmlFor="field-email">
                  Email <span className="label-note">optional</span>
                </label>
                <input
                  id="field-email"
                  name="email"
                  type="email"
                  value={form.email}
                  onChange={(event) => setField("email", event.target.value)}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? "error-email" : undefined}
                  placeholder="student@college.edu"
                  autoComplete="email"
                  maxLength={120}
                />
                {fieldErrors.email ? (
                  <p className="field-error" id="error-email" role="alert">
                    {fieldErrors.email}
                  </p>
                ) : null}
              </div>

              <div className="field">
                <label htmlFor="field-department">
                  Department <span className="label-note">optional</span>
                </label>
                <input
                  id="field-department"
                  name="department"
                  type="text"
                  value={form.department}
                  onChange={(event) => setField("department", event.target.value)}
                  aria-invalid={Boolean(fieldErrors.department)}
                  aria-describedby={fieldErrors.department ? "error-department" : undefined}
                  placeholder="e.g. Computer Science"
                  maxLength={80}
                />
                {fieldErrors.department ? (
                  <p className="field-error" id="error-department" role="alert">
                    {fieldErrors.department}
                  </p>
                ) : null}
              </div>

              <div className="field">
                <label htmlFor="field-year">
                  Year or class <span className="label-note">optional</span>
                </label>
                <input
                  id="field-year"
                  name="year"
                  type="text"
                  value={form.year}
                  onChange={(event) => setField("year", event.target.value)}
                  aria-invalid={Boolean(fieldErrors.year)}
                  aria-describedby={fieldErrors.year ? "error-year" : undefined}
                  placeholder="e.g. 3rd Year, Section A"
                  maxLength={40}
                />
                {fieldErrors.year ? (
                  <p className="field-error" id="error-year" role="alert">
                    {fieldErrors.year}
                  </p>
                ) : null}
              </div>

              {isEdit ? (
                <div className="field field--wide">
                  <span className="field__label" id="status-label">
                    Scanner status
                  </span>
                  <div className="status-choice">
                    <div className="segmented" role="group" aria-labelledby="status-label">
                      <button
                        type="button"
                        className={`segmented__item${status === "active" ? " is-active" : ""}`}
                        aria-pressed={status === "active"}
                        onClick={() => setStatus("active")}
                      >
                        Active
                      </button>
                      <button
                        type="button"
                        className={`segmented__item${status === "inactive" ? " is-active" : ""}`}
                        aria-pressed={status === "inactive"}
                        onClick={() => setStatus("inactive")}
                      >
                        Inactive
                      </button>
                    </div>
                    <p className="field-hint">
                      {status === "active"
                        ? "The scanner recognises this student."
                        : "The scanner skips this student. Their records stay on file."}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>

            {formError ? <InlineNote tone="error">{formError}</InlineNote> : null}

            <div className="editor-actions">
              <button type="submit" className="btn btn--ink" disabled={saving}>
                {saving ? (
                  <Loader2 className="spin" size={17} aria-hidden="true" />
                ) : isEdit ? (
                  <Save size={17} strokeWidth={1.8} aria-hidden="true" />
                ) : null}
                {saving ? (isEdit ? "Saving…" : "Registering…") : isEdit ? "Save changes" : "Register student"}
              </button>
              <Link to="/students" className="btn btn--card">
                Cancel
              </Link>
            </div>

            {isEdit && student ? (
              <div className="danger-zone">
                <div>
                  <h3>Remove this student</h3>
                  <p>Deletes their face data and full attendance history. This cannot be undone.</p>
                </div>
                <button
                  type="button"
                  className="btn btn--danger-outline"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 size={16} strokeWidth={1.8} aria-hidden="true" />
                  Remove student
                </button>
              </div>
            ) : null}
          </section>

          <section
            className="sheet face-sheet"
            id="face-photo-panel"
            tabIndex={-1}
            aria-labelledby="face-heading"
          >
            <div className="sheet__head">
              <div>
                <h2 id="face-heading">Face photo</h2>
                <p className="sheet__meta">
                  {isEdit
                    ? "Optional. Add a new photo only if you want to replace the one on file."
                    : "Required. The scanner uses this photo to recognise the student."}
                </p>
              </div>
              {isEdit && student && student.face_count > 0 ? (
                <span className="tag tag--success">Face on file</span>
              ) : null}
            </div>

            <FaceCapture
              photo={photo}
              sourceName={photoName}
              onChange={onPhotoChange}
              hint={
                isEdit
                  ? "Leave this empty to keep the current face photo."
                  : "One clear, front-facing photo in good light. Only one person in the frame."
              }
              error={fieldErrors.photo}
            />

            <ul className="photo-tips">
              <li>Face the camera straight on with your eyes open.</li>
              <li>Keep hats, masks and sunglasses off.</li>
              <li>Avoid strong backlight or a heavy shadow across the face.</li>
            </ul>
          </section>
        </form>
      )}

      <ConfirmDialog
        open={deleteOpen}
        title={student ? `Remove ${student.full_name}?` : "Remove student?"}
        confirmLabel="Remove student"
        busyLabel="Removing…"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setDeleteOpen(false)}
      >
        <p>
          This deletes their face data and every attendance record, including past sessions. This cannot be
          undone.
        </p>
        <p>If you only want to pause scanning, set their status to Inactive instead.</p>
      </ConfirmDialog>
    </div>
  );
}
