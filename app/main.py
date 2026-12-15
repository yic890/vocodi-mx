"""Servidor principal FastAPI para VozCoDi MX (PyMEs Comida, Gasolineras y Combis)."""

from contextlib import asynccontextmanager
import asyncio
from collections import OrderedDict
import csv
from datetime import datetime, timezone
import html as html_lib
from io import StringIO
import json
import re
from typing import Any
import unicodedata

import edge_tts
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.ai_scanner import parse_manual_menu_text, scan_menu_cascade
from app.config import BASE_DIR, get_settings
from app.database import (
    CDMX_TZ,
    add_product,
    cancel_order_record,
    create_order_record,
    deactivate_product,
    get_daily_summary,
    get_order_by_folio,
    init_storage,
    list_orders,
    list_products,
    next_folio_and_ref,
    record_webhook_and_mark_paid,
    update_order_pey_data,
)
from app.pey_client import (
    PeyApiError,
    create_codi_push,
    create_codi_qr,
    get_bank_account_detail,
    render_qr_data_url,
    verify_standard_webhook,
)

STATIC_DIR = BASE_DIR / "static"


class ConnectionManager:
    """Administra clientes WebSocket conectados en tiempo real (bocina/mostrador/AR)."""

    def __init__(self) -> None:
        self.active: list[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.active.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self.active:
            self.active.remove(ws)

    async def broadcast(self, event: str, data: dict[str, Any]) -> None:
        message = json.dumps({"event": event, "data": data}, ensure_ascii=False)
        dead: list[WebSocket] = []
        for ws in list(self.active):
            try:
                await ws.send_text(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


ws_manager = ConnectionManager()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    init_storage(settings)
    yield


app = FastAPI(title="Yeiya Pay", version="1.2.0", lifespan=lifespan)
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class ProductCreate(BaseModel):
    mode: str = Field(..., pattern="^(comida|gasolinera|combi)$")
    name: str = Field(..., min_length=1, max_length=80)
    description: str = Field(default="", max_length=180)
    price: float = Field(..., gt=0)
    badge: str = Field(default="", max_length=30)


class OrderItem(BaseModel):
    product_id: int | None = None
    name: str = Field(..., min_length=1, max_length=80)
    price: float = Field(..., gt=0)
    qty: int = Field(default=1, ge=1, le=100)


class OrderCreate(BaseModel):
    mode: str = Field(..., pattern="^(comida|gasolinera|combi)$")
    station_label: str = Field(default="", max_length=60)
    customer_name: str = Field(default="", max_length=50)
    staff_name: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=120)
    items: list[OrderItem] = Field(..., min_length=1)
    payment_method: str = Field(default="qr", pattern="^(qr|push)$")
    phone_number: str = Field(default="", max_length=20)
    expiration: int = Field(default=600, ge=60, le=3600)


class ManualMenuInput(BaseModel):
    raw_text: str = Field(..., min_length=3)
    save_to_catalog: bool = True


def _sanitize_codi_concept(raw: str) -> str:
    """Limpia emojis y símbolos raros para cumplir con formato limpio de CoDi (máx. 40 caracteres)."""
    normalized = unicodedata.normalize("NFKD", raw).encode("ascii", "ignore").decode("ascii")
    cleaned = re.sub(r"[^A-Za-z0-9 #\-\./]", " ", normalized)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return (cleaned or "Cobro CoDi")[:40]


def _build_order_concept(body: OrderCreate, num_ref: str) -> str:
    cust = body.customer_name.strip()
    desc = body.note.strip() or (body.items[0].name if body.items else "")
    if body.mode == "gasolinera":
        base = f"{body.station_label or 'Bomba'} #{num_ref}"
        if cust:
            base += f" {cust}"
    elif body.mode == "combi":
        base = f"Boleto #{num_ref} {body.station_label or ''}"
        if cust:
            base += f" {cust}"
    else:
        parts = [f"#{num_ref}"]
        if cust:
            parts.append(cust)
        if desc:
            parts.append(desc)
        base = " ".join(parts)
    return _sanitize_codi_concept(base)


def build_voice_announcement(order: dict[str, Any]) -> str:
    """Construye la frase exacta que cantará la app/bocina al confirmarse el webhook."""
    amt = float(order["amount"])
    amt_str = f"{int(amt)}" if amt.is_integer() else f"{amt:.2f}"
    mode = order["mode"]
    station = order.get("station_label") or ""
    cust = order.get("customer_name") or ""
    cust_part = f" de {cust}" if cust else ""

    if mode == "gasolinera":
        bomba = station or "Bomba asignada"
        return f"{bomba} pagó {amt_str} pesos{cust_part}, favor de despachar."
    if mode == "combi":
        destino = station or "tramo autorizado"
        return f"Boleto {order['num_ref']} pagado por {amt_str} pesos{cust_part}, {destino}."
    return f"Pago confirmado de {amt_str} pesos{cust_part}. Orden {order['num_ref']}."


@app.get("/", response_class=HTMLResponse)
async def serve_home() -> HTMLResponse:
    index_file = STATIC_DIR / "index.html"
    if not index_file.exists():
        return HTMLResponse("<h1>VozCoDi MX</h1><p>Falta static/index.html</p>")
    return HTMLResponse(index_file.read_text(encoding="utf-8"))


@app.get("/manifest.json")
async def serve_manifest() -> Response:
    manifest_file = STATIC_DIR / "manifest.json"
    if not manifest_file.exists():
        raise HTTPException(status_code=404, detail="manifest.json no encontrado")
    return Response(manifest_file.read_text(encoding="utf-8"), media_type="application/manifest+json")


@app.get("/service-worker.js")
async def serve_sw() -> Response:
    sw_file = STATIC_DIR / "service-worker.js"
    if not sw_file.exists():
        raise HTTPException(status_code=404, detail="service-worker.js no encontrado")
    return Response(sw_file.read_text(encoding="utf-8"), media_type="application/javascript")


@app.get("/api/health")
async def health_check() -> dict[str, Any]:
    settings = get_settings()
    ai_providers = []
    if settings.gemini_api_key:
        ai_providers.append("gemini")
    if settings.cerebras_api_key:
        ai_providers.append("cerebras")
    if settings.nvidia_api_key:
        ai_providers.append("nvidia")

    return {
        "status": "ok",
        "db_backend": "supabase" if settings.use_supabase else "sqlite",
        "pey_api_key_configured": bool(settings.pey_api_key),
        "pey_webhook_secret_configured": bool(settings.pey_webhook_secret),
        "pey_bank_account_id_configured": bool(settings.pey_bank_account_id),
        "ai_providers": ai_providers,
    }


ALLOWED_TTS_VOICES = {
    "dalia": "es-MX-DaliaNeural",
    "jorge": "es-MX-JorgeNeural",
}
_TTS_CACHE: OrderedDict[tuple[str, str], bytes] = OrderedDict()


@app.get("/api/tts")
async def synthesize_voice(
    text: str = Query(..., min_length=1, max_length=320),
    voice: str = Query("dalia"),
) -> Response:
    """Genera audio MP3 neuronal en español de México usando edge-tts (con caché en memoria)."""
    voice_id = ALLOWED_TTS_VOICES.get(voice.lower(), "es-MX-DaliaNeural")
    clean_text = text.strip()
    cache_key = (voice_id, clean_text)

    if cache_key in _TTS_CACHE:
        _TTS_CACHE.move_to_end(cache_key)
        return Response(content=_TTS_CACHE[cache_key], media_type="audio/mpeg")

    try:
        communicate = edge_tts.Communicate(clean_text, voice_id)
        chunks: list[bytes] = []

        async def _collect() -> bytes:
            async for item in communicate.stream():
                if item.get("type") == "audio":
                    chunks.append(item["data"])
            return b"".join(chunks)

        audio_bytes = await asyncio.wait_for(_collect(), timeout=4.5)
        if not audio_bytes:
            raise HTTPException(status_code=503, detail="TTS sin audio generado")

        _TTS_CACHE[cache_key] = audio_bytes
        if len(_TTS_CACHE) > 60:
            _TTS_CACHE.popitem(last=False)

        return Response(content=audio_bytes, media_type="audio/mpeg")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"TTS neuronal no disponible: {exc}")


@app.get("/api/app-qr")
async def app_qr_code(request: Request, url: str = "") -> dict[str, Any]:
    """Genera un código QR en PNG base64 para abrir e instalar la PWA en el celular."""
    target = url.strip() or str(request.base_url).rstrip("/")
    return {"url": target, "qr_image": render_qr_data_url(target)}


@app.get("/api/pey/accounts")
async def pey_accounts() -> Any:
    settings = get_settings()
    if not settings.pey_api_key:
        raise HTTPException(status_code=400, detail={"message": "Falta configurar PEY_API_KEY en las variables."})

    if not settings.pey_bank_account_id:
        return {
            "ok": True,
            "configured_by_id": False,
            "message": "Cuenta vinculada directo a tu API Key en portal.pey.mx.",
            "accounts": [],
        }

    try:
        data = await get_bank_account_detail(
            settings.pey_api_base,
            settings.pey_api_key,
            settings.pey_bank_account_id,
        )
        return {"ok": True, "configured_by_id": True, "accounts": [data] if isinstance(data, dict) else data}
    except PeyApiError as exc:
        raise HTTPException(status_code=exc.status_code, detail={"message": exc.message, "pey": exc.detail})


@app.get("/api/products")
async def api_list_products(mode: str | None = None) -> dict[str, Any]:
    settings = get_settings()
    return {"products": list_products(settings, mode=mode)}


@app.post("/api/products")
async def api_add_product(body: ProductCreate) -> dict[str, Any]:
    settings = get_settings()
    created = add_product(
        settings,
        mode=body.mode,
        name=body.name,
        description=body.description,
        price=body.price,
        badge=body.badge,
    )
    return {"product": created}


@app.delete("/api/products/{product_id}")
async def api_delete_product(product_id: int) -> dict[str, Any]:
    settings = get_settings()
    ok = deactivate_product(settings, product_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    return {"deleted": True}


@app.post("/api/menu/scan")
async def api_scan_menu(
    file: UploadFile = File(...),
    save_to_catalog: bool = Form(True),
) -> dict[str, Any]:
    settings = get_settings()
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="La imagen está vacía.")

    result = await scan_menu_cascade(raw_bytes, file.content_type or "image/jpeg", settings)
    saved_items: list[dict[str, Any]] = []
    if save_to_catalog and result["items"]:
        for item in result["items"]:
            saved_items.append(
                add_product(
                    settings,
                    mode="comida",
                    name=item["name"],
                    description=item["description"],
                    price=item["price"],
                    badge="Escaneado IA",
                )
            )
    result["saved_items"] = saved_items
    return result


@app.post("/api/menu/import-text")
async def api_import_menu_text(body: ManualMenuInput) -> dict[str, Any]:
    settings = get_settings()
    parsed = parse_manual_menu_text(body.raw_text)
    if not parsed:
        raise HTTPException(
            status_code=400,
            detail="Usa el formato: Nombre | Descripción | Precio (ej. Quesadilla | Con queso Oaxaca | 28)",
        )
    saved: list[dict[str, Any]] = []
    if body.save_to_catalog:
        for item in parsed:
            saved.append(
                add_product(
                    settings,
                    mode="comida",
                    name=item["name"],
                    description=item["description"],
                    price=item["price"],
                    badge="Carta",
                )
            )
    return {"items": parsed, "saved_items": saved}


@app.post("/api/orders")
async def api_create_order(body: OrderCreate) -> dict[str, Any]:
    settings = get_settings()
    total = round(sum(float(i.price) * int(i.qty) for i in body.items), 2)
    if total <= 0:
        raise HTTPException(status_code=400, detail="El monto total debe ser mayor a cero.")

    folio, num_ref = next_folio_and_ref(settings)
    concept = _build_order_concept(body, num_ref)
    items_dump = [i.model_dump() for i in body.items]

    order = create_order_record(
        settings,
        folio=folio,
        num_ref=num_ref,
        mode=body.mode,
        station_label=body.station_label,
        items=items_dump,
        amount=total,
        concept=concept,
        payment_method=body.payment_method,
        phone_number=body.phone_number,
        customer_name=body.customer_name,
        staff_name=body.staff_name,
        note=body.note,
    )

    try:
        if body.payment_method == "qr":
            pey_res = await create_codi_qr(
                api_base=settings.pey_api_base,
                api_key=settings.pey_api_key,
                amount=total,
                concept=concept,
                num_ref=num_ref,
                expiration=body.expiration,
                bank_account_id=settings.pey_bank_account_id,
            )
            order = update_order_pey_data(
                settings,
                folio=folio,
                pey_id=pey_res["pey_id"],
                qr_string=pey_res["qr_string"],
                qr_image=pey_res["qr_image"],
                status="PENDING",
            )
        else:
            pey_res = await create_codi_push(
                api_base=settings.pey_api_base,
                api_key=settings.pey_api_key,
                amount=total,
                phone_number=body.phone_number,
                concept=concept,
                num_ref=num_ref,
                expiration=body.expiration,
                bank_account_id=settings.pey_bank_account_id,
            )
            order = update_order_pey_data(
                settings,
                folio=folio,
                pey_id=pey_res["pey_id"],
                status="PENDING",
            )
    except PeyApiError as exc:
        order = update_order_pey_data(
            settings,
            folio=folio,
            status="ERROR",
            error_message=exc.message,
        )
        raise HTTPException(
            status_code=exc.status_code,
            detail={"message": exc.message, "order": order, "pey": exc.detail},
        )

    await ws_manager.broadcast("order_created", {"order": order})
    return {"order": order}


@app.get("/api/orders")
async def api_list_orders(limit: int = 30) -> dict[str, Any]:
    settings = get_settings()
    return {"orders": list_orders(settings, limit=limit)}


@app.get("/api/orders/{folio}")
async def api_get_order(folio: str) -> dict[str, Any]:
    settings = get_settings()
    order = get_order_by_folio(settings, folio=folio)
    if not order:
        raise HTTPException(status_code=404, detail="Orden no encontrada")
    return {"order": order}


def _format_cdmx_datetime(iso_str: str) -> str:
    if not iso_str:
        return "-"
    try:
        dt = datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(CDMX_TZ).strftime("%d/%m/%Y %H:%M:%S hrs (CDMX)")
    except Exception:
        return iso_str


@app.get("/recibo/{folio}", response_class=HTMLResponse)
async def public_verifiable_receipt(folio: str) -> HTMLResponse:
    """Comprobante digital público verificado directamente desde la base de datos."""
    settings = get_settings()
    order = get_order_by_folio(settings, folio=folio)
    if not order:
        return HTMLResponse(
            "<html><body style='font-family:sans-serif;text-align:center;padding:3rem'>"
            "<h2>Comprobante no encontrado</h2><p>El folio solicitado no existe en Yeiya Pay.</p>"
            "</body></html>",
            status_code=404,
        )

    esc = html_lib.escape
    status = str(order.get("status") or "PENDING").upper()
    is_paid = status == "PAID"
    badge_bg = "#dcfce7" if is_paid else "#fef3c7" if status == "PENDING" else "#fee2e2"
    badge_fg = "#166534" if is_paid else "#92400e" if status == "PENDING" else "#991b1b"
    status_label = "PAGO VERIFICADO" if is_paid else "PENDIENTE DE PAGO" if status == "PENDING" else status

    items_rows = "".join(
        f"<tr><td style='padding:8px 0;border-bottom:1px solid #ede9fe'>{int(i.get('qty', 1))}x {esc(str(i.get('name', 'Consumo')))}</td>"
        f"<td style='padding:8px 0;border-bottom:1px solid #ede9fe;text-align:right;font-weight:600'>${float(i.get('price', 0)) * int(i.get('qty', 1)):,.2f}</td></tr>"
        for i in order.get("items", [])
    )
    paid_date = _format_cdmx_datetime(order.get("paid_at") or order.get("created_at") or "")
    customer_line = f"<div><strong>Cliente:</strong> {esc(order['customer_name'])}</div>" if order.get("customer_name") else ""
    staff_line = f"<div><strong>Atendió:</strong> {esc(order['staff_name'])}</div>" if order.get("staff_name") else ""
    note_line = f"<div><strong>Nota:</strong> {esc(order['note'])}</div>" if order.get("note") else ""
    txn_line = f"<div><strong>ID Pey / CoDi:</strong> <code>{esc(order['transaction_id'])}</code></div>" if order.get("transaction_id") else ""

    page = f"""<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Comprobante {esc(order['folio'])} · Yeiya Pay</title>
  <style>
    body {{ margin:0; font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif; background:#faf8ff; color:#1e1b4b; padding:1.25rem; display:grid; place-items:center; min-height:100vh; }}
    .card {{ background:#fff; border:1px solid #ede9fe; border-radius:24px; max-width:420px; width:100%; padding:1.5rem; box-shadow:0 18px 40px rgba(109,40,217,0.08); }}
    .top {{ display:flex; justify-content:space-between; align-items:center; gap:.5rem; margin-bottom:1rem; }}
    .brand {{ font-weight:800; font-size:1.05rem; color:#5b21b6; }}
    .badge {{ background:{badge_bg}; color:{badge_fg}; padding:6px 12px; border-radius:999px; font-size:.75rem; font-weight:800; }}
    .amount {{ font-size:2.2rem; font-weight:800; margin:.25rem 0 .9rem; color:#1e1b4b; }}
    .meta {{ font-size:.86rem; color:#4c1d95; background:#f5f3ff; padding:.85rem; border-radius:14px; display:grid; gap:.35rem; }}
    table {{ width:100%; border-collapse:collapse; margin:1rem 0; font-size:.9rem; }}
    .foot {{ font-size:.78rem; color:#6b7280; text-align:center; margin-top:1rem; line-height:1.45; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div class="brand">Yeiya Pay · CoDi®</div>
      <div class="badge">{status_label}</div>
    </div>
    <div style="font-size:.82rem;color:#6b7280">Folio oficial: <strong>{esc(order['folio'])}</strong></div>
    <div class="amount">${float(order['amount']):,.2f} <span style="font-size:1rem;font-weight:600">MXN</span></div>
    <div class="meta">
      <div><strong>Giro / Referencia:</strong> {esc(order.get('station_label') or order['mode'])}</div>
      {customer_line}
      {staff_line}
      {note_line}
      <div><strong>Fecha:</strong> {esc(paid_date)}</div>
      <div><strong>Comisión bancaria:</strong> $0.00 MXN (CoDi)</div>
      {txn_line}
    </div>
    <table>{items_rows}</table>
    <div class="foot">Comprobante consultado en vivo desde el servidor de Yeiya Pay.<br/>Los pagos solo figuran como verificados cuando Pey confirma la firma criptográfica del webhook.</div>
  </div>
</body>
</html>"""
    return HTMLResponse(page)


@app.post("/api/orders/{folio}/cancel")
async def api_cancel_order(folio: str) -> dict[str, Any]:
    settings = get_settings()
    ok, order, msg = cancel_order_record(settings, folio=folio)
    if not order:
        raise HTTPException(status_code=404, detail=msg)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"cancelled": True, "order": order}


@app.post("/webhooks/pey")
async def pey_webhook(request: Request) -> JSONResponse:
    """Recibe y verifica criptográficamente las notificaciones de pago de Pey."""
    settings = get_settings()
    raw_body = await request.body()
    headers = dict(request.headers)

    try:
        verified_payload = verify_standard_webhook(raw_body, headers, settings.pey_webhook_secret)
    except PeyApiError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Firma de webhook inválida: {exc}")

    webhook_id = headers.get("webhook-id") or str(verified_payload.get("transactionId") or "")
    event_type = str(verified_payload.get("type") or "")

    if event_type not in {"codi.qr.payment_received", "codi.pn.payment_received"}:
        return JSONResponse({"received": True, "ignored_event": event_type})

    pey_id = str(verified_payload.get("codiQrId") or verified_payload.get("codiPnId") or "")
    num_ref = str(verified_payload.get("numRef") or "")
    transaction_id = str(verified_payload.get("transactionId") or "")
    amount = float(verified_payload.get("amount") or 0)

    already_processed, updated_order, note = record_webhook_and_mark_paid(
        settings=settings,
        webhook_id=webhook_id,
        event_type=event_type,
        pey_id=pey_id,
        num_ref=num_ref,
        transaction_id=transaction_id,
        amount=amount,
        payload=verified_payload,
    )

    if already_processed:
        return JSONResponse({"received": True, "duplicate": True, "note": note})

    if updated_order and updated_order.get("status") == "PAID":
        announcement = build_voice_announcement(updated_order)
        await ws_manager.broadcast(
            "order_paid",
            {"order": updated_order, "announcement": announcement},
        )

    return JSONResponse({"received": True, "note": note, "order_status": updated_order.get("status") if updated_order else None})


@app.get("/api/corte-dia")
async def api_daily_summary(date: str | None = None, format: str = "json"):
    settings = get_settings()
    summary = get_daily_summary(settings, date_prefix=date)

    if format.lower() == "csv":
        out = StringIO()
        writer = csv.writer(out)
        writer.writerow(["Folio", "Modo", "Estacion/Destino", "Concepto", "Metodo", "Monto MXN", "Transaccion Pey", "Fecha Pago"])
        for o in summary["paid_orders"]:
            writer.writerow([
                o["folio"],
                o["mode"],
                o["station_label"],
                o["concept"],
                o["payment_method"],
                f"{float(o['amount']):.2f}",
                o["transaction_id"],
                o["paid_at"],
            ])
        return PlainTextResponse(
            out.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": f"attachment; filename=corte-{summary['date']}.csv"},
        )

    return summary


@app.websocket("/ws/live")
async def websocket_live(ws: WebSocket) -> None:
    await ws_manager.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)
