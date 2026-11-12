import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { createInvoice } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'billing.create')) return jsonError('Billing permission required.', 403);
  const body = await jsonBody(request);
  const { id } = await params;
  try {
    const result = await createInvoice(db(), id, body, actor.id);
    if ('missing' in result) return jsonError('Order not found.', 404);
    return jsonOk({ invoice: result.invoice }, 'duplicate' in result && result.duplicate ? 200 : 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create invoice.';
    if (/valid|greater than zero|exceed|must be between|required|tax rate|order lines|cancelled|rejected|Accept the order/.test(message)) return jsonError(message, 400);
    console.error('Individual order invoice failed:', error);
    return jsonError('Could not create invoice.', 500);
  }
}
