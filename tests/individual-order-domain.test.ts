import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateIndividualInvoice, decimalToMinor, normalizeIndividualOrder, normalizePayment, nextOrderStatus, validateReason } from '../lib/order-domain.ts';
import { matchesBearerToken, readLimitedJson } from '../lib/provider-auth.ts';
import { hasPermission } from '../lib/server/permissions.ts';

const customerId='7c91a411-174c-4c6d-8cc5-79547b3f4d83';
const staffInput={customerId,customerName:'Demo Customer',serviceDate:'2026-11-12',mealSlot:'lunch',lines:[{dishId:'d3',description:'Veg Thali',quantity:2,unitRate:80},{description:'Custom fasting meal',quantity:1,unitRate:125.5}]};

test('normalizes staff orders with safe paise arithmetic and line snapshots',()=>{
  const order=normalizeIndividualOrder(staffInput,'staff');
  assert.equal(order.customerId,customerId);assert.equal(order.lines[0].lineTotal,160);assert.equal(order.lines[1].dishId,null);assert.equal(order.subtotal,285.5);
  assert.equal(normalizeIndividualOrder({...staffInput,lines:[{description:'Dish',quantity:1,unitRate:1.15}]},'staff').subtotal,1.15);
  assert.equal(normalizeIndividualOrder({...staffInput,lines:[{description:'Dish',quantity:1,unitRate:2.55}]},'staff').subtotal,2.55);
  assert.throws(()=>normalizeIndividualOrder({...staffInput,lines:[{description:'Dish',quantity:1,unitRate:1.155}]},'staff'),/decimal/);
});

test('provider identity comes from configuration and cannot be spoofed in payload',()=>{
  const order=normalizeIndividualOrder({...staffInput,provider:'spoofed',providerOrderId:'external-42',providerCustomerRef:'customer-8'},'provider','petpooja');
  assert.equal(order.provider,'petpooja');assert.equal(order.providerOrderId,'external-42');assert.equal(order.customerId,undefined);
  assert.throws(()=>normalizeIndividualOrder({...staffInput,providerOrderId:'x',providerCustomerRef:'c'},'provider'),/Configured provider/);
});

test('rejects invalid dates, meal slots, quantities, customer IDs and provider references',()=>{
  assert.throws(()=>normalizeIndividualOrder({...staffInput,serviceDate:'2026-02-30'},'staff'),/valid service date/);
  assert.throws(()=>normalizeIndividualOrder({...staffInput,mealSlot:'brunch'},'staff'),/supported meal slot/);
  assert.throws(()=>normalizeIndividualOrder({...staffInput,lines:[{description:'Rice',quantity:0,unitRate:10}]},'staff'),/Quantity/);
  assert.throws(()=>normalizeIndividualOrder({...staffInput,customerId:''},'staff'),/valid mess customer/);
  assert.throws(()=>normalizeIndividualOrder({...staffInput,customerName:'',providerOrderId:'x',providerCustomerRef:'c'},'provider','petpooja'),/valid customer name/);
});

test('invoice arithmetic is integer-paise based and tax precision is normalized',()=>{
  const invoice=calculateIndividualInvoice(285.5,{discountType:'percent',discountValue:10,taxRate:5,});
  assert.deepEqual(invoice,{subtotal:285.5,discountAmount:28.55,taxRate:5,taxAmount:12.85,total:269.8});
  assert.equal(calculateIndividualInvoice(1.15,{taxRate:5.25}).total,1.21);
  assert.throws(()=>calculateIndividualInvoice(100,{taxRate:5.555}),/decimal/);
  assert.throws(()=>calculateIndividualInvoice(100,{discountType:'fixed',discountValue:101,taxRate:0}),/cannot exceed/);
  assert.throws(()=>calculateIndividualInvoice(100,{taxRate:0,discountType:'fixed',discountValue:100}),/greater than zero/);
  assert.equal(decimalToMinor('0.29','Amount',1000),29);
});

test('payment normalization permits partial and multi-invoice allocations but requires exact totals',()=>{
  const input={amount:'30.30',method:'upi',idempotencyKey:'payment-request-1',allocations:[{invoiceId:'7c91a411-174c-4c6d-8cc5-79547b3f4d83',amount:'10.10'},{invoiceId:'8c91a411-174c-4c6d-8cc5-79547b3f4d83',amount:'20.20'}]};
  const payment=normalizePayment(input);
  assert.equal(payment.amount,30.3);assert.equal(payment.allocations.length,2);assert.equal(payment.allocations[1].amount,20.2);
  assert.throws(()=>normalizePayment({...input,amount:30}),/must equal/);
  assert.throws(()=>normalizePayment({...input,allocations:[input.allocations[0],input.allocations[0]]}),/once/);
  assert.throws(()=>normalizePayment({...input,allocations:[{...input.allocations[0],amount:'10.101'},{...input.allocations[1],amount:'20.199'}]}),/decimal/);
});

test('order transitions distinguish cancellation, rejection and fulfillment',()=>{
  assert.equal(nextOrderStatus('New','Accepted'),'Accepted');assert.equal(nextOrderStatus('Accepted','Cancelled'),'Cancelled');
  assert.equal(nextOrderStatus('New','Rejected'),'Rejected');assert.equal(nextOrderStatus('Preparing','Ready'),'Ready');
  assert.throws(()=>nextOrderStatus('Delivered','Preparing'),/Cannot move/);assert.throws(()=>nextOrderStatus('Preparing','Cancelled'),/Cannot move/);
  assert.equal(validateReason('entered wrong meal'),'entered wrong meal');assert.throws(()=>validateReason('bad'),/at least 5/);
});

test('only owner bypasses per-user business grants',()=>{
  const base={id:'x',username:'u',displayName:'User',active:true,authVersion:1};
  assert.equal(hasPermission({...base,role:'superadmin',permissions:[]},'billing.create'),true);
  assert.equal(hasPermission({...base,role:'admin',permissions:[]},'billing.create'),false);
  assert.equal(hasPermission({...base,role:'manager',permissions:['orders.update']},'orders.update'),true);
  assert.equal(hasPermission({...base,role:'manager',permissions:['orders.update']},'orders.cancel'),false);
});

test('provider bearer authentication is exact and bounded JSON reading caps streamed bodies',async()=>{
  assert.equal(matchesBearerToken(null,'secret'),false);assert.equal(matchesBearerToken('Bearer wrong','secret'),false);assert.equal(matchesBearerToken('Bearer secret','secret'),true);
  const small=new Request('http://dinex.test',{method:'POST',body:'{"ok":true}'});
  assert.deepEqual(await readLimitedJson(small,32),{ok:true});
  const large=new Request('http://dinex.test',{method:'POST',body:new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode(' '.repeat(64)));controller.close();}}),duplex:'half'} as RequestInit & {duplex:'half'});
  await assert.rejects(()=>readLimitedJson(large,32),/PAYLOAD_TOO_LARGE/);
  const invalid=new Request('http://dinex.test',{method:'POST',body:'not-json'});
  await assert.rejects(()=>readLimitedJson(invalid,32),/INVALID_JSON/);
});
