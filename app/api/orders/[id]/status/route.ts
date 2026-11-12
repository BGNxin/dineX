import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { changeOrderStatus } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor) return jsonError('Order update permission required.', 403);
  const body = await jsonBody(request);
  const { id } = await params;
  try {
    const status = body?.status;
    const kitchenStatus = ['Preparing', 'Ready', 'Dispatched', 'Delivered'].includes(status);
    const requiredPermission = status === 'Cancelled' ? 'orders.cancel' : kitchenStatus ? 'kitchen.update' : 'orders.update';
    if (!hasPermission(actor, requiredPermission)) return jsonError(`${requiredPermission} permission required.`, 403);
    const order = await changeOrderStatus(db(), id, body?.status, actor.id, body?.reason);
    return order ? jsonOk({ order }) : jsonError('Order not found.', 404);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not update order.';
    if (/Cannot move|Reverse receipts/.test(message)) return jsonError(message, 409);
    if (/reason/.test(message)) return jsonError(message, 400);
    console.error('Order status update failed:', error);
    return jsonError('Could not update order.', 500);
  }
}
