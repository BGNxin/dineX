import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, offsetFrom, pageResult, requiredText, stableHash, validDate, validMoney } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';
import { lockCashbookAccount } from '@/lib/server/cashbook-account';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'cashbook.view')) return jsonError('Expense ledger access required.', 403);
  const url = new URL(request.url);
  const offset = offsetFrom(url.searchParams.get('offset'));
  const values: unknown[] = [];
  const clauses: string[] = [];
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const category = url.searchParams.get('category')?.trim().slice(0,80);
  for (const [value, op, label] of [[from,'>=','Start date'],[to,'<=','End date']] as const) {
    if (value) {
      try { values.push(validDate(value,label)); } catch (error) { return jsonError(error instanceof Error ? error.message : 'Invalid date.',400); }
      clauses.push(`e.incurred_on${op}$${values.length}`);
    }
  }
  if (category) { values.push(category); clauses.push(`e.category=$${values.length}`); }
  if (url.searchParams.get('includeReversed') !== 'true') clauses.push('r.id IS NULL');
  else if (!hasPermission(actor,'cashbook.update')) return jsonError('Expense correction permission required to view reversals.',403);
  values.push(51,offset);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const { rows } = await db().query(`SELECT e.id,e.expense_number AS "expenseNumber",e.incurred_on::text AS "incurredOn",e.category,e.amount::float8 AS amount,e.method,e.note,e.created_at AS "createdAt",r.reason AS "reversalReason",r.created_at AS "reversedAt"
      FROM dinex_expenses e LEFT JOIN dinex_expense_reversals r ON r.expense_id=e.id ${where} ORDER BY e.incurred_on DESC,e.expense_number DESC LIMIT $${values.length-1} OFFSET $${values.length}`,values);
    const result=pageResult(rows,offset);
    return jsonOk({expenses:result.rows,hasMore:result.hasMore,nextOffset:result.nextOffset});
  } catch(error) {
    console.error('Expense list failed:',error);
    return jsonError('Could not load expenses.',503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.',403);
  const actor=await currentUser().catch(()=>null);
  if(!actor||!hasPermission(actor,'cashbook.create'))return jsonError('Expense creation permission required.',403);
  let key:string|null=null;let hash:string|null=null;
  try {
    const body=asRecord(await jsonBodyLimited(request));
    if(typeof body.accountId!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(body.accountId))return jsonError('Choose an active cashbook account for this expense.',400);
    const incurredOn=validDate(body.incurredOn,'Expense date');
    const category=requiredText(body.category,'Expense category',80,2);
    const amount=validMoney(body.amount,'Expense amount');
    if(typeof body.method!=='string'||!['cash','upi','bank','other'].includes(body.method))return jsonError('Choose a supported payment method.',400);
    const note=typeof body.note==='string'?body.note.trim().slice(0,500):'';
    if(body.note!==undefined&&typeof body.note!=='string')return jsonError('Expense note must be text.',400);
    key=idempotencyKey(body.idempotencyKey);
    hash=stableHash({accountId:body.accountId,incurredOn,category,amount,method:body.method,note});
    const client=await db().connect();
    try {
      await client.query('BEGIN');
      const prior=await client.query('SELECT id,request_hash FROM dinex_expenses WHERE idempotency_key=$1 FOR UPDATE',[key]);
      if(prior.rows[0]){
        if(prior.rows[0].request_hash!==hash){await client.query('ROLLBACK');return jsonError('This idempotency key was used for a different expense.',409)}
        const {rows}=await client.query(`SELECT id,expense_number AS "expenseNumber",incurred_on::text AS "incurredOn",category,amount::float8 AS amount,method,note,created_at AS "createdAt" FROM dinex_expenses WHERE id=$1`,[prior.rows[0].id]);
        await client.query('COMMIT');return jsonOk({expense:rows[0],duplicate:true});
      }
      await lockCashbookAccount(client,body.accountId,body.method);
      const {rows}=await client.query(`INSERT INTO dinex_expenses(incurred_on,category,amount,method,account_id,note,idempotency_key,request_hash,actor_user_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
        RETURNING id,expense_number AS "expenseNumber",incurred_on::text AS "incurredOn",category,amount::float8 AS amount,method,note,created_at AS "createdAt"`,[incurredOn,category,amount,body.method,body.accountId,note,key,hash,actor.id]);
      await client.query(`INSERT INTO dinex_expense_events(expense_id,actor_user_id,action,reason) VALUES($1,$2,'posted','Expense recorded.')`,[rows[0].id,actor.id]);
      await client.query('COMMIT');return jsonOk({expense:rows[0],duplicate:false},201);
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
  }catch(error){
    if(error instanceof Error&&error.message==='PAYLOAD_TOO_LARGE')return jsonError('Request body exceeds the 1 MB limit.',413);
    if((error as {code?:string})?.code==='23505'&&key&&hash){const prior=await db().query('SELECT id,request_hash FROM dinex_expenses WHERE idempotency_key=$1',[key]);if(prior.rows[0]){if(prior.rows[0].request_hash!==hash)return jsonError('This idempotency key was used for a different expense.',409);const saved=await db().query(`SELECT id,expense_number AS "expenseNumber",incurred_on::text AS "incurredOn",category,amount::float8 AS amount,method,note,created_at AS "createdAt" FROM dinex_expenses WHERE id=$1`,[prior.rows[0].id]);return jsonOk({expense:saved.rows[0],duplicate:true})}}
    const message=error instanceof Error?error.message:'';if(/required|between|characters|valid|account|YYYY|calendar|greater than|idempotency|JSON/i.test(message))return jsonError(message,400);
    console.error('Expense create failed:',error);return jsonError('Could not record expense.',500);
  }
}
