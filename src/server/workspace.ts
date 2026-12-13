import type {
  Actor,
  Company,
  DocumentMeta,
  InrEntry,
  Project,
  PurchaseOrder,
  Resource,
  ResourceProject,
  Workspace,
} from "./types";
import { transaction } from "./db";
import { retryFileRemovals } from "./doc-storage";

export async function getWorkspace(actor: Actor): Promise<Workspace> {
  await retryFileRemovals();
  return transaction(async (client) => {
    await client.query(
      "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
    );
    const companies = await client.query<Company>(`
      SELECT c.id,c.name,c.location,c.inr_cost_per_day::float8 AS "costPerDay",c.tax_rate::float8 AS "taxRate",
        COALESCE((SELECT json_agg(json_build_object('id',s.id,'name',s.name,'percentage',s.percentage)
          ORDER BY s.position,s.id) FROM company_profit_shares s WHERE s.company_id=c.id),'[]'::json) AS shares
      FROM companies c ORDER BY c.name`);
    const resources = await client.query<Resource>(`
      SELECT id,name,company_id AS "companyId",inr_cost_override::float8 AS "costOverride",
        to_char(archived_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "archivedAt"
      FROM resources ORDER BY name,id`);
    const projects = await client.query<Project>(`
      SELECT id,company_id AS "companyId",name FROM projects ORDER BY name,id`);
    const resourceProjects = await client.query<ResourceProject>(`
      SELECT resource_id AS "resourceId",project_id AS "projectId",daily_cost::float8 AS "dailyCost"
      FROM resource_projects ORDER BY project_id,resource_id`);
    const orders = await client.query<PurchaseOrder & { workflow: string }>(`
      SELECT o.id,o.number,o.company_id AS "companyId",o.workflow,o.location,
        to_char(o.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        o.project_id AS "projectId",to_char(o.po_start_date,'YYYY-MM-DD') AS "poStartDate",
        to_char(o.po_end_date,'YYYY-MM-DD') AS "poEndDate",
        COALESCE(array_agg(a.resource_id ORDER BY a.resource_id) FILTER (WHERE a.resource_id IS NOT NULL),'{}') AS "resourceIds",
        COALESCE(json_object_agg(a.resource_id,a.authorised_days)
          FILTER (WHERE a.authorised_days IS NOT NULL),'{}') AS "authorisedDaysByResource",
        COALESCE(json_agg(json_build_object('assignmentId',a.assignment_id,'resourceId',a.resource_id,'billingRate',a.billing_rate,'dailyCost',a.daily_cost)
          ORDER BY a.resource_id) FILTER (WHERE a.billing_rate IS NOT NULL),'[]') AS "resourceTerms"
      FROM orders o LEFT JOIN assignments a ON a.order_id=o.id GROUP BY o.id ORDER BY o.number`);
    const entries = await client.query<InrEntry & { workflow: string }>(`
      SELECT e.id,o.company_id AS "companyId",o.workflow,e.order_id AS "orderId",e.resource_id AS "resourceId",
        to_char(e.po_start_date,'YYYY-MM-DD') AS "poStartDate",to_char(e.po_end_date,'YYYY-MM-DD') AS "poEndDate",
        to_char(e.month,'YYYY-MM') AS month,e.billing_coverage AS "billingCoverage",
        e.rate::float8,e.worked_days::float8 AS "workedDays",e.billed_days::float8 AS "billedDays",
        coalesce(e.unbilled_days,greatest(0,e.worked_days-e.billed_days))::float8 AS "unbilledDays",
        e.expenses::float8,e.bonus::float8,e.bgv::float8,e.remark,e.cost_per_day::float8 AS "costPerDay",e.tax_rate::float8 AS "taxRate"
      FROM entries e JOIN orders o ON o.id=e.order_id
      ORDER BY coalesce(e.po_start_date,e.month) DESC,o.number,e.resource_id`);
    const documents = await client.query<DocumentMeta & { workflow: string }>(`
      SELECT d.id,d.order_id AS "orderId",p.workflow,d.name,d.mime_type AS type,d.size,d.version,d.note,
        to_char(d.uploaded_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "uploadedAt",o.name AS "uploadedBy"
      FROM documents d JOIN operators o ON o.id=d.uploaded_by JOIN orders p ON p.id=d.order_id
      ORDER BY d.uploaded_at DESC`);
    return {
      actor,
      companies: companies.rows,
      resources: resources.rows,
      projects: projects.rows,
      resourceProjects: resourceProjects.rows,
      orders: orders.rows.filter((o) => o.workflow === "monthly"),
      entries: entries.rows.filter((e) => e.workflow === "monthly"),
      documents: documents.rows.filter((d) => d.workflow === "monthly"),
      inrOrders: orders.rows.filter((o) => o.workflow === "date-range"),
      inrEntries: entries.rows.filter((e) => e.workflow === "date-range"),
      inrDocuments: documents.rows.filter((d) => d.workflow === "date-range"),
    };
  });
}
