WITH seeded AS (
  INSERT INTO companies(name,inr_cost_per_day) VALUES ('Oracle',50),('Everpuredata',50) RETURNING id
)
INSERT INTO company_profit_shares(company_id,name,percentage,position)
SELECT seeded.id, s.name, s.percentage, s.position
FROM seeded CROSS JOIN (VALUES ('Share 1',30,1),('Share 2',40,2),('Share 3',30,3)) s(name,percentage,position);
CREATE TEMPORARY TABLE seed_rows (
  resource text, po text, company text, month date, worked numeric, billed numeric,
  expenses numeric, bonus numeric, bgv numeric, remark text
) ON COMMIT DROP;
INSERT INTO seed_rows VALUES
 ('Ramesh Kumar','PO-2024-0001','Oracle','2024-06-01',22,22,0,0,0,''),
 ('Priya Sharma','PO-2024-0002','Everpuredata','2024-06-01',20,10,350,500,200,'PO issue - partial billing'),
 ('Ahmed Bin Salim','PO-2024-0003','Oracle','2024-06-01',22,22,0,0,0,''),
 ('Wei Ling Tan','PO-2024-0004','Everpuredata','2024-07-01',21,21,280,0,150,''),
 ('Ramesh Kumar','PO-2024-0001','Oracle','2024-07-01',23,23,0,0,0,''),
 ('Priya Sharma','PO-2024-0002','Everpuredata','2024-07-01',20,20,0,0,0,''),
 ('David Ng','PO-2024-0005','Oracle','2024-07-01',20,10,0,0,0,'PO issue - partial billing'),
 ('Ahmed Bin Salim','PO-2024-0003','Oracle','2024-08-01',20,10,0,0,0,'PO expired mid-month'),
 ('Wei Ling Tan','PO-2024-0004','Everpuredata','2024-08-01',19,19,310,0,0,''),
 ('David Ng','PO-2024-0005','Oracle','2024-08-01',22,22,0,0,0,''),
 ('Siti Nurhaliza','PO-2024-0006','Everpuredata','2024-08-01',20,10,420,800,250,'PO not raised in time');
INSERT INTO resources(company_id,name) SELECT DISTINCT c.id,s.resource FROM seed_rows s JOIN companies c ON c.name=s.company;
INSERT INTO orders(company_id,number) SELECT DISTINCT c.id,s.po FROM seed_rows s JOIN companies c ON c.name=s.company;
INSERT INTO assignments(order_id,resource_id,company_id)
 SELECT DISTINCT o.id,r.id,c.id FROM seed_rows s JOIN companies c ON c.name=s.company
 JOIN orders o ON o.number=s.po AND o.company_id=c.id JOIN resources r ON r.name=s.resource AND r.company_id=c.id;
INSERT INTO entries(order_id,resource_id,month,rate,worked_days,billed_days,cost_per_day,tax_rate,expenses,bonus,bgv,remark)
 SELECT o.id,r.id,s.month,100,s.worked,s.billed,c.cost_per_day,c.tax_rate,s.expenses,s.bonus,s.bgv,s.remark
 FROM seed_rows s JOIN companies c ON c.name=s.company JOIN orders o ON o.number=s.po AND o.company_id=c.id
 JOIN resources r ON r.name=s.resource AND r.company_id=c.id;
