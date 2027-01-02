import type { Metadata } from "next";
import { InfoPage, OperatorEmail } from "@/components/ui/InfoPage";
import { onlineBooking, operator } from "@/lib/mode";

export const metadata: Metadata = { title: "Privacy — Manila3D Stays" };

export default function PrivacyPage() {
  return (
    <InfoPage title="Privacy policy" updated="December 24, 2026">
      <p>This policy says what personal information Manila3D Stays collects and what happens to it. {operator.name ?? <strong>[operator name]</strong>} is responsible for it under the Philippine Data Privacy Act of 2012.</p>
      <h2>What we collect</h2>
      <ul>
        <li><strong>When you send an inquiry:</strong> your name, email, mobile number, message, and the dates and number of guests or preferred viewing date.</li>
        <li><strong>When you sign in:</strong> your email address.</li>
        <li><strong>When you list a unit:</strong> its details and photos, its unit number, and your Airbnb calendar link if you add one.</li>
        {onlineBooking() && <li><strong>When you book:</strong> your name, email, mobile number, a copy of your government ID, and the record of your payment. We never see your card number.</li>}
      </ul>
      {!onlineBooking() && <p>We do not ask guests for a government ID or take payments on this site at the moment.</p>}
      <h2>Why, and who sees it</h2>
      <ul>
        <li>The host of the unit you ask about sees your inquiry, so they can answer you.</li>
        <li>The host sees their own unit number and calendar link. Visitors do not.</li>
        <li>We use your email to sign you in, and to handle problems you report.</li>
        <li>Companies that run the site for us store or carry this information: our database, hosting and email providers, whose servers may be outside the Philippines{onlineBooking() ? ", and PayMongo for payments" : ""}.</li>
      </ul>
      <p>We do not sell personal information.</p>
      <h2>On your device</h2>
      <p>We use cookies to keep you signed in. If an online map from Google or Mapbox is shown, that company receives your internet address and which part of the map you view.</p>
      <h2>How long we keep it</h2>
      <p>We keep inquiries and listings while the unit is listed. Ask us and we will delete yours sooner, unless the law requires us to keep it.</p>
      <h2>Your rights</h2>
      <p>You can ask to see, correct or delete your information, or object to how we use it. Write to <OperatorEmail />. You can also complain to the <a href="https://privacy.gov.ph">National Privacy Commission</a>.</p>
    </InfoPage>
  );
}
