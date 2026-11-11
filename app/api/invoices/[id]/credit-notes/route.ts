import { db, currentUser, jsonBody, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { createCreditNote } from '@/lib/server/individual-orders';
import { jsonError, jsonOk } from '@/lib/server/http';

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'billing.credit_note')) return jsonError('Credit note permission required.', 403);
  const body = await jsonBody(request);
  const { id } = await params;
  try {
    const result = await createCreditNote(db(), id, body, actor.id);
    if (!result) return jsonError('Invoice not found.', 404);
    return jsonOk(result, result.duplicate ? 200 : 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not issue credit note.';
    if (message === 'IDEMPOTENCY_CONFLICT') return jsonError('This idempotency key was already used for a different credit note.', 409);
    if (/required|valid|greater than zero|invoice|exceed|reason|outstanding/.test(message)) return jsonError(message, /outstanding|only be applied|cannot exceed/.test(message) ? 409 : 400);
    console.error('Invoice credit note failed:', error);
    return jsonError('Could not issue credit note.', 500);
  }
}
