import { addDays, manilaToday } from "@/lib/dates";
import { mockRepo } from "@/lib/repo/mock";
import type { NewBookingInput } from "@/lib/repo/types";
import type { Unit } from "@/lib/types";

/** Forget everything the demo repo holds, so every test starts with the same catalogue. */
export function freshDemo(): void {
  delete (globalThis as typeof globalThis & { __manila3dMock?: unknown }).__manila3dMock;
}

/** Far enough ahead to miss the demo's own blocked dates. */
export const day = (n: number): string => addDays(manilaToday(), 200 + n);

export async function stayUnits(): Promise<Unit[]> {
  return (await mockRepo.listUnits()).filter((u) => u.listing_type === "stay");
}

export function bookingInput(unitId: string, from: number, to: number, who = "ana", more: Partial<NewBookingInput> = {}): NewBookingInput {
  const digits = [...who].map((c) => c.charCodeAt(0) % 10).join("").padEnd(9, "0").slice(0, 9);
  return {
    unitId, checkIn: day(from), checkOut: day(to), guests: 1, guestName: "Ana Cruz",
    guestEmail: `${who}@test.dev`, guestPhone: `09${digits}`, idDocumentPath: "mock://id.png", ...more,
  };
}
