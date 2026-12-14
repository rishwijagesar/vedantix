import { createFileRoute } from "@tanstack/react-router";
import PortalAuthGate from "@/portal/PortalAuthGate";
import ClientPortal from "@/portal/ClientPortal";

function PortalPage() {
  return (
    <PortalAuthGate>
      {(sites, email) => <ClientPortal sites={sites} email={email} />}
    </PortalAuthGate>
  );
}

export const Route = createFileRoute("/portaal")({
  head: () => ({
    meta: [
      { title: "Klantenportaal | Vedantix" },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      { name: "description", content: "Vedantix klantenportaal: leads, opvolging en resultaten." },
    ],
  }),
  component: PortalPage,
});
