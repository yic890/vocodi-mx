"""Cliente oficial para la API de CoDi de Pey (https://api.pey.mx) y Standard Webhooks."""

import base64
from io import BytesIO
from typing import Any
import httpx
import qrcode
from standardwebhooks.webhooks import Webhook


class PeyApiError(Exception):
    """Error controlado al comunicarse con la API de Pey."""

    def __init__(self, message: str, status_code: int = 400, detail: Any = None):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.detail = detail


def render_qr_data_url(qr_string: str) -> str:
    """Genera localmente una imagen PNG base64 a partir de qrString si es necesario."""
    if not qr_string:
        return ""
    qr = qrcode.QRCode(version=1, box_size=8, border=2)
    qr.add_data(qr_string)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0f172a", back_color="#ffffff")
    buffer = BytesIO()
    img.save(buffer, format="PNG")
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def normalize_qr_image(raw_image: str | None, qr_string: str) -> str:
    """Normaliza la imagen base64 de Pey o la genera desde qrString."""
    if raw_image:
        if raw_image.startswith("data:image"):
            return raw_image
        return f"data:image/png;base64,{raw_image}"
    if qr_string:
        return render_qr_data_url(qr_string)
    return ""


async def get_bank_account_detail(api_base: str, api_key: str, bank_account_id: str) -> Any:
    """Consulta una cuenta bancaria específica por ID (GET /bank-account/:id)."""
    if not api_key:
        raise PeyApiError("Falta configurar PEY_API_KEY en el archivo .env", status_code=400)
    if not bank_account_id:
        return None

    headers = {"Authorization": f"Bearer {api_key}"}
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(f"{api_base}/bank-account/{bank_account_id}", headers=headers)
        if resp.status_code >= 400:
            raise PeyApiError(
                f"Pey respondió {resp.status_code} al consultar la cuenta bancaria {bank_account_id}.",
                status_code=resp.status_code,
                detail=_safe_json(resp),
            )
        return _safe_json(resp)


async def create_codi_qr(
    api_base: str,
    api_key: str,
    amount: float,
    concept: str,
    num_ref: str,
    expiration: int = 600,
    bank_account_id: str = "",
) -> dict[str, Any]:
    """Solicita un código QR CoDi dinámico en https://api.pey.mx/codi/qr."""
    if not api_key:
        raise PeyApiError(
            "Falta PEY_API_KEY en tu archivo .env. Agrégala para generar cobros reales en Pey.",
            status_code=400,
        )

    payload: dict[str, Any] = {
        "amount": round(float(amount), 2),
        "concept": concept[:40],
        "expiration": int(expiration),
        "numRef": str(num_ref),
        "generateImage": True,
    }
    if bank_account_id:
        payload["bankAccountId"] = bank_account_id

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(f"{api_base}/codi/qr", json=payload, headers=headers)

    data = _safe_json(resp)
    if resp.status_code >= 400:
        raise PeyApiError(
            f"Error al crear QR CoDi en Pey ({resp.status_code}). Verifica que tu cuenta ligada esté ACTIVE.",
            status_code=resp.status_code,
            detail=data,
        )

    qr_string = str(data.get("qrString") or data.get("qrCode") or "")
    qr_image = normalize_qr_image(data.get("qrImage"), qr_string)
    pey_id = str(data.get("codiQrId") or data.get("id") or "")

    return {
        "pey_id": pey_id,
        "qr_string": qr_string,
        "qr_image": qr_image,
        "raw": data,
    }


async def create_codi_push(
    api_base: str,
    api_key: str,
    amount: float,
    phone_number: str,
    concept: str,
    num_ref: str,
    expiration: int = 600,
    bank_account_id: str = "",
) -> dict[str, Any]:
    """Envía una notificación push CoDi en https://api.pey.mx/codi/pn."""
    if not api_key:
        raise PeyApiError(
            "Falta PEY_API_KEY en tu archivo .env. Agrégala para enviar cobros Push en Pey.",
            status_code=400,
        )

    clean_phone = "".join(ch for ch in phone_number if ch.isdigit())
    if len(clean_phone) != 10:
        raise PeyApiError("El número celular para CoDi Push debe tener exactamente 10 dígitos.", status_code=400)

    payload: dict[str, Any] = {
        "amount": round(float(amount), 2),
        "phoneNumber": clean_phone,
        "concept": concept[:40],
        "expiration": int(expiration),
        "numRef": str(num_ref),
    }
    if bank_account_id:
        payload["bankAccountId"] = bank_account_id

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(f"{api_base}/codi/pn", json=payload, headers=headers)

    data = _safe_json(resp)
    if resp.status_code >= 400:
        pey_msg = ""
        if isinstance(data, dict):
            pey_msg = str(data.get("message") or data.get("error") or "")
        extra = f" Detalle Pey: {pey_msg}" if pey_msg else ""
        raise PeyApiError(
            f"Error al enviar CoDi Push en Pey ({resp.status_code}). Verifica que tu cuenta esté ACTIVE y el teléfono tenga CoDi.{extra}",
            status_code=resp.status_code,
            detail=data,
        )

    pey_id = str(data.get("codiPnId") or data.get("pushNotificationId") or data.get("id") or "")
    return {"pey_id": pey_id, "raw": data}


def verify_standard_webhook(raw_body: bytes, headers: dict[str, str], webhook_secret: str) -> dict[str, Any]:
    """Verifica criptográficamente la firma Standard Webhooks enviada por Pey."""
    if not webhook_secret:
        raise PeyApiError("Falta PEY_WEBHOOK_SECRET en el archivo .env", status_code=500)

    normalized_headers = {k.lower(): v for k, v in headers.items()}
    wh = Webhook(webhook_secret)
    body_str = raw_body.decode("utf-8")
    return wh.verify(body_str, normalized_headers)


def _safe_json(resp: httpx.Response) -> Any:
    """Devuelve JSON si es válido o texto plano."""
    try:
        return resp.json()
    except Exception:
        return {"raw_text": resp.text}
