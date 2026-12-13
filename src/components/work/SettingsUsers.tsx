"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Check, KeyRound, Pencil, UserRound, UserRoundPlus } from "lucide-react";
import { adminDisplayName } from "@/domain/admin-display-name";
import { Dialog, ErrorBox, Field, FormActions, Panel, Title } from "./shared";
import "./settings-users.css";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";

type AdminUser = { id: string; name: string; username: string; email: string | null; role: "admin" };
type Editor = { type: "add" } | { type: "edit" | "reset"; user: AdminUser };
const identifier = (user: AdminUser) => user.email ?? user.username;

async function adminRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  if (response.status === 401) {
    window.location.replace("/login");
    throw new Error("Your session has expired. Sign in again.");
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(result?.error || "The request could not be completed. Please try again.");
  }
  return result as T;
}

export default function SettingsUsers({ currentUserId, refresh, onBack }: {
  currentUserId: string; refresh: () => Promise<void>; onBack: () => void;
}) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState("");
  const page = usePagedRows(users?.length ?? 0);

  useEffect(() => {
    const request = new AbortController();
    adminRequest<{ users: AdminUser[] }>("/api/admin/users", { signal: request.signal })
      .then((result) => { if (!request.signal.aborted) setUsers(result.users); })
      .catch((error) => {
        if (!request.signal.aborted) setLoadError(error instanceof Error ? error.message : "Unable to load users.");
      });
    return () => request.abort();
  }, [attempt]);

  function openEditor(next: Editor) {
    setNotice("");
    setEditor(next);
  }

  return (
    <>
      <Title title="Users" subtitle="Admins have full workspace access and can reset any admin’s password."
        actions={<button className="wp-btn" onClick={onBack}><ArrowLeft size={15} /> Settings</button>} />
      <Panel title="Workspace admins" aside={
        <button className="wp-btn primary" disabled={!users} onClick={() => openEditor({ type: "add" })}>
          <UserRoundPlus size={16} /> Add user
        </button>
      }>
        {notice && <p className="admin-users-notice" role="status"><Check size={16} />{notice}</p>}
        {loadError ? (
          <div className="admin-users-state">
            <ErrorBox error={loadError} />
            <button className="wp-btn" onClick={() => { setLoadError(""); setAttempt(attempt + 1); }}>Try again</button>
          </div>
        ) : !users ? (
          <p className="admin-users-state" role="status">Loading users…</p>
        ) : (
          <ScrollRegion label="Admin directory" key={page.index} ref={page.scrollRef}><ul className="admin-users-list" aria-label="Workspace admins">
            {users.slice(page.start, page.end).map((user) => (
              <li key={user.id}>
                <span className="wp-avatar" aria-hidden="true"><UserRound size={18} /></span>
                <div className="admin-users-identity">
                  <strong>{adminDisplayName(user)}</strong>
                  <small>{identifier(user)} · Admin{user.id === currentUserId ? " · You" : ""}</small>
                </div>
                <div className="admin-users-actions">
                  <button className="wp-btn" aria-label={`Edit user ${identifier(user)}`}
                    onClick={() => openEditor({ type: "edit", user })}>
                    <Pencil size={15} /> Edit
                  </button>
                  <button className="wp-btn" aria-label={`Reset password for ${identifier(user)}`}
                    onClick={() => openEditor({ type: "reset", user })}>
                    <KeyRound size={15} /> Reset password
                  </button>
                </div>
              </li>
            ))}
          </ul></ScrollRegion>
        )}
        <TablePager page={page} label="Workspace admins" />
      </Panel>
      {editor && <UserEditor editor={editor} currentUserId={currentUserId} onClose={() => setEditor(null)}
        onSaved={async (message, saved) => {
          if (saved) setUsers((current) => [
            ...(current ?? []).filter((user) => user.id !== saved.id), saved,
          ].sort((a, b) => identifier(a).localeCompare(identifier(b))));
          setEditor(null);
          setNotice(message);
          if (saved?.id === currentUserId) {
            try {
              await refresh();
            } catch {
              setNotice("Account details saved. Refresh the page to update the account menu.");
            }
          }
        }} />}
    </>
  );
}

function UserEditor({ editor, currentUserId, onClose, onSaved }: {
  editor: Editor;
  currentUserId: string;
  onClose: () => void;
  onSaved: (message: string, saved?: AdminUser) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const pending = useRef(false);
  const target = editor.type === "add" ? null : editor.user;
  const initialName = target ? adminDisplayName(target) : "";
  const initialEmail = target?.email ?? "";
  const ownAccount = target?.id === currentUserId;
  const title = { add: "Add user", edit: "Edit user", reset: "Reset password" }[editor.type];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const email = String(fields.get("email") ?? "").trim().toLowerCase();
    if (editor.type !== "reset" && !name) {
      setError("Enter a name.");
      event.currentTarget.querySelector<HTMLInputElement>('[name="name"]')?.focus();
      return;
    }
    const password = String(fields.get("password") ?? "");
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (editor.type === "edit") {
        const changes: { name?: string; email?: string } = {};
        if (name !== initialName) changes.name = name;
        if (email !== initialEmail) changes.email = email;
        if (!Object.keys(changes).length) {
          onClose();
          return;
        }
        const result = await adminRequest<{ user: AdminUser }>(`/api/admin/users/${encodeURIComponent(editor.user.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(changes),
        });
        await onSaved("Account details saved.", result.user);
      } else if (target) {
        const result = await adminRequest<{ signedOut: boolean }>(`/api/admin/users/${encodeURIComponent(target.id)}/password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        });
        if (result.signedOut) {
          window.location.replace("/login");
          return;
        }
        await onSaved(`Password reset for ${identifier(target)}.`);
      } else {
        const result = await adminRequest<{ user: AdminUser }>("/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, email, password }),
        });
        await onSaved(`${result.user.name} now has admin access.`, result.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save this change.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const close = () => { if (!pending.current) onClose(); };
  return (
    <Dialog title={title} onClose={close}>
      <form onSubmit={submit} aria-busy={busy}>
        <p className="admin-users-description">
          {editor.type === "add" && "This user will have full admin access."}
          {editor.type === "edit" && (editor.user.email
            ? "Use the updated email address the next time you sign in to this account."
            : <>Enter an email for future sign-ins, or leave it blank to keep using <strong>{editor.user.username}</strong>.</>)}
          {editor.type === "reset" && <>Set a new password for <strong>{identifier(editor.user)}</strong>. {ownAccount
            ? "You’ll need to sign in again on all devices."
            : "This admin will need to sign in again on all devices."}</>}
        </p>
        <div className="admin-users-fields">
          {editor.type !== "reset" && <>
            <Field label="Name"><input name="name" type="text" required maxLength={120} autoFocus defaultValue={initialName}
              autoComplete="off" autoCapitalize="words" disabled={busy} /></Field>
            <Field label="Email"><input name="email" type="email" required={!target || Boolean(target.email)} maxLength={254}
              defaultValue={initialEmail} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy} /></Field>
          </>}
          {editor.type !== "edit" && <>
            <Field label={target ? "New password" : "Password"}>
              <input name="password" type={showPassword ? "text" : "password"} required minLength={8} maxLength={200}
                autoFocus={Boolean(target)} autoComplete="new-password" aria-describedby="admin-password-hint" disabled={busy} />
            </Field>
            <div className="admin-users-password-options">
              <small id="admin-password-hint">Use at least 8 characters.</small>
              <label><input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />Show password</label>
            </div>
          </>}
        </div>
        <ErrorBox error={error} />
        <FormActions busy={busy} onClose={close} label={editor.type === "edit" ? "Save changes" : title} />
      </form>
    </Dialog>
  );
}
