"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { allocateProfit, normalizePercentages } from "@/domain/allocation";
import type { Company, ProfitShare } from "@/server/types";
import ProtectedDelete from "./ProtectedDelete";
import { ErrorBox, Field, Profit, SearchBox, useSave } from "./shared";
import { TablePager, usePagedRows } from "./TablePager";
import "./profit-shares.css";

type DraftShare = Omit<ProfitShare, "percentage"> & { percentage: string };
const sharesPerPage = 12;

export default function ProfitShareEditor({ company, refresh, profit, onSaved }: {
  company: Company;
  refresh: () => Promise<void>;
  profit?: number;
  onSaved?: () => void;
}) {
  const [draft, setDraft] = useState<DraftShare[] | null>(null);
  const [removal, setRemoval] = useState<ProfitShare | null>(null);
  const [saved, setSaved] = useState(false);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const focusName = useRef<string | null>(null);
  const { save, busy, error } = useSave(refresh);
  const rows = useMemo(() => draft ?? company.shares.map((share) => ({
    ...share, percentage: String(share.percentage),
  })), [company.shares, draft]);
  const storedShares = useMemo(() => new Map(company.shares.map((share) => [share.id, share])), [company.shares]);
  const weights = useMemo(() => rows.map((row) => Number(row.percentage)), [rows]);
  const invalidIndex = rows.findIndex((row, index) => {
    const weight = weights[index];
    return !row.name.trim() || !row.percentage.trim() || !Number.isFinite(weight) ||
      weight < 0 || weight > 100 || Number(weight.toFixed(2)) !== weight;
  });
  const valid = invalidIndex === -1 && (!rows.length || weights.some((weight) => weight > 0));
  const amounts = useMemo(() => profit !== undefined && valid
    ? allocateProfit(profit, normalizePercentages(weights)) : undefined, [profit, weights, valid]);
  const search = query.trim().toLocaleLowerCase();
  // Retain the edited row even when its new name no longer matches the current search.
  const matches = useMemo(() => rows.flatMap((row, index) =>
    !search || row.id === renaming || row.name.toLocaleLowerCase().includes(search) ? [index] : []
  ), [rows, search, renaming]);
  const page = usePagedRows(matches.length, company.id, sharesPerPage);

  useEffect(() => {
    const id = focusName.current;
    if (!id) return;
    const input = page.scrollRef.current?.querySelector<HTMLInputElement>(`input[data-stakeholder="${CSS.escape(id)}"]`);
    if (input) {
      focusName.current = null;
      input.focus();
    }
  });

  function revealRow(index: number, id: string) {
    focusName.current = id;
    setQuery("");
    setRenaming(null);
    page.goTo(Math.floor(index / sharesPerPage));
  }

  function updateRow(index: number, change: Partial<Pick<DraftShare, "name" | "percentage">>) {
    if (search && change.name !== undefined) setRenaming(rows[index].id);
    setDraft(rows.map((row, i) => index === i ? { ...row, ...change } : row));
    setSaved(false);
  }

  return (
    <div className="profit-share-editor">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!draft || !valid) return;
        void save({
          action: "saveProfitShares",
          companyId: company.id,
          shares: rows.map((row, index) => ({ ...row, percentage: weights[index] })),
        }, () => {
          setDraft(null);
          setSaved(true);
          onSaved?.();
        });
      }}>
        <fieldset disabled={busy}>
          {(rows.length > sharesPerPage || query) && (
            <div onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}>
              <SearchBox placeholder="Find a stakeholder to edit" value={query} onChange={(text) => {
                setQuery(text);
                setRenaming(null);
                page.goTo(0);
              }} />
            </div>
          )}
          {!rows.length && <p className="wp-muted">Add a stakeholder to allocate this company’s profit or loss.</p>}
          {!!rows.length && !matches.length && <p className="wp-muted">No matching stakeholders.</p>}
          <div className="profit-share-draft-list" ref={page.scrollRef}>
            {matches.slice(page.start, page.end).map((index) => {
              const row = rows[index];
              return (
                <div className="profit-share-row" key={row.id}>
                  <Field label="Stakeholder name">
                    <input aria-label={`Stakeholder name ${index + 1}`} data-stakeholder={row.id}
                      placeholder="Enter stakeholder name" required maxLength={160} value={row.name}
                      onChange={(event) => updateRow(index, { name: event.target.value })} />
                  </Field>
                  <Field label={`Share ${index + 1} (%)`}>
                    <input required type="number" min="0" max="100" step="0.01" value={row.percentage}
                      onChange={(event) => updateRow(index, { percentage: event.target.value })} />
                  </Field>
                  {profit !== undefined && <div className="profit-share-preview">
                    <small>Allocation</small>
                    <strong>{amounts ? <Profit value={amounts[index]} /> : "—"}</strong>
                  </div>}
                  <button type="button" className="wp-icon profit-share-delete"
                    aria-label={`Remove ${row.name || `stakeholder ${index + 1}`}`}
                    onClick={() => {
                      const stored = storedShares.get(row.id);
                      if (stored) setRemoval(stored);
                      else setDraft(rows.filter((share) => share.id !== row.id));
                      setSaved(false);
                    }}>
                    <Trash2 size={16} />
                  </button>
                </div>
              );
            })}
          </div>
          <TablePager page={page} label="Stakeholder editor" />
          {draft && !valid && <p className="profit-share-validation">
            {invalidIndex === -1 ? "Enter a positive percentage for at least one stakeholder." : <>
              Enter a name and a share from 0 to 100 with up to two decimal places.
              <button type="button" className="wp-textbtn" onClick={() => revealRow(invalidIndex, rows[invalidIndex].id)}>
                Review stakeholder {invalidIndex + 1}
              </button>
            </>}
          </p>}
          {!!rows.length && <p className="wp-muted">Percentages scale proportionally to a total of 100% when saved.</p>}
          <div className="profit-share-actions">
            <button type="button" className="wp-btn" onClick={() => {
              const id = crypto.randomUUID();
              setDraft([...rows, { id, name: "", percentage: "" }]);
              revealRow(rows.length, id);
              setSaved(false);
            }}><Plus size={15} /> Add stakeholder</button>
            {saved && <span role="status">Profit shares saved</span>}
            <button className="wp-btn primary" disabled={!draft || !valid}>
              {busy ? "Saving…" : "Save shares"}
            </button>
          </div>
        </fieldset>
        <ErrorBox error={error} />
      </form>
      {removal && (
        <ProtectedDelete
          action="deleteProfitShare"
          companyId={company.id}
          id={removal.id}
          label={removal.name}
          description={`Remove this stakeholder from ${company.name}’s profit sharing. Any remaining shares will be recalculated.`}
          refresh={refresh}
          onClose={() => setRemoval(null)}
          onDeleted={() => {
            setDraft((current) => current?.filter((row) => row.id !== removal.id) ?? null);
            setRemoval(null);
          }}
        />
      )}
    </div>
  );
}
