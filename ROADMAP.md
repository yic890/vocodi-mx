# ROADMAP — VozCoDi MX (Sprint Hackatón México 2026)

**Meta:** Tener el producto corriendo en URL pública con pagos reales de `$0.01 MXN`, video de máximo 3 minutos y entrega registrada en `https://pey.build/` antes del **15 de diciembre de 2026 a las 23:59 (hora CDMX)**.

---

## Fase 1 — Configuración y Primera Prueba Real (Hoy, 14 dic · 1 a 2 horas)
1. En `portal.pey.mx`:
   - Ir a **Finanzas → CoDi** y confirmar que tienes agregada la cuenta de prueba preautorizada (`012180015826225713` — Ramón Orraca Lascurain) en estado **`ACTIVE`** (sin borrar tu CLABE real si ya la metiste).
   - Ir a **Desarrollador**: copiar tu `PEY_API_KEY`, activar tu **Webhook** apuntando a tu URL pública (`https://tu-url/webhooks/pey`) y copiar el `PEY_WEBHOOK_SECRET` (`whsec_...`).
2. Copiar `.env.example` como `.env` en `C:\Users\LENOVO\.gemini\antigravity\scratch\vocodi-mx\.env` y pegar tus llaves reales (opcionalmente agregar `GEMINI_API_KEY` gratuita de Google AI Studio para el escáner de cartas).
3. Levantar el servidor local y exponerlo temporalmente con **ngrok** o **Cloudflare Tunnel** (`cloudflared tunnel --url http://localhost:8000`) para probar que el endpoint `/webhooks/pey` recibe la notificación real de Pey al pagar `$0.01 MXN` desde tu app bancaria.

## Fase 2 — Pruebas de los 3 Giros + Vista AR + Bocina (Mañana 15 dic · mañana, 2 a 3 horas)
1. **Puesto de Comida:**
   - Probar el alta manual de un platillo y/o el **Escáner de Carta con IA** con una foto real.
   - Abrir **"Abrir Vista AR (Precios + CoDi)"** y comprobar que se ven únicamente las tarjetas de **precio + descripción** sobre la cámara en vivo junto con los botones de pago CoDi.
   - Generar cobro de prueba de `$0.01 MXN`, pagarlo con tu banco y comprobar que la app cambia a verde y canta: *"Pago confirmado..."*.
2. **Gasolinera (Bocina en Despacho):**
   - Seleccionar `Bomba 4`, seleccionar `Prueba Bomba $0.01` (o `$500` visual en UI y `$0.01` para el pago real).
   - Activar **"🔊 Activar Bocina / Voz"**, pagar el QR y confirmar que la bocina dice: *"Bomba 4 pagó 0.01 pesos, favor de despachar"*.
3. **Combi / Transporte:**
   - Elegir destino, seleccionar `Prueba Pasaje $0.01` y comprobar el boleto sellado por folio.
4. **Corte del Día + Calculadora + Guía de Cuenta:**
   - Revisar la pestaña **Corte del Día**, escuchar el resumen por voz y descargar el `.csv`.

## Fase 3 — Despliegue de Demo Pública (Mañana 15 dic · tarde, 1 a 2 horas)
1. Subir el proyecto a un repositorio **GitHub** (verificando con `git status` que `.env` y `vocodi.db` NO se suban).
2. Desplegar gratis en **Render** (`Web Service`, runtime Python, Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`) cargando las variables de entorno en el panel de Render.
3. Actualizar la URL del Webhook en `portal.pey.mx` hacia `https://tu-app.onrender.com/webhooks/pey`.
4. Probar una transacción real de `$0.01` directamente contra la URL pública en producción.

## Fase 4 — Video Demo (< 3 minutos) y Entrega en `pey.build` (Mañana 15 dic · antes de las 21:00 h)
1. Grabar pantalla + celular (con audio encendido para que se escuche la bocina/voz) siguiendo el guion de `ENTREGABLES_HACKATON.md`.
2. Subir el video en YouTube (oculto/público) o Loom/Drive con acceso libre.
3. Registrar y enviar todo en `https://pey.build/` **al menos 2–3 horas antes de las 23:59** para evitar saturación de última hora.
