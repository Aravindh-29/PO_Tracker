"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { MenuSurface } from "../SelectMenu";
import { TablePager, usePagedRows } from "./TablePager";

export default function OrderFilterMenu({ label, allLabel, plural, options, selected, onChange }: {
  label: string;
  allLabel: string;
  plural: string;
  options: { id: string; name: string }[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selectedIds = new Set(selected);
  const names = options.filter((option) => selectedIds.has(option.id)).map(({ name }) => name);
  const caption = names.length > 1 ? `${names.length} ${plural}` : names[0] ?? allLabel;
  const searchable = options.length > 50;
  const term = searchable ? query.trim().toLocaleLowerCase() : "";
  const choices = term ? options.filter(({ name }) => name.toLocaleLowerCase().includes(term)) : options;
  const page = usePagedRows(choices.length, term);

  function show() {
    setQuery("");
    page.goTo(0);
    setOpen(true);
  }

  useEffect(() => {
    if (open) {
      const choice = controls.current?.querySelector<HTMLElement>('input[type="search"]') ??
        controls.current?.querySelector<HTMLElement>("input:checked") ??
        controls.current?.querySelector("button");
      choice?.focus({ preventScroll: true });
    }
  }, [open]);

  return (
    <div className="select-menu">
      <button ref={trigger} type="button" className="select-trigger" aria-label={`${label}: ${caption}`}
        aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => open ? setOpen(false) : show()}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            show();
          }
        }}>
        <span className="select-caption">{caption}</span><ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && <MenuSurface anchor={trigger} id={id} label={label} role="group" minWidth={searchable ? 272 : 200} onDismiss={() => setOpen(false)}>
        <div ref={controls} onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const items = event.currentTarget.querySelectorAll("button:enabled, input:enabled");
          if (event.target === (event.shiftKey ? items[0] : items[items.length - 1])) {
            trigger.current?.focus();
            setOpen(false);
          }
        }}>
          {searchable && <input type="search" className="order-filter-search" aria-label={`Search ${plural}`}
            placeholder={`Search ${plural}`} value={query} onChange={(event) => setQuery(event.target.value)} />}
          <button type="button" className="select-option" aria-pressed={!names.length} onClick={() => onChange([])}>
            {allLabel}
          </button>
          <div ref={page.scrollRef} className={searchable ? "order-filter-choices" : undefined}>
          {choices.slice(page.start, page.end).map(({ id, name }) => (
            <label className="select-option inr-filter-option" key={id}>
              <input type="checkbox" checked={selectedIds.has(id)}
                onChange={(event) => onChange(event.target.checked ? [...selected, id] : selected.filter((value) => value !== id))} />
              <span>{name}</span>
            </label>
          ))}
          {!choices.length && term && <span className="select-empty">No matches</span>}
          </div>
          <TablePager page={page} label={label} />
        </div>
      </MenuSurface>}
    </div>
  );
}
