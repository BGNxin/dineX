import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { archiveOrder, correctOrder } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'orders.update')) return jsonError('Order update permission required.', 403);
  const body = await jsonBody(request);
  const { id } = await params;
  try {
    const order = await correctOrder(db(), id, body, actor.id);
    return order ? jsonOk({ order }) : jsonError('Order not found.', 404);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not correct order.';
    if (/required|valid|choose|quantity|rate|total|supported|reason|corrected|preparation|invoiced|found/i.test(message)) return jsonError(message, /preparation|invoiced/.test(message) ? 409 : 400);
    console.error('Order correction failed:', error);
    return jsonError('Could not correct order.', 500);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'orders.delete')) return jsonError('Order archive permission required.', 403);
  const body = await jsonBody(request);
  const { id } = await params;
  try {
    const order = await archiveOrder(db(), id, body?.reason, actor.id);
    return order ? jsonOk({ order }) : jsonError('Order not found.', 404);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not archive order.';
    if (/reason/.test(message)) return jsonError(message, 400);
    if (/already archived|only unprepared|invoiced/.test(message)) return jsonError(message, 409);
    console.error('Archive order failed:', error);
    return jsonError('Could not archive order.', 500);
  }
}

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'orders.delete')) return jsonError('Order archive permission required.', 403);
  const body = await jsonBody(request);
  const { id } = await params;
  try {
    const order = await archiveOrder(db(), id, body?.reason, actor.id, true);
    return order ? jsonOk({ order }) : jsonError('Order not found.', 404);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not restore order.';
    if (/reason/.test(message)) return jsonError(message, 400);
    if (/not archived/.test(message)) return jsonError(message, 409);
    console.error('Restore order failed:', error);
    return jsonError('Could not restore order.', 500);
  }
}
