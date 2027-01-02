/**
 * How staycations are arranged. Off (the default): guests send the host an inquiry with their dates, and the site takes
 * no payment and no ID. On (NEXT_PUBLIC_ONLINE_BOOKING=true): guests reserve, upload an ID and pay on the site.
 */
export function onlineBooking(): boolean {
  return process.env.NEXT_PUBLIC_ONLINE_BOOKING === "true";
}

/** Who runs the site, for the legal and contact pages. Null until it is filled in. */
export const operator = {
  name: process.env.NEXT_PUBLIC_OPERATOR_NAME?.trim() || null,
  address: process.env.NEXT_PUBLIC_OPERATOR_ADDRESS?.trim() || null,
  email: process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() || null,
  phone: process.env.NEXT_PUBLIC_CONTACT_PHONE?.trim() || null,
};
