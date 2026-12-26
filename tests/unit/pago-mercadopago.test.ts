import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { PaymentProviderField } from "@/components/payment-provider-field";
import { SubscribeActions } from "@/components/trial-button";
import { defaultPaymentProvider, mercadoPagoIsPreferred } from "@/lib/payments/mode";

afterEach(() => {
  delete process.env.MERCADOPAGO_ACCESS_TOKEN;
  delete process.env.FLOW_API_KEY;
  delete process.env.FLOW_SECRET_KEY;
});

describe("pasarela por defecto", () => {
  test("sin claves deja Flow marcado", () => {
    expect(mercadoPagoIsPreferred()).toBe(false);
    expect(defaultPaymentProvider()).toBe("flow");
    const html = renderToStaticMarkup(
      createElement(PaymentProviderField, { flowTest: true, mercadoPagoTest: true, defaultProvider: defaultPaymentProvider() }),
    );
    expect(html).toContain('value="flow"');
    expect(html).toMatch(/value="flow"[^>]*checked|checked[^>]*value="flow"/);
    expect(html).not.toMatch(/value="mercadopago"[^>]*checked|checked[^>]*value="mercadopago"/);
  });

  test("con Mercado Pago y sin Flow deja Mercado Pago marcado", () => {
    process.env.MERCADOPAGO_ACCESS_TOKEN = "TEST-access-token";
    expect(mercadoPagoIsPreferred()).toBe(true);
    expect(defaultPaymentProvider()).toBe("mercadopago");
    const html = renderToStaticMarkup(
      createElement(PaymentProviderField, {
        flowTest: true,
        mercadoPagoTest: true,
        defaultProvider: defaultPaymentProvider(),
      }),
    );
    expect(html).toMatch(/value="mercadopago"[^>]*checked|checked[^>]*value="mercadopago"/);
    expect(html).not.toMatch(/value="flow"[^>]*checked|checked[^>]*value="flow"/);
  });

  test("si Flow también está configurado, Flow sigue por defecto", () => {
    process.env.MERCADOPAGO_ACCESS_TOKEN = "TEST-access-token";
    process.env.FLOW_API_KEY = "api-key";
    process.env.FLOW_SECRET_KEY = "super-secret";
    expect(mercadoPagoIsPreferred()).toBe(false);
    expect(defaultPaymentProvider()).toBe("flow");
  });
});

describe("pantalla de pago y botón del panel", () => {
  test("la pantalla de pago real no habla de pago de prueba ni de simular Flow", () => {
    const pago = readFileSync(new URL("../../src/app/panel/pago/page.tsx", import.meta.url), "utf8");
    expect(pago).toContain("Pagar con Mercado Pago");
    expect(pago).toContain("El pago usará esta cuenta como pagador");
    expect(pago).toContain("cuenta compradora distinta de la cuenta vendedora");
    expect(pago).toContain("mercadoPagoIsPreferred()");
    expect(pago).toContain("defaultPaymentProvider()");
    expect(pago).toContain("preapprovalPayerEmail(session.email)");
  });

  test("con la prueba vencida el panel ofrece Mercado Pago", () => {
    process.env.MERCADOPAGO_ACCESS_TOKEN = "APP_USR-produccion";
    const html = renderToStaticMarkup(
      createElement(SubscribeActions, {
        agent: "WHATSAPP",
        back: "/panel",
        subscription: { status: "EXPIRED", periodEnd: new Date(Date.now() - 86_400_000) },
      }),
    );
    expect(html).toContain("Pagar con Mercado Pago");
    expect(html).toContain("/panel/pago?agente=WHATSAPP");
    expect(html).not.toContain("Activar prueba");
  });

  test("sin Mercado Pago la prueba vencida sigue ofreciendo activar la prueba", () => {
    const html = renderToStaticMarkup(
      createElement(SubscribeActions, {
        agent: "WHATSAPP",
        back: "/panel",
        subscription: { status: "EXPIRED", periodEnd: new Date(Date.now() - 86_400_000) },
      }),
    );
    expect(html).toContain("Activar prueba");
    expect(html).not.toContain("Pagar con Mercado Pago");
  });
});
