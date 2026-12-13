"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from "lucide-react";
import "./table-pager.css";

const formatCount = new Intl.NumberFormat("en-IN").format;

export function ScrollRegion({ label, className = "", ...props }: ComponentProps<"div"> & { label: string }) {
  return <div {...props} className={`wp-scroll-region ${className}`.trimEnd()} role="region" aria-label={label} tabIndex={0} />;
}

export function usePagedRows(count: number, resetKey = "", pageSize = 50) {
  const [requested, setRequested] = useState({ index: 0, resetKey });
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const index = requested.resetKey === resetKey ? Math.min(requested.index, pages - 1) : 0;
  if (requested.resetKey !== resetKey || requested.index !== index) setRequested({ index, resetKey });
  const start = index * pageSize;
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [index, resetKey]);
  return {
    count, index, pages, start, end: Math.min(count, start + pageSize), scrollRef,
    goTo: (index: number) => setRequested({ index, resetKey }),
  };
}

export function TablePager({ page, label }: { page: ReturnType<typeof usePagedRows>; label: string }) {
  if (page.pages < 2) return null;
  return <nav className="table-pager" aria-label={label + " pages"}>
    <span aria-live="polite">{formatCount(page.start + 1)}–{formatCount(page.end)} of {formatCount(page.count)}</span>
    <div>
      <button type="button" disabled={page.index === 0} aria-label={"First page of " + label} onClick={() => page.goTo(0)}><ChevronFirst /></button>
      <button type="button" disabled={page.index === 0} aria-label={"Previous page of " + label} onClick={() => page.goTo(page.index - 1)}><ChevronLeft /></button>
      <span>{formatCount(page.index + 1)} / {formatCount(page.pages)}</span>
      <button type="button" disabled={page.index + 1 === page.pages} aria-label={"Next page of " + label} onClick={() => page.goTo(page.index + 1)}><ChevronRight /></button>
      <button type="button" disabled={page.index + 1 === page.pages} aria-label={"Last page of " + label} onClick={() => page.goTo(page.pages - 1)}><ChevronLast /></button>
    </div>
  </nav>;
}
