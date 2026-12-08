// Shared bits for the Overtime Form (private callouts).
// The form is saved as a normal form_submissions row so it uses the same
// approval flow as every other form. The readable answers go in under the
// template's field ids (so the standard approval screens can show them) and the
// structured answers go under OT_KEY for the callouts screens.

import { calcHours, fmtHours } from './callouts';

export const OT_CATEGORY = 'overtime';
export const OT_KEY = '_overtime';

// Must match the labels created in sql/overtime_form.sql
export const OT_LABELS = {
  client: 'Client Name',
  date: 'Date',
  site: 'Site Name',
  requester: 'Requester',
  firstName: 'Technician First Name',
  surname: 'Technician Surname',
  clockCard: 'Clock Card Number',
  tam: 'TAM Job Number',
  clientRef: 'Client Reference Number',
  invoice: 'Turnkey Invoice Number',
  callout: 'Callout',
  vehicleCount: 'Number of Vehicles',
  vehicles: 'Vehicles Tested',
  overtime: 'Overtime',
  slip: 'Slip Photo',
  signature: 'Technician Signature',
} as const;

export type OtKind = 'normal' | 'saturday' | 'sunday';
export type OtVehicle = { number: string; result: 'pass' | 'fail' | '' };
export type OtData = {
  client_name: string;
  date: string;
  site_name: string;
  requester: string;
  tech_first_name: string;
  tech_surname: string;
  clock_card_number: string;
  tam_job_number: string;
  client_reference_number: string;
  turnkey_invoice_number: string;
  callout: boolean;
  vehicles: OtVehicle[];
  overtime: { kind: OtKind; start: string; end: string; hours: number | null };
  slip: { url: string; name: string };
  signature_url: string;
};

export const KIND_LABEL: Record<OtKind, string> = {
  normal: 'Normal time',
  saturday: 'Saturday time',
  sunday: 'Sunday time',
};

export function overtimeText(o: OtData['overtime']): string {
  const h = calcHours(o.start, o.end);
  return `${KIND_LABEL[o.kind]}: ${o.start} - ${o.end} (${fmtHours(h)})`;
}

export function vehiclesText(v: OtVehicle[]): string {
  return v.map((x, i) => `${i + 1}. ${x.number} - ${x.result === 'pass' ? 'PASS' : 'FAIL'}`).join('\n');
}

/** Builds form_data: readable answers by field id + the structured copy. */
export function buildFormData(fieldIdByLabel: Record<string, string>, d: OtData): Record<string, any> {
  const set: Record<string, any> = {};
  const put = (label: string, value: any) => {
    const id = fieldIdByLabel[label];
    if (id) set[id] = value;
  };
  put(OT_LABELS.client, d.client_name);
  put(OT_LABELS.date, d.date);
  put(OT_LABELS.site, d.site_name);
  put(OT_LABELS.requester, d.requester);
  put(OT_LABELS.firstName, d.tech_first_name);
  put(OT_LABELS.surname, d.tech_surname);
  put(OT_LABELS.clockCard, d.clock_card_number);
  put(OT_LABELS.tam, d.tam_job_number);
  put(OT_LABELS.clientRef, d.client_reference_number);
  put(OT_LABELS.invoice, d.turnkey_invoice_number);
  put(OT_LABELS.callout, d.callout ? 'Yes' : 'No');
  put(OT_LABELS.vehicleCount, String(d.vehicles.length));
  put(OT_LABELS.vehicles, vehiclesText(d.vehicles));
  put(OT_LABELS.overtime, overtimeText(d.overtime));
  put(OT_LABELS.slip, d.slip);
  put(OT_LABELS.signature, d.signature_url);
  set[OT_KEY] = d;
  return set;
}

export function readOt(formData: any): OtData | null {
  const d = formData?.[OT_KEY];
  return d && typeof d === 'object' ? (d as OtData) : null;
}

export const STATUS_INFO: Record<string, { label: string; color: string }> = {
  pending: { label: 'Waiting for approval', color: '#f59e0b' },
  in_review: { label: 'In review', color: '#3b82f6' },
  approved: { label: 'Approved', color: '#10b981' },
  declined: { label: 'Declined', color: '#ef4444' },
  cancelled: { label: 'Cancelled', color: '#94a3b8' },
};

export type TrailStep = {
  submission_id: string; approval_order: number; approver_id: string;
  approver_name: string | null; status: string; actioned_at: string | null;
};
