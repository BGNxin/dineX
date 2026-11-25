import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, optionalText, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET() {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'settings.view')) return jsonError('Settings access required.', 403);
  try {
    const { rows } = await db().query(`SELECT business_name AS "businessName",contact_phone AS "contactPhone",contact_email AS "contactEmail",business_address AS "businessAddress",tax_registration_id AS "taxRegistrationId",invoice_tax_note AS "invoiceTaxNote",updated_at AS "updatedAt"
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
    const contactPhone = optionalText(body.contactPhone, 'Contact phone', 40);
    const contactEmail = optionalText(body.contactEmail, 'Contact email', 254);
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) return jsonError('Enter a valid contact email.', 400);
    const businessAddress = optionalText(body.businessAddress, 'Business address', 500);
    const taxRegistrationId = optionalText(body.taxRegistrationId, 'Tax registration ID', 32).toUpperCase();
    if (taxRegistrationId && !/^[A-Z0-9-]+$/.test(taxRegistrationId)) return jsonError('Tax registration ID may contain letters, numbers and hyphens only.', 400);
    const invoiceTaxNote = optionalText(body.invoiceTaxNote, 'Invoice tax note', 500);
    const { rows } = await db().query(`UPDATE dinex_business_profile SET business_name=$1,contact_phone=$2,contact_email=$3,business_address=$4,tax_registration_id=$5,invoice_tax_note=$6,updated_at=now()
      WHERE id=1 RETURNING business_name AS "businessName",contact_phone AS "contactPhone",contact_email AS "contactEmail",business_address AS "businessAddress",tax_registration_id AS "taxRegistrationId",invoice_tax_note AS "invoiceTaxNote",updated_at AS "updatedAt"`, [businessName,contactPhone,contactEmail,businessAddress,taxRegistrationId,invoiceTaxNote]);
    if (!rows[0]) return jsonError('Business profile is not configured.', 503);
    return jsonOk({ profile: rows[0] });
  } catch (error) {
    if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') return jsonError('Request body exceeds the 1 MB limit.', 413);
    const message = error instanceof Error ? error.message : '';
    if (/required|between|characters|registration|JSON/i.test(message)) return jsonError(message, 400);
    console.error('Business profile update failed:', error);
    return jsonError('Could not update the business profile.', 503);
  }
}
