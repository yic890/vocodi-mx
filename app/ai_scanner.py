"""Escáner inteligente de cartas/menús con cascada IA: Gemini -> Cerebras -> NVIDIA."""

import base64
from io import BytesIO
import json
import re
from typing import Any
import httpx
from PIL import Image

from app.config import Settings


MENU_PROMPT = (
    "Eres un asistente para puestos de comida y taquerías en México. "
    "Lee esta foto de una carta, cartel, lona o menú escrito a mano. "
    "Extrae los productos con su nombre, una descripción muy corta (máximo 10 palabras) "
    "y su precio numérico en pesos mexicanos. "
    "Responde ÚNICAMENTE con un arreglo JSON válido con el formato: "
    '[{"name": "...", "description": "...", "price": 25.0}]. '
    "No inventes platillos que no estén en la imagen."
)


def _prepare_image_payload(image_bytes: bytes, mime_type: str) -> tuple[str, str]:
    """Reduce fotos pesadas de celular a máximo 1280px JPEG para evitar errores en APIs de visión."""
    try:
        with Image.open(BytesIO(image_bytes)) as img:
            rgb = img.convert("RGB")
            rgb.thumbnail((1280, 1280))
            out = BytesIO()
            rgb.save(out, format="JPEG", quality=85, optimize=True)
            return base64.b64encode(out.getvalue()).decode("ascii"), "image/jpeg"
    except Exception:
        return base64.b64encode(image_bytes).decode("ascii"), mime_type or "image/jpeg"


async def scan_menu_cascade(
    image_bytes: bytes,
    mime_type: str,
    settings: Settings,
) -> dict[str, Any]:
    """Intenta extraer platillos en cascada: Gemini -> Cerebras -> NVIDIA."""
    attempts: list[dict[str, Any]] = []
    b64_img, clean_mime = _prepare_image_payload(image_bytes, mime_type)

    providers: list[tuple[str, Any]] = []
    if settings.gemini_api_key:
        providers.append(
            (
                f"gemini:{settings.gemini_model}",
                lambda: _scan_gemini(b64_img, clean_mime, settings.gemini_api_key, settings.gemini_model),
            )
        )
    if settings.cerebras_api_key:
        providers.append(
            (
                f"cerebras:{settings.cerebras_model}",
                lambda: _scan_openai_compatible(
                    url="https://api.cerebras.ai/v1/chat/completions",
                    api_key=settings.cerebras_api_key,
                    model=settings.cerebras_model,
                    b64_img=b64_img,
                    mime_type=clean_mime,
                ),
            )
        )
    if settings.nvidia_api_key:
        providers.append(
            (
                f"nvidia:{settings.nvidia_model}",
                lambda: _scan_openai_compatible(
                    url="https://integrate.api.nvidia.com/v1/chat/completions",
                    api_key=settings.nvidia_api_key,
                    model=settings.nvidia_model,
                    b64_img=b64_img,
                    mime_type=clean_mime,
                ),
            )
        )

    if not providers:
        return {
            "provider": "none",
            "items": [],
            "attempts": [],
            "warning": (
                "No hay ninguna API Key de IA configurada en .env (GEMINI_API_KEY, CEREBRAS_API_KEY o NVIDIA_API_KEY). "
                "Puedes agregar cualquiera o usar el formulario manual."
            ),
        }

    for label, runner in providers:
        try:
            raw_text = await runner()
            cleaned = _normalize_items(_extract_json_array(raw_text))
            if cleaned:
                attempts.append({"provider": label, "status": "ok", "count": len(cleaned)})
                return {"provider": label, "items": cleaned, "attempts": attempts, "warning": ""}
            attempts.append({"provider": label, "status": "empty"})
        except Exception as exc:
            attempts.append({"provider": label, "status": "error", "detail": str(exc)[:180]})

    return {
        "provider": "cascade_exhausted",
        "items": [],
        "attempts": attempts,
        "warning": "Ningún proveedor de la cascada pudo extraer platillos de la imagen. Prueba con una foto más clara o carga manual.",
    }


async def _scan_gemini(b64_img: str, mime_type: str, api_key: str, model_name: str) -> str:
    """Consulta la API REST de Google Gemini con imagen inline."""
    model = model_name or "gemini-3.8-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "contents": [
            {
                "parts": [
                    {"text": MENU_PROMPT},
                    {"inline_data": {"mime_type": mime_type, "data": b64_img}},
                ]
            }
        ]
    }
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(url, json=payload)
    if resp.status_code >= 400:
        raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:160]}")
    data = resp.json()
    return str(data["candidates"][0]["content"]["parts"][0]["text"])


async def _scan_openai_compatible(
    url: str,
    api_key: str,
    model: str,
    b64_img: str,
    mime_type: str,
) -> str:
    """Consulta APIs multimodales compatibles con OpenAI (Cerebras / NVIDIA NIM)."""
    data_uri = f"data:{mime_type};base64,{b64_img}"
    payload = {
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": MENU_PROMPT},
                    {"type": "image_url", "image_url": {"url": data_uri}},
                ],
            }
        ],
        "max_tokens": 1024,
        "temperature": 0.1,
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    async with httpx.AsyncClient(timeout=35.0) as client:
        resp = await client.post(url, json=payload, headers=headers)
    if resp.status_code >= 400:
        raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:160]}")
    data = resp.json()
    return str(data["choices"][0]["message"]["content"])


def parse_manual_menu_text(raw_text: str) -> list[dict[str, Any]]:
    """Convierte líneas de texto rápido ('Quesadilla | Tortilla a mano | 25') a productos."""
    items: list[dict[str, Any]] = []
    for line in raw_text.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = [p.strip() for p in re.split(r"\s*[|;-]\s*", line) if p.strip()]
        if len(parts) >= 2:
            price_match = re.search(r"(\d+(?:\.\d{1,2})?)", parts[-1])
            if not price_match:
                continue
            price = float(price_match.group(1))
            name = parts[0]
            desc = parts[1] if len(parts) >= 3 else "Precio directo del puesto"
            items.append({"name": name, "description": desc, "price": price})
    return items


def _normalize_items(parsed: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Valida nombre, descripción corta y precio positivo."""
    cleaned: list[dict[str, Any]] = []
    for entry in parsed:
        name = str(entry.get("name", "")).strip()
        desc = str(entry.get("description", "")).strip()
        try:
            price = round(float(entry.get("price", 0)), 2)
        except (TypeError, ValueError):
            continue
        if name and price > 0:
            cleaned.append({"name": name, "description": desc, "price": price})
    return cleaned


def _extract_json_array(text: str) -> list[dict[str, Any]]:
    """Extrae el primer arreglo JSON válido dentro de texto libre."""
    match = re.search(r"\[.*\]", text, re.DOTALL)
    if not match:
        return []
    try:
        parsed = json.loads(match.group(0))
        return parsed if isinstance(parsed, list) else []
    except json.JSONDecodeError:
        return []
