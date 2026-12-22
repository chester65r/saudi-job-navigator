import { createFileRoute } from "@tanstack/react-router";
import { DawamApp } from "@/components/dawam-app";
import { SignInButtons, SignInGate } from "@/lib/auth/gates";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  return (
    <SignInGate
      fallback={
        <main className="mx-auto flex min-h-dvh w-full max-w-xl items-center px-6">
          <section className="w-full border border-border bg-surface p-6">
            <p className="text-lg font-medium tracking-tight">Dawam</p>
            <h1 className="mt-6 text-3xl font-medium">Sign in to your job pipeline</h1>
            <p className="mt-3 text-sm leading-6 text-muted">
              Your applications and candidate details are private to your account.
            </p>
            <div className="mt-6">
              <SignInButtons />
            </div>
          </section>
        </main>
      }
    >
      <DawamApp />
    </SignInGate>
  );
}
