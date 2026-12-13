"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import "./select-menu.css";

type Anchor = RefObject<HTMLButtonElement | null>;

export function MenuSurface({
  anchor,
  id,
  label,
  role,
  minWidth = 200,
  onScroll,
  onDismiss,
  children,
}: {
  anchor: Anchor;
  id: string;
  label: string;
  role: "listbox" | "group" | "dialog";
  minWidth?: number;
  onScroll?: (scrollTop: number) => void;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
  }, [onDismiss]);
  useLayoutEffect(() => {
    const button = anchor.current;
    const menu = panel.current;
    if (!button || !menu) return;
    const position = () => {
      const rect = button.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? document.documentElement.clientWidth;
      const height = viewport?.height ?? window.innerHeight;
      const modal = button.closest("dialog")?.getBoundingClientRect();
      if (
        rect.bottom <= Math.max(top, modal?.top ?? top) ||
        rect.top >= Math.min(top + height, modal?.bottom ?? top + height)
      ) {
        dismiss.current();
        return;
      }
      const menuWidth = Math.min(Math.max(rect.width, minWidth), width - 16);
      menu.style.width = menuWidth + "px";
      menu.style.left =
        Math.max(left + 8, Math.min(rect.left, left + width - menuWidth - 8)) +
        "px";
      const below = top + height - rect.bottom - 14;
      const above = rect.top - top - 14;
      const ideal = Math.min(320, menu.scrollHeight + 2);
      const upwards = below < ideal && above > below;
      menu.style.maxHeight =
        Math.max(0, Math.min(320, upwards ? above : below)) + "px";
      menu.style.top =
        (upwards ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(button);
    observer.observe(menu);
    // Only scrolling outside the popup can move its trigger.
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node) || !menu.contains(event.target)) position();
    };
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
    };
  }, [anchor, minWidth]);
  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !anchor.current?.contains(target) &&
        !panel.current?.contains(target)
      )
        dismiss.current();
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dismiss.current();
      anchor.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [anchor]);
  const button = anchor.current;
  if (!button) return null;
  return createPortal(
    <div
      ref={panel}
      className="select-popup"
      onScroll={onScroll ? (event) => onScroll(event.currentTarget.scrollTop) : undefined}
      role={role}
      aria-label={label}
      id={id}
    >
      {children}
    </div>,
    button.closest("dialog[open]") ?? document.body,
  );
}

type Option = { value: string | number; label: string; disabled?: boolean };
const optionHeight = 36;
const windowSize = 24;
type Props = {
  value: string | number;
  options: Option[];
  onChange: (value: string) => void;
  onOpen?: () => void;
  onReselect?: () => void;
  triggerRef?: Anchor;
  selectedCaption?: string;
  label: string;
  variant?: "field" | "filter" | "dashboard";
  id?: string;
  name?: string;
  required?: boolean;
  showValidation?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
};

export default function SelectMenu({
  value,
  options,
  onChange,
  onOpen,
  onReselect,
  triggerRef,
  selectedCaption,
  label,
  variant = "field",
  id,
  name,
  required,
  showValidation,
  disabled,
  icon,
}: Props) {
  const uid = useId();
  const listId = uid + "-options";
  const internalTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? internalTrigger;
  const prefix = useRef({ text: "", time: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [windowOffset, setWindowOffset] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const selected = options.findIndex(
    (option) => String(option.value) === String(value),
  );
  const enabled = useMemo(() => options
    .map((option, index) => (option.disabled ? -1 : index))
    .filter((i) => i >= 0), [options]);
  const virtual = options.length > 100;
  const first = virtual ? Math.max(0, Math.min(windowOffset, options.length - windowSize)) : 0;
  const last = virtual ? Math.min(options.length, first + windowSize) : options.length;
  const expanded = open && !disabled;
  const showError =
    required && (String(value) === "" || selected < 0) && (showValidation || (invalid && !disabled));
  const caption = selectedCaption ?? options[selected]?.label ?? "Choose an option";
  const optionId = (index: number) => listId + "-" + index;

  function show() {
    onOpen?.();
    setActive(enabled.includes(selected) ? selected : (enabled[0] ?? -1));
    setOpen(true);
    prefix.current.text = "";
  }
  function choose(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    if (selected !== index) onChange(String(option.value));
    else onReselect?.();
    setInvalid(false);
    setOpen(false);
  }
  useLayoutEffect(() => {
    if (!expanded || active < 0) return;
    if (virtual) {
      const panel = document.getElementById(listId);
      if (!panel) return;
      const top = active * optionHeight + 5;
      if (top < panel.scrollTop) panel.scrollTop = top - 5;
      else if (top + optionHeight > panel.scrollTop + panel.clientHeight)
        panel.scrollTop = top + optionHeight - panel.clientHeight + 5;
      setWindowOffset(Math.max(0, Math.floor(panel.scrollTop / optionHeight) - 5));
      return;
    }
    const item = document.getElementById(listId + "-" + active);
    const panel = item?.parentElement;
    if (!item || !panel) return;
    if (item.offsetTop < panel.scrollTop) panel.scrollTop = item.offsetTop - 5;
    else if (
      item.offsetTop + item.offsetHeight >
      panel.scrollTop + panel.clientHeight
    )
      panel.scrollTop =
        item.offsetTop + item.offsetHeight - panel.clientHeight + 5;
  }, [expanded, active, listId, virtual]);

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const key = event.key;
    if (key === "Tab") {
      setOpen(false);
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      if (!expanded) show();
      else choose(active);
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) {
      event.preventDefault();
      if (!expanded) show();
      if (key === "Home") setActive(enabled[0] ?? -1);
      else if (key === "End") setActive(enabled.at(-1) ?? -1);
      else if (expanded) {
        const next = enabled.indexOf(active) + (key === "ArrowDown" ? 1 : -1);
        setActive(
          enabled[Math.max(0, Math.min(next, enabled.length - 1))] ?? -1,
        );
      }
      return;
    }
    if (key.length !== 1) return;
    event.preventDefault();
    if (!expanded) show();
    const now = Date.now();
    const letter = key.toLocaleLowerCase();
    const text =
      (now - prefix.current.time < 650 ? prefix.current.text : "") + letter;
    prefix.current = { text, time: now };
    const repeated = [...text].every((c) => c === letter);
    const start = expanded ? active : selected;
    const ordered = [
      ...enabled.filter((i) => i > start),
      ...enabled.filter((i) => i <= start),
    ];
    const found = ordered.find((i) =>
      options[i].label.toLocaleLowerCase().startsWith(repeated ? letter : text),
    );
    if (found !== undefined) setActive(found);
  }

  return (
    <span className={"select-menu select-menu--" + variant}>
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        className={
          "select-trigger" +
          (variant === "dashboard" ? " select-dashboard-trigger" : "")
        }
        aria-label={label}
        title={selectedCaption}
        aria-required={required}
        aria-invalid={showError || undefined}
        aria-describedby={showError ? uid + "-error" : undefined}
        aria-haspopup="listbox"
        aria-expanded={!!expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={
          expanded && active >= first && active < last ? optionId(active) : undefined
        }
        disabled={disabled}
        onKeyDown={keyDown}
        onClick={() => (expanded ? setOpen(false) : show())}
      >
        {icon}
        {variant === "dashboard" ? (
          <span className="select-copy">
            <small>{label}</small>
            <b>{caption}</b>
          </span>
        ) : (
          <span className="select-caption">{caption}</span>
        )}
        <ChevronDown size={14} aria-hidden="true" className="select-chevron" />
      </button>
      {(name || required) && (
        <input
          className="select-form-value"
          type={required ? "text" : "hidden"}
          name={name}
          value={selected >= 0 ? String(value) : ""}
          onChange={() => {}}
          disabled={disabled}
          required={required}
          autoComplete="off"
          tabIndex={-1}
          aria-hidden="true"
          onInvalid={(event) => {
            event.preventDefault();
            setInvalid(true);
            trigger.current?.focus();
          }}
        />
      )}
      {showError && (
        <span id={uid + "-error"} className="select-error">
          Choose a {label.toLowerCase()}.
        </span>
      )}
      {expanded && (
        <MenuSurface
          anchor={trigger}
          id={listId}
          label={label}
          role="listbox"
          onScroll={virtual ? (top) => setWindowOffset(Math.max(0, Math.floor(top / optionHeight) - 5)) : undefined}
          onDismiss={() => setOpen(false)}
        >
          {virtual && first > 0 && <div aria-hidden="true" style={{ height: first * optionHeight }} />}
          {options.slice(first, last).map((option, offset) => {
            const index = first + offset;
            return (
              <button
                key={option.value}
                id={optionId(index)}
                type="button"
                tabIndex={-1}
                role="option"
                aria-selected={index === selected}
                aria-posinset={virtual ? index + 1 : undefined}
                aria-setsize={virtual ? options.length : undefined}
                title={virtual ? option.label : undefined}
                style={virtual ? { height: optionHeight } : undefined}
                disabled={option.disabled}
                className={"select-option" + (active === index ? " is-active" : "")}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  choose(index);
                  trigger.current?.focus({ preventScroll: true });
                }}
              >
                <span className={virtual ? "select-caption" : undefined}>{option.label}</span>
                {index === selected && <Check size={15} aria-hidden="true" />}
              </button>
            );
          })}
          {virtual && last < options.length && <div aria-hidden="true" style={{ height: (options.length - last) * optionHeight }} />}
          {!options.length && (
            <span className="select-empty">No options available</span>
          )}
        </MenuSurface>
      )}
    </span>
  );
}
