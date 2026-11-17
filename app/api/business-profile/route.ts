import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET() {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'settings.view')) return jsonError('Settings access required.', 403);
  try {
    const { rows } = await db().query(`SELECT business_name AS "businessName",updated_at AS "updatedAt"
      FROM dinex_business_profile WHERE id=1`);
    if (!rows[0]) return jsonError('Business profile is not configured.', 503);
    return jsonOk({ profile: rows[0] });
  } catch (error) {
    console.error('Business profile read failed:', error);
    return jsonError('Could not load the PostgreSQL business profile.', 503);
  }
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return jsonError('Invalid request origin.', 403);
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'settings.update')) return jsonError('Business profile update permission required.', 403);
  try {
    const body = asRecord(await jsonBodyLimited(request));
    const businessName = requiredText(body.businessName, 'Business name', 120, 1);
    const { rows } = await db().query(`UPDATE dinex_business_profile SET business_name=$1,updated_at=now()
      WHERE id=1 RETURNING business_name AS "businessName",updated_at AS "updatedAt"`, [businessName]);
    if (!rows[0]) return jsonError('Business profile is not configured.', 503);
    return jsonOk({ profile: rows[0] });
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Business profile update failed:', error);
    return jsonError('Could not update the business profile.', 503);
  }
}
