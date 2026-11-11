import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { createOrder, listOrders } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET(request: Request) {
  try {
    const actor = await currentUser().catch(() => null);
    if (!actor || (!hasPermission(actor, 'orders.view') && !hasPermission(actor, 'kitchen.view'))) return jsonError('Order access required.', 403);
    const url = new URL(request.url);
    const includeArchived = url.searchParams.get('includeArchived') === 'true';
    if (includeArchived && !hasPermission(actor, 'orders.delete')) return jsonError('Order archive permission required.', 403);
    const result = await listOrders(db(), { source: url.searchParams.get('source'), status: url.searchParams.get('status'), serviceDate: url.searchParams.get('serviceDate'), mealSlot: url.searchParams.get('mealSlot'), query: url.searchParams.get('q'), activeOnly: url.searchParams.get('activeOnly') === 'true', includeArchived, offset: Number(url.searchParams.get('offset') ?? 0) });
    return jsonOk(result);
  } catch (error) {
    console.error('Order list failed:', error);
    return jsonError('Could not load individual orders.', 503);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'orders.create')) return jsonError('Order creation permission required.', 403);
  const body = await jsonBody(request);
  try {
    const result = await createOrder(db(), body, 'staff', actor.id);
    return jsonOk(result, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not save order.';
    if (/required|valid|choose|add between|quantity|rate|total|supported|found/i.test(message)) return jsonError(message, 400);
    console.error('Staff order create failed:', error);
    return jsonError('Could not save order.', 500);
  }
}
