// Server-only: email the customer when the restaurant accepts or rejects a
// website booking. Goes through the Google Apps Script mailer (type
// "booking_status", see docs/google-apps-script/Code.gs).

export type BookingEmailData = {
  email: string;
  accepted: boolean;
  restaurantName: string;
  customerName: string;
  orderNumber: string;
  orderTypeLabel: string;
  tableLabel: string | null;
  scheduleLabel: string | null;
  totalAmount: number;
  items: string[];
  reason: string | null;
};

export async function sendBookingStatusEmail(
  data: BookingEmailData
): Promise<{ success: boolean; error?: string }> {
  const gasUrl = process.env.GOOGLE_APPS_SCRIPT_EMAIL_URL || process.env.NEXT_PUBLIC_GOOGLE_APPS_SCRIPT_EMAIL_URL;
  if (!gasUrl) {
    console.warn('[booking-email] GAS URL not configured; booking email not sent for', data.orderNumber);
    return { success: false, error: 'Email service not configured' };
  }

  try {
    const response = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'booking_status', ...data }),
    });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { success: false, error: 'Email service returned a non-JSON response' };
    }
    const result = await response.json();
    return result.success ? { success: true } : { success: false, error: result.error || 'Email gagal dikirim' };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Email gagal dikirim' };
  }
}

/** Owner notification for a new website order (existing "new_order" template). */
export async function sendNewOrderOwnerEmail(data: {
  email: string;
  orderNumber: string;
  customerName: string;
  totalAmount: number;
  items: string[];
}): Promise<void> {
  const gasUrl = process.env.GOOGLE_APPS_SCRIPT_EMAIL_URL || process.env.NEXT_PUBLIC_GOOGLE_APPS_SCRIPT_EMAIL_URL;
  if (!gasUrl) return;
  try {
    await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'new_order', ...data }),
    });
  } catch (error) {
    console.error('[booking-email] owner notification failed:', error);
  }
}
