import Link from "next/link";
import { confirmMockPaymentAction } from "@/app/actions/subscriptions";
import { CsrfField } from "@/components/csrf-field";
import { Flash } from "@/components/flash";
import { PaymentProviderField } from "@/components/payment-provider-field";
import { AGENT_CATALOG, isAgentId } from "@/lib/catalog";
import { flowIsConfigured } from "@/lib/flow/client";
import { canActivateMockPlan } from "@/lib/flow/mock-checkout";
import { planFor } from "@/lib/flow/plans";
import { formatClp } from "@/lib/format";
import { preapprovalPayerEmail } from "@/lib/mercadopago/checkout";
import { mercadoPagoIsConfigured } from "@/lib/mercadopago/client";
import { paymentReturnPath } from "@/lib/paths";
import { defaultPaymentProvider, flowIsTestMode, mercadoPagoIsPreferred, mercadoPagoIsTestMode } from "@/lib/payments/mode";
import { prisma } from "@/lib/prisma";
import { firstParam } from "@/lib/search";
import { requireSession } from "@/lib/session";
import { iabotChargeClp, isSubscriptionOpen, TRIAL_DAYS } from "@/lib/subscription";

export default async function MockCheckoutPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const back = paymentReturnPath(firstParam(params.volver));
  const agentRaw = firstParam(params.agente) ?? "";
  const agent = isAgentId(agentRaw) ? agentRaw : null;
  const flow = flowIsConfigured();
  const mercadoPago = mercadoPagoIsConfigured();
  const liveMercadoPago = mercadoPagoIsPreferred();
  const flowTest = flowIsTestMode();
  const mercadoPagoTest = mercadoPagoIsTestMode();
  const defaultProvider = defaultPaymentProvider();
  const subscription = agent
    ? await prisma.subscription.findUnique({
        where: { organizationId_agent: { organizationId: session.organizationId, agent } },
      })
    : null;
  const alreadyPaid = Boolean(subscription?.status === "ACTIVE" && isSubscriptionOpen(subscription));
  const mockReady = Boolean(agent && !flow && !liveMercadoPago && canActivateMockPlan(subscription));
  const mercadoPagoReady = Boolean(agent && liveMercadoPago && subscription && !alreadyPaid);
  const ready = mockReady || mercadoPagoReady;
  const plan = agent ? planFor(agent) : null;
  const catalog = agent ? AGENT_CATALOG[agent] : null;
  const payerEmail = preapprovalPayerEmail(session.email);

  return (
    <>
      <div className="page-head">
        <div>
          {liveMercadoPago ? (
            <>
              <p className="eyebrow">Mercado Pago</p>
              <h1>Pagar con Mercado Pago</h1>
              <p className="muted">El cobro mensual lo hace Mercado Pago. Vas a salir de este panel para aprobar la suscripción.</p>
            </>
          ) : (
            <>
              <p className="eyebrow">Pago de prueba</p>
              <h1>Pago de prueba</h1>
              <p className="muted">Esta pantalla simula el pago de Flow. No es un cobro real.</p>
            </>
          )}
        </div>
      </div>
      <Flash error={firstParam(params.error)} ok={firstParam(params.ok)} />
      <article className="panel-card stack">
        {liveMercadoPago ? (
          <p className="banner">
            Mercado Pago cobra {formatClp(iabotChargeClp())} al mes, IVA incluido. El pago se aprueba en Mercado Pago.
          </p>
        ) : (
          <p className="banner warn">Pago de prueba. No se cobra, no pedimos tarjeta y no sale ningún dato de este computador.</p>
        )}
        {catalog && plan ? (
          <>
            <h2>{catalog.name}</h2>
            <p>{catalog.tagline}</p>
            <p className="price">
              {formatClp(iabotChargeClp())} <small>con IVA / mes</small>
            </p>
            {liveMercadoPago ? (
              <p className="muted">Es el precio de IA Bot. Al continuar, Mercado Pago registra la suscripción con ese monto.</p>
            ) : (
              <p className="muted">
                Es el precio de IA Bot. En esta pantalla queda anotado y no se cobra: no se envía a Flow ni a Mercado Pago.
              </p>
            )}
          </>
        ) : (
          <p>
            {liveMercadoPago
              ? "Elige un agente desde el panel para pagar con Mercado Pago."
              : "Elige un agente desde el panel para ver el pago de prueba."}
          </p>
        )}
        {flow ? (
          <p>Flow está configurado en este servidor. El pago de prueba no se usa: el cobro lo hace Flow.</p>
        ) : null}
        {mercadoPago && !liveMercadoPago ? (
          <p>
            Mercado Pago cobra {formatClp(iabotChargeClp())} al mes, IVA incluido.
            {!flow
              ? " Si lo eliges, el pago lo hace Mercado Pago. Flow, en esta pantalla, sigue en modo prueba."
              : ""}
          </p>
        ) : null}
        {liveMercadoPago && ready ? (
          <>
            <p>
              El pago usará esta cuenta como pagador: <strong>{payerEmail}</strong>
            </p>
            <p className="muted">
              En la app de Mercado Pago entra con una cuenta compradora distinta de la cuenta vendedora.
            </p>
          </>
        ) : null}
        {!flow && agent && !ready ? (
          <p>
            {alreadyPaid
              ? "Este agente ya tiene el plan activo."
              : liveMercadoPago
                ? `Primero activa la prueba de ${TRIAL_DAYS} días. Después puedes pagar el plan con Mercado Pago.`
                : `Primero activa la prueba de ${TRIAL_DAYS} días. Desde ahí puedes pasar al plan con este pago de prueba.`}
          </p>
        ) : null}
        {ready && agent ? (
          <form action={confirmMockPaymentAction} className="stack">
            <CsrfField />
            <PaymentProviderField
              flowTest={flowTest}
              mercadoPagoTest={mercadoPagoTest}
              defaultProvider={defaultProvider}
            />
            <input type="hidden" name="agent" value={agent} />
            <input type="hidden" name="back" value={back} />
            <div className="inline">
              <button className="button" type="submit">
                {liveMercadoPago ? "Pagar con Mercado Pago" : mercadoPago && !flow ? "Continuar al pago" : "Confirmar pago de prueba"}
              </button>
              <Link className="button-link secondary" href={`${back}?ok=pago_cancelado`}>
                Cancelar
              </Link>
            </div>
          </form>
        ) : (
          <>
            {agent ? (
              <PaymentProviderField
                flowTest={flowTest}
                mercadoPagoTest={mercadoPagoTest}
                defaultProvider={defaultProvider}
              />
            ) : null}
            <p>
              <Link className="button-link secondary" href={back}>
                Volver al panel
              </Link>
            </p>
          </>
        )}
      </article>
    </>
  );
}
