# Yeiya Pay

**PWA + Motor unificado** de cobros digitales con **CoDi® + API de Pey** para tres sectores en México:
1. **Puestos de Comida / PyMEs:** Escáner de carta con cascada IA (`Gemini -> Cerebras -> NVIDIA`) + **Vista AR** (solo tarjetas de precio con descripción + botones CoDi) + caja rápida por folios únicos.
2. **Gasolineras:** Cobros ligados por bomba desde oficina segura hacia bocina de despacho.
3. **Combis / Transporte:** Tarifas por tramo/km selladas dentro del QR dinámico + boletos con folio único.

Incluye guía para dueños sin cuenta bancaria, calculadora de ahorro CoDi vs terminal, confirmación hablada en tiempo real con voz neural (**Microsoft Edge TTS** `Dalia`/`Jorge` + fallback Web Speech API) vía **Standard Webhooks** + WebSockets, comprobante público verificable (`/recibo/{folio}`), 3 temas visuales configurables, persistencia dual (**Supabase HTTPS** o **SQLite local**) y corte de caja diario (JSON + CSV + voz).

## Instalación y ejecución local (Windows PowerShell)
```powershell
cd C:\Users\LENOVO\.gemini\antigravity\scratch\vocodi-mx
Copy-Item .env.example .env
# Edita .env con PEY_API_KEY, PEY_WEBHOOK_SECRET y tus llaves de IA (Gemini / Cerebras / NVIDIA)
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```
Abre `http://localhost:8000` en Chrome o Edge (en celular/HTTPS permite instalarlo como PWA).

## Base de datos en la nube con Supabase (recomendado para producción)
1. Crea un proyecto gratuito en [supabase.com](https://supabase.com).
2. Ve a **SQL Editor**, pega el contenido de `supabase_schema.sql` y ejecútalo.
3. En **Project Settings → API**, copia `Project URL` (`SUPABASE_URL`) y la llave `service_role` (`SUPABASE_SERVICE_ROLE_KEY`).
4. Agrégalas en `.env` (y en **Variables** de Railway). Si se dejan vacías, la app usa SQLite local automáticamente.

## Despliegue rápido en Railway
1. Sube esta carpeta a GitHub (verifica que `.env` y `vocodi.db` estén ignorados por `.gitignore`).
2. En [railway.app](https://railway.app) crea un proyecto conectado al repositorio (usa `Procfile` para arrancar `uvicorn`).
3. Carga las variables de `.env` en **Variables**, genera tu dominio público en **Networking** y apunta el Webhook de `portal.pey.mx` a `https://TU-APP.up.railway.app/webhooks/pey`.

## Pruebas automatizadas
```powershell
.\.venv\Scripts\python.exe -m pytest -v
```
