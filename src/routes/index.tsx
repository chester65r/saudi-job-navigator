import { createFileRoute } from "@tanstack/react-router";
import { DawamApp } from "@/components/dawam-app";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  return <DawamApp />;
}
