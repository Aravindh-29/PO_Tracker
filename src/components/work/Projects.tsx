"use client";

import { useState } from "react";
import { FolderKanban, Plus } from "lucide-react";
import type { Company } from "@/server/types";
import { Dialog, Empty, ErrorBox, Field, FormActions, Panel, useSave, values, type PageProps } from "./shared";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";

export default function Projects({ company, data, navigate, refresh }: Pick<PageProps, "data" | "refresh" | "navigate"> & {
  company: Company;
}) {
  const [adding, setAdding] = useState(false);
  const save = useSave(refresh);
  const projects = data.projects.filter((project) => project.companyId === company.id);
  const page = usePagedRows(projects.length, company.id);
  const activePeople = new Set(data.resources.filter((person) => !person.archivedAt).map((person) => person.id));
  const assignedCounts = new Map<string, number>();
  const orderCounts = new Map<string, number>();
  for (const membership of data.resourceProjects) if (activePeople.has(membership.resourceId))
    assignedCounts.set(membership.projectId, (assignedCounts.get(membership.projectId) ?? 0) + 1);
  for (const order of [...data.orders, ...data.inrOrders]) if (order.projectId)
    orderCounts.set(order.projectId, (orderCounts.get(order.projectId) ?? 0) + 1);
  return (
    <Panel title="Projects" aside={
      <button className="wp-btn primary" onClick={() => setAdding(true)}>
        <Plus size={16} /> Add project
      </button>
    }>
      {projects.length ? (
        <ScrollRegion className="wp-table-scroll" key={page.index} ref={page.scrollRef} label={company.name + " projects"}>
          <table className="wp-table" aria-label={company.name + " projects"}>
            <thead><tr><th>Project</th><th>Resources</th><th>Purchase orders</th></tr></thead>
            <tbody>
              {projects.slice(page.start, page.end).map((project) => {
                const assigned = assignedCounts.get(project.id) ?? 0;
                const orders = orderCounts.get(project.id) ?? 0;
                return (
                  <tr key={project.id}>
                    <th scope="row"><span className="project-name"><FolderKanban size={16} /> {project.name}</span></th>
                    <td>{assigned}</td>
                    <td><button className="wp-textbtn" onClick={() => navigate("orders", "project:" + project.id)}>{orders} {orders === 1 ? "order" : "orders"}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollRegion>
      ) : <Empty title="No projects yet">Add a project to assign resources and record purchase orders.</Empty>}
      <TablePager page={page} label="Projects" />
      {adding && (
        <Dialog title="Add project" onClose={() => { if (!save.busy) setAdding(false); }}>
          <form className="wp-form" onSubmit={(event) => {
            const form = values(event);
            void save.save({ action: "saveProject", companyId: company.id, name: form.get("name") }, () => setAdding(false));
          }}>
            <Field label="Project name"><input name="name" required maxLength={160} autoFocus /></Field>
            <ErrorBox error={save.error} />
            <FormActions busy={save.busy} onClose={() => setAdding(false)} label="Create project" />
          </form>
        </Dialog>
      )}
    </Panel>
  );
}
