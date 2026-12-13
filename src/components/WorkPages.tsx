"use client";

import type { ReactNode } from "react";
import Companies from "./work/Companies";
import Resources from "./work/Resources";
import InrOrders from "./work/InrOrders";
import { Reports, Settings } from "./work/FinancePages";
import Sharing from "./work/Sharing";
import type { PageProps } from "./work/shared";
import "./work/workpages.css";
import "./work/directory-ledgers.css";

export default function WorkPages({
  page,
  inrSidebarToggle,
  ...props
}: PageProps & { page: string; inrSidebarToggle?: ReactNode }) {
  let content;
  switch (page) {
    case "companies":
      content = <Companies {...props} />;
      break;
    case "resources":
      content = <Resources {...props} />;
      break;
    case "orders":
      content = <InrOrders {...props} sidebarToggle={inrSidebarToggle} />;
      break;
    case "company-reports":
    case "po-summary":
    case "resource-profitability":
      content = <InrOrders {...props} sidebarToggle={inrSidebarToggle} report={page} />;
      break;
    case "sharing":
      content = <Sharing {...props} />;
      break;
    case "reports":
      content = <Reports {...props} />;
      break;
    case "settings":
      content = <Settings {...props} />;
      break;
    default:
      content = null;
  }
  return <div className="workpages">{content}</div>;
}
