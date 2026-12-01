import assert from 'node:assert/strict';
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { Pool } from 'pg';

const baseUrl=process.env.DINEX_TEST_BASE_URL||'http://127.0.0.1:3000';
const username=process.env.DINEX_TEST_USERNAME;
const password=process.env.DINEX_TEST_PASSWORD;
const providerName=process.env.ORDER_PROVIDER_NAME;
const providerToken=process.env.ORDER_PROVIDER_TOKEN;
const cashAccountId=process.env.DINEX_TEST_CASH_ACCOUNT_ID;
const bankAccountId=process.env.DINEX_TEST_BANK_ACCOUNT_ID;
if(!username||!password)throw new Error('Set DINEX_TEST_USERNAME and DINEX_TEST_PASSWORD for the local API integration test.');
if(!providerName||!providerToken)throw new Error('Set ORDER_PROVIDER_NAME and ORDER_PROVIDER_TOKEN for provider API integration checks.');
if(!cashAccountId||!bankAccountId)throw new Error('Set isolated cash and bank account IDs for the API test.');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
const ids={orders:[],customers:[],invoices:[],payments:[],creditNotes:[],users:[]};
const check=(path,options={})=>fetch(`${baseUrl}${path}`,options);
const read=async(response)=>response.json().catch(()=>({}));
const staffHeaders=(cookie)=>({Cookie:cookie,'Content-Type':'application/json'});
const post=(cookie,path,body)=>check(path,{method:'POST',headers:staffHeaders(cookie),body:JSON.stringify(body)});
const randomPhone=()=>`+9198765${String(Math.floor(Math.random()*100000)).padStart(5,'0')}`;

async function login(user,pass){
  const response=await check('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:user,password:pass})});
  assert.equal(response.status,200,`login should succeed for ${user}`);
  const raw=response.headers.getSetCookie?.()[0]||response.headers.get('set-cookie');assert.ok(raw,'login should set an HTTP-only session cookie');return raw.split(';',1)[0];
}

async function makeUser(role,permissions){
  const id=randomUUID();const loginName=`itest-${id.slice(0,10)}`;const userPassword=`T-${randomUUID()}-aA9!`;
  const salt=randomBytes(16);const hash=`scrypt$${salt.toString('hex')}$${scryptSync(userPassword,salt,64).toString('hex')}`;
  const {rows}=await pool.query(`INSERT INTO dinex_users(username,display_name,role,password_hash,permissions)
    VALUES($1,$2,$3,$4,$5) RETURNING id`,[loginName,'Integration Test User',role,hash,permissions]);
  ids.users.push(rows[0].id);return {cookie:await login(loginName,userPassword),username:loginName};
}

async function createOrder(cookie,customerId,description,rate=100){
  const response=await post(cookie,'/api/orders',{customerId,serviceDate:'2026-11-12',mealSlot:'lunch',lines:[{description,quantity:1,unitRate:rate}]});
  const body=await read(response);assert.equal(response.status,201,body.error||'staff order should be created');ids.orders.push(body.order.id);return body.order;
}

try{
  const ownerCookie=await login(username,password);
  const owner=await check('/api/auth/me',{headers:{Cookie:ownerCookie}}).then(read);
  const ownerId=owner.user.id;
  assert.equal(owner.user.role,'superadmin');assert.ok(owner.user.businessName,'session profile includes configured business name');
  const newOwnerName=`itest-owner-${randomUUID().slice(0,10)}`;
  const newOwnerResponse=await post(ownerCookie,'/api/users',{username:newOwnerName,name:'Integration Super Admin',role:'superadmin',permissions:[]});
  assert.equal(newOwnerResponse.status,201,'Super Admin can create another Super Admin');
  const newOwnerBody=await read(newOwnerResponse);ids.users.push(newOwnerBody.user.id);assert.deepEqual(newOwnerBody.user.permissions,[]);
  const newOwnerCookie=await login(newOwnerName,newOwnerBody.initialPassword);
  const newOwnerSession=await check('/api/auth/me',{headers:{Cookie:newOwnerCookie}}).then(read);
  assert.equal(newOwnerSession.user.role,'superadmin');assert.equal(newOwnerSession.user.businessName,owner.user.businessName);
  const signout=await check('/api/auth/logout',{method:'POST',headers:{Cookie:newOwnerCookie,'Content-Type':'application/json'}});assert.equal(signout.status,200);
  assert.equal((await check('/api/auth/me',{headers:{Cookie:newOwnerCookie}})).status,401,'sign-out revokes the authenticated session');
  const removedOwner=await check(`/api/users/${newOwnerBody.user.id}`,{method:'DELETE',headers:staffHeaders(ownerCookie)});assert.equal(removedOwner.status,200,'account removal is a retained soft delete');
  const retained=await pool.query('SELECT active,deleted_at FROM dinex_users WHERE id=$1',[newOwnerBody.user.id]);assert.equal(retained.rows[0].active,false);assert.ok(retained.rows[0].deleted_at);
  const number=randomPhone();

  const firstCustomerName=`Integration ${randomUUID().slice(0,8)}`;
  const firstCustomer=await post(ownerCookie,'/api/customers',{name:firstCustomerName,phone:number});
  assert.equal(firstCustomer.status,201);const customer=(await read(firstCustomer)).customer;ids.customers.push(customer.id);
  const tooShortPhoneSearch=await check(`/api/customers?q=${encodeURIComponent(number.slice(3,7))}`,{headers:staffHeaders(ownerCookie)});assert.equal(tooShortPhoneSearch.status,200);assert.equal((await read(tooShortPhoneSearch)).customers.length,0,'phone suggestions start after five entered phone digits');
  const phoneSuggestions=await read(await check(`/api/customers?q=${encodeURIComponent(number.slice(3,8))}`,{headers:staffHeaders(ownerCookie)}));assert.ok(phoneSuggestions.customers.some((match)=>match.id===customer.id),'five digit phone prefix finds the persisted customer');
  const nameSuggestions=await read(await check(`/api/customers?q=${encodeURIComponent(firstCustomerName.slice(0,3))}`,{headers:staffHeaders(ownerCookie)}));assert.ok(nameSuggestions.customers.some((match)=>match.id===customer.id),'name prefix finds the persisted customer');
  const possibleNameDuplicate=await post(ownerCookie,'/api/customers',{name:`  ${firstCustomerName.toLowerCase()}  `,phone:''});
  assert.equal(possibleNameDuplicate.status,409,'normalized name matches without phone require confirmation');
  const nameDuplicateBody=await read(possibleNameDuplicate);assert.equal(nameDuplicateBody.possibleMatches[0].id,customer.id);
  const separateByName=await post(ownerCookie,'/api/customers',{name:firstCustomerName.toLowerCase(),phone:'',confirmSeparateRecord:true,duplicateOfId:customer.id});
  assert.equal(separateByName.status,201);const nameDuplicateCustomer=(await read(separateByName)).customer;ids.customers.push(nameDuplicateCustomer.id);
  const possibleDuplicate=await post(ownerCookie,'/api/customers',{name:'Household member',phone:number});
  assert.equal(possibleDuplicate.status,409,'same phone should prompt before creating a second record');
  const duplicateBody=await read(possibleDuplicate);assert.equal(duplicateBody.possibleMatches[0].id,customer.id);
  const formattedDuplicate=await post(ownerCookie,'/api/customers',{name:'Different person',phone:`+91 ${number.slice(3,8)} ${number.slice(8)}`,confirmSeparateRecord:true,duplicateOfId:customer.id});
  assert.equal(formattedDuplicate.status,409,'phone uniqueness cannot be overridden by a separate-record confirmation');
  const phoneCount=await pool.query('SELECT count(*)::int AS count FROM dinex_mess_customers WHERE phone_normalized=$1',[number]);assert.equal(phoneCount.rows[0].count,1,'the database unique index retains one customer for the phone number');

  const restricted=await makeUser('manager',[]);
  assert.equal((await check('/api/orders',{headers:{Cookie:restricted.cookie}})).status,403,'manager role must not bypass missing order grants');
  assert.equal((await post(restricted.cookie,'/api/customers',{name:'Denied',phone:''})).status,403);
  const billingManager=await makeUser('manager',['billing.create','orders.view']);
  assert.equal((await post(billingManager.cookie,'/api/orders',{customerId:customer.id,serviceDate:'2026-11-12',mealSlot:'lunch',lines:[{description:'Denied',quantity:1,unitRate:10}]})).status,403,'billing-only manager must not create orders');
  const operations=await makeUser('manager',['orders.view','orders.create','orders.update','orders.cancel','kitchen.view','kitchen.update','billing.create','billing.credit_note','payments.view','payments.record','payments.reverse','reports.view']);

  const orderOne=await createOrder(operations.cookie,customer.id,'Meal one',200);
  assert.equal(orderOne.source,'staff');assert.equal(orderOne.status,'Accepted');assert.equal(orderOne.invoice,null,'order creation must not create an invoice');
  const corrected=await check(`/api/orders/${orderOne.id}`,{method:'PATCH',headers:staffHeaders(operations.cookie),body:JSON.stringify({customerId:customer.id,serviceDate:'2026-11-13',mealSlot:'dinner',lines:[{description:'Corrected meal',quantity:2,unitRate:100}],reason:'Wrong meal and date entered'})});
  assert.equal(corrected.status,200);const correctedOrder=(await read(corrected)).order;assert.equal(correctedOrder.subtotal,200);assert.equal(correctedOrder.service_date,'2026-11-13');
  const correctionAudit=await pool.query(`SELECT event_type,reason,changes->'before' AS before_data,changes->'after' AS after_data FROM dinex_individual_order_status_history WHERE order_id=$1 AND event_type='corrected'`,[orderOne.id]);
  assert.equal(correctionAudit.rows.length,1);assert.equal(correctionAudit.rows[0].reason,'Wrong meal and date entered');assert.ok(correctionAudit.rows[0].before_data&&correctionAudit.rows[0].after_data);

  const orderTwo=await createOrder(operations.cookie,nameDuplicateCustomer.id,'Meal two',150);
  const noPermissionInvoice=await post(restricted.cookie,`/api/orders/${orderTwo.id}/invoice`,{taxRate:0});assert.equal(noPermissionInvoice.status,403);
  const newProviderPayload={provider:'forged-provider',providerOrderId:randomUUID(),providerCustomerRef:randomUUID(),customerName:'Provider test',phone:'9876543210',serviceDate:'2026-11-12',mealSlot:'dinner',lines:[{description:'External meal',quantity:1,unitRate:30}]};
  const providerHeaders={Authorization:`Bearer ${providerToken}`,'Content-Type':'application/json'};
  assert.equal((await check('/api/integrations/orders',{method:'POST',headers:{...providerHeaders,Authorization:'Bearer wrong'},body:JSON.stringify(newProviderPayload)})).status,401);
  const deliveries=await Promise.all(Array.from({length:4},()=>check('/api/integrations/orders',{method:'POST',headers:providerHeaders,body:JSON.stringify(newProviderPayload)})));
  const deliveryBodies=await Promise.all(deliveries.map(read));assert.ok(deliveries.every((response)=>response.status===200||response.status===201));
  const providerIds=new Set(deliveryBodies.map((body)=>body.order.id));assert.equal(providerIds.size,1,'concurrent provider retries create only one order');
  const providerOrder=deliveryBodies[0].order;ids.orders.push(providerOrder.id);ids.customers.push(providerOrder.customer_id);
  assert.equal(providerOrder.provider,providerName,'provider identity must come from server configuration');assert.equal(providerOrder.status,'New');
  assert.equal((await post(operations.cookie,`/api/orders/${providerOrder.id}/invoice`,{taxRate:0})).status,400,'pending provider orders cannot be invoiced');

  const oversized=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(' '.repeat(300000)));controller.close();}});
  const tooLarge=await check('/api/integrations/orders',{method:'POST',headers:providerHeaders,body:oversized,duplex:'half'});
  assert.equal(tooLarge.status,413,'streaming request size limit must reject a chunked oversized body');

  for(const status of ['Preparing','Ready','Dispatched','Delivered']){
    const response=await check(`/api/orders/${orderOne.id}/status`,{method:'PATCH',headers:staffHeaders(operations.cookie),body:JSON.stringify({status})});assert.equal(response.status,200,`status ${status}`);
  }
  const orderStillNotInvoiced=await check('/api/orders',{headers:{Cookie:operations.cookie}}).then(read);
  assert.equal(orderStillNotInvoiced.orders.find((item)=>item.id===orderOne.id).invoice,null,'fulfillment does not automatically issue an invoice');
  const invoiceOneResponse=await post(billingManager.cookie,`/api/orders/${orderOne.id}/invoice`,{taxRate:0});assert.equal(invoiceOneResponse.status,201);const invoiceOne=(await read(invoiceOneResponse)).invoice;ids.invoices.push(invoiceOne.id);
  assert.equal(invoiceOne.status,'issued');assert.equal(invoiceOne.balance,200);assert.equal('amountPaid' in invoiceOne,false,'invoice must not represent received money');
  assert.equal((await post(billingManager.cookie,`/api/orders/${orderOne.id}/invoice`,{taxRate:0})).status,200,'invoice retry returns existing record');
  const invoiceTwoResponse=await post(billingManager.cookie,`/api/orders/${orderTwo.id}/invoice`,{taxRate:0});assert.equal(invoiceTwoResponse.status,201);const invoiceTwo=(await read(invoiceTwoResponse)).invoice;ids.invoices.push(invoiceTwo.id);

  const payOne={accountId:cashAccountId,amount:50,method:'cash',idempotencyKey:`pay-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:50}]};
  const concurrentPayments=await Promise.all([post(operations.cookie,'/api/payments',payOne),post(operations.cookie,'/api/payments',payOne)]);
  const paymentBodies=await Promise.all(concurrentPayments.map(read));assert.deepEqual(concurrentPayments.map((response)=>response.status).sort(),[200,201]);
  assert.equal(paymentBodies[0].payment.id,paymentBodies[1].payment.id);ids.payments.push(paymentBodies[0].payment.id);
  const secondPayment=await post(operations.cookie,'/api/payments',{accountId:bankAccountId,amount:30,method:'upi',idempotencyKey:`pay-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:30}]});
  assert.equal(secondPayment.status,201);ids.payments.push((await read(secondPayment)).payment.id);
  const splitPayment=await post(operations.cookie,'/api/payments',{accountId:bankAccountId,amount:20,method:'bank',idempotencyKey:`pay-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:10},{invoiceId:invoiceTwo.id,amount:10}]});
  assert.equal(splitPayment.status,201);ids.payments.push((await read(splitPayment)).payment.id);
  const missingAdvanceCustomer=await post(operations.cookie,'/api/payments',{accountId:cashAccountId,amount:10,method:'cash',idempotencyKey:`advance-${randomUUID()}`});assert.equal(missingAdvanceCustomer.status,400);
  const advanceResponse=await post(operations.cookie,'/api/payments',{accountId:bankAccountId,customerId:customer.id,amount:70,method:'bank',idempotencyKey:`advance-${randomUUID()}`});assert.equal(advanceResponse.status,201);const advance=(await read(advanceResponse)).payment;ids.payments.push(advance.id);assert.equal(advance.unallocatedAmount,70);
  const allocationA={idempotencyKey:`allocation-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:40}]};
  const allocationB={idempotencyKey:`allocation-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:40}]};
  const competingAllocations=await Promise.all([post(operations.cookie,`/api/payments/${advance.id}/allocations`,allocationA),post(operations.cookie,`/api/payments/${advance.id}/allocations`,allocationB)]);
  assert.deepEqual(competingAllocations.map((response)=>response.status).sort(),[201,409],'concurrent allocation requests cannot spend an advance twice');
  const successfulAllocation=competingAllocations.find((response)=>response.status===201);const successfulAllocationBody=await read(successfulAllocation);assert.equal(successfulAllocationBody.payment.unallocatedAmount,30);
  const allocationRequest=competingAllocations.indexOf(successfulAllocation)===0?allocationA:allocationB;
  const allocationRetry=await post(operations.cookie,`/api/payments/${advance.id}/allocations`,allocationRequest);assert.equal(allocationRetry.status,200);assert.equal((await read(allocationRetry)).duplicate,true);
  const additionalAllocation=await post(operations.cookie,`/api/payments/${advance.id}/allocations`,{idempotencyKey:`allocation-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:20}]});assert.equal(additionalAllocation.status,201);const partiallyAllocated=(await read(additionalAllocation)).payment;assert.equal(partiallyAllocated.unallocatedAmount,10);assert.equal(partiallyAllocated.allocations.find((item)=>item.invoiceId===invoiceOne.id).amount,60);
  const overAdvance=await post(operations.cookie,`/api/payments/${advance.id}/allocations`,{idempotencyKey:`allocation-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:11}]});assert.equal(overAdvance.status,409);
  const crossCustomerAdvance=await post(operations.cookie,`/api/payments/${advance.id}/allocations`,{idempotencyKey:`allocation-${randomUUID()}`,allocations:[{invoiceId:invoiceTwo.id,amount:10}]});assert.equal(crossCustomerAdvance.status,409);
  const overallocated=await post(operations.cookie,'/api/payments',{accountId:cashAccountId,amount:161,method:'cash',idempotencyKey:`pay-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:161}]});assert.equal(overallocated.status,409);
  const sameKeyChanged=await post(operations.cookie,'/api/payments',{...payOne,amount:49,allocations:[{invoiceId:invoiceOne.id,amount:49}]});assert.equal(sameKeyChanged.status,409);
  const paymentList=await check('/api/payments',{headers:{Cookie:operations.cookie}}).then(read);
  const listedOne=paymentList.invoices.find((invoice)=>invoice.id===invoiceOne.id);assert.equal(listedOne.paid,150);assert.equal(listedOne.balance,50);
  const customerInvoiceList=await check(`/api/payments?customerId=${customer.id}`,{headers:{Cookie:operations.cookie}}).then(read);
  assert.ok(customerInvoiceList.invoices.some((invoice)=>invoice.id===invoiceOne.id));
  assert.ok(customerInvoiceList.invoices.every((invoice)=>invoice.customer===firstCustomerName),'invoice customer filter returns only the selected operational customer');
  const listedAdvance=paymentList.payments.find((item)=>item.id===advance.id);assert.equal(listedAdvance.customerId,customer.id);assert.equal(listedAdvance.unallocatedAmount,10);

  const firstPaymentId=paymentBodies[0].payment.id;
  const reversed=await post(operations.cookie,`/api/payments/${firstPaymentId}/reversal`,{reason:'Duplicate receipt posting'});assert.equal(reversed.status,201);
  const duplicateReversal=await post(operations.cookie,`/api/payments/${firstPaymentId}/reversal`,{reason:'Retry of reversal request'});assert.equal(duplicateReversal.status,200);
  const afterReversal=await check('/api/payments',{headers:{Cookie:operations.cookie}}).then(read);
  assert.equal(afterReversal.invoices.find((invoice)=>invoice.id===invoiceOne.id).balance,100);
  const credit=await post(operations.cookie,`/api/invoices/${invoiceOne.id}/credit-notes`,{amount:20,reason:'Approved meal quantity correction',idempotencyKey:`credit-${randomUUID()}`});
  assert.equal(credit.status,201);const creditBody=await read(credit);ids.creditNotes.push(creditBody.creditNote.id);
  const afterCredit=await check('/api/payments',{headers:{Cookie:operations.cookie}}).then(read);assert.equal(afterCredit.invoices.find((invoice)=>invoice.id===invoiceOne.id).balance,80);

  assert.equal((await check('/api/udhaar',{headers:{Cookie:restricted.cookie}})).status,403,'Udhaar requires customer payment view permission');
  const udhaarBefore=await check(`/api/udhaar?customerId=${customer.id}`,{headers:{Cookie:operations.cookie}});assert.equal(udhaarBefore.status,200);
  const udhaarBeforeBody=await read(udhaarBefore);const openInvoice=udhaarBeforeBody.invoices.find((invoice)=>invoice.id===invoiceOne.id);
  assert.equal(openInvoice.balance,80);assert.equal(openInvoice.customerId,customer.id);assert.ok(openInvoice.reference);assert.ok(openInvoice.actorName);
  assert.equal(udhaarBeforeBody.summary.outstanding,80,'customer-filtered summary is scoped to that customer');
  assert.ok(udhaarBeforeBody.transactions.some((entry)=>entry.kind==='invoice'&&entry.direction==='debit'&&entry.sourceId===invoiceOne.id&&entry.actorName));
  assert.ok(udhaarBeforeBody.transactions.some((entry)=>entry.kind==='credit-note'&&entry.direction==='credit'&&entry.actorName));
  const collectionPayload={accountId:bankAccountId,customerId:customer.id,amount:25,method:'upi',reference:`counter-${randomUUID().slice(0,8)}`,note:'Counter collection for part of the open invoice',idempotencyKey:`udhaar-${randomUUID()}`,allocations:[{invoiceId:invoiceOne.id,amount:25}]};
  const collectionResponse=await post(operations.cookie,'/api/udhaar',collectionPayload);const collectionBody=await read(collectionResponse);assert.equal(collectionResponse.status,201,collectionBody.error);
  ids.payments.push(collectionBody.payment.id);
  assert.equal(collectionBody.payment.amount,25);assert.equal(collectionBody.payment.customerId,customer.id);assert.ok(collectionBody.payment.created_at);assert.equal(collectionBody.payment.note,collectionPayload.note);
  assert.equal((await post(operations.cookie,'/api/udhaar',collectionPayload)).status,200,'Udhaar collection retries are idempotent');
  assert.equal((await post(operations.cookie,'/api/udhaar',{...collectionPayload,idempotencyKey:`udhaar-${randomUUID()}`,amount:81,allocations:[{invoiceId:invoiceOne.id,amount:81}]})).status,409,'collection cannot exceed invoice outstanding');
  assert.equal((await post(operations.cookie,'/api/udhaar',{...collectionPayload,idempotencyKey:`udhaar-${randomUUID()}`,note:''})).status,400,'collection description is required');
  assert.equal((await post(operations.cookie,'/api/udhaar',{...collectionPayload,idempotencyKey:`udhaar-${randomUUID()}`,amount:1,allocations:[{invoiceId:randomUUID(),amount:1}]})).status,404,'collection cannot target a missing invoice');
  const udhaarAfter=await check(`/api/udhaar?customerId=${customer.id}`,{headers:{Cookie:operations.cookie}}).then(read);
  assert.equal(udhaarAfter.invoices.find((invoice)=>invoice.id===invoiceOne.id).balance,55,'ledger balance derives from saved allocation');
  assert.equal(udhaarAfter.summary.collectionsRecorded-udhaarBeforeBody.summary.collectionsRecorded,25,'customer collections summary increases by this persisted collection');
  const collectionTransaction=udhaarAfter.transactions.find((entry)=>entry.sourceId===collectionBody.payment.id&&entry.kind==='collection');
  assert.equal(collectionTransaction.direction,'credit');assert.equal(collectionTransaction.amount,25);assert.equal(collectionTransaction.reference,collectionPayload.reference);assert.ok(collectionTransaction.actorName);
  const completeUdhaar=await check('/api/udhaar',{headers:{Cookie:operations.cookie}}).then(read);
  assert.equal(completeUdhaar.invoiceHasMore,false);
  assert.equal(completeUdhaar.summary.outstanding,completeUdhaar.invoices.reduce((sum,invoice)=>sum+invoice.balance,0),'summary and invoice balances come from the same ledger snapshot');
  assert.equal((await post(operations.cookie,`/api/payments/${collectionBody.payment.id}/reversal`,{reason:'Collection entered against wrong invoice'})).status,201);
  const udhaarAfterReversal=await check(`/api/udhaar?customerId=${customer.id}`,{headers:{Cookie:operations.cookie}}).then(read);
  assert.equal(udhaarAfterReversal.invoices.find((invoice)=>invoice.id===invoiceOne.id).balance,80);
  assert.ok(udhaarAfterReversal.transactions.some((entry)=>entry.kind==='reversal'&&entry.sourceId&&entry.direction==='debit'&&entry.actorName));

  const cancelOrder=await createOrder(operations.cookie,customer.id,'Order to cancel',75);
  const noReason=await check(`/api/orders/${cancelOrder.id}/status`,{method:'PATCH',headers:staffHeaders(operations.cookie),body:JSON.stringify({status:'Cancelled',reason:'bad'})});assert.equal(noReason.status,400);
  const cancelled=await check(`/api/orders/${cancelOrder.id}/status`,{method:'PATCH',headers:staffHeaders(operations.cookie),body:JSON.stringify({status:'Cancelled',reason:'Customer called to cancel'})});assert.equal(cancelled.status,200);assert.equal((await read(cancelled)).order.status,'Cancelled');
  const cancelledInvoice=await post(billingManager.cookie,`/api/orders/${cancelOrder.id}/invoice`,{taxRate:0});assert.equal(cancelledInvoice.status,400);
  const cancelAudit=await pool.query(`SELECT event_type,reason,actor_user_id FROM dinex_individual_order_status_history WHERE order_id=$1 AND event_type='cancelled'`,[cancelOrder.id]);
  assert.equal(cancelAudit.rows[0].reason,'Customer called to cancel');assert.ok(cancelAudit.rows[0].actor_user_id);

  const report=await check('/api/reports/individual-orders',{headers:{Cookie:operations.cookie}});assert.equal(report.status,200);const bySource=(await read(report)).bySource;
  assert.ok(bySource.some((row)=>row.source==='staff'&&row.payments_allocated>=40&&row.credited>=20));
  assert.ok(bySource.some((row)=>row.source==='provider'&&row.order_count>=1));
  assert.equal((await check('/hospitals')).status,200,'hospital operations page responds');
  assert.equal((await check('/billing')).status,200,'hospital billing page still responds');
  assert.equal((await check('/udhaar',{headers:{Cookie:operations.cookie}})).status,200,'Udhaar screen responds for an authenticated staff session');
  console.log('Order and finance API checks passed: permissions, customer duplicate prompts, correction/cancellation audit, configured provider and concurrent retries, explicit invoices, payment advances/allocations/reversals, credit notes, Udhaar screen and ledger workflow.');
}finally{
  if(ids.creditNotes.length)await pool.query('DELETE FROM dinex_individual_invoice_credit_notes WHERE id=ANY($1::uuid[])',[ids.creditNotes]);
  if(ids.payments.length){await pool.query('DELETE FROM dinex_individual_payment_reversals WHERE payment_id=ANY($1::uuid[])',[ids.payments]);await pool.query('DELETE FROM dinex_individual_payment_allocations WHERE payment_id=ANY($1::uuid[])',[ids.payments]);await pool.query('DELETE FROM dinex_individual_payment_allocation_batches WHERE payment_id=ANY($1::uuid[])',[ids.payments]);await pool.query('DELETE FROM dinex_individual_payments WHERE id=ANY($1::uuid[])',[ids.payments]);}
  if(ids.invoices.length)await pool.query('DELETE FROM dinex_individual_order_invoices WHERE id=ANY($1::uuid[])',[ids.invoices]);
  if(ids.orders.length){await pool.query('DELETE FROM dinex_individual_order_status_history WHERE order_id=ANY($1::uuid[])',[ids.orders]);await pool.query('DELETE FROM dinex_individual_order_lines WHERE order_id=ANY($1::uuid[])',[ids.orders]);await pool.query('DELETE FROM dinex_individual_orders WHERE id=ANY($1::uuid[])',[ids.orders]);}
  if(ids.customers.length)await pool.query('DELETE FROM dinex_mess_customers WHERE id=ANY($1::uuid[])',[ids.customers]);
  if(ids.users.length)await pool.query('DELETE FROM dinex_users WHERE id=ANY($1::uuid[])',[ids.users]);
  await pool.end();
}
