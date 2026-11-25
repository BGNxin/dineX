import { db, currentUser, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, idempotencyKey, jsonBodyLimited, optionalText, requiredText } from '@/lib/server/operations';
import { decimalToMinor } from '@/lib/order-domain';
import { postPayment } from '@/lib/server/individual-orders';
import { getUdhaar } from '@/lib/server/udhaar';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.view')) return jsonError('Udhaar access required.', 403);
  const url = new URL(request.url);
  try {
    return jsonOk(await getUdhaar(db(), {
      query: url.searchParams.get('q'),
      customerId: url.searchParams.get('customerId'),
      invoiceOffset: url.searchParams.get('invoiceOffset'),
      transactionOffset: url.searchParams.get('transactionOffset'),
    }));
  } catch (error) {
    if (error instanceof Error && /customer/.test(error.message)) return jsonError(error.message, 400);
    console.error('Udhaar ledger read failed:', error);
    return jsonError('Could not load the customer credit ledger.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.record')) return jsonError('Payment recording permission required.', 403);
  try {
    const body = asRecord(await jsonBodyLimited(request));
    if (typeof body.customerId !== 'string') return jsonError('Choose a customer for this collection.', 400);
    const amountPaise = decimalToMinor(body.amount, 'Collection amount', 100000000000);
    if (amountPaise <= 0) return jsonError('Collection amount must be greater than zero.', 400);
    if (!Array.isArray(body.allocations) || body.allocations.length < 1 || body.allocations.length > 100) return jsonError('Allocate the collection to at least one outstanding invoice.', 400);
    const allocatedPaise = body.allocations.reduce((sum: number, entry: unknown) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Invoice allocations are invalid.');
      const allocation = entry as Record<string, unknown>;
      if (typeof allocation.invoiceId !== 'string') throw new Error('Choose a valid invoice for each allocation.');
      return sum + decimalToMinor(allocation.amount, 'Allocation amount', 100000000000);
    }, 0);
    if (allocatedPaise !== amountPaise) return jsonError('The collection amount must equal the invoice allocation total.', 400);
    const note = requiredText(body.note, 'Collection description', 500, 3);
    const reference = optionalText(body.reference, 'Reference', 160);
    const key = idempotencyKey(body.idempotencyKey);
    const result = await postPayment(db(), { ...body, amount: amountPaise / 100, note, reference, idempotencyKey: key }, actor.id);
    return jsonOk(result, result.duplicate ? 200 : 201);
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : 'Could not record this collection.';
    if (message === 'IDEMPOTENCY_CONFLICT') return jsonError('This collection reference was already used for a different payment.', 409);
    if (/customer was not found|invoices? were not found/i.test(message)) return jsonError(message, 404);
    if (/required|between|characters|valid|greater than zero|amount|allocate|invoice|customer|account|supported|exceeds/i.test(message)) {
      return jsonError(message, /exceeds|outstanding|match every invoice|only be allocated/i.test(message) ? 409 : 400);
    }
    console.error('Udhaar collection failed:', error);
    return jsonError('Could not record this collection.', 500);
  }
}
