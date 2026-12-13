"use client";

import { useRef, useState } from "react";
import { Check, FileText, Paperclip, Upload, X } from "lucide-react";
import { formatSize } from "@/domain/document-format";
import { ErrorBox } from "./shared";
import "./attachments.css";

const allowedTypes = ["application/pdf", "image/jpeg", "image/png"];
type Selection = {
  id: string;
  file: File;
  state: "queued" | "uploading" | "uploaded" | "error";
  error?: string;
};

export function useDocumentQueue() {
  const [files, setFiles] = useState<Selection[]>([]);
  const [validation, setValidation] = useState("");
  const active = useRef(false);
  function addFiles(incoming: File[]) {
    const errors: string[] = [];
    const accepted: Selection[] = [];
    for (const file of incoming) {
      if (!file.size || file.size > 20 * 1024 * 1024)
        errors.push(file.name + " must be between 1 byte and 20 MB.");
      else if (
        !allowedTypes.includes(file.type) &&
        !(file.type === "" && /\.(pdf|png|jpe?g)$/i.test(file.name))
      )
        errors.push(file.name + " must be a PDF, PNG or JPEG.");
      else if (
        ![...files, ...accepted].some(
          (item) =>
            item.file.name === file.name &&
            item.file.size === file.size &&
            item.file.lastModified === file.lastModified,
        )
      )
        accepted.push({ id: crypto.randomUUID(), file, state: "queued" });
    }
    setValidation(errors.join(" "));
    setFiles((old) => [...old, ...accepted]);
  }
  function remove(id: string) {
    setFiles((old) => old.filter((f) => f.id !== id));
  }
  async function upload(orderId: string, note = "") {
    if (active.current) throw new Error("Files are uploading.");
    active.current = true;
    const failures: string[] = [];
    try {
      for (const item of files.filter((f) => f.state !== "uploaded")) {
        const update = (state: Selection["state"], error?: string) =>
          setFiles((old) =>
            old.map((f) => (f.id === item.id ? { ...f, state, error } : f)),
          );
        update("uploading");
        const body = new FormData();
        body.set("file", item.file);
        body.set("orderId", orderId);
        body.set("uploadId", item.id);
        body.set("note", note);
        try {
          const res = await fetch("/api/documents", { method: "POST", body });
          if (!res.ok) {
            const result = await res.json().catch(() => ({}));
            throw new Error(result.error || "Upload failed. Try again.");
          }
          update("uploaded");
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Upload failed.";
          update("error", message);
          failures.push(item.file.name);
        }
      }
    } finally {
      active.current = false;
    }
    return failures;
  }
  return {
    files,
    validation,
    addFiles,
    remove,
    upload,
    clearValidation: () => setValidation(""),
  };
}

export function DocumentPicker({
  queue,
  busy,
  caption,
}: {
  queue: ReturnType<typeof useDocumentQueue>;
  busy: boolean;
  caption?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  return (
    <div className="po-picker">
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="PO documents"
        accept=".pdf,.png,.jpg,.jpeg"
        disabled={busy}
        onChange={(e) => {
          queue.addFiles(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <button
        type="button"
        className={"wp-drop" + (drag ? " over" : "")}
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (!busy) queue.addFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <Upload size={22} />
        <strong>Upload PO documents</strong>
        <span>Choose or drop files · PDF, PNG or JPG · 20 MB each</span>
      </button>
      {caption && (
        <p className="po-picker-note">
          <Paperclip size={14} />
          {caption}
        </p>
      )}
      {queue.validation && (
        <div>
          <ErrorBox error={queue.validation} />
          <button
            type="button"
            className="wp-textbtn"
            onClick={queue.clearValidation}
          >
            Dismiss file warning
          </button>
        </div>
      )}
      {queue.files.length > 0 && (
        <ul
          className="po-staged"
          aria-label="Selected files"
          aria-live="polite"
        >
          {queue.files.map((item) => (
            <li key={item.id}>
              {item.state === "uploaded" ? (
                <Check size={16} />
              ) : (
                <FileText size={16} />
              )}
              <div>
                <strong>{item.file.name}</strong>
                <small>
                  {formatSize(item.file.size)} ·{" "}
                  {item.state === "queued"
                    ? "Ready to upload"
                    : item.state === "uploading"
                      ? "Uploading…"
                      : item.state === "uploaded"
                        ? "Uploaded"
                        : item.error}
                </small>
              </div>
              {!busy && item.state !== "uploaded" && (
                <button
                  type="button"
                  className="wp-icon"
                  aria-label={"Remove " + item.file.name}
                  onClick={() => queue.remove(item.id)}
                >
                  <X size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
