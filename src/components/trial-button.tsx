import Link from "next/link";
import { activateTrialAction, cancelSubscriptionAction } from "@/app/actions/subscriptions";
import { CsrfField } from "@/components/csrf-field";
import { SubscriptionBadge } from "@/components/subscription-status";
import { flowIsConfigured } from "@/lib/flow/client";
import { mercadoPagoIsPreferred } from "@/lib/payments/mode";
import { isSubscriptionOpen, TRIAL_DAYS } from "@/lib/subscription";

type SubscriptionView = {
  status: "TRIAL" | "ACTIVE" | "EXPIRED" | "CANCELED";
  periodEnd: Date;
  flowSubscriptionId?: string | null;
} | null;

export function SubscribeActions({
  agent,
  back,
  subscription,
  qa = false,
}: {
  agent: string;
  back: string;
  subscription: SubscriptionView;
  qa?: boolean;
}) {
  if (qa) {
    return (
      <div className="stack">
        <p className="badge good">Revisión interna</p>
      </div>
    );
  }
  const flow = flowIsConfigured();
  const mercadoPago = mercadoPagoIsPreferred();
  const open = isSubscriptionOpen(subscription);
  const needsCard = Boolean(flow && subscription?.status === "TRIAL" && !subscription.flowSubscriptionId);
  const pagoHref = `/panel/pago?agente=${encodeURIComponent(agent)}&volver=${encodeURIComponent(back)}`;
  let label = `Activar prueba de ${TRIAL_DAYS} días`;
  if (needsCard) label = "Registrar tarjeta en Flow";
  else if (flow && !subscription) label = `Empezar prueba de ${TRIAL_DAYS} días`;
  else if (flow) label = "Suscribir con Flow";
  else if (mercadoPago && subscription) label = "Pagar con Mercado Pago";

  return (
    <div className="stack">
      <SubscriptionBadge subscription={subscription} />
      {open && !needsCard ? (
        !flow && subscription?.status === "TRIAL" ? (
          <Link className="button-link small" href={pagoHref}>
            {mercadoPago ? "Pagar con Mercado Pago" : "Activar plan"}
          </Link>
        ) : null
      ) : mercadoPago && subscription ? (
        <Link className="button-link small" href={pagoHref}>
          Pagar con Mercado Pago
        </Link>
      ) : (
        <form action={activateTrialAction}>
          <CsrfField />
          <input type="hidden" name="agent" value={agent} />
          <input type="hidden" name="back" value={back} />
          <button className="button small" type="submit">
            {label}
          </button>
        </form>
      )}
      {flow && subscription?.flowSubscriptionId ? (
        <form action={activateTrialAction}>
          <CsrfField />
          <input type="hidden" name="agent" value={agent} />
          <input type="hidden" name="back" value={back} />
          <button className="button secondary small" type="submit">
            Tarjeta en Flow
          </button>
        </form>
      ) : null}
      {open ? (
        <form action={cancelSubscriptionAction}>
          <CsrfField />
          <input type="hidden" name="agent" value={agent} />
          <input type="hidden" name="back" value={back} />
          <button className="button secondary small" type="submit">
            Cancelar
          </button>
        </form>
      ) : null}
    </div>
  );
}
