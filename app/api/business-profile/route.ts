import { currentUser, db, sameOrigin } from '@/lib/server/auth';
import { hasPermission } from '@/lib/server/permissions';
import { asRecord, jsonBodyLimited, optionalText, requiredText } from '@/lib/server/operations';
import { jsonError, jsonOk } from '@/lib/server/http';

export async function GET() {
  const actor = await currentUser().catch(() => null);
  if (!actor || !hasPermission(actor, 'settings.view')) return jsonError('Settings access required.', 403);
  try {
    const { rows } = await db().query(`SELECT business_name AS "businessName",contact_phone AS "contactPhone",contact_email AS "contactEmail",business_address AS "businessAddress",tax_registration_id AS "taxRegistrationId",invoice_tax_note AS "invoiceTaxNote",gst_registration_status AS "gstRegistrationStatus",gstin,supplier_state_code AS "supplierStateCode",default_sac_code AS "defaultSacCode",default_quote_validity_days AS "defaultQuoteValidityDays",default_payment_due_days AS "defaultPaymentDueDays",msme_classification AS "msmeClassification",udyam_registration_number AS "udyamRegistrationNumber",updated_at AS "updatedAt"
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
    const gstRegistrationStatus = String(body.gstRegistrationStatus ?? 'unconfigured');
    if (!['unconfigured','unregistered','regular','composition'].includes(gstRegistrationStatus)) return jsonError('Choose a valid GST registration status.', 400);
    const gstin = optionalText(body.gstin, 'GSTIN', 15).toUpperCase();
    if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) return jsonError('Enter a valid GSTIN format.', 400);
    const supplierStateCode = optionalText(body.supplierStateCode, 'Supplier state code', 2);
    if (supplierStateCode && !/^\d{2}$/.test(supplierStateCode)) return jsonError('Supplier state code must contain two digits.', 400);
    if (gstin && supplierStateCode && gstin.slice(0,2) !== supplierStateCode) return jsonError('GSTIN state code must match the supplier state code.', 400);
    if (gstRegistrationStatus === 'regular' && (!gstin || !supplierStateCode)) return jsonError('Regular GST registration requires both GSTIN and supplier state code.', 400);
    if (gstRegistrationStatus !== 'regular' && gstin) return jsonError('GSTIN can only be stored for a Regular registration.', 400);
    const defaultSacCode = optionalText(body.defaultSacCode, 'Default SAC code', 8);
    if (defaultSacCode && !/^\d{6,8}$/.test(defaultSacCode)) return jsonError('SAC code must contain 6 to 8 digits.', 400);
    const defaultQuoteValidityDays = optionalDays(body.defaultQuoteValidityDays, 'Default quote validity', 1, 365);
    const defaultPaymentDueDays = optionalDays(body.defaultPaymentDueDays, 'Default payment due term', 0, 365);
    const msmeClassification = String(body.msmeClassification ?? 'unconfigured');
    if (!['unconfigured','not_applicable','micro','small','medium'].includes(msmeClassification)) return jsonError('Choose a valid MSME classification.', 400);
    const udyamRegistrationNumber = optionalText(body.udyamRegistrationNumber, 'Udyam registration number', 30).toUpperCase();
    if (['micro','small'].includes(msmeClassification) && udyamRegistrationNumber.length < 5) return jsonError('Micro and small enterprise status requires the registered Udyam number.', 400);
    if (['micro','small'].includes(msmeClassification) && defaultPaymentDueDays !== null && defaultPaymentDueDays > 45) return jsonError('The configured payment term cannot exceed 45 days for a micro or small enterprise.', 400);
    const { rows } = await db().query(`UPDATE dinex_business_profile SET business_name=$1,contact_phone=$2,contact_email=$3,business_address=$4,tax_registration_id=$5,invoice_tax_note=$6,gst_registration_status=$7,gstin=$8,supplier_state_code=$9,default_sac_code=$10,default_quote_validity_days=$11,default_payment_due_days=$12,msme_classification=$13,udyam_registration_number=$14,updated_at=now()
      WHERE id=1 RETURNING business_name AS "businessName",contact_phone AS "contactPhone",contact_email AS "contactEmail",business_address AS "businessAddress",tax_registration_id AS "taxRegistrationId",invoice_tax_note AS "invoiceTaxNote",gst_registration_status AS "gstRegistrationStatus",gstin,supplier_state_code AS "supplierStateCode",default_sac_code AS "defaultSacCode",default_quote_validity_days AS "defaultQuoteValidityDays",default_payment_due_days AS "defaultPaymentDueDays",msme_classification AS "msmeClassification",udyam_registration_number AS "udyamRegistrationNumber",updated_at AS "updatedAt"`, [businessName,contactPhone,contactEmail,businessAddress,taxRegistrationId,invoiceTaxNote,gstRegistrationStatus,gstin,supplierStateCode||null,defaultSacCode,defaultQuoteValidityDays,defaultPaymentDueDays,msmeClassification,udyamRegistrationNumber]);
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

function optionalDays(value: unknown, label: string, minimum: number, maximum: number) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${label} must be a whole number from ${minimum} to ${maximum} days.`);
  return parsed;
}
