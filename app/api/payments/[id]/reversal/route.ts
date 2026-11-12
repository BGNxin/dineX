import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { reversePayment } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'payments.reverse')) return jsonError('Payment reversal permission required.', 403);
  const body = await jsonBody(request);
  const { id } = await params;
  try {
    const result = await reversePayment(db(), id, body?.reason, actor.id);
    if (!result) return jsonError('Payment not found.', 404);
    return jsonOk(result, result.duplicate ? 200 : 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not reverse payment.';
    if (/reason/.test(message)) return jsonError(message, 400);
    console.error('Payment reversal failed:', error);
    return jsonError('Could not reverse payment.', 500);
  }
}
