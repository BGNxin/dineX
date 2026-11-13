import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context={params:Promise<{id:string}>};
export async function POST(request:Request,{params}:Context){
  if(!sameOrigin(request))return jsonError('Invalid request origin.',403);
  const actor=await currentUser().catch(()=>null);
  if(!actor||!hasPermission(actor,'cashbook.update'))return jsonError('Expense correction permission required.',403);
  const {id}=await params;const client=await db().connect();
  try{
    const body=asRecord(await jsonBodyLimited(request));const reason=requiredText(body.reason,'Reversal reason',500,5);
    await client.query('BEGIN');
    const expense=await client.query('SELECT id FROM dinex_expenses WHERE id=$1 FOR UPDATE',[id]);
    if(!expense.rows[0]){await client.query('ROLLBACK');return jsonError('Expense not found.',404)}
    const existing=await client.query('SELECT id FROM dinex_expense_reversals WHERE expense_id=$1',[id]);
    if(existing.rows[0]){await client.query('ROLLBACK');return jsonError('Expense is already reversed.',409)}
    await client.query('INSERT INTO dinex_expense_reversals(expense_id,actor_user_id,reason) VALUES($1,$2,$3)',[id,actor.id,reason]);
    await client.query(`INSERT INTO dinex_expense_events(expense_id,actor_user_id,action,reason) VALUES($1,$2,'reversed',$3)`,[id,actor.id,reason]);
    await client.query('COMMIT');return jsonOk({reversed:true,retainedForAudit:true});
  }catch(error){
    if(error instanceof Error&&error.message==='PAYLOAD_TOO_LARGE')return jsonError('Request body exceeds the 1 MB limit.',413);
    await client.query('ROLLBACK');
    if((error as {code?:string})?.code==='23505')return jsonError('Expense is already reversed.',409);
    const message=error instanceof Error?error.message:'';
    if(/required|between|characters|JSON/i.test(message))return jsonError(message,400);
    console.error('Expense reversal failed:',error);return jsonError('Could not reverse expense.',500);
  }finally{client.release()}
}
