import type { Metadata } from "next";
import { InfoPage, OperatorEmail } from "@/components/ui/InfoPage";
import { operator } from "@/lib/mode";

export const metadata: Metadata = { title: "Contact — Manila3D Stays" };

export default function ContactPage() {
  return (
    <InfoPage title="Contact">
      <p>Manila3D Stays is run by {operator.name ?? <strong>[operator name]</strong>}, {operator.address ?? <strong>[address]</strong>}.</p>
      <p>Email: <OperatorEmail /></p>
      {operator.phone && <p>Phone: <a href={`tel:${operator.phone.replace(/\s/g, "")}`}>{operator.phone}</a></p>}
      <h2>About a unit</h2>
      <p>Open the unit and send an inquiry. It goes to the host, who knows the dates, price and house rules.</p>
      <h2>Report a listing or a person</h2>
      <p>Email us the link to the unit and what is wrong: for example a fake listing, wrong photos, or someone asking for money in a suspicious way.</p>
    </InfoPage>
  );
}
