export const cashbookEvents = `WITH events AS (
  SELECT 'manual:'||e.id::text AS id,e.id AS source_id,'manual'::text AS source,e.direction,e.category,e.amount::numeric AS amount,e.method,
    COALESCE(NULLIF(e.reference,''),'CB-'||lpad(e.entry_number::text,6,'0')) AS reference,COALESCE(NULLIF(e.note,''),e.category) AS description,
    e.occurred_on AS occurred_on,e.created_at,u.display_name AS actor_name,(e.status='reversed') AS reversed,e.entry_number AS sort_number
  FROM dinex_cashbook_entries e LEFT JOIN dinex_users u ON u.id=e.created_by
  UNION ALL
  SELECT 'expense:'||e.id,e.id,'expense','out',e.category,e.amount::numeric,e.method,'EXP-'||lpad(e.expense_number::text,6,'0'),COALESCE(NULLIF(e.note,''),e.category),e.incurred_on,e.created_at,u.display_name,(r.id IS NOT NULL),e.expense_number
  FROM dinex_expenses e LEFT JOIN dinex_users u ON u.id=e.actor_user_id LEFT JOIN dinex_expense_reversals r ON r.expense_id=e.id
  UNION ALL
  SELECT 'supplier-payment:'||p.id,p.id,'supplier-payment','out','Supplier payment',p.amount::numeric,p.method,COALESCE(NULLIF(p.reference,''),'SUP-PAY-'||lpad(p.payment_number::text,6,'0')),COALESCE(NULLIF(p.note,''),'Payment to '||s.name),p.created_at::date,p.created_at,u.display_name,(p.status='reversed'),p.payment_number
  FROM dinex_supplier_payments p JOIN dinex_suppliers s ON s.id=p.supplier_id LEFT JOIN dinex_users u ON u.id=p.posted_by
  UNION ALL
  SELECT 'hospital-payment:'||p.id,p.id,'hospital-payment','in','Hospital collection',p.amount::numeric,p.method,COALESCE(NULLIF(p.reference,''),'HOSP-PAY-'||lpad(p.payment_number::text,6,'0')),'Payment from '||h.name,p.created_at::date,p.created_at,u.display_name,(r.id IS NOT NULL),p.payment_number
  FROM dinex_hospital_payments p JOIN dinex_hospitals h ON h.id=p.hospital_id LEFT JOIN dinex_users u ON u.id=p.posted_by LEFT JOIN dinex_hospital_payment_reversals r ON r.payment_id=p.id
  UNION ALL
  SELECT 'individual-payment:'||p.id,p.id,'individual-payment','in','Customer collection',p.amount::numeric,p.method,COALESCE(NULLIF(p.reference,''),'DM-PAY-'||lpad(p.payment_number::text,6,'0')),COALESCE(NULLIF(p.note,''),'Individual order collection'),p.created_at::date,p.created_at,u.display_name,(p.status='reversed'),p.payment_number
  FROM dinex_individual_payments p LEFT JOIN dinex_users u ON u.id=p.posted_by
  UNION ALL
  SELECT 'manual-reversal:'||r.id,e.id,'manual-reversal',CASE WHEN e.direction='in' THEN 'out' ELSE 'in' END,e.category,e.amount::numeric,e.method,'CB-'||lpad(e.entry_number::text,6,'0')||'-REV','Reversal: '||r.reason,e.occurred_on,r.created_at,u.display_name,false,e.entry_number
  FROM dinex_cashbook_entry_reversals r JOIN dinex_cashbook_entries e ON e.id=r.entry_id JOIN dinex_users u ON u.id=r.actor_user_id
  UNION ALL
  SELECT 'expense-reversal:'||r.id,e.id,'expense-reversal','in',e.category,e.amount::numeric,e.method,'EXP-'||lpad(e.expense_number::text,6,'0')||'-REV','Expense reversal: '||r.reason,e.incurred_on,r.created_at,u.display_name,false,e.expense_number
  FROM dinex_expense_reversals r JOIN dinex_expenses e ON e.id=r.expense_id JOIN dinex_users u ON u.id=r.actor_user_id
  UNION ALL
  SELECT 'supplier-reversal:'||r.id,p.id,'supplier-reversal','in','Supplier payment reversal',p.amount::numeric,p.method,'SUP-PAY-'||lpad(p.payment_number::text,6,'0')||'-REV','Supplier payment reversal: '||r.reason,p.created_at::date,r.created_at,u.display_name,false,p.payment_number
  FROM dinex_supplier_payment_reversals r JOIN dinex_supplier_payments p ON p.id=r.payment_id JOIN dinex_users u ON u.id=r.actor_user_id
  UNION ALL
  SELECT 'hospital-reversal:'||r.id,p.id,'hospital-reversal','out','Hospital payment reversal',p.amount::numeric,p.method,'HOSP-PAY-'||lpad(p.payment_number::text,6,'0')||'-REV','Hospital receipt reversal: '||r.reason,p.created_at::date,r.created_at,u.display_name,false,p.payment_number
  FROM dinex_hospital_payment_reversals r JOIN dinex_hospital_payments p ON p.id=r.payment_id JOIN dinex_users u ON u.id=r.actor_user_id
  UNION ALL
  SELECT 'individual-reversal:'||r.id,p.id,'individual-reversal','out','Customer collection reversal',p.amount::numeric,p.method,'DM-PAY-'||lpad(p.payment_number::text,6,'0')||'-REV','Collection reversal: '||r.reason,p.created_at::date,r.created_at,u.display_name,false,p.payment_number
  FROM dinex_individual_payment_reversals r JOIN dinex_individual_payments p ON p.id=r.payment_id JOIN dinex_users u ON u.id=r.actor_user_id
)`;
