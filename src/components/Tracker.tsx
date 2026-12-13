"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Building2,
  ChartColumn,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  FileText,
  FileSpreadsheet,
  Files,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import type { Workspace } from "@/server/types";
import { adminDisplayName } from "@/domain/admin-display-name";
import Wordmark from "./brand/InfocusWordmarkAnimation";
import Dashboard from "./Dashboard";
import WorkPages from "./WorkPages";
import { reportTitles } from "./work/CompanyReportTable";

const sections = [
  { slug: "dashboard", name: "Dashboard", icon: LayoutDashboard },
  { slug: "orders", name: "Purchase orders", icon: FileText },
  { slug: "companies", name: "Companies", icon: Building2 },
  { slug: "company-reports", name: reportTitles["company-reports"], icon: ChartColumn },
  { slug: "po-summary", name: reportTitles["po-summary"], icon: FileSpreadsheet },
  { slug: "resource-profitability", name: reportTitles["resource-profitability"], icon: TrendingUp },
  { slug: "resources", name: "Resources", icon: Users },
  { slug: "sharing", name: "Profit sharing", icon: CircleDollarSign },
  { slug: "reports", name: "Reports", icon: ChartNoAxesCombined },
  { slug: "settings", name: "Settings", icon: Settings2 },
];
type Selection = { view?: string; id?: string; q?: string };
function route(selection: Selection) {
  const page =
    sections.find((s) => s.slug === selection.view)?.slug || "dashboard";
  return { page, target: selection.id, search: selection.q || "" };
}
export default function Tracker({
  initial,
  start,
}: {
  initial: Workspace;
  start: Selection;
}) {
  const [data, setData] = useState(initial);
  const [location, setLocation] = useState(() => route(start));
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [menu, setMenu] = useState(false);
  const [failure, setFailure] = useState("");
  const menuWrap = useRef<HTMLDivElement>(null);
  const version = useRef(0);
  const { page, target, search } = location;
  // Opening a ledger entry keeps its table, filters, pagination and scroll position mounted.
  let contentTarget = page === "resources" || page === "companies"
    ? target?.replace(/\/(ledger|entries)\/entry\/[^/]+$/, "/$1").replace(/\/edit-resource$/, "")
    : target;
  if (page === "resources") contentTarget = contentTarget?.replace(/\/orders\/project\/[^/]+$/, "/orders");
  const active = sections.find((s) => s.slug === page)!;
  const inrRegisterView = Object.hasOwn(reportTitles, page) ||
    (page === "orders" && (!target || target.startsWith("project:")));
  const inrTableView = inrRegisterView ||
    (page === "orders" && (data.inrOrders.some((order) => order.id === target) ||
      data.orders.some((order) => order.id === target)));
  const sidebarAction = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const SidebarIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const sidebarToggle = (
    <button
      type="button"
      className={inrTableView ? "collapse-btn inr-sidebar-toggle" : "collapse-btn"}
      aria-label={sidebarAction}
      aria-controls="workspace-sidebar"
      aria-expanded={!collapsed}
      title={sidebarAction}
      onClick={() => setCollapsed((current) => !current)}
    >
      <SidebarIcon size={18} aria-hidden="true" />
      {!inrTableView && <span>Collapse sidebar</span>}
    </button>
  );
  const displayName = adminDisplayName(data.actor);
  const initials = displayName
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const navigate = useCallback(
    (slug: string, id?: string, options?: { replace?: boolean; dialog?: "open" | "close"; preserveScroll?: boolean }) => {
      const params = new URLSearchParams();
      if (slug !== "dashboard" || id) params.set("view", slug);
      if (id) params.set("id", id);
      const url = "/" + (params.size ? "?" + params : "");
      if (options?.dialog === "close" && window.history.state?.ledgerOrigin === url) {
        window.history.back();
        return;
      }
      if (options?.replace || options?.dialog === "close") window.history.replaceState(null, "", url);
      else window.history.pushState(options?.dialog === "open"
        ? { ledgerOrigin: window.location.pathname + window.location.search } : null, "", url);
      setLocation(route({ view: slug, id }));
      setDrawer(false);
      setMenu(false);
      if (!options?.dialog && !options?.preserveScroll) window.scrollTo({ top: 0, behavior: "instant" });
    },
    [],
  );
  function openSidebarSection(slug: string) {
    if (slug !== page) setCollapsed(false);
    navigate(slug);
  }
  useEffect(() => {
    const back = () => {
      const p = new URLSearchParams(window.location.search);
      const view = p.get("view");
      if (view === "orders-new" || view === "billing" || view === "documents") {
        window.location.reload();
        return;
      }
      setLocation(
        route({
          view: view || "",
          id: p.get("id") || undefined,
          q: p.get("q") || "",
        }),
      );
      setDrawer(false);
      setMenu(false);
    };
    const dismissOnEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(false);
        setDrawer(false);
      }
    };
    function outside(e: PointerEvent) {
      if (menuWrap.current && !menuWrap.current.contains(e.target as Node))
        setMenu(false);
    }
    window.addEventListener("popstate", back);
    window.addEventListener("keydown", dismissOnEscape);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("popstate", back);
      window.removeEventListener("keydown", dismissOnEscape);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  const refresh = useCallback(async () => {
    const ticket = ++version.current;
    const res = await fetch("/api/workspace", { cache: "no-store" });
    if (res.status === 401) {
      window.location.replace("/login");
      throw new Error("Session expired.");
    }
    if (!res.ok) throw new Error("Could not refresh the workspace.");
    const updated = (await res.json()) as Workspace;
    if (ticket === version.current) setData(updated);
  }, []);
  async function signOut() {
    try {
      const response = await fetch("/api/logout", { method: "POST" });
      if (!response.ok) throw new Error("Sign-out failed. Try again.");
      window.location.replace("/login");
    } catch {
      setFailure("Sign-out failed. Try again.");
    }
  }
  return (
    <div className={"tracker" + (collapsed ? " compact" : "")}>
      {drawer && (
        <button
          className="drawer-shade"
          aria-label="Close navigation"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside id="workspace-sidebar" className={"tracker-sidebar" + (drawer ? " mobile-open" : "")}>
        <button
          className="brand-home"
          aria-label="INFOCUS PO Tracker dashboard"
          onClick={() => openSidebarSection("dashboard")}
        >
          <Wordmark mode="idle" />
          <span>PO TRACKER</span>
        </button>
        <button
          className="mobile-close"
          aria-label="Close menu"
          onClick={() => setDrawer(false)}
        >
          <X size={20} />
        </button>
        <nav aria-label="Workspace navigation">
          {sections.map(({ slug, name, icon: Icon }) => (
            <button
              key={slug}
              title={name}
              className={page === slug ? "nav-link active" : "nav-link"}
              aria-current={page === slug ? "page" : undefined}
              onClick={() => openSidebarSection(slug)}
            >
              <Icon size={19} />
              <span>{name}</span>
            </button>
          ))}
        </nav>
        {!inrTableView && sidebarToggle}
      </aside>
      <div className="tracker-main">
        <header className={inrRegisterView ? "tracker-top tracker-top--inr-register" : "tracker-top"}>
          <button
            className="mobile-trigger"
            aria-label="Open navigation"
            onClick={() => setDrawer(true)}
          >
            <Menu size={21} />
          </button>
          <nav aria-label="Breadcrumb" className="workspace-crumb">
            <Files size={14} aria-hidden="true" /> Workspace <ChevronRight size={13} aria-hidden="true" />
            <span aria-current="page">{active.name}</span>
          </nav>
          <div className="account-wrap" ref={menuWrap}>
            <button
              className="account"
              aria-label={`Account menu for ${displayName}`}
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <b>{initials}</b>
              <span>{displayName}</span>
              <ChevronDown size={15} />
            </button>
            {menu && (
              <div className="account-menu">
                <strong>{displayName}</strong>
                <small>Admin</small>
                <button onClick={signOut}>
                  <LogOut size={16} /> Sign out
                </button>
                {failure && <p role="alert">{failure}</p>}
              </div>
            )}
          </div>
        </header>
        <main className={inrRegisterView ? "workspace-body workspace-body--inr-register" : "workspace-body"}>
          {page === "dashboard" ? (
            <Dashboard
              key={target || "all"}
              data={data}
              navigate={navigate}
              target={target}
            />
          ) : (
            <WorkPages
              key={page + "-" + (contentTarget || "")}
              data={data}
              page={page}
              target={target}
              search={search}
              navigate={navigate}
              refresh={refresh}
              inrSidebarToggle={inrTableView ? sidebarToggle : undefined}
            />
          )}
        </main>
      </div>
    </div>
  );
}
