"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, MessageSquareText, X } from "lucide-react";
import type { PoResourceDetail } from "@/domain/po-resources";
import { MenuSurface } from "../SelectMenu";
import "./remark-disclosure.css";

export type RemarkGroup = Pick<PoResourceDetail, "id" | "name" | "remarks">;

export function RemarkDisclosure({ groups, number }: { groups: RemarkGroup[]; number: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) list.current?.focus({ preventScroll: true });
  }, [open]);

  function closeAndFocus() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function handleTab(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab" && event.target === (event.shiftKey ? closeButton.current : list.current)) {
      closeAndFocus();
    }
  }

  return <span onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <button className="po-remark-trigger" type="button" ref={trigger}
      aria-label={`Remark for ${number}`} aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? panelId : undefined} onClick={() => setOpen(value => !value)}>
      <MessageSquareText size={13} aria-hidden="true" /> Remark <ChevronDown size={12} aria-hidden="true" />
    </button>
    {open && <MenuSurface anchor={trigger} id={panelId} label={`Remarks for ${number}`} role="dialog"
      minWidth={352} onDismiss={() => setOpen(false)}>
      <div className="po-remark-panel" onKeyDown={handleTab}>
        <div className="po-remark-header">
          <h3>Remarks · {number}</h3>
          <button type="button" ref={closeButton} onClick={closeAndFocus} aria-label="Close remarks"><X size={16} aria-hidden="true" /></button>
        </div>
        <div className="po-remark-list" ref={list} tabIndex={0} role="group" aria-label="Resource remarks">
          {groups.map(group => <section className="po-remark-group" key={group.id} aria-label={group.name}>
            <h4>{group.name}</h4>
            {group.remarks.map(remark => <p key={remark}>{remark}</p>)}
          </section>)}
        </div>
      </div>
    </MenuSurface>}
  </span>;
}
