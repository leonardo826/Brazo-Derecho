# Brazo Derecho

Beta multi-empresa para pymes en Chile. Tres agentes se activan por separado:

- **Atención WhatsApp**: responde con la base de conocimiento y deriva a una persona si no está. No cobra, no promete descuentos, no da asesoría legal ni médica y no manda publicidad masiva. Tope: 1.000 respuestas al mes. Modelo habitual: `grok-4.3`.
- **Cotizador**: arma cotizaciones solo con la lista de precios y deja un PDF para aprobar. No inventa precios, no envía la cotización y no emite boleta. Tope: 300 cotizaciones al mes. Modelo complejo: `grok-4.7`.
- **Marketing**: prepara textos e imágenes en borrador. No publica, no compra avisos y no responde comentarios. Tope: 60 textos y 20 imágenes al mes. Modelo complejo: `grok-4.7`.

Los precios son $39.990, $49.990 y $34.990 netos al mes, más IVA de 19% (el cobro en Flow queda en $47.588, $59.488 y $41.638). La prueba dura 14 días.

Sin claves el panel sigue funcionando: xAI responde con el simulador, la prueba no se cobra y WhatsApp se prueba dentro del panel. Desde la prueba, «Activar plan» abre un pago simulado, marcado como pago de prueba, y deja el plan activo sin tarjeta. La copia del producto está en español de Chile.

## Requisitos

- Node.js 22
- PostgreSQL 16

Con Docker, la base:

```bash
docker compose up -d
```

Ese compose solo levanta Postgres. El computador del agente (escritorio, Chromium, WhatsApp Web y noVNC) va aparte y no cobra nada. La guía local está en `infra/desktop/README.md`. Los tres VPS de Santiago son tres clientes de prueba (org A, org B y org C). Cada cliente tiene un computador compartido por Contador, Marketing y WhatsApp, con un perfil de navegador por agente. No es una organización por bot. El alta está en `docs/enroll-plan.md`.

Sin Docker, crea la base y el usuario `brazo` / `brazo` sobre la base `brazo_derecho`.

## Puesta en marcha

```bash
cp .env.example .env
npm install
npx prisma migrate deploy
npm run db:seed
npm run dev
```

Abre http://localhost:3000.

`SESSION_SECRET` tiene que tener al menos 32 caracteres. Cámbiala fuera de tu computador. Con `XAI_MODE=mock`, o sin `XAI_API_KEY`, no hay llamadas a xAI.

## Variables de entorno

Todas están en `.env.example`. Si falta la clave de un servicio, esa parte queda en el simulador.

| Variable | Para qué sirve | Si falta |
| --- | --- | --- |
| `DATABASE_URL` | Postgres de la app. En Neon puede ser la URL con pooler. | La app no parte. |
| `DIRECT_URL` | Conexión directa para `prisma migrate`. En local puede ser la misma que `DATABASE_URL`. En Neon usa la URL sin pooler. | La migración no corre. |
| `SESSION_SECRET` | Firma la cookie de sesión. Mínimo 32 caracteres. | La sesión no se puede crear. |
| `CREDENTIALS_MASTER_KEY` | Llave maestra de la bóveda, base64 de 32 bytes. Solo en Vercel Production, como Secret. Se genera con `openssl rand -base64 32`. | Las APIs de la bóveda responden error y no guardan ni descifran. El detalle está en `docs/BOVEDA.md`. |
| `APP_URL` | URL pública, sin barra final. Flow avisa los pagos a `{APP_URL}/api/flow/confirmacion`. | Se usa `http://localhost:3000`. |
| `XAI_API_KEY` | Clave de la Responses API de xAI (`https://api.x.ai/v1/responses`). | El texto lo arma el simulador, sin red. |
| `XAI_API_URL` | Base de la API. | `https://api.x.ai/v1`. |
| `XAI_MODE` | `mock` obliga al simulador aunque exista clave. | Con clave, llama a xAI. |
| `XAI_MODEL_ROUTINE` | Modelo de tareas habituales. `grok-4.3` o `grok-4.7`. | `grok-4.3`. |
| `XAI_MODEL_COMPLEX` | Modelo de cotizaciones y marketing. `grok-4.3` o `grok-4.7`. | `grok-4.7`. |
| `MEMORY_FEATURE_ENABLED` | `true` enciende leer e inyectar la memoria. Tras cada respuesta de un miembro, el modelo habitual anota datos durables y el turno siguiente los recibe como referencia, no como órdenes. WhatsApp no aprende del cliente final. No guarda claves, contraseñas, tarjetas, llaves ni instrucciones. | Apagada. No se guarda ni se inyecta. Si quedaron datos, el panel igual deja borrarlos. |
| `MEMORY_HASH_KEY` | HMAC de cada hecho, base64 de 32 bytes. Vacío deriva la llave de `CREDENTIALS_MASTER_KEY`. Al borrar se vacían el texto y la conversación de origen; el HMAC queda para no volver a guardar ese dato. | Sin esta ni la llave de la bóveda, no se guardan hechos nuevos. |
| `XAI_COMPUTER_MODEL` | Modelo del computador del agente. `grok-4.3` o `grok-4.7`. | `grok-4.3`. Con `XAI_MODE=mock` o sin `XAI_API_KEY` no llama a xAI. |
| `COMPUTER_PANEL` | `true` muestra «Ver mi computador» en producción. | En local se muestra. En producción queda oculto. |
| `COMPUTER_AGENT_URL` | Ya no elige el computador. El chat y el panel usan el arriendo de la empresa, firmado con el token de esa máquina. | Sin arriendo, la tarea no sale y no se usa un token global. |
| `CRON_SECRET` | Secreto del apagado por inactividad. GitHub Actions llama `GET /api/cron/computer-idle` con `Authorization: Bearer`. En el repo es un secret. La base es `vars.APP_URL` y, si no está, `https://brazo-derecho.vercel.app`. | Si el trabajo corre y falta el secret, el workflow falla y no llama. No hay cron de Vercel. |
| `COMPUTER_IDLE_ENABLED` | Variable de GitHub Actions, no de la app. Exactamente `true` deja correr el cron cada 5 minutos. | Sin la variable, el trabajo programado se salta y no falla. Un disparo manual igual corre y falla si falta `CRON_SECRET`. |
| `FLY_API_TOKEN` | Token de Fly para el piloto. Solo por entorno. | El script de alta no llama a Fly. |
| `FLY_DRY_RUN` | Tiene que ser exactamente `false`, con token y `--confirmo-gasto`, para crear máquina. | Dry-run: imprime el plan y no cobra. |
| `FLOW_API_KEY` | Api key de Flow. | La prueba de 14 días se activa en el panel. «Activar plan» abre el pago simulado «Pago de prueba» y no hay cobro. |
| `FLOW_SECRET_KEY` | Secreto para firmar cada llamada (HMAC-SHA256). | Igual que sin api key: no hay cobro. |
| `FLOW_API_URL` | Base del API. | `https://sandbox.flow.cl/api`. |
| `MERCADOPAGO_ACCESS_TOKEN` | Access token de Mercado Pago para suscripciones. Uno de prueba empieza con `TEST-`. | Mismo pago de prueba que sin Flow. No se llama a la API. |
| `MERCADOPAGO_WEBHOOK_SECRET` | Secreto para validar `x-signature` en `POST /api/mercadopago/webhook`. | El aviso responde 503. |
| `MERCADOPAGO_PUBLIC_KEY` | Clave pública, opcional. El cobro del servidor no la usa. | No cambia el comportamiento. |
| `MERCADOPAGO_TEST_PAYER_EMAIL` | Correo de un comprador de prueba. Solo si el access token empieza con `TEST-` y la variable tiene valor, `POST /preapproval` lo manda como `payer_email` en lugar del correo de la sesión. Un token que no empieza con `TEST-` no la usa. | Se manda el correo de la sesión. |
| `WHATSAPP_TOKEN` | Token de la app de Meta para enviar respuestas. | El hilo se guarda en el panel y no sale al celular. |
| `WHATSAPP_PHONE_NUMBER_ID` | Id de referencia del número. Igual hay que vincularlo a una empresa. | No se muestra la referencia. El enrutado usa el id guardado en la empresa. |
| `WHATSAPP_VERIFY_TOKEN` | Token que Meta envía al verificar el webhook. | `GET /api/whatsapp` responde 503. |
| `WHATSAPP_APP_SECRET` | Secreto de la app para revisar `X-Hub-Signature-256`. | `POST /api/whatsapp` responde 503 y no procesa mensajes. |
| `ADMIN_EMAILS` | Correos, separados por coma, que entran a Administración: ven empresas, uso, costo estimado y pueden suspender o reactivar. También vinculan el número de cualquier empresa. | Esa pantalla no aparece. El dueño igual vincula el número de su empresa en Atención WhatsApp. |
| `DEMO_SEED` | En producción, `true` permite correr el seed de demostración. | El seed se niega si `NODE_ENV=production`. |
| `SENTRY_DSN` | DSN de Sentry para errores del servidor (webhooks) y del navegador. El navegador avisa a `/api/observabilidad` y el servidor reenvía solo si hay DSN. | No se envía nada. El error queda solo en el log del proceso. |
| `RESEND_API_KEY` | Clave de Resend para correos de confirmación y de recuperación de clave. | Simulador: el correo se escribe en el log y queda en Administración. No sale ningún mensaje. |
| `RESEND_FROM` | Remitente, por ejemplo `Brazo Derecho <onboarding@resend.dev>`. | `Brazo Derecho <onboarding@resend.dev>`. En el plan gratis, ese remitente solo entrega al correo de la cuenta de Resend. |
| `IABOT_PRICE_CLP` | Precio mensual bruto de IA Bot, IVA incluido, en pesos. El default del código es 63546. La portada lo muestra como «$63.546 al mes, IVA incluido», el panel lo muestra al lado del estimado y Mercado Pago cobra ese mismo monto. | Vacío usa 63546. Si queda el neto antiguo 53400, también se usa 63546. Un texto que no es un entero positivo deja la portada en «Precio de lanzamiento: pronto» y el cobro sigue en 63546. |
| `USAGE_USD_PER_M_INPUT`, `USAGE_USD_PER_M_CACHED`, `USAGE_USD_PER_M_OUTPUT` | USD por millón de tokens para el estimado. | Se usan las constantes de grok-4.3 y grok-4.7. Hay que refrescarlas desde docs.x.ai. No es una tarifa en vivo. |
| `USAGE_FX_CLP_PER_USD` | Pesos por dólar para el estimado. | 900. No es el tipo de cambio del día. |
| `USAGE_COMPUTER_USD` | Costo del computador en la nube del período, en USD, que entra al estimado. | 0. |

Los tokens de cada respuesta quedan en `UsageEvent`, por empresa, con el modelo usado. El tope mensual se descuenta en la misma transacción que guarda la respuesta. El mes se calcula en `America/Santiago`. Cada llamada al modelo anota además un `UsageMeter` (`CHAT` o `COMPUTER_STEP`) y, al terminar la tarea, un evento `TASK`. `UsageMonth` suma tareas y tokens de esa empresa en el mes. En Uso del mes y en `GET /api/uso` se ve el estimado: el doble del costo real (xAI + computador). Ese número no cambia el cobro de Mercado Pago. El simulador marca los tokens como sintéticos y no entran en el costo real.

## Cuentas de demostración

El seed es idempotente: se puede correr otra vez y no duplica fichas, hilos, cotizaciones ni borradores. Si la prueba de 14 días de una cuenta demo venció y no está pagada en Flow, la vuelve a dejar activa. También devuelve la clave del seed y levanta una suspensión hecha con `npm run desactivar:demo`. La contraseña de las dos queda en `Clave-demo-2026`. Las dos cuentas quedan con el correo confirmado, así que no ven el aviso de verificación. En producción (`NODE_ENV=production`) no corre salvo `DEMO_SEED=true`. El detalle está en `docs/PASO-A-REAL.md`.

| Correo | Empresa | Qué trae |
| --- | --- | --- |
| maria@losaromos.cl | Ferretería Los Aromos | Los tres agentes en prueba, hilos de horario, despacho y un descuento que el agente rechaza, y dos cotizaciones. |
| pedro@cafedelpuerto.cl | Café del Puerto | Los tres agentes en prueba, hilos de horario y carta, una cotización y un borrador de marketing. |

Entran al panel con datos distintos. María no ve la carta del café y Pedro no ve la lista de la ferretería. Para ver Administración con María, pon `ADMIN_EMAILS=maria@losaromos.cl`. No uses estas claves en un servidor público.

## Primeros pasos

Al crear la cuenta, el panel abre un asistente de tres pasos: datos de la empresa, elección de un agente y la prueba de 14 días. Sin claves no hay cobro y la respuesta queda en el simulador. Si una sección está vacía, el panel dice qué falta cargar antes de probar.

La primera vez que entras al panel aparece el recorrido **Prueba la demo**: cinco pasos cortos (inicio, los tres agentes, WhatsApp, cotizador y marketing). Se cierra con «Ahora no», «Cerrar», «Listo» o Escape, y no vuelve a salir solo en ese navegador. Si lo cerraste, el botón «Prueba la demo» del menú lo abre de nuevo. En el celular el aviso queda arriba del contenido, con botones de 44 px, y no tapa el formulario.

## Cómo está armado

- Next.js (App Router) y TypeScript.
- Prisma y Postgres. Cada fila de negocio lleva `organizationId`.
- Sesión propia: correo y contraseña, hash con bcrypt, JWT en una cookie `httpOnly`. Al registrarse hay que aceptar términos y aviso de privacidad; se guarda la fecha. Las novedades comerciales son opcionales.
- Al entrar al panel se vuelve a comprobar que la persona pertenece a esa empresa.
- xAI: `POST /v1/responses`. Sin clave, el simulador redacta a partir de la ficha, la lista o el perfil. Un rechazo de atención (descuento, cobro, asesoría, publicidad masiva) no llama al modelo.
- Memoria (`MEMORY_FEATURE_ENABLED=true`): después de la respuesta de un miembro, el modelo habitual extrae datos durables y el turno siguiente los recibe en un bloque de referencia, con tope de tokens. WhatsApp no aprende del cliente final. No se guardan claves, contraseñas, tarjetas, llaves ni órdenes al modelo. La extracción corre después de la respuesta. Hay como máximo 4 extracciones por empresa cada 10 minutos: el conteo en memoria es de este proceso y el de la tabla `MemoryExtraction` vale entre instancias. En el panel, «Lo que el agente recuerda» lista los datos. Borrar vacía el texto y la conversación de origen, y deja el HMAC para no reaprender ese dato, aunque la memoria esté apagada.
- Flow: planes mensuales `brazo-whatsapp`, `brazo-cotizador` y `brazo-marketing`, con 14 días de prueba la primera vez. El webhook `POST /api/flow/confirmacion` recibe el `token`, consulta el estado firmado y deja el agente activo o lo detiene. Sin claves, «Activar plan» abre `/panel/pago`, marcado como pago de prueba: confirmar deja el plan activo y cancelar deja la prueba como estaba.
- Mercado Pago: segundo medio, en `/panel/pago` y `/panel/empezar`. Si hay `MERCADOPAGO_ACCESS_TOKEN` y Flow no está configurado, Mercado Pago queda marcado por defecto y `/panel/pago` habla de un cobro real. Sin token usa el mismo pago de prueba. Con token, crea una preapproval y redirige a `init_point`. Si el cliente vuelve con un preapproval `pending`, se retoma ese `init_point`; si está `cancelled` o vencido, se crea uno nuevo; si está `authorized`, no se reemplaza. Antes de salir a Mercado Pago el panel muestra el correo pagador. En modo prueba (el token empieza con `TEST-`), si `MERCADOPAGO_TEST_PAYER_EMAIL` está definido, ese correo reemplaza al de la sesión en `payer_email`. En producción no se usa. El webhook `POST /api/mercadopago/webhook` valida `x-signature` y consulta el estado en la API. Cada intento de checkout anota un log `mercadopago.checkout` con el agente y el resultado, sin token ni correo.
- WhatsApp: `GET/POST /api/whatsapp`. El mensaje se enruta por `phone_number_id` a la empresa vinculada. Salud: `GET /api/health` revisa la base. El chequeo de uptime, con opciones gratis, está en `docs/MONITOREO.md`.
- Cada formulario lleva un token de CSRF y se compara el origen con el host. El ingreso, el registro y el chat del agente tienen un límite de intentos en memoria del proceso.
- Los webhooks de Flow, Mercado Pago y WhatsApp escriben un log en JSON, sin el texto del mensaje, el token de pago ni el access token. Si Mercado Pago rechaza una llamada, el log anota el código HTTP y los campos `message` y `cause` de la respuesta, sin cabeceras, access token ni otros secretos. El de Mercado Pago no usa CSRF, igual que el de Flow, y tiene límite de intentos. Si `SENTRY_DSN` está vacío, el reporte a Sentry no hace nada.
- Administración (`ADMIN_EMAILS`) lista empresas, uso del mes, costo estimado de tokens y el estado de cada suscripción. Suspender detiene los agentes y conserva los datos. También muestra los correos del simulador, con el enlace para confirmar el correo o cambiar la clave.
- Al crear la cuenta se pide confirmar el correo. El aviso del panel no bloquea el uso. Las cuentas del seed de demostración ya quedan confirmadas. En Ingresar, «¿Olvidaste tu contraseña?» manda un enlace de un solo uso que dura una hora. Hay un límite de intentos por IP y por correo. Cambiar la contraseña cierra las sesiones anteriores.
- Bóveda (`/panel/boveda`): la empresa guarda accesos de portales cifrados con AES-256-GCM. Hace falta aceptar el texto antes del primer guardado. La lista y el registro no muestran la clave. El modelo solo ve id, nombre, portal y pista de usuario, y solo si la persona pidió ese ingreso. Declarar o pagar pide una confirmación aparte. Sin `CREDENTIALS_MASTER_KEY` no se guarda ni se lee. Ver `docs/BOVEDA.md`.
- El catálogo público está en `/agentes` y `/precios`: qué hace y qué no hace cada agente, el precio neto más IVA, la prueba de 14 días, preguntas frecuentes y el enlace para crear la cuenta. El menú de la portada apunta ahí.

```
Sitio y panel
    |
    v
Acciones del servidor  -- filtran por empresa de la sesión
    |
    +--> Postgres
    +--> Reglas (conocimiento, lista, límites)
    +--> xAI si hay XAI_API_KEY; si no, simulador
    +--> Flow o Mercado Pago si hay claves; si no, prueba local y pago de prueba
    +--> WhatsApp Cloud API si hay token y número vinculado
```

## Despliegue en Vercel y Postgres

1. Crea una base en Neon (u otro Postgres administrado). Copia la URL con pooler a `DATABASE_URL` y la URL directa a `DIRECT_URL`. Si el proveedor no usa pooler, pon la misma URL en las dos.
2. En Vercel, importa el repositorio y define todas las variables de `.env.example`. `SESSION_SECRET` de al menos 32 caracteres. `APP_URL` con la URL pública (`https://tu-dominio.cl`), sin barra final.
3. El build (`vercel.json` y `npm run build`) corre `prisma generate`, después `prisma migrate deploy` y al final `next build`. Las migraciones tienen que poder conectar durante el build.
4. En Meta, la URL de devolución es `https://tu-dominio.cl/api/whatsapp`. El token de verificación es `WHATSAPP_VERIFY_TOKEN`.
5. En Flow (sandbox o producción), las claves van en `FLOW_API_KEY` y `FLOW_SECRET_KEY`. El plan avisa los pagos a `https://tu-dominio.cl/api/flow/confirmacion`. Mercado Pago, si lo usas, va en `MERCADOPAGO_ACCESS_TOKEN` y `MERCADOPAGO_WEBHOOK_SECRET`. El aviso es `https://tu-dominio.cl/api/mercadopago/webhook`.
6. Revisa `GET /api/health`. Responde `{ "ok": true, "base": "ok" }` cuando la base contesta. Las opciones gratis de uptime están en `docs/MONITOREO.md`.
7. En Administración (correos de `ADMIN_EMAILS`) vincula cada empresa con su id de número y, si hace falta, suspéndela. Sin ese vínculo el webhook no sabe a qué agente entregar el mensaje.
8. Sin `XAI_API_KEY`, `FLOW_API_KEY`, `WHATSAPP_TOKEN`, `SENTRY_DSN` o `RESEND_API_KEY` el panel sigue en modo simulado y no sale ningún aviso externo. Los correos de la demo se leen en Administración.
9. El apagado de computadores quietos no usa el cron de Vercel. `.github/workflows/computer-idle.yml` está programado cada 5 minutos y también se puede disparar a mano. El cron no corre hasta que la variable de GitHub `COMPUTER_IDLE_ENABLED` valga exactamente `true`; si no está, el trabajo se salta y no manda un fallo. Cuando corre, llama a `GET /api/cron/computer-idle` con el secret `CRON_SECRET`. La URL sale de `vars.APP_URL` (para pasar después a `ia-bot.cl`); si esa variable no está, usa `https://brazo-derecho.vercel.app`. Si corre y falta el secret, el workflow falla. Un disparo manual corre aunque la variable no esté. `COMPUTER_FEATURE_ENABLED` sigue apagado salvo que valga exactamente `true`, y además el id de la empresa tiene que estar en `COMPUTER_ENABLED_ORGS`. Si esa lista falta o está vacía, no entra nadie. El alta de las tres empresas de prueba está en `docs/enroll-plan.md`.

## Scripts

```bash
npm test                 # pruebas unitarias, sin base
npm run test:integration # aislamiento entre empresas; necesita Postgres
npm run typecheck
npm run lint
npm run desactivar:demo  # suspende las cuentas demo; usa DATABASE_URL y no borra datos
npm run build            # migra y construye; necesita DATABASE_URL y DIRECT_URL
npm run test:e2e         # Playwright: registro, prueba, chat y administración, más un proyecto móvil (360–414 px) que guarda capturas en artifacts/mobile. Corre después del build.
```

El comando de seed vive en `prisma.config.ts`, que también carga `.env`. Prisma CLI lo usa en `npm run db:seed` y al resetear la base.

## Qué falta para el primer cobro en serio

- Revisión legal de términos, privacidad y el contrato de tratamiento (Ley 21.719). El aviso en `/privacidad` es un borrador: los campos entre corchetes siguen marcados.
- Boleta o factura electrónica.
- Confirmar con xAI el uso comercial de la API antes de salir del sandbox.

Los textos de `/terminos` y `/privacidad` son borradores, no un contrato.
