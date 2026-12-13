"use client";

import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  Check,
  ChevronDown,
  Globe2,
  Building2,
  UserRound,
  UsersRound,
  FolderOpen,
  CalendarDays,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import type { Workspace } from "@/server/types";
import { initialDateFilter } from "@/domain/date-filter";
import { dashboardResources, dashboardYears, type DashboardFilters as Filters, type DashboardScope as Scope } from "@/domain/dashboard";
import SelectMenu, { MenuSurface } from "./SelectMenu";
import DateFilter, { DateSortMenu } from "./work/DateFilter";
import { TablePager, usePagedRows } from "./work/TablePager";

export type { Filters, Scope };
export { dashboardResources };
const monthFormat = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const months = Array.from({ length: 12 }, (_, i) => ({
  id: String(i + 1).padStart(2, "0"), name: monthFormat.format(Date.UTC(2000, i, 1)),
}));
const scopeLabels: Record<Scope, string> = { Global: "Portfolio", Company: "Company", User: "Resource", "Selected users": "Compare resources" };
const scopeIcons = {
  Global: Globe2,
  Company: Building2,
  User: UserRound,
  "Selected users": UsersRound,
};
type Choice = { id: string; name: string };

export function initialFilters(data: Workspace, target?: string): Filters {
  const resource = data.resources.find((r) => r.id === target);
  const company = target?.startsWith("company:")
    ? data.companies.find((c) => c.id === target.slice(8))
    : undefined;
  const filters: Filters = {
    scope: resource ? "User" : company ? "Company" : "Global",
    company: company?.id ?? "",
    project: "",
    users: resource ? [resource.id] : [],
    date: { ...initialDateFilter(), mode: "year", months: [] },
    dateSort: "",
  };
  const { last } = dashboardYears(data, filters);
  if (last) filters.date.year = last;
  return filters;
}

function MultiChoice({
  label,
  choices,
  selected,
  onChange,
  placeholder,
  search,
  multiple = true,
  explicit = false,
}: {
  label: string;
  choices: Choice[];
  selected: string[];
  onChange: (ids: string[]) => void;
  placeholder: string;
  search?: boolean;
  multiple?: boolean;
  explicit?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const startAtEnd = useRef(false);
  const typed = useRef({ text: "", time: 0 });
  const listId = useId();
  const focusOnOpen = useCallback((panel: HTMLDivElement | null) => {
    if (!panel) return;
    const frame = requestAnimationFrame(() => {
      const choices = panel.querySelectorAll<HTMLButtonElement>("button:enabled");
      const first = startAtEnd.current
        ? choices[choices.length - 1]
        : (panel.querySelector<HTMLElement>(
            'input, button[aria-pressed="true"]',
          ) ?? choices[0]);
      first?.focus({ preventScroll: true });
      if (first instanceof HTMLButtonElement)
        first.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const selectedIds = new Set(selected);
  const names = choices.filter((choice) => selectedIds.has(choice.id));
  const allSelected = explicit
    ? choices.length > 0 && selected.length === choices.length
    : !selected.length;
  const matches = open ? choices.filter((choice) =>
    choice.name.toLowerCase().includes(query.trim().toLowerCase()),
  ) : [];
  const page = usePagedRows(matches.length, query);
  const caption =
    names.length === 0
      ? placeholder
      : names.length === 1
        ? names[0].name
        : `${names.length} ${label === "Months" ? "months" : "resources"}`;
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const show = (last = false) => {
    startAtEnd.current = last;
    typed.current = { text: "", time: 0 };
    setQuery("");
    setOpen(true);
  };
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const panel = event.currentTarget;
    const options = Array.from(
      panel.querySelectorAll<HTMLButtonElement>("button:enabled"),
    );
    const current = event.target as HTMLElement;
    const index = options.findIndex((option) => option === current);
    if (event.key === "Tab") {
      const fields = panel.querySelectorAll<HTMLElement>("input:enabled, button:enabled");
      if (
        current === (event.shiftKey ? fields[0] : fields[fields.length - 1])
      ) {
        // Let the browser continue tabbing from the trigger at its document position.
        close();
      }
      return;
    }
    if (!options.length || event.altKey || event.ctrlKey || event.metaKey)
      return;
    const editingSearch = current instanceof HTMLInputElement;
    let next: HTMLButtonElement | undefined;
    switch (event.key) {
      case "ArrowDown":
        next = options[(index + 1) % options.length];
        break;
      case "ArrowUp":
        next = options[index <= 0 ? options.length - 1 : index - 1];
        break;
      case "Home":
      case "End":
        if (editingSearch) return;
        next = event.key === "Home" ? options[0] : options[options.length - 1];
        break;
      default: {
        if (editingSearch || event.key.length !== 1 || !event.key.trim())
          return;
        const now = performance.now();
        const letter = event.key.toLowerCase();
        const text =
          (now - typed.current.time < 650 ? typed.current.text : "") + letter;
        typed.current = { text, time: now };
        const rotated = [
          ...options.slice(index + 1),
          ...options.slice(0, index + 1),
        ];
        const prefix = [...text].every((c) => c === letter) ? letter : text;
        next = rotated.find((option) =>
          option.textContent?.trim().toLowerCase().startsWith(prefix),
        );
      }
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  };
  const select = (id: string) => {
    const ids =
      multiple && selected.includes(id)
        ? selected.filter((s) => s !== id)
        : multiple
          ? [...selected, id]
          : [id];
    onChange(ids);
    if (!multiple) close();
  };
  return (
    <div className="select-menu select-menu--dashboard">
      <button
        ref={trigger}
        type="button"
        className="select-trigger select-dashboard-trigger"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`${label}: ${caption}`}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show(event.key === "ArrowUp");
          }
        }}
      >
        {label === "Months" ? (
          <CalendarDays size={15} />
        ) : (
          <UsersRound size={15} />
        )}
        <span className="select-copy">
          <small>{label}</small>
          <b>{caption}</b>
        </span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <MenuSurface
          anchor={trigger}
          id={listId}
          label={label}
          role="group"
          onDismiss={() => setOpen(false)}
        >
          <div ref={focusOnOpen} onKeyDown={moveFocus}>
            {search && (
              <label className="db-option-search">
                <Search size={14} />
                <input
                  aria-label="Search resources"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search resources"
                />
              </label>
            )}
            {multiple && (
              <button
                type="button"
                className="select-option"
                aria-pressed={allSelected}
                onClick={() =>
                  onChange(explicit ? choices.map((c) => c.id) : [])
                }
              >
                <span>{label === "Months" ? "All months" : "All resources"}</span>
                {allSelected && <Check size={15} />}
              </button>
            )}
            {explicit && !!selected.length && (
              <button
                type="button"
                className="select-option"
                onClick={(event) => {
                  event.currentTarget.parentElement
                    ?.querySelector<HTMLElement>("input, button")
                    ?.focus();
                  onChange([]);
                }}
              >
                Clear selection
              </button>
            )}
            {matches.slice(page.start, page.end).map((c) => (
              <button
                key={c.id}
                type="button"
                className="select-option"
                aria-pressed={selectedIds.has(c.id)}
                onClick={() => select(c.id)}
              >
                <span>{c.name}</span>
                {selectedIds.has(c.id) && <Check size={15} />}
              </button>
            ))}
            <TablePager page={page} label={label} />
            {!matches.length && (
              <p className="db-choice-empty">No matching resources.</p>
            )}
          </div>
        </MenuSurface>
      )}
    </div>
  );
}

export default function DashboardFilters({
  data,
  filters,
  billingMonths,
  change,
}: {
  data: Workspace;
  filters: Filters;
  billingMonths: string[];
  change: (f: Filters) => void;
}) {
  const { scope, company, project = "", users, date, dateSort } = filters;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const available = useMemo(() => dashboardResources(data, company, project), [data, company, project]);
  const projects = data.projects.filter((p) => !company || p.companyId === company);
  const setScope = (s: Scope) => {
    const firstCompany = company || data.companies[0]?.id || "";
    if (s === "Global")
      change({ ...filters, scope: s, company: "", project: "", users: [] });
    if (s === "Company")
      change({ ...filters, scope: s, company: firstCompany, users: [] });
    if (s === "User") {
      const firstUser = users[0] || available[0]?.id;
      change({ ...filters, scope: s, users: firstUser ? [firstUser] : [] });
    }
    if (s === "Selected users" && scope !== s) {
      const initial = users.length >= 2 ? users : [...new Set([...users, ...available.map((r) => r.id)])].slice(0, 2);
      change({ ...filters, scope: s, users: initial });
    }
  };
  const selectCompanyProject = (id: string, nextProject: string) => {
    const eligible = dashboardResources(data, id, nextProject);
    const eligibleIds = new Set(eligible.map((r) => r.id));
    const legal = users.filter((uid) => eligibleIds.has(uid));
    if (scope === "User" && !legal.length) {
      const next = eligible[0];
      if (next) legal.push(next.id);
    }
    if (scope === "Selected users" && users.length && !legal.length) {
      legal.push(...eligible.slice(0, 2).map((resource) => resource.id));
    }
    change({
      ...filters,
      company: id,
      project: nextProject,
      users: legal,
      scope:
        scope === "Selected users" || scope === "User"
          ? scope
          : id
            ? "Company"
            : "Global",
    });
  };
  const pickUsers = (ids: string[]) =>
    change({
      ...filters,
      users: ids,
      scope:
        scope === "User"
          ? "User"
          : scope === "Selected users" || ids.length
            ? "Selected users"
            : scope,
    });
  return (
    <div className="db-filter-area">
      <div className="db-scopes" aria-label="Dashboard scope">
        {(Object.keys(scopeIcons) as Scope[]).map((s) => {
          const Icon = scopeIcons[s];
          return (
            <button
              key={s}
              type="button"
              onClick={() => setScope(s)}
              aria-pressed={scope === s}
            >
              <Icon size={15} />
              {scopeLabels[s]}
            </button>
          );
        })}
      </div>
      <button type="button" className="db-mobile-filters" aria-expanded={filtersOpen} aria-controls={filtersId}
        onClick={() => setFiltersOpen((open) => !open)}>
        <SlidersHorizontal size={14} aria-hidden="true" />
        Filters
        <small>{data.projects.find((p) => p.id === project)?.name ?? data.companies.find((c) => c.id === company)?.name ?? "All companies"}</small>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div id={filtersId} className="db-all-filters" data-open={filtersOpen}>
        <SelectMenu
          variant="dashboard"
          icon={<Building2 size={15} />}
          label="Company"
          value={company}
          options={[
            { value: "", label: "All companies" },
            ...data.companies.map((c) => ({ value: c.id, label: c.name })),
          ]}
          onChange={(id) => selectCompanyProject(id, "")}
        />
        <SelectMenu
          variant="dashboard" icon={<FolderOpen size={15} />}
          label="Project" value={project}
          options={[
            { value: "", label: "All projects" },
            ...projects.map((p) => ({ value: p.id, label: company ? p.name :
              p.name + " · " + (data.companies.find((c) => c.id === p.companyId)?.name ?? "") })),
          ]}
          onChange={(id) => selectCompanyProject(projects.find((p) => p.id === id)?.companyId ?? company, id)}
        />
        <MultiChoice
          label="Resources"
          choices={available}
          selected={users}
          onChange={pickUsers}
          placeholder={
            scope === "Selected users" || scope === "User"
              ? "Choose resources"
              : "All resources"
          }
          search
          multiple={scope !== "User"}
          explicit={scope === "Selected users"}
        />
        <DateFilter value={date} dates={billingMonths}
          onChange={(date) => change({ ...filters, date })}
          monthControl={<MultiChoice
            label="Months"
            choices={months}
            selected={date.months}
            onChange={(months) => change({ ...filters, date: { ...date, months } })}
            placeholder="All months"
          />}
        />
        <DateSortMenu value={dateSort} onChange={(dateSort) => change({ ...filters, dateSort })} />
        <button
          type="button"
          className="db-reset"
          title="Reset dashboard filters"
          aria-label="Reset dashboard filters"
          onClick={() => change(initialFilters(data))}
        >
          <RotateCcw size={15} />
        </button>
      </div>
    </div>
  );
}
