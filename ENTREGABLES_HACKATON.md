# ENTREGABLES LISTOS PARA COPIAR Y PEGAR — HACKATÓN MÉXICO 2026

> **Nota importante antes de enviar:** Revisa que los enlaces de tu Demo Pública, Video y Repositorio funcionen en modo incógnito, y completa cualquier campo marcado entre `[corchetes]` con tus datos finales.

---

## 1. Nombre y Descripción del Proyecto (Máximo 500 palabras — ~310 palabras)

**Nombre del proyecto:** Yeiya Pay

**Descripción:**
En México, millones de micro-negocios informales (como puestos de quesadillas o taquerías), unidades de transporte público (combis) y estaciones de servicio enfrentan las mismas barreras para cobrar digitalmente: no cuentan con terminales bancarias, pierden entre 3.5% y 4% en comisiones de tarjeta, sufren fraudes con capturas de pantalla falsas de SPEI y, en muchos casos, no pueden soltar sus labores o usar celulares en áreas restringidas para revisar si ya cayó un pago.

**Yeiya Pay** es una aplicación web instalable (PWA) con backend Python/FastAPI desplegada en Railway, persistencia en la nube con Supabase y cascada multimodal de IA que convierte cualquier celular o computadora conectada a una bocina en un punto de cobro instantáneo sin comisiones mediante **CoDi® y la API de Pey**, adaptado a tres sectores sobre un mismo motor:

1. **Puestos de Comida y PyMEs (con Vista de Realidad Aumentada):** El dueño toma una foto a su carta impresa o cartulina y la IA extrae precios y descripciones automáticamente. Incluye una **Vista AR sobre cámara en vivo** enfocada en mostrar exclusivamente tarjetas flotantes de precio con descripción y botones directos de pago CoDi (QR dinámico y Push), además de caja táctil rápida por folios únicos (`ORD-101`, etc.) para evitar confusiones entre clientes.
2. **Gasolineras (Despacho Seguro con Bocina):** El sistema opera desde la zona segura de caja conectado a una bocina de isla. Al confirmarse el cobro ligado a una bomba específica, la bocina anuncia automáticamente por voz neural: *"Bomba 4 pagó X pesos, favor de despachar"*.
3. **Combis / Transporte Público:** Genera boletos digitales con folio único y tarifa bloqueada dentro del QR dinámico por tramo/kilómetro para evitar que el pasajero pague de menos.

**Cómo utiliza la API de Pey y evita fraudes:**
El backend autenticado con Bearer Token genera códigos **QR CoDi dinámicos** (`POST /codi/qr`) y **notificaciones Push CoDi** (`POST /codi/pn`). Al liquidarse el pago vía Banxico/SPEI, Pey envía un webhook en tiempo real (`/webhooks/pey`) verificado criptográficamente con **Standard Webhooks** (`standardwebhooks`), valida que no exista subpago (`amount < orden`), dispara WebSockets hacia la interfaz y la bocina, actualiza el **corte de caja diario**, genera un **comprobante público verificable en servidor** (`/recibo/{folio}`) para eliminar capturas de pantalla editadas por WhatsApp, y calcula el ahorro real frente a terminales tradicionales. Además, incluye una guía paso a paso para dueños que aún no tienen cuenta bancaria.

---

## 2. Instrucciones para Probar el Proyecto (Máximo 1,000 palabras)

1. **Abrir la Demo Pública en Railway:** Ingresar a `[PEGA AQUÍ TU URL DE RAILWAY, ej. https://web-production-xxxx.up.railway.app]` (funciona en computadora y celular; también se puede instalar como PWA desde el menú o botón QR superior).
2. **Activar la bocina/voz:** En la barra superior derecha, elegir voz (**Dalia** o **Jorge**) y hacer clic en **"Silencio"** para cambiarlo a **"Bocina Activa"** y habilitar el audio en tiempo real. *(Opcional: probar el selector de 3 temas visuales: Lavanda + Negro, Morado + Negro o Lavanda Pastel).*
3. **Verificar el motor en los 3 usos:**
   * **Pestaña "Puesto de Comida":**
     * Seleccionar uno o más productos (por ejemplo, *"Prueba Real 1 Centavo"* de `$0.01 MXN` o armar una cuenta) o hacer clic en **"Abrir Vista AR (Precios + CoDi)"** para ver las tarjetas flotantes de precio y descripción sobre la cámara en vivo junto con los botones de pago CoDi.
     * Presionar **"Cobrar con QR CoDi"** *(recomendado para prueba inmediata; **CoDi Push** vía `POST /codi/pn` también está disponible ingresando un celular de 10 dígitos que tenga CoDi activo en su banco)*.
   * **Pestaña "Gasolinera":**
     * Elegir una bomba (ej. `Bomba 4`), seleccionar un monto (o `Prueba Bomba $0.01`) y presionar **"Cobrar con QR CoDi"**.
   * **Pestaña "Combi / Ruta":**
     * Escribir el destino, seleccionar tarifa por tramo (o `Prueba Pasaje $0.01`) y generar el QR con monto bloqueado.
4. **Completar un pago real CoDi:**
   * Abrir una aplicación bancaria mexicana con CoDi habilitado, ir a **CoDi → Pagar** y escanear el código QR mostrado en pantalla.
   * En pocos segundos, el backend recibe el webhook firmado desde Pey (`/webhooks/pey`), verifica la firma con `Standard Webhooks`, cambia el estado de la orden de `PENDING` a `PAID`, muestra la palomita confirmada, habilita el enlace verificable `/recibo/{folio}` (y envío por WhatsApp) y **emite el anuncio por voz** indicando el folio o bomba pagada.
5. **Revisar Guía y Corte de Caja:**
   * En **"Cuenta y Ahorro"**, revisar la guía de apertura de cuenta bancaria, el detalle de cuenta conectada en Pey y la calculadora interactiva de ahorro.
   * En **"Corte del Día"**, verificar el total acumulado, escuchar el corte hablado con **"Escuchar corte por voz"** y descargar el CSV.

---

## 3. Declaración de Componentes Previos y Herramientas de Terceros

* **Infraestructura de pagos:** API CoDi de **Pey** (`https://api.pey.mx`) y librería oficial **`standardwebhooks`** para verificación criptográfica de webhooks.
* **Backend y librerías Python:** `FastAPI`, `Uvicorn`, `HTTPX`, `QRCode` / `Pillow`, `edge-tts` (síntesis neural de voz en español de México), `python-dotenv`, base de datos dual `Supabase (PostgreSQL REST)` / `SQLite3`, hospedado en **Railway**.
* **Inteligencia Artificial:** Cascada multimodal con **Google Gemini (`gemini-3.8-flash`) → Cerebras (`qwen-3.8-27b`) → NVIDIA NIM (`nvidia/nemotron-3.5-super-vl-120b-a12b`)** para extracción opcional de precios desde fotografía de cartas físicas; asistencia de IA durante el desarrollo para estructuración de código y pruebas.
* **Frontend (PWA):** HTML5, CSS3 (glassmorphism y 3 temas persistentes) y JavaScript puro instalable como Progressive Web App (`manifest.json` + `service-worker.js`), usando `MediaDevices getUserMedia` para cámara en Vista AR, `WebSockets` para tiempo real, `edge-tts` y `Web Speech API` como respaldo de voz.
* **Todo el código de aplicación** (`app/`, `static/`, `tests/`) fue desarrollado sustancialmente durante el periodo del Hackatón México 2026.

---

## 4. Guion para el Video Demostrativo (Máximo 3 minutos)

* **0:00 – 0:25 | El Problema en México:**
  * *"En México, millones de puestos de comida, combis y gasolineras no pueden usar terminales bancarias por comisiones del 3.5% al 4%, sufren capturas falsas de SPEI y no pueden revisar el celular mientras despachan o cocinan. Presentamos **Yeiya Pay**: un solo motor sobre CoDi y Pey con 0% comisión, comprobante verificable y confirmación por voz."*
* **0:25 – 1:15 | Uso 1: Puesto de Comida + Vista AR + Guía para Dueños:**
  * Muestra brevemente la pestaña **"Cuenta y Ahorro"** (guía para abrir cuenta + calculadora).
  * Entra a **"Puesto de Comida"**, abre **"Vista AR"** (muestra cámara en vivo con tarjetas solo de precio y descripción + botones CoDi).
  * Activa la bocina arriba (**Dalia** o **Jorge**), selecciona `$0.01`, genera el **QR CoDi real con Pey**.
* **1:15 – 2:10 | Pago Real en Vivo + Reacción por Webhook + Comprobante (LA PARTE MÁS IMPORTANTE):**
  * Graba en vivo tu celular abriendo tu app del banco, escaneando el QR de `$0.01` en pantalla y autorizando el pago.
  * Espera 2–3 segundos sin cortar el video: se ve la pantalla cambiar sola a **`PAID`**, se escucha la voz cantando el pago confirmado y puedes abrir el **Comprobante Verificable (`/recibo/{folio}`)**.
* **2:10 – 2:45 | Uso 2 y 3 (Gasolinera con Bocina + Combi por Tramos) + Corte del Día:**
  * Cambia a **Gasolinera**, muestra `Bomba 4` y cómo opera desde oficina conectada a bocina (y si quieres, haz ahí la segunda prueba real de `$0.01` para que la bocina diga *"Bomba 4 pagó 0.01 pesos, favor de despachar"*).
  * Muestra **Combi / Ruta** (monto bloqueado por tramo) y **Corte del Día** con el pago ya sumado y lectura por voz.
* **2:45 – 3:00 | Cierre:**
  * *"Un solo motor, cero comisiones, sin capturas falsas y listo para cualquier negocio en México con CoDi y Pey."*

---

## 5. Lista Final de Integrantes
* `[Tu nombre completo]` — `[Tu rol, ej. Desarrollo Full-Stack, Arquitectura y Diseño de Producto]`
