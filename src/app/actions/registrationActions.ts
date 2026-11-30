"use server";

import { completeTicketRegistration, type RegistrationActionResult, type TicketPersonData } from '@/services/bookings/ticketBooking.server';
import { isPhoneVerified, phoneOtpEnabled } from '@/services/phoneOtp.server';

export type { RegistrationActionResult } from '@/services/bookings/ticketBooking.server';

/**
 * Public registration from the event's registration form. The work is shared with the Razorpay
 * webhook, which finishes paid registrations when the buyer's browser does not come back.
 */
export async function submitRegistrationServerAction(
  eventId: string,
  personData: TicketPersonData & { phone_verification?: string },
): Promise<RegistrationActionResult> {
  const { phone_verification: phoneVerification, ...person } = personData;
  // Free tickets: the mobile number must have been verified on WhatsApp. Paid tickets were checked
  // before payment (the Razorpay order), so a code expiring mid-payment never strands a paid buyer.
  if (phoneOtpEnabled() && !person.payment_order_id && !isPhoneVerified(person.phone, phoneVerification)) {
    return { ok: false, error: 'Verify your mobile number with the WhatsApp code first.' };
  }
  return completeTicketRegistration(eventId, person);
}
