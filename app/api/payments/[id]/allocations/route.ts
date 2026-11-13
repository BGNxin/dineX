import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { allocatePayment } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.record')) return jsonError('Payment allocation permission required.', 403);
  const body = await jsonBody(request);
  const { id } = await params;
  try {
    const result = await allocatePayment(db(), id, body, actor.id);
    if (!result) return jsonError('Payment not found.', 404);
    return jsonOk(result, result.duplicate ? 200 : 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not allocate payment.';
    if (message === 'IDEMPOTENCY_CONFLICT') return jsonError('This idempotency key was already used for a different allocation.', 409);
    if (/required|valid|greater than zero|allocation|invoice|unallocated|posted payments|customer account|exceeds/i.test(message)) {
      return jsonError(message, /exceeds|unallocated balance|customer accounts|different customer|outstanding|only be allocated|only posted payments|match every invoice/.test(message) ? 409 : 400);
    }
    console.error('Payment allocation failed:', error);
    return jsonError('Could not allocate payment.', 500);
  }
}
