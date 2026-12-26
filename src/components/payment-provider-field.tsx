import type { PaymentProviderId } from "@/lib/payments/types";

export function PaymentProviderField({
  flowTest,
  mercadoPagoTest,
  defaultProvider = "flow",
}: {
  flowTest: boolean;
  mercadoPagoTest: boolean;
  defaultProvider?: PaymentProviderId;
}) {
  return (
    <fieldset className="pay-with">
      <legend>Pagar con</legend>
      <label className="check">
        <input type="radio" name="provider" value="flow" defaultChecked={defaultProvider === "flow"} />
        <span>Flow{flowTest ? " (modo prueba)" : ""}</span>
      </label>
      <label className="check">
        <input
          type="radio"
          name="provider"
          value="mercadopago"
          defaultChecked={defaultProvider === "mercadopago"}
        />
        <span>Mercado Pago{mercadoPagoTest ? " (modo prueba)" : ""}</span>
      </label>
    </fieldset>
  );
}
