export const cashbookEvents = `WITH events AS (
  SELECT 'opening:'||a.id AS id,a.id AS source_id,'opening'::text AS source,a.opening_direction AS direction,
    'Opening balance'::text AS category,a.opening_balance::numeric AS amount,'other'::text AS method,
    'OPEN-'||a.id::text AS reference,'Opening balance'::text AS description,a.opening_date AS occurred_on,
    a.created_at,u.display_name AS actor_name,false AS reversed,a.id AS account_id,a.name AS account_name,0::bigint AS sort_number
  FROM dinex_cashbook_accounts a LEFT JOIN dinex_users u ON u.id=a.created_by WHERE a.opening_balance>0
  UNION ALL
  SELECT 'manual:'||e.id::text,e.id,'manual',e.direction,e.category,e.amount::numeric,e.method,
    COALESCE(NULLIF(e.reference,''),'CB-'||lpad(e.entry_number::text,6,'0')),COALESCE(NULLIF(e.note,''),e.category),
    e.occurred_on,e.created_at,u.display_name,(e.status='reversed'),e.account_id,a.name,e.entry_number
  FROM dinex_cashbook_entries e LEFT JOIN dinex_users u ON u.id=e.created_by LEFT JOIN dinex_cashbook_accounts a ON a.id=e.account_id
  UNION ALL
  SELECT 'expense:'||e.id,e.id,'expense','out',e.category,e.amount::numeric,e.method,'EXP-'||lpad(e.expense_number::text,6,'0'),
    COALESCE(NULLIF(e.note,''),e.category),e.incurred_on,e.created_at,u.display_name,(r.id IS NOT NULL),e.account_id,a.name,e.expense_number
  FROM dinex_expenses e LEFT JOIN dinex_users u ON u.id=e.actor_user_id LEFT JOIN dinex_expense_reversals r ON r.expense_id=e.id LEFT JOIN dinex_cashbook_accounts a ON a.id=e.account_id
  UNION ALL
  SELECT 'supplier-payment:'||p.id,p.id,'supplier-payment','out','Supplier payment',p.amount::numeric,p.method,
    COALESCE(NULLIF(p.reference,''),'SUP-PAY-'||lpad(p.payment_number::text,6,'0')),COALESCE(NULLIF(p.note,''),'Payment to '||s.name),
    p.created_at::date,p.created_at,u.display_name,(p.status='reversed'),p.account_id,a.name,p.payment_number
  FROM dinex_supplier_payments p JOIN dinex_suppliers s ON s.id=p.supplier_id LEFT JOIN dinex_users u ON u.id=p.posted_by LEFT JOIN dinex_cashbook_accounts a ON a.id=p.account_id
  UNION ALL
  SELECT 'hospital-payment:'||p.id,p.id,'hospital-payment','in','Hospital collection',p.amount::numeric,p.method,
    COALESCE(NULLIF(p.reference,''),'HOSP-PAY-'||lpad(p.payment_number::text,6,'0')),'Payment from '||h.name,
    p.created_at::date,p.created_at,u.display_name,(r.id IS NOT NULL),p.account_id,a.name,p.payment_number
  FROM dinex_hospital_payments p JOIN dinex_hospitals h ON h.id=p.hospital_id LEFT JOIN dinex_users u ON u.id=p.posted_by LEFT JOIN dinex_hospital_payment_reversals r ON r.payment_id=p.id LEFT JOIN dinex_cashbook_accounts a ON a.id=p.account_id
  UNION ALL
  SELECT 'individual-payment:'||p.id,p.id,'individual-payment','in','Customer collection',p.amount::numeric,p.method,
    COALESCE(NULLIF(p.reference,''),'DM-PAY-'||lpad(p.payment_number::text,6,'0')),COALESCE(NULLIF(p.note,''),'Individual order collection'),
    p.created_at::date,p.created_at,u.display_name,(p.status='reversed'),p.account_id,a.name,p.payment_number
  FROM dinex_individual_payments p LEFT JOIN dinex_users u ON u.id=p.posted_by LEFT JOIN dinex_cashbook_accounts a ON a.id=p.account_id
  UNION ALL
  SELECT 'manual-reversal:'||r.id,e.id,'manual-reversal',CASE WHEN e.direction='in' THEN 'out' ELSE 'in' END,e.category,e.amount::numeric,e.method,
    'CB-'||lpad(e.entry_number::text,6,'0')||'-REV','Reversal: '||r.reason,r.created_at::date,r.created_at,u.display_name,false,e.account_id,a.name,e.entry_number
  FROM dinex_cashbook_entry_reversals r JOIN dinex_cashbook_entries e ON e.id=r.entry_id JOIN dinex_users u ON u.id=r.actor_user_id LEFT JOIN dinex_cashbook_accounts a ON a.id=e.account_id
  UNION ALL
  SELECT 'expense-reversal:'||r.id,e.id,'expense-reversal','in',e.category,e.amount::numeric,e.method,
    'EXP-'||lpad(e.expense_number::text,6,'0')||'-REV','Expense reversal: '||r.reason,r.created_at::date,r.created_at,u.display_name,false,e.account_id,a.name,e.expense_number
  FROM dinex_expense_reversals r JOIN dinex_expenses e ON e.id=r.expense_id JOIN dinex_users u ON u.id=r.actor_user_id LEFT JOIN dinex_cashbook_accounts a ON a.id=e.account_id
  UNION ALL
  SELECT 'supplier-reversal:'||r.id,p.id,'supplier-reversal','in','Supplier payment reversal',p.amount::numeric,p.method,
    'SUP-PAY-'||lpad(p.payment_number::text,6,'0')||'-REV','Supplier payment reversal: '||r.reason,r.created_at::date,r.created_at,u.display_name,false,p.account_id,a.name,p.payment_number
  FROM dinex_supplier_payment_reversals r JOIN dinex_supplier_payments p ON p.id=r.payment_id JOIN dinex_users u ON u.id=r.actor_user_id LEFT JOIN dinex_cashbook_accounts a ON a.id=p.account_id
  UNION ALL
  SELECT 'hospital-reversal:'||r.id,p.id,'hospital-reversal','out','Hospital payment reversal',p.amount::numeric,p.method,
    'HOSP-PAY-'||lpad(p.payment_number::text,6,'0')||'-REV','Hospital receipt reversal: '||r.reason,r.created_at::date,r.created_at,u.display_name,false,p.account_id,a.name,p.payment_number
  FROM dinex_hospital_payment_reversals r JOIN dinex_hospital_payments p ON p.id=r.payment_id JOIN dinex_users u ON u.id=r.actor_user_id LEFT JOIN dinex_cashbook_accounts a ON a.id=p.account_id
  UNION ALL
  SELECT 'individual-reversal:'||r.id,p.id,'individual-reversal','out','Customer collection reversal',p.amount::numeric,p.method,
    'DM-PAY-'||lpad(p.payment_number::text,6,'0')||'-REV','Collection reversal: '||r.reason,r.created_at::date,r.created_at,u.display_name,false,p.account_id,a.name,p.payment_number
  FROM dinex_individual_payment_reversals r JOIN dinex_individual_payments p ON p.id=r.payment_id JOIN dinex_users u ON u.id=r.actor_user_id LEFT JOIN dinex_cashbook_accounts a ON a.id=p.account_id
  UNION ALL
  SELECT 'catering-payment:'||p.id,p.id,'catering-payment','in','Catering collection',p.amount::numeric,p.method,
    COALESCE(NULLIF(p.reference,''),'CAT-PAY-'||lpad(p.payment_number::text,6,'0')),COALESCE(NULLIF(p.note,''),'Catering booking advance or collection'),
    p.occurred_on,p.posted_at,u.display_name,(p.status='reversed'),p.account_id,a.name,p.payment_number
  FROM dinex_catering_payments p LEFT JOIN dinex_users u ON u.id=p.posted_by LEFT JOIN dinex_cashbook_accounts a ON a.id=p.account_id
  UNION ALL
  SELECT 'catering-refund:'||r.id,p.id,'catering-refund','out','Catering refund',r.amount::numeric,r.method,
    'CAT-REF-'||lpad(r.refund_number::text,6,'0'),r.reason,r.occurred_on,r.created_at,u.display_name,false,r.account_id,a.name,r.refund_number
  FROM dinex_catering_refunds r JOIN dinex_catering_payments p ON p.id=r.payment_id LEFT JOIN dinex_users u ON u.id=r.actor_user_id LEFT JOIN dinex_cashbook_accounts a ON a.id=r.account_id
  UNION ALL
  SELECT 'catering-reversal:'||r.id,p.id,'catering-reversal','out','Catering collection reversal',p.amount::numeric,p.method,
    'CAT-PAY-'||lpad(p.payment_number::text,6,'0')||'-REV','Catering collection reversal: '||r.reason,
    r.created_at::date,r.created_at,u.display_name,false,p.account_id,a.name,p.payment_number
  FROM dinex_catering_payment_reversals r JOIN dinex_catering_payments p ON p.id=r.payment_id JOIN dinex_users u ON u.id=r.actor_user_id LEFT JOIN dinex_cashbook_accounts a ON a.id=p.account_id
  UNION ALL
  SELECT 'transfer-out:'||t.id,t.id,'transfer','out',CASE t.transfer_type WHEN 'deposit' THEN 'Cash deposit' WHEN 'withdrawal' THEN 'Cash withdrawal' ELSE 'Account transfer' END,t.amount,'bank',
    COALESCE(NULLIF(t.reference,''),'TRF-'||lpad(t.transfer_number::text,6,'0')),'To '||destination.name||': '||t.description,t.occurred_on,t.created_at,u.display_name,(t.status='reversed'),t.from_account_id,source.name,t.transfer_number
  FROM dinex_cashbook_transfers t JOIN dinex_cashbook_accounts source ON source.id=t.from_account_id JOIN dinex_cashbook_accounts destination ON destination.id=t.to_account_id LEFT JOIN dinex_users u ON u.id=t.created_by
  UNION ALL
  SELECT 'transfer-in:'||t.id,t.id,'transfer','in',CASE t.transfer_type WHEN 'deposit' THEN 'Cash deposit' WHEN 'withdrawal' THEN 'Cash withdrawal' ELSE 'Account transfer' END,t.amount,'bank',
    COALESCE(NULLIF(t.reference,''),'TRF-'||lpad(t.transfer_number::text,6,'0')),'From '||source.name||': '||t.description,t.occurred_on,t.created_at,u.display_name,(t.status='reversed'),t.to_account_id,destination.name,t.transfer_number
  FROM dinex_cashbook_transfers t JOIN dinex_cashbook_accounts source ON source.id=t.from_account_id JOIN dinex_cashbook_accounts destination ON destination.id=t.to_account_id LEFT JOIN dinex_users u ON u.id=t.created_by
  UNION ALL
  SELECT 'transfer-reversal-out:'||r.id,t.id,'transfer-reversal','out','Transfer reversal',t.amount,'bank','TRF-'||lpad(t.transfer_number::text,6,'0')||'-REV','Reversal: '||r.reason,r.created_at::date,r.created_at,u.display_name,false,t.to_account_id,destination.name,t.transfer_number
  FROM dinex_cashbook_transfer_reversals r JOIN dinex_cashbook_transfers t ON t.id=r.transfer_id JOIN dinex_users u ON u.id=r.actor_user_id JOIN dinex_cashbook_accounts destination ON destination.id=t.to_account_id
  UNION ALL
  SELECT 'transfer-reversal-in:'||r.id,t.id,'transfer-reversal','in','Transfer reversal',t.amount,'bank','TRF-'||lpad(t.transfer_number::text,6,'0')||'-REV','Reversal: '||r.reason,r.created_at::date,r.created_at,u.display_name,false,t.from_account_id,source.name,t.transfer_number
  FROM dinex_cashbook_transfer_reversals r JOIN dinex_cashbook_transfers t ON t.id=r.transfer_id JOIN dinex_users u ON u.id=r.actor_user_id JOIN dinex_cashbook_accounts source ON source.id=t.from_account_id
)`;
