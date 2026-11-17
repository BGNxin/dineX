import { createHash } from 'node:crypto';
import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, validDate, validMoney } from '@/lib/server/operations';
import { decimalToMinor, fromMinor } from '@/lib/order-domain.ts';
import { jsonError, jsonOk } from '@/lib/server/http';

const selectInvoice = `SELECT i.id,i.invoice_number AS "invoiceNumber",i.hospital_id AS "hospitalId",h.name AS "hospitalName",i.period_start::text AS "periodStart",i.period_end::text AS "periodEnd",i.subtotal::float8 AS subtotal,i.tax_rate::float8 AS "taxRate",i.tax_amount::float8 AS "taxAmount",i.total::float8 AS total,i.status,i.created_at AS "createdAt",COALESCE((SELECT sum(a.amount) FROM dinex_hospital_payment_allocations a JOIN dinex_hospital_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND NOT EXISTS(SELECT 1 FROM dinex_hospital_payment_reversals r WHERE r.payment_id=p.id)),0)::float8 AS paid,COALESCE(json_agg(json_build_object('id',l.id,'orderId',l.hospital_order_id,'orderLineId',l.hospital_order_line_id,'serviceDate',l.service_date,'mealSlot',l.meal_slot,'description',l.description,'quantity',l.billed_quantity,'unitRate',l.unit_rate::float8,'lineTotal',l.line_total::float8) ORDER BY l.service_date,l.meal_slot,l.description) FILTER(WHERE l.id IS NOT NULL),'[]'::json) AS lines FROM dinex_hospital_invoices i JOIN dinex_hospitals h ON h.id=i.hospital_id LEFT JOIN dinex_hospital_invoice_lines l ON l.invoice_id=i.id`;
const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

export async function GET(request: Request) {
  const actor=await currentUser().catch(()=>null);
  if(!actor || !hasPermission(actor,'billing.view')) return jsonError('Billing access required.',403);
  const url=new URL(request.url); const hospital=url.searchParams.get('hospitalId');
  try { const values:unknown[]=[];let where='';if(hospital){values.push(hospital);where='WHERE i.hospital_id=$1::uuid';}const {rows}=await db().query(`${selectInvoice} ${where} GROUP BY i.id,h.name ORDER BY i.created_at DESC LIMIT 500`,values);const payments=await db().query(`SELECT p.id,p.payment_number AS "paymentNumber",h.name AS "hospitalName",p.amount::float8 AS amount,p.method,p.reference,p.created_at AS "createdAt",EXISTS(SELECT 1 FROM dinex_hospital_payment_reversals r WHERE r.payment_id=p.id) AS reversed,COALESCE(json_agg(json_build_object('invoiceId',a.invoice_id,'amount',a.amount::float8)) FILTER(WHERE a.id IS NOT NULL),'[]'::json) AS allocations FROM dinex_hospital_payments p JOIN dinex_hospitals h ON h.id=p.hospital_id LEFT JOIN dinex_hospital_payment_allocations a ON a.payment_id=p.id GROUP BY p.id,h.name ORDER BY p.created_at DESC LIMIT 500`);return jsonOk({invoices:rows.map((i)=>({...i,balance:Number((Number(i.total)-Number(i.paid)).toFixed(2))})),payments:payments.rows}); }
  catch(error){console.error('Hospital invoice list failed:',error);return jsonError('Could not load hospital invoices.',503);}
}

export async function POST(request: Request) {
  if(!sameOrigin(request)) return jsonError('Invalid request origin.',403);
  const actor=await currentUser().catch(()=>null);
  if(!actor||!hasPermission(actor,'billing.create')) return jsonError('Invoice issuance permission required.',403);
  const client=await db().connect();
  try {
    const body=asRecord(await jsonBodyLimited(request));
    if(typeof body.hospitalId!=='string'||!Array.isArray(body.lines)||body.lines.length<1||body.lines.length>500) return jsonError('Choose a hospital and add invoice lines.',400);
    const periodStart=validDate(body.periodStart,'Period start'),periodEnd=validDate(body.periodEnd,'Period end');
    if(periodEnd<periodStart) return jsonError('Period end must be on or after period start.',400);
    if(typeof body.idempotencyKey!=='string'||!/^[-A-Za-z0-9._:]{8,128}$/.test(body.idempotencyKey)) return jsonError('A valid idempotency key is required.',400);
    if(body.taxRate===undefined||body.taxRate===null||body.taxRate==='')return jsonError('Enter an explicit tax rate; use 0 if no tax applies.',400);
    const taxRate=validMoney(body.taxRate,'Tax rate',true);
    if(taxRate>100) return jsonError('Tax rate cannot exceed 100%.',400);
    const maxAmountPaise=BigInt(999999999999);
    const lines=body.lines.map((v,index)=>{if(!v||typeof v!=='object')throw new Error(`Line ${index+1} is invalid.`);const x=v as Record<string,unknown>;if(typeof x.orderLineId!=='string'||typeof x.orderId!=='string')throw new Error(`Line ${index+1} must identify its confirmed meal order line.`);const quantity=Number(x.quantity);if(!Number.isSafeInteger(quantity)||quantity<=0)throw new Error(`Line ${index+1} billed quantity must be a positive whole number.`);const unitRate=validMoney(x.unitRate,`Line ${index+1} rate`,true);const ratePaise=BigInt(decimalToMinor(unitRate,`Line ${index+1} rate`,100000000000));const linePaise=BigInt(quantity)*ratePaise;if(linePaise<=BigInt(0)||linePaise>maxAmountPaise)throw new Error(`Line ${index+1} total must be positive and within the supported invoice range.`);return{orderLineId:x.orderLineId,orderId:x.orderId,quantity,unitRate,linePaise};});
    if(new Set(lines.map(x=>x.orderLineId)).size!==lines.length) return jsonError('An order line can only appear once on an invoice.',400);
    const subtotalPaise=lines.reduce((sum,line)=>sum+line.linePaise,BigInt(0));const taxRateHundredths=BigInt(decimalToMinor(taxRate,'Tax rate',10000));const taxPaise=(subtotalPaise*taxRateHundredths+BigInt(5000))/BigInt(10000);const totalPaise=subtotalPaise+taxPaise;
    if(subtotalPaise<=BigInt(0)||totalPaise<=BigInt(0)||totalPaise>maxAmountPaise) return jsonError('Invoice total is outside the supported range.',400);
    const requestHash=hash({hospitalId:body.hospitalId,periodStart,periodEnd,taxRate,lines:lines.map(({orderLineId,quantity,unitRate})=>({orderLineId,quantity,unitRate})).sort((a,b)=>a.orderLineId.localeCompare(b.orderLineId))});
    await client.query('BEGIN');
    const existing=await client.query('SELECT id,request_hash FROM dinex_hospital_invoices WHERE idempotency_key=$1 FOR UPDATE',[body.idempotencyKey]);
    if(existing.rows[0]){if(existing.rows[0].request_hash!==requestHash)throw new Error('IDEMPOTENCY_CONFLICT');const result=await client.query(`${selectInvoice} WHERE i.id=$1 GROUP BY i.id,h.name`,[existing.rows[0].id]);await client.query('COMMIT');return jsonOk({invoice:result.rows[0],duplicate:true},200);}
    const ids=lines.map(x=>x.orderLineId).sort();const verified=await client.query(`SELECT l.id,l.order_id,o.hospital_id,o.service_date,o.meal_slot,o.status,l.description FROM dinex_hospital_service_order_lines l JOIN dinex_hospital_service_orders o ON o.id=l.order_id WHERE l.id=ANY($1::uuid[]) ORDER BY l.id FOR UPDATE OF o,l`,[ids]);
    if(verified.rowCount!==lines.length)throw new Error('One or more order lines do not exist.');
    const byId=new Map(verified.rows.map(r=>[r.id,r]));
    for(const line of lines){const row=byId.get(line.orderLineId);if(row.order_id!==line.orderId||row.hospital_id!==body.hospitalId||!['confirmed','fulfilled'].includes(row.status)||row.service_date<periodStart||row.service_date>periodEnd)throw new Error('Invoice lines must belong to confirmed or fulfilled orders for this hospital and billing period.');const dup=await client.query('SELECT 1 FROM dinex_hospital_invoice_lines WHERE hospital_order_line_id=$1',[line.orderLineId]);if(dup.rowCount)throw new Error('An order line has already been invoiced.');}
    const inserted=await client.query(`INSERT INTO dinex_hospital_invoices(hospital_id,period_start,period_end,subtotal,tax_rate,tax_amount,total,idempotency_key,request_hash,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,[body.hospitalId,periodStart,periodEnd,fromMinor(Number(subtotalPaise)),taxRate,fromMinor(Number(taxPaise)),fromMinor(Number(totalPaise)),body.idempotencyKey,requestHash,actor.id]);
    for(const line of lines){const row=byId.get(line.orderLineId);await client.query(`INSERT INTO dinex_hospital_invoice_lines(invoice_id,hospital_order_id,hospital_order_line_id,service_date,meal_slot,description,billed_quantity,unit_rate,line_total) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[inserted.rows[0].id,row.order_id,line.orderLineId,row.service_date,row.meal_slot,row.description,line.quantity,line.unitRate,fromMinor(Number(line.linePaise))]);}
    const result=await client.query(`${selectInvoice} WHERE i.id=$1 GROUP BY i.id,h.name`,[inserted.rows[0].id]);await client.query('COMMIT');return jsonOk({invoice:result.rows[0],duplicate:false},201);
  } catch(error){await client.query('ROLLBACK');const message=error instanceof Error?error.message:'';if(message==='IDEMPOTENCY_CONFLICT')return jsonError('Idempotency key was used for a different invoice.',409);if((error as {code?:string})?.code==='23505')return jsonError('The order line was invoiced concurrently; refresh and try again.',409);if(/valid|period|invoice|order line|confirmed|hospital|billed quantity|rate|total|characters|JSON|tax|Line/.test(message))return jsonError(message,409);console.error('Hospital invoice create failed:',error);return jsonError('Could not issue hospital invoice.',500);}finally{client.release();}
}
