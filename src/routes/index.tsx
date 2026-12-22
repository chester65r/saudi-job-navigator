import { createFileRoute } from "@tanstack/react-router";
import { DawamApp } from "@/components/dawam-app";
import { LanguageSelect } from "@/components/language-select";
import { SignInButtons, SignInGate } from "@/lib/auth/gates";
import { useDocumentLang, useT } from "@/lib/i18n";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const t = useT();
  useDocumentLang();
  return (
    <SignInGate
      fallback={
        <main className="mx-auto flex min-h-dvh w-full max-w-xl items-center px-6">
          <section className="w-full border border-border bg-surface p-6">
            <div className="flex items-center justify-between gap-3">
              <p className="text-lg font-medium tracking-tight">Dawam</p>
              <LanguageSelect />
            </div>
            <h1 className="mt-6 text-3xl font-medium">{t("Sign in to your job pipeline")}</h1>
            <p className="mt-3 text-sm leading-6 text-muted">
              {t("Your applications and candidate details are private to your account.")}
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
