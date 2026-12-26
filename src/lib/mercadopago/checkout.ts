import type { AgentId } from "@/lib/catalog";
import { appUrl } from "@/lib/env";
import { planFor } from "@/lib/flow/plans";
import { logEvent } from "@/lib/log";
import {
  mercadoPagoAccessToken,
  mercadoPagoCall,
  mercadoPagoIsConfigured,
  MercadoPagoApiError,
} from "@/lib/mercadopago/client";
import { prisma } from "@/lib/prisma";
import { assertBillableOrganization } from "@/lib/qa-account";
import { iabotChargeClp } from "@/lib/subscription";
import { beginTrialIfIdle, hasOpenActiveContract } from "@/lib/trial-guard";

type PreapprovalResponse = { id?: string | number; init_point?: string; status?: string };

type CheckoutResult = "created" | "resumed_pending" | "recreated_after_cancel" | "already_authorized" | "error";

function logCheckout(agent: AgentId, result: CheckoutResult, extra: { status?: number; error?: string } = {}) {
  logEvent("mercadopago.checkout", {
    agent,
    result,
    ...(extra.status != null ? { status: extra.status } : {}),
    ...(extra.error ? { error: extra.error } : {}),
  });
}

function readText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function preapprovalStatus(value: unknown) {
  return readText(value).toLowerCase();
}

function isCancelledPreapproval(status: string) {
  return status === "cancelled" || status === "canceled" || status === "expired";
}

async function readExistingPreapproval(preapprovalId: string, fetchImpl: typeof fetch) {
  try {
    return await mercadoPagoCall<PreapprovalResponse>(
      `/preapproval/${encodeURIComponent(preapprovalId)}`,
      { method: "GET" },
      fetchImpl,
    );
  } catch (error) {
    if (error instanceof MercadoPagoApiError && error.status === 404) return null;
    throw error;
  }
}

export function preapprovalPayerEmail(signedInEmail: string) {
  const override = process.env.MERCADOPAGO_TEST_PAYER_EMAIL?.trim() ?? "";
  if (mercadoPagoAccessToken().startsWith("TEST-") && override) return override;
  return mercadoPagoSafeEmail(signedInEmail);
}

// Mercado Pago rechaza payer_email con alias "+" ("User bad request"); se envía la dirección base.
export function mercadoPagoSafeEmail(email: string) {
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0) return trimmed;
  const local = trimmed.slice(0, at).split("+")[0];
  return local ? `${local}${trimmed.slice(at)}` : trimmed;
}

export function buildPreapprovalPayload(input: {
  subscriptionId: string;
  payerEmail: string;
  reason: string;
  amountClp: number;
  /** Primer cobro: al terminar la prueba (TRIAL_DAYS) o el período ya pagado. */
  firstChargeAt?: Date;
}) {
  const firstCharge = input.firstChargeAt && input.firstChargeAt.getTime() > Date.now() ? input.firstChargeAt : null;
  return {
    payer_email: preapprovalPayerEmail(input.payerEmail),
    reason: input.reason,
    external_reference: input.subscriptionId,
    back_url: `${appUrl()}/panel/pago`,
    notification_url: `${appUrl()}/api/mercadopago/webhook`,
    status: "pending" as const,
    auto_recurring: {
      frequency: 1,
      frequency_type: "months" as const,
      transaction_amount: input.amountClp,
      currency_id: "CLP" as const,
      ...(firstCharge ? { start_date: firstCharge.toISOString() } : {}),
    },
  };
}

export async function startMercadoPagoSubscription(
  input: {
    organizationId: string;
    agent: AgentId;
    payerEmail: string;
    amountClp: number;
    now?: Date;
  },
  fetchImpl: typeof fetch = fetch,
) {
  try {
    await assertBillableOrganization(input.organizationId);
    if (!mercadoPagoIsConfigured()) throw new MercadoPagoApiError("Mercado Pago no está configurado", 503);
    // El cobro es el precio bruto de la vitrina, no el monto que haya pasado quien llama.
    const amountClp = iabotChargeClp();
    if (!Number.isInteger(amountClp) || amountClp <= 0) {
      throw new MercadoPagoApiError("Monto inválido", 400);
    }
    const now = input.now ?? new Date();
    const plan = planFor(input.agent);
    if (await hasOpenActiveContract({ organizationId: input.organizationId, agent: input.agent, now })) {
      logCheckout(input.agent, "already_authorized");
      throw new MercadoPagoApiError("Ya hay una suscripción activa. No se reemplaza ni se cambia el monto.", 409);
    }
    const current = await prisma.subscription.findUnique({
      where: { organizationId_agent: { organizationId: input.organizationId, agent: input.agent } },
    });
    let recreateAfterCancel = false;
    if (current?.mpPreapprovalId) {
      const existing = await readExistingPreapproval(current.mpPreapprovalId, fetchImpl);
      if (existing) {
        const status = preapprovalStatus(existing.status);
        const initPoint = readText(existing.init_point);
        if (status === "authorized") {
          logCheckout(input.agent, "already_authorized");
          throw new MercadoPagoApiError(
            "Ya hay una suscripción de Mercado Pago. No se reemplaza ni se cambia el monto.",
            409,
          );
        }
        if (status === "pending" && initPoint) {
          await prisma.subscription.update({
            where: { id: current.id },
            data: {
              provider: "MERCADOPAGO",
              amountClp,
              mpPayerEmail: input.payerEmail,
            },
          });
          logCheckout(input.agent, "resumed_pending");
          return initPoint;
        }
        recreateAfterCancel = isCancelledPreapproval(status) || status === "pending" || status === "paused" || !status;
        if (!recreateAfterCancel) {
          logCheckout(input.agent, "already_authorized");
          throw new MercadoPagoApiError(
            "Ya hay una suscripción de Mercado Pago. No se reemplaza ni se cambia el monto.",
            409,
          );
        }
      } else {
        recreateAfterCancel = true;
      }
    }
    await beginTrialIfIdle({ organizationId: input.organizationId, agent: input.agent, now });
    const subscription = await prisma.subscription.update({
      where: { organizationId_agent: { organizationId: input.organizationId, agent: input.agent } },
      data: {
        provider: "MERCADOPAGO",
        amountClp,
        mpPayerEmail: input.payerEmail,
      },
    });
    const previousId = subscription.mpPreapprovalId;
    const created = await mercadoPagoCall<PreapprovalResponse>(
      "/preapproval",
      {
        method: "POST",
        body: buildPreapprovalPayload({
          subscriptionId: subscription.id,
          payerEmail: input.payerEmail,
          reason: plan.name,
          amountClp,
          firstChargeAt: subscription.periodEnd,
        }),
      },
      fetchImpl,
    );
    const preapprovalId = created.id != null ? String(created.id).trim() : "";
    const redirectUrl = readText(created.init_point);
    if (!preapprovalId || !redirectUrl) throw new MercadoPagoApiError("Mercado Pago no entregó el checkout", 502);
    await prisma.subscription.update({
      where: { id: subscription.id },
      data: { mpPreapprovalId: preapprovalId },
    });
    if (previousId && previousId !== preapprovalId) {
      try {
        await mercadoPagoCall(
          `/preapproval/${encodeURIComponent(previousId)}`,
          { method: "PUT", body: { status: "cancelled" } },
          fetchImpl,
        );
      } catch {
        logEvent("mercadopago.preapproval", { status: 502, reason: "cancelar_anterior" });
      }
    }
    logCheckout(input.agent, recreateAfterCancel ? "recreated_after_cancel" : "created");
    return redirectUrl;
  } catch (error) {
    if (error instanceof MercadoPagoApiError && error.status === 409) throw error;
    logCheckout(input.agent, "error", {
      status: error instanceof MercadoPagoApiError ? error.status : undefined,
      error: error instanceof MercadoPagoApiError ? "mercadopago_api" : "error",
    });
    throw error;
  }
}

export async function cancelMercadoPagoSubscription(
  organizationId: string,
  agent: AgentId,
  fetchImpl: typeof fetch = fetch,
) {
  if (!mercadoPagoIsConfigured()) return false;
  const subscription = await prisma.subscription.findUnique({
    where: { organizationId_agent: { organizationId, agent } },
  });
  if (!subscription?.mpPreapprovalId) return false;
  await mercadoPagoCall(
    `/preapproval/${encodeURIComponent(subscription.mpPreapprovalId)}`,
    { method: "PUT", body: { status: "cancelled" } },
    fetchImpl,
  );
  await prisma.subscription.update({
    where: { id: subscription.id },
    data: { status: "CANCELED", periodEnd: new Date() },
  });
  return true;
}
