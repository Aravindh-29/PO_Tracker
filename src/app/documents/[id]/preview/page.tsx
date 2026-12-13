import { ArrowLeft, Download, ExternalLink, FileText } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { formatSize } from "@/domain/document-format";
import { currentActor } from "@/server/auth";
import { getDocumentPreview } from "@/server/documents";
import "./viewer.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "PO document preview · INFOCUS",
  robots: { index: false, follow: false },
};

export default async function DocumentPreview({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!(await currentActor())) redirect("/login");
  const { id } = await params;
  const doc = await getDocumentPreview(id);
  if (!doc) notFound();

  const fileUrl = `/api/documents/${encodeURIComponent(id)}`;
  const orderQuery = new URLSearchParams({
    view: "orders",
    id: doc.orderId,
  });

  return (
    <main className="document-viewer">
      <header className="document-viewer-header">
        <div className="document-viewer-summary">
          <span className="document-viewer-icon" aria-hidden="true">
            <FileText size={22} />
          </span>
          <div>
            <h1>{doc.name}</h1>
            <p>{doc.orderNumber} · Version {doc.version} · {formatSize(doc.size)}</p>
          </div>
        </div>
        <nav className="document-viewer-actions" aria-label="Document actions">
          <a href={`/?${orderQuery}`}>
            <ArrowLeft size={16} aria-hidden="true" /> Purchase order
          </a>
          <a href={fileUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={16} aria-hidden="true" /> Open file
          </a>
          <a className="document-viewer-download" href={`${fileUrl}?download=1`}>
            <Download size={16} aria-hidden="true" /> Download
          </a>
        </nav>
      </header>
      {doc.type === "application/pdf" ? (
        <iframe className="document-viewer-pdf" src={fileUrl} title={doc.name} />
      ) : (
        <div className="document-viewer-image">
          <img src={fileUrl} alt={doc.name} />
        </div>
      )}
    </main>
  );
}
