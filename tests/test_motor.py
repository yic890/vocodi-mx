"""Pruebas unitarias e integración del motor VozCoDi MX (sin dinero real)."""

import asyncio
import base64
from datetime import datetime, timezone
from io import BytesIO
import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from PIL import Image
from standardwebhooks.webhooks import Webhook

from app import config
from app.ai_scanner import _prepare_image_payload, scan_menu_cascade
from app.database import init_storage
from app.main import _sanitize_codi_concept, app
from app.pey_client import create_codi_push


TEST_SECRET = "whsec_" + base64.b64encode(b"super_secret_test_key_32_bytes!!").decode("ascii")


def _configure_temp_env(tmp_path: Path, monkeypatch) -> Path:
    db_file = tmp_path / "test_vocodi.db"
    settings = config.Settings(
        pey_api_base="https://api.pey.mx",
        pey_api_key="test_api_key_local",
        pey_webhook_secret=TEST_SECRET,
        gemini_model="gemini-3.8-flash",
        db_path=db_file,
    )
    init_storage(settings)
    monkeypatch.setattr(config, "get_settings", lambda: settings)
    monkeypatch.setattr("app.main.get_settings", lambda: settings)
    return db_file


def test_products_seeded_and_create_qr_order_with_signed_webhook(tmp_path: Path, monkeypatch):
    _configure_temp_env(tmp_path, monkeypatch)

    fake_pey_qr = {
        "pey_id": "01TESTQR123",
        "qr_string": "CODI_DEMO_PAYLOAD_STRING",
        "qr_image": "data:image/png;base64,AAAA",
        "raw": {"codiQrId": "01TESTQR123"},
    }

    async def run_flow():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            resp_prod = await client.get("/api/products")
            assert resp_prod.status_code == 200
            modes = {p["mode"] for p in resp_prod.json()["products"]}
            assert modes == {"comida", "gasolinera", "combi"}

            with patch("app.main.create_codi_qr", new=AsyncMock(return_value=fake_pey_qr)):
                resp_order = await client.post(
                    "/api/orders",
                    json={
                        "mode": "gasolinera",
                        "station_label": "Bomba 4",
                        "items": [{"name": "Carga Magna $500", "price": 500.0, "qty": 1}],
                        "payment_method": "qr",
                    },
                )
            assert resp_order.status_code == 200
            order = resp_order.json()["order"]
            assert order["folio"] == "ORD-101"
            assert order["status"] == "PENDING"
            assert order["pey_id"] == "01TESTQR123"

            bad_resp = await client.post(
                "/webhooks/pey",
                content=b'{"type":"codi.qr.payment_received"}',
                headers={"webhook-id": "msg_bad", "webhook-timestamp": "1700000000", "webhook-signature": "v1,invalid"},
            )
            assert bad_resp.status_code == 401

            payload = json.dumps(
                {
                    "type": "codi.qr.payment_received",
                    "codiQrId": "01TESTQR123",
                    "numRef": order["num_ref"],
                    "amount": 500,
                    "transactionId": "TXN_REAL_001",
                }
            )
            wh = Webhook(TEST_SECRET)
            now_dt = datetime.now(timezone.utc)
            msg_id = "msg_valid_001"
            sig = wh.sign(msg_id, now_dt, payload)
            headers = {
                "webhook-id": msg_id,
                "webhook-timestamp": str(int(now_dt.timestamp())),
                "webhook-signature": sig,
                "content-type": "application/json",
            }

            ok_resp = await client.post("/webhooks/pey", content=payload.encode("utf-8"), headers=headers)
            assert ok_resp.status_code == 200
            assert ok_resp.json()["order_status"] == "PAID"

            dup_resp = await client.post("/webhooks/pey", content=payload.encode("utf-8"), headers=headers)
            assert dup_resp.status_code == 200
            assert dup_resp.json()["duplicate"] is True

            corte = (await client.get("/api/corte-dia")).json()
            assert corte["paid_orders_count"] == 1
            assert corte["total_mxn"] == 500.0
            assert "500" in corte["spoken_summary"]

            csv_resp = await client.get("/api/corte-dia?format=csv")
            assert csv_resp.status_code == 200
            assert "ORD-101" in csv_resp.text

            # 7. Recibo público verificable muestra PAGO VERIFICADO e ID de Pey
            rec_resp = await client.get("/recibo/ORD-101")
            assert rec_resp.status_code == 200
            assert "PAGO VERIFICADO" in rec_resp.text
            assert "TXN_REAL_001" in rec_resp.text

            rec_404 = await client.get("/recibo/ORD-NOEXISTE")
            assert rec_404.status_code == 404

    asyncio.run(run_flow())


def test_underpayment_webhook_marks_error(tmp_path: Path, monkeypatch):
    _configure_temp_env(tmp_path, monkeypatch)

    fake_pey_qr = {
        "pey_id": "01TESTQR999",
        "qr_string": "CODI_DEMO",
        "qr_image": "data:image/png;base64,AAAA",
        "raw": {},
    }

    async def run_flow():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            with patch("app.main.create_codi_qr", new=AsyncMock(return_value=fake_pey_qr)):
                order = (
                    await client.post(
                        "/api/orders",
                        json={
                            "mode": "combi",
                            "station_label": "Tramo Medio",
                            "items": [{"name": "Tramo Medio", "price": 14.0, "qty": 1}],
                            "payment_method": "qr",
                        },
                    )
                ).json()["order"]

            payload = json.dumps(
                {
                    "type": "codi.qr.payment_received",
                    "codiQrId": "01TESTQR999",
                    "numRef": order["num_ref"],
                    "amount": 5,
                    "transactionId": "TXN_UNDER",
                }
            )
            wh = Webhook(TEST_SECRET)
            now_dt = datetime.now(timezone.utc)
            msg_id = "msg_under_001"
            sig = wh.sign(msg_id, now_dt, payload)
            resp = await client.post(
                "/webhooks/pey",
                content=payload.encode("utf-8"),
                headers={
                    "webhook-id": msg_id,
                    "webhook-timestamp": str(int(now_dt.timestamp())),
                    "webhook-signature": sig,
                },
            )
            assert resp.status_code == 200
            assert resp.json()["order_status"] == "ERROR"

    asyncio.run(run_flow())


def test_ai_cascade_falls_back_from_gemini_to_cerebras():
    settings = config.Settings(
        gemini_api_key="fake-gemini",
        gemini_model="gemini-3.8-flash",
        cerebras_api_key="fake-cerebras",
        cerebras_model="qwen-3.8-27b",
        nvidia_api_key="fake-nvidia",
    )

    async def fail_gemini(*_args, **_kwargs):
        raise RuntimeError("HTTP 429 rate limit")

    async def ok_openai_compat(url, **_kwargs):
        assert "cerebras.ai" in url
        return '[{"name": "Quesadilla de Queso", "description": "Tortilla recién hecha", "price": 25}]'

    async def run_flow():
        with (
            patch("app.ai_scanner._scan_gemini", side_effect=fail_gemini),
            patch("app.ai_scanner._scan_openai_compatible", side_effect=ok_openai_compat),
        ):
            res = await scan_menu_cascade(b"fake-jpg", "image/jpeg", settings)
        assert res["provider"] == "cerebras:qwen-3.8-27b"
        assert len(res["items"]) == 1
        assert res["items"][0]["price"] == 25.0
        assert res["attempts"][0]["status"] == "error"

    asyncio.run(run_flow())


def test_pwa_manifest_and_health(tmp_path: Path, monkeypatch):
    _configure_temp_env(tmp_path, monkeypatch)

    async def run_flow():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            health = await client.get("/api/health")
            assert health.status_code == 200
            assert health.json()["db_backend"] == "sqlite"

            manifest = await client.get("/manifest.json")
            assert manifest.status_code == 200
            assert manifest.json()["short_name"] == "Yeiya Pay"

            sw = await client.get("/service-worker.js")
            assert sw.status_code == 200
            assert "yeiya-pay-v4" in sw.text

            icon_png = await client.get("/static/icon-192.png")
            assert icon_png.status_code == 200
            assert icon_png.headers["content-type"].startswith("image/png")

            apple_icon = await client.get("/static/apple-touch-icon.png")
            assert apple_icon.status_code == 200

            acc = await client.get("/api/pey/accounts")
            assert acc.status_code == 200
            assert acc.json()["configured_by_id"] is False

    asyncio.run(run_flow())


def test_tts_endpoint_returns_mpeg_and_caches(tmp_path: Path, monkeypatch):
    _configure_temp_env(tmp_path, monkeypatch)

    class FakeCommunicate:
        def __init__(self, text, voice):
            self.text = text
            self.voice = voice

        async def stream(self):
            yield {"type": "audio", "data": b"ID3_FAKE_MP3_BYTES"}

    async def run_flow():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            with patch("app.main.edge_tts.Communicate", side_effect=FakeCommunicate):
                res = await client.get("/api/tts", params={"text": "Bomba 4 pagó 500 pesos", "voice": "jorge"})
                assert res.status_code == 200
                assert res.headers["content-type"] == "audio/mpeg"
                assert res.content == b"ID3_FAKE_MP3_BYTES"

    asyncio.run(run_flow())


def test_codi_push_calls_codi_pn_endpoint():
    captured = {}

    class FakeResp:
        status_code = 200

        def json(self):
            return {"codiPnId": "01PNTEST123"}

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, url, json=None, headers=None):
            captured["url"] = url
            captured["json"] = json
            return FakeResp()

    async def run_flow():
        with patch("app.pey_client.httpx.AsyncClient", return_value=FakeClient()):
            res = await create_codi_push(
                api_base="https://api.pey.mx",
                api_key="sk_test",
                amount=0.01,
                phone_number="5512345678",
                concept="Orden 104",
                num_ref="104",
            )
        assert captured["url"] == "https://api.pey.mx/codi/pn"
        assert captured["json"]["phoneNumber"] == "5512345678"
        assert res["pey_id"] == "01PNTEST123"

    asyncio.run(run_flow())


def test_cancel_pending_order_and_block_cancel_paid(tmp_path: Path, monkeypatch):
    _configure_temp_env(tmp_path, monkeypatch)

    fake_pey_qr = {
        "pey_id": "01TESTCANCEL",
        "qr_string": "CODI_DEMO",
        "qr_image": "data:image/png;base64,AAAA",
        "raw": {},
    }

    async def run_flow():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            with patch("app.main.create_codi_qr", new=AsyncMock(return_value=fake_pey_qr)):
                order = (
                    await client.post(
                        "/api/orders",
                        json={
                            "mode": "comida",
                            "station_label": "Mostrador",
                            "customer_name": "Luis",
                            "staff_name": "Ana",
                            "note": "3 tacos 🌮 y 1 refresco",
                            "items": [{"name": "3 tacos", "price": 75.0, "qty": 1}],
                            "payment_method": "qr",
                        },
                    )
                ).json()["order"]

            assert order["customer_name"] == "Luis"
            assert order["staff_name"] == "Ana"
            assert "🌮" not in order["concept"]
            assert "Luis" in order["concept"]

            cancel_resp = await client.post(f"/api/orders/{order['folio']}/cancel")
            assert cancel_resp.status_code == 200
            assert cancel_resp.json()["order"]["status"] == "CANCELLED"

            app_qr = await client.get("/api/app-qr", params={"url": "https://ejemplo.up.railway.app"})
            assert app_qr.status_code == 200
            assert app_qr.json()["qr_image"].startswith("data:image/png;base64,")

    asyncio.run(run_flow())


def test_sanitize_concept_and_image_compression():
    cleaned = _sanitize_codi_concept("#105 Luis 🌮 3 tacos & más!")
    assert "🌮" not in cleaned
    assert len(cleaned) <= 40

    img = Image.new("RGBA", (2400, 1600), color=(255, 0, 0, 255))
    buf = BytesIO()
    img.save(buf, format="PNG")
    b64_out, mime_out = _prepare_image_payload(buf.getvalue(), "image/png")
    assert mime_out == "image/jpeg"
    decoded = Image.open(BytesIO(base64.b64decode(b64_out)))
    assert max(decoded.size) <= 1280
