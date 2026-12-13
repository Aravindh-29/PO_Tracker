export interface Actor {
  id: string;
  name: string;
  username: string;
  role: "admin";
}

export interface Company {
  id: string;
  name: string;
  location: string;
  costPerDay: number;
  taxRate: number;
  shares: ProfitShare[];
}

export interface ProfitShare {
  id: string;
  name: string;
  percentage: number;
}

export interface Resource {
  id: string;
  companyId: string;
  name: string;
  costOverride: number | null;
  archivedAt: string | null;
}

export interface Project {
  id: string;
  companyId: string;
  name: string;
}

export interface ResourceProject {
  resourceId: string;
  projectId: string;
  dailyCost: number;
}

export interface OrderResource {
  assignmentId?: string;
  resourceId: string;
  billingRate: number;
  dailyCost: number;
}

export interface PurchaseOrder {
  id: string;
  companyId: string;
  number: string;
  createdAt: string | null;
  location: string | null;
  resourceIds: string[];
  authorisedDaysByResource: Partial<Record<string, number>>;
  projectId: string | null;
  poStartDate: string | null;
  poEndDate: string | null;
  resourceTerms: OrderResource[];
}

export interface Entry {
  id: string;
  companyId: string;
  orderId: string;
  resourceId: string;
  month: string;
  billingCoverage?: "month" | "po" | null;
  rate: number;
  workedDays: number;
  billedDays: number;
  unbilledDays: number;
  expenses: number;
  bonus: number;
  bgv: number;
  remark: string;
  costPerDay: number;
  taxRate: number;
}

export interface DocumentMeta {
  id: string;
  orderId: string;
  name: string;
  type: string;
  size: number;
  version: number;
  note: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface InrEntry extends Entry {
  poStartDate: string | null;
  poEndDate: string | null;
}

export interface Workspace {
  actor: Actor;
  companies: Company[];
  resources: Resource[];
  projects: Project[];
  resourceProjects: ResourceProject[];
  orders: PurchaseOrder[];
  entries: Entry[];
  documents: DocumentMeta[];
  inrOrders: PurchaseOrder[];
  inrEntries: InrEntry[];
  inrDocuments: DocumentMeta[];
}
