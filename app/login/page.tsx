import type { Metadata } from "next";
import { Suspense } from "react";
import { SiteFooter } from "@/components/ui/SiteFooter";
import { LoginForm } from "@/components/auth/LoginForm";

export const metadata: Metadata = { title: "Sign in — Manila3D Stays" };

export default function LoginPage() {
  return (
    <main className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-6 text-2xl font-semibold">Sign in to Manila3D Stays</h1>
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
      <SiteFooter />
    </main>
  );
}
