"use client";

import { useRef, useState, type FormEvent } from "react";
import { ShieldAlert, Trash2 } from "lucide-react";
import { Dialog, ErrorBox, Field } from "./shared";
import "./record-detail.css";

const nouns = {
  deleteCompany: "company",
  deleteResource: "resource",
  deleteOrder: "purchase order",
  deleteEntry: "billing entry",
  deleteDocument: "document",
  deleteProfitShare: "profit share",
} as const;
type Props = {
  action: keyof typeof nouns;
  id: string;
  label: string;
  description: string;
  poNumber?: string;
  companyName?: string;
  companyId?: string;
  refresh: () => Promise<void>;
  onClose: () => void;
  onDeleted: () => void;
};

export default function ProtectedDelete({
  action,
  id,
  label,
  description,
  poNumber,
  companyName,
  companyId,
  refresh,
  onClose,
  onDeleted,
}: Props) {
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const inFlight = useRef(false);
  const confirmations = {
    deleteCompany: { key: "companyName", label: "Company name", expected: companyName },
    deleteResource: { key: "resourceName", label: "Resource name", expected: label },
    deleteOrder: { key: "poNumber", label: "PO number", expected: poNumber },
    deleteEntry: { key: "poNumber", label: "PO number", expected: poNumber },
    deleteDocument: null,
    deleteProfitShare: null,
  };
  const confirmation = confirmations[action];
  const correct = !confirmation || Boolean(confirmation.expected && typed === confirmation.expected);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current || (!deleted && (!correct || !password))) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    let committed = deleted;
    try {
      if (!committed) {
        const res = await fetch("/api/workspace", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            id,
            password,
            ...(action === "deleteProfitShare" ? { companyId } : {}),
            ...(confirmation ? { [confirmation.key]: typed } : {}),
          }),
        });
        setPassword("");
        if (!res.ok) {
          const result = await res.json().catch(() => ({}));
          throw new Error(result.error || "Could not delete the record.");
        }
        committed = true;
        setDeleted(true);
      }
      await refresh();
      onDeleted();
    } catch (err) {
      setPassword("");
      setError(
        committed
          ? "Deleted. Refresh the workspace to see the change."
          : err instanceof Error
            ? err.message
            : "Unable to complete the deletion.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={"Delete " + nouns[action]}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit} className="record-delete-form">
        <div className="record-delete-impact">
          <ShieldAlert size={22} />
          <div>
            <strong>{label}</strong>
            <p>{description}</p>
          </div>
        </div>
        {!deleted && (
          <>
            {confirmation && (
              <Field label={confirmation.label}>
                <small>
                  Enter <strong>{confirmation.expected}</strong> exactly to confirm.
                </small>
                <input
                  aria-label={confirmation.label}
                  value={typed}
                  required
                  disabled={busy}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setTyped(e.target.value)}
                />
              </Field>
            )}
            <Field label="Admin password">
              <input
                aria-label="Admin password"
                type="password"
                autoComplete="current-password"
                required
                disabled={busy}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          </>
        )}
        <ErrorBox error={error} />
        <footer className="wp-formactions">
          <button
            className="wp-btn"
            type="button"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            className="wp-btn record-delete-submit"
            disabled={busy || (!deleted && (!correct || !password))}
          >
            <Trash2 size={15} />
            {busy
              ? "Please wait…"
              : deleted
                ? "Refresh workspace"
                : "Delete " + nouns[action]}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
