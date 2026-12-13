"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { todayDate, type DateFilterValue, type DateMode, type DateRange, type DateSort } from "@/domain/date-filter";
import SelectMenu, { MenuSurface } from "../SelectMenu";
import "./date-filter.css";

const modes: { value: DateMode; label: string }[] = [
  { value: "all", label: "All dates" },
  { value: "year", label: "Year" },
  { value: "month", label: "Month" },
  { value: "custom", label: "Custom range" },
  { value: "this-year", label: "This year" },
  { value: "last-month", label: "Last month" },
];
const monthNames = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const months = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1).padStart(2, "0"), label: monthNames.format(Date.UTC(2000, i, 1)),
}));
const monthDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const compactDate = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit", timeZone: "UTC" });

function rangeCaption({ start, end }: DateRange) {
  const from = new Date(start + "T00:00:00Z");
  const to = new Date(end + "T00:00:00Z");
  if (start.slice(0, 4) !== end.slice(0, 4)) return `${compactDate.format(from)} – ${compactDate.format(to)}`;
  const period = start === end ? monthDay.format(from) : `${monthDay.format(from)} – ${monthDay.format(to)}`;
  return `${period} ${end.slice(0, 4)}`;
}

export default function DateFilter({ value, onChange, dates, monthControl }: {
  value: DateFilterValue;
  onChange: (value: DateFilterValue) => void;
  dates: readonly (string | null | undefined)[];
  monthControl?: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const fromField = useRef<HTMLInputElement>(null);
  const rangeId = useId();
  const [draft, setDraft] = useState<DateRange | null>(null);
  const editing = draft !== null;
  useEffect(() => {
    if (editing) fromField.current?.focus({ preventScroll: true });
  }, [editing]);
  const openRange = () => setDraft({ start: value.start, end: value.end });
  const closeRange = () => {
    setDraft(null);
    trigger.current?.focus({ preventScroll: true });
  };
  const currentYear = todayDate().slice(0, 4);
  let firstYear = Math.min(Number(currentYear), Number(value.year));
  let lastYear = Math.max(Number(currentYear), Number(value.year));
  for (const date of dates) {
    if (!date || !/^\d{4}-/.test(date)) continue;
    const year = Number(date.slice(0, 4));
    firstYear = Math.min(firstYear, year);
    lastYear = Math.max(lastYear, year);
  }
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => String(lastYear - index));
  const invalid = !!draft?.start && !!draft.end && draft.end < draft.start;
  return (
    <div className="wp-date-filter" role="group" aria-label="Date filters">
      <SelectMenu variant="filter" icon={<CalendarDays size={15} />} label="Date filter" value={value.mode}
        triggerRef={trigger} selectedCaption={value.mode === "custom" && value.start && value.end ? rangeCaption(value) : undefined}
        onOpen={() => setDraft(null)}
        options={modes} onChange={(mode) => {
          if (mode === "custom") openRange();
          else onChange({ ...value, mode: mode as DateMode });
        }}
        onReselect={value.mode === "custom" ? openRange : undefined} />
      {(value.mode === "year" || value.mode === "month") && <SelectMenu
        variant="filter" label="Year" value={value.year} options={years.map((year) => ({ value: year, label: year }))}
        onChange={(year) => onChange({ ...value, year })} />}
      {value.mode === "month" && (monthControl ?? <SelectMenu variant="filter" label="Month" value={value.months[0]}
        options={months} onChange={(month) => onChange({ ...value, months: [month] })} />)}
      {draft && <MenuSurface anchor={trigger} id={rangeId} label="Custom date range" role="dialog"
        minWidth={300} onDismiss={() => setDraft(null)}>
        <form className="wp-date-range-editor" onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const lastButton = event.currentTarget.querySelectorAll("button:enabled");
          if (event.target === (event.shiftKey ? fromField.current : lastButton[lastButton.length - 1])) closeRange();
        }} onSubmit={(event) => {
          event.preventDefault();
          if (!draft.start || !draft.end || invalid) return;
          onChange({ ...value, ...draft, mode: "custom" });
          closeRange();
        }}>
          <div className="wp-date-range-fields">
            <label>From<input ref={fromField} type="date" value={draft.start} required
              onChange={(e) => setDraft({ ...draft, start: e.target.value })} /></label>
            <label>To<input type="date" value={draft.end} required aria-invalid={invalid || undefined}
              aria-describedby={invalid ? rangeId + "-error" : undefined}
              onChange={(e) => setDraft({ ...draft, end: e.target.value })} /></label>
          </div>
          {invalid && <span id={rangeId + "-error"} role="status">End date must be on or after the start date.</span>}
          <div className="wp-date-range-actions">
            <button type="button" onClick={closeRange}>Cancel</button>
            <button type="submit" disabled={!draft.start || !draft.end || invalid}>Apply range</button>
          </div>
        </form>
      </MenuSurface>}
    </div>
  );
}

export function DateSortMenu({ value, onChange, defaultLabel = "Default order" }: {
  value: DateSort | "";
  onChange: (value: DateSort | "") => void;
  defaultLabel?: string | null;
}) {
  return <SelectMenu variant="filter" label="Date sort" value={value}
    options={[...(defaultLabel ? [{ value: "", label: defaultLabel }] : []), { value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }]}
    onChange={(next) => onChange(next as DateSort | "")} />;
}
