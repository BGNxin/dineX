import { db } from '@/lib/server/auth';
import { createOrder } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';
import { matchesBearerToken, readLimitedJson } from '@/lib/provider-auth';

export async function POST(request: Request) {
  const provider = process.env.ORDER_PROVIDER_NAME;
  const token = process.env.ORDER_PROVIDER_TOKEN;
  if (!provider || !token) return jsonError('Provider intake is not configured.', 503);
  if (!matchesBearerToken(request.headers.get('authorization'), token)) return jsonError('Provider authentication failed.', 401);
  let body: unknown;
  try {
    body = await readLimitedJson(request, 262144);
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Provider order payload is too large.', 413);
    return jsonError('Provider order payload must be valid JSON.', 400);
  }
  try {
    const result = await createOrder(db(), body, 'provider', undefined, provider);
    return jsonOk(result, result.duplicate ? 200 : 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not import provider order.';
    if (/required|valid|choose|add between|quantity|rate|total|supported/i.test(message)) return jsonError(message, 400);
    console.error('Provider order import failed:', error);
    return jsonError('Could not import provider order.', 500);
  }
}
