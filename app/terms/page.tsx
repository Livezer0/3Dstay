import type { Metadata } from "next";
import Link from "next/link";
import { InfoPage, OperatorEmail } from "@/components/ui/InfoPage";
import { onlineBooking, operator } from "@/lib/mode";

export const metadata: Metadata = { title: "Terms — Manila3D Stays" };

export default function TermsPage() {
  return (
    <InfoPage title="Terms of use" updated="December 24, 2026">
      <p>Manila3D Stays, run by {operator.name ?? <strong>[operator name]</strong>}, helps guests find condo units in Metro Manila and contact the people who offer them. By using the site you agree to these terms.</p>
      <h2>What we do, and don&apos;t do</h2>
      <ul>
        <li>Hosts write their own listings and are responsible for them. We do not own or manage the units.</li>
        {onlineBooking() ? (
          <li>When you book and pay on the site, the agreement for the stay is between you and the host.</li>
        ) : (
          <li>An inquiry is a question, not a booking. Dates are not held, and any agreement and payment is directly between you and the host.</li>
        )}
        <li>The 3D map is a model. Building shapes, heights, colours and views are approximate, so check the photos and ask the host.</li>
      </ul>
      <h2>If you are a guest</h2>
      <ul>
        <li>Give your real contact details, and do not send inquiries you do not mean.</li>
        <li>Before you pay anyone, confirm the unit, the dates and who you are dealing with. Follow the building&apos;s rules.</li>
      </ul>
      <h2>If you are a host</h2>
      <ul>
        <li>List only units you own or have written authority to offer. If you act for someone else in a sale or lease, hold the license the law requires.</li>
        <li>Make sure the building allows the kind of stay you offer, and take care of your own permits and taxes.</li>
        <li>Use true prices, facts and photos, and keep your calendar up to date.</li>
        <li>Use guests&apos; details only to answer them and arrange their stay.</li>
      </ul>
      <h2>Reports and removals</h2>
      <p>Tell us about a wrong, unsafe or fake listing at <OperatorEmail /> or on the <Link href="/contact">contact page</Link>. We may remove a listing or close an account that breaks these terms or the law.</p>
      <h2>Law</h2>
      <p>Philippine law applies. Nothing here takes away rights the law gives you as a consumer.</p>
    </InfoPage>
  );
}
