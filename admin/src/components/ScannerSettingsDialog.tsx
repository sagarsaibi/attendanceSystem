import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";

interface ScannerSettingsDialogProps {
  open: boolean;
  kioskKey: string;
  onClose: () => void;
  onSave: (kioskKey: string) => void;
}

/** The browser scanner talks to the server that served it, so only the kiosk key is configurable. */
export function ScannerSettingsDialog({ open, kioskKey, onClose, onSave }: ScannerSettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(kioskKey);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setDraft(kioskKey);
    setShowKey(false);
  }, [kioskKey, open]);

  return (
    <dialog
      ref={dialogRef}
      className="dialog"
      aria-labelledby="scanner-settings-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <form
        className="dialog__body"
        onSubmit={(event) => {
          event.preventDefault();
          onSave(draft.trim());
        }}
      >
        <h2 id="scanner-settings-title">Scanner settings</h2>
        <div className="dialog__copy">
          <p>
            This browser scanner posts to the Rollcall server that opened this page, so there is no
            server address to enter here.
          </p>
          <p>
            Only set a kiosk key if the server uses one. Every paired browser and phone must send the
            same key.
          </p>
        </div>

        <div className="field">
          <label htmlFor="scanner-kiosk-key">Kiosk key (optional)</label>
          <div className="input-affix">
            <input
              id="scanner-kiosk-key"
              type={showKey ? "text" : "password"}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Only if the server sets KIOSK_KEY"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="input-affix__btn"
              onClick={() => setShowKey((value) => !value)}
              aria-label={showKey ? "Hide kiosk key" : "Show kiosk key"}
              aria-pressed={showKey}
            >
              {showKey ? (
                <EyeOff size={18} strokeWidth={1.8} aria-hidden="true" />
              ) : (
                <Eye size={18} strokeWidth={1.8} aria-hidden="true" />
              )}
            </button>
          </div>
          <p className="field-hint">Stored in this browser only. Leave blank when KIOSK_KEY is not set on the server.</p>
        </div>

        <div className="dialog__actions">
          <button type="button" className="btn btn--card" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--ink">
            <KeyRound size={16} strokeWidth={1.8} aria-hidden="true" />
            Save settings
          </button>
        </div>
      </form>
    </dialog>
  );
}
