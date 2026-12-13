"use client";

import Link from "next/link";
import type { ReactNode } from "react";

export function RecordLink({ id, view, open, className = "inr-order-link", label, children }: {
  id: string;
  view: "orders" | "resources";
  open?: (id: string) => void;
  className?: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <Link
      className={className}
      aria-label={label}
      href={{ pathname: "/", query: { view, id } }}
      prefetch={false}
      onNavigate={open ? (event) => {
        event.preventDefault();
        open(id);
      } : undefined}
    >
      {children}
    </Link>
  );
}
