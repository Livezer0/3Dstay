import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="mt-12 flex flex-wrap gap-x-5 gap-y-2 border-t border-neutral-200 pt-5 text-sm text-neutral-600">
      <Link href="/contact" className="hover:text-neutral-900">Contact</Link>
      <Link href="/privacy" className="hover:text-neutral-900">Privacy</Link>
      <Link href="/terms" className="hover:text-neutral-900">Terms</Link>
    </footer>
  );
}
