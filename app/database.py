"""Capa de persistencia dual: Supabase REST (HTTPS) si está configurado, o SQLite local."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
from typing import Any, Iterator
from zoneinfo import ZoneInfo

import httpx

from app.config import Settings

try:
    CDMX_TZ = ZoneInfo("America/Mexico_City")
except Exception:
    CDMX_TZ = timezone(timedelta(hours=-6))

DEFAULT_PRODUCTS = [
    ("comida", "Quesadilla de Chicharrón", "Tortilla hecha a mano con queso Oaxaca y salsa verde", 28.0, "Puesto"),
    ("comida", "Gordita de Requesón", "Masa dorada al comal rellena de requesón y epazote", 30.0, "Comal"),
    ("comida", "Taco de Suadero", "Doble tortilla, suadero suave, cilantro y cebolla", 22.0, "Taquería"),
    ("comida", "Agua de Horchata 1L", "Horchata natural fría con canela", 35.0, "Bebida"),
    ("comida", "Prueba Real 1 Centavo", "Producto simbólico para probar cobro real CoDi en vivo", 0.01, "Prueba"),
    ("gasolinera", "Carga Magna $200", "Gasolina regular 87 octanos", 200.0, "Magna"),
    ("gasolinera", "Carga Magna $500", "Gasolina regular 87 octanos", 500.0, "Magna"),
    ("gasolinera", "Carga Premium $500", "Gasolina alto octanaje 91 octanos", 500.0, "Premium"),
    ("gasolinera", "Carga Diésel $800", "Diésel ultra bajo azufre", 800.0, "Diésel"),
    ("gasolinera", "Prueba Bomba $0.01", "Prueba real de activación de bocina en despacho", 0.01, "Prueba"),
    ("combi", "Parada Corta (0-4 km)", "Tarifa mínima urbana primer tramo", 10.0, "Tramo 1"),
    ("combi", "Tramo Medio (4-10 km)", "Hasta zona centro o transbordo metro", 14.0, "Tramo 2"),
    ("combi", "Ruta Completa (+10 km)", "Recorrido completo hasta base o terminal", 18.0, "Tramo 3"),
    ("combi", "Prueba Pasaje $0.01", "Prueba real de boleto sellado CoDi", 0.01, "Prueba"),
]


def utc_now_iso() -> str:
    """Devuelve marca de tiempo UTC en formato ISO-8601."""
    return datetime.now(timezone.utc).isoformat()


def cdmx_today_str() -> str:
    """Devuelve la fecha actual YYYY-MM-DD en hora de Ciudad de México."""
    return datetime.now(CDMX_TZ).strftime("%Y-%m-%d")


def _to_cdmx_date(iso_str: str) -> str:
    """Convierte un timestamp ISO a fecha YYYY-MM-DD en zona horaria CDMX."""
    if not iso_str:
        return ""
    try:
        normalized = iso_str.replace("Z", "+00:00")
        dt = datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(CDMX_TZ).strftime("%Y-%m-%d")
    except Exception:
        return str(iso_str)[:10]


def _hydrate_order(row: dict[str, Any]) -> dict[str, Any]:
    """Deserializa items_json y metadatos (cliente, mesero, nota) manteniendo compatibilidad."""
    raw = row.get("items_json") or "[]"
    row["customer_name"] = ""
    row["staff_name"] = ""
    row["note"] = ""
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            row["items"] = parsed
        elif isinstance(parsed, dict):
            row["items"] = parsed.get("items") or []
            row["customer_name"] = str(parsed.get("customer_name") or "")
            row["staff_name"] = str(parsed.get("staff_name") or "")
            row["note"] = str(parsed.get("note") or "")
        else:
            row["items"] = []
    except json.JSONDecodeError:
        row["items"] = []
    return row


def _supabase_headers(settings: Settings, prefer: str = "return=representation") -> dict[str, str]:
    return {
        "apikey": settings.supabase_key,
        "Authorization": f"Bearer {settings.supabase_key}",
        "Content-Type": "application/json",
        "Prefer": prefer,
    }


def _sb_request(
    settings: Settings,
    method: str,
    table: str,
    params: dict[str, str] | None = None,
    json_body: Any = None,
) -> Any:
    """Ejecuta una petición HTTP hacia Supabase PostgREST."""
    url = f"{settings.supabase_url}/rest/v1/{table}"
    with httpx.Client(timeout=15.0) as client:
        resp = client.request(method, url, headers=_supabase_headers(settings), params=params, json=json_body)
    if resp.status_code >= 400:
        raise RuntimeError(f"Supabase error {resp.status_code}: {resp.text[:200]}")
    if not resp.text:
        return []
    return resp.json()


@contextmanager
def _sqlite_conn(db_path: Path) -> Iterator[sqlite3.Connection]:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_storage(settings: Settings) -> None:
    """Inicializa el backend configurado (Supabase o SQLite) y carga catálogo base si está vacío."""
    if settings.use_supabase:
        existing = _sb_request(settings, "GET", "products", params={"select": "id", "limit": "1"})
        if not existing:
            now = utc_now_iso()
            rows = [
                {
                    "mode": m,
                    "name": n,
                    "description": d,
                    "price": p,
                    "badge": b,
                    "active": 1,
                    "created_at": now,
                }
                for (m, n, d, p, b) in DEFAULT_PRODUCTS
            ]
            _sb_request(settings, "POST", "products", json_body=rows)
        return

    with _sqlite_conn(settings.db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                mode TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                price REAL NOT NULL,
                badge TEXT NOT NULL DEFAULT '',
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                folio TEXT NOT NULL UNIQUE,
                num_ref TEXT NOT NULL,
                mode TEXT NOT NULL,
                station_label TEXT NOT NULL DEFAULT '',
                items_json TEXT NOT NULL,
                amount REAL NOT NULL,
                concept TEXT NOT NULL,
                payment_method TEXT NOT NULL,
                phone_number TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'PENDING',
                pey_id TEXT NOT NULL DEFAULT '',
                transaction_id TEXT NOT NULL DEFAULT '',
                qr_string TEXT NOT NULL DEFAULT '',
                qr_image TEXT NOT NULL DEFAULT '',
                error_message TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                paid_at TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS webhook_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                webhook_id TEXT NOT NULL UNIQUE,
                event_type TEXT NOT NULL,
                pey_id TEXT NOT NULL DEFAULT '',
                num_ref TEXT NOT NULL DEFAULT '',
                amount REAL NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL,
                received_at TEXT NOT NULL
            );
            """
        )
        count = conn.execute("SELECT COUNT(*) AS c FROM products").fetchone()["c"]
        if count == 0:
            now = utc_now_iso()
            conn.executemany(
                """
                INSERT INTO products (mode, name, description, price, badge, active, created_at)
                VALUES (?, ?, ?, ?, ?, 1, ?)
                """,
                [(m, n, d, p, b, now) for (m, n, d, p, b) in DEFAULT_PRODUCTS],
            )


def list_products(settings: Settings, mode: str | None = None) -> list[dict[str, Any]]:
    """Lista productos activos filtrados opcionalmente por modo."""
    if settings.use_supabase:
        params = {"select": "*", "active": "eq.1", "order": "mode.asc,id.asc"}
        if mode:
            params["mode"] = f"eq.{mode}"
        return list(_sb_request(settings, "GET", "products", params=params))

    with _sqlite_conn(settings.db_path) as conn:
        if mode:
            rows = conn.execute(
                "SELECT * FROM products WHERE active = 1 AND mode = ? ORDER BY id ASC",
                (mode,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM products WHERE active = 1 ORDER BY mode ASC, id ASC"
            ).fetchall()
        return [dict(r) for r in rows]


def add_product(
    settings: Settings,
    mode: str,
    name: str,
    description: str,
    price: float,
    badge: str = "",
) -> dict[str, Any]:
    """Inserta un producto o tarifa en el catálogo."""
    now = utc_now_iso()
    if settings.use_supabase:
        created = _sb_request(
            settings,
            "POST",
            "products",
            json_body={
                "mode": mode,
                "name": name.strip(),
                "description": description.strip(),
                "price": round(float(price), 2),
                "badge": badge.strip(),
                "active": 1,
                "created_at": now,
            },
        )
        return created[0]

    with _sqlite_conn(settings.db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO products (mode, name, description, price, badge, active, created_at)
            VALUES (?, ?, ?, ?, ?, 1, ?)
            """,
            (mode, name.strip(), description.strip(), round(float(price), 2), badge.strip(), now),
        )
        row = conn.execute("SELECT * FROM products WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)


def deactivate_product(settings: Settings, product_id: int) -> bool:
    """Desactiva un producto del catálogo."""
    if settings.use_supabase:
        updated = _sb_request(
            settings,
            "PATCH",
            "products",
            params={"id": f"eq.{product_id}"},
            json_body={"active": 0},
        )
        return len(updated) > 0

    with _sqlite_conn(settings.db_path) as conn:
        cur = conn.execute("UPDATE products SET active = 0 WHERE id = ?", (product_id,))
        return cur.rowcount > 0


def next_folio_and_ref(settings: Settings) -> tuple[str, str]:
    """Genera un folio legible (ORD-101) y numRef numérico consecutivo."""
    if settings.use_supabase:
        rows = _sb_request(settings, "GET", "orders", params={"select": "id", "order": "id.desc", "limit": "1"})
        max_id = int(rows[0]["id"]) if rows else 0
        seq = max_id + 101
        return f"ORD-{seq}", str(seq)

    with _sqlite_conn(settings.db_path) as conn:
        row = conn.execute("SELECT COALESCE(MAX(id), 0) AS max_id FROM orders").fetchone()
        seq = int(row["max_id"]) + 101
        return f"ORD-{seq}", str(seq)


def create_order_record(
    settings: Settings,
    folio: str,
    num_ref: str,
    mode: str,
    station_label: str,
    items: list[dict[str, Any]],
    amount: float,
    concept: str,
    payment_method: str,
    phone_number: str = "",
    customer_name: str = "",
    staff_name: str = "",
    note: str = "",
) -> dict[str, Any]:
    """Registra una nueva orden en el almacenamiento activo."""
    now = utc_now_iso()
    packed_items = json.dumps(
        {
            "items": items,
            "customer_name": customer_name.strip(),
            "staff_name": staff_name.strip(),
            "note": note.strip(),
        },
        ensure_ascii=False,
    )
    record = {
        "folio": folio,
        "num_ref": num_ref,
        "mode": mode,
        "station_label": station_label.strip(),
        "items_json": packed_items,
        "amount": round(float(amount), 2),
        "concept": concept.strip(),
        "payment_method": payment_method,
        "phone_number": phone_number.strip(),
        "status": "PENDING",
        "created_at": now,
    }
    if settings.use_supabase:
        created = _sb_request(settings, "POST", "orders", json_body=record)
        return _hydrate_order(created[0])

    with _sqlite_conn(settings.db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO orders (
                folio, num_ref, mode, station_label, items_json, amount, concept,
                payment_method, phone_number, status, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
            """,
            (
                record["folio"],
                record["num_ref"],
                record["mode"],
                record["station_label"],
                record["items_json"],
                record["amount"],
                record["concept"],
                record["payment_method"],
                record["phone_number"],
                record["created_at"],
            ),
        )
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _hydrate_order(dict(row))


def update_order_pey_data(
    settings: Settings,
    folio: str,
    pey_id: str = "",
    qr_string: str = "",
    qr_image: str = "",
    status: str = "PENDING",
    error_message: str = "",
) -> dict[str, Any] | None:
    """Actualiza la orden con la respuesta real obtenida de Pey."""
    if settings.use_supabase:
        updated = _sb_request(
            settings,
            "PATCH",
            "orders",
            params={"folio": f"eq.{folio}"},
            json_body={
                "pey_id": pey_id,
                "qr_string": qr_string,
                "qr_image": qr_image,
                "status": status,
                "error_message": error_message,
            },
        )
        return _hydrate_order(updated[0]) if updated else None

    with _sqlite_conn(settings.db_path) as conn:
        conn.execute(
            """
            UPDATE orders
            SET pey_id = ?, qr_string = ?, qr_image = ?, status = ?, error_message = ?
            WHERE folio = ?
            """,
            (pey_id, qr_string, qr_image, status, error_message, folio),
        )
        row = conn.execute("SELECT * FROM orders WHERE folio = ?", (folio,)).fetchone()
        return _hydrate_order(dict(row)) if row else None


def cancel_order_record(settings: Settings, folio: str) -> tuple[bool, dict[str, Any] | None, str]:
    """Cancela una orden PENDING o ERROR sin tocar órdenes ya pagadas."""
    order = get_order_by_folio(settings, folio)
    if not order:
        return False, None, "Orden no encontrada."
    if order["status"] == "PAID":
        return False, order, "No se puede cancelar una orden ya pagada."

    updated = update_order_pey_data(
        settings,
        folio=folio,
        pey_id=order.get("pey_id", ""),
        qr_string=order.get("qr_string", ""),
        qr_image=order.get("qr_image", ""),
        status="CANCELLED",
        error_message="Cancelada manualmente",
    )
    return True, updated, "Orden cancelada."


def get_order_by_folio(settings: Settings, folio: str) -> dict[str, Any] | None:
    """Obtiene una orden por folio."""
    if settings.use_supabase:
        rows = _sb_request(settings, "GET", "orders", params={"select": "*", "folio": f"eq.{folio}", "limit": "1"})
        return _hydrate_order(rows[0]) if rows else None

    with _sqlite_conn(settings.db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE folio = ?", (folio,)).fetchone()
        return _hydrate_order(dict(row)) if row else None


def list_orders(settings: Settings, limit: int = 40) -> list[dict[str, Any]]:
    """Lista las órdenes más recientes."""
    if settings.use_supabase:
        rows = _sb_request(settings, "GET", "orders", params={"select": "*", "order": "id.desc", "limit": str(limit)})
        return [_hydrate_order(r) for r in rows]

    with _sqlite_conn(settings.db_path) as conn:
        rows = conn.execute("SELECT * FROM orders ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [_hydrate_order(dict(r)) for r in rows]


def record_webhook_and_mark_paid(
    settings: Settings,
    webhook_id: str,
    event_type: str,
    pey_id: str,
    num_ref: str,
    transaction_id: str,
    amount: float,
    payload: dict[str, Any],
) -> tuple[bool, dict[str, Any] | None, str]:
    """Registra el webhook con idempotencia y marca como PAID la orden coincidente."""
    now = utc_now_iso()
    if settings.use_supabase:
        existing = _sb_request(
            settings,
            "GET",
            "webhook_events",
            params={"select": "id", "webhook_id": f"eq.{webhook_id}", "limit": "1"},
        )
        if existing:
            return True, None, "Evento duplicado ignorado por idempotencia."

        _sb_request(
            settings,
            "POST",
            "webhook_events",
            json_body={
                "webhook_id": webhook_id,
                "event_type": event_type,
                "pey_id": pey_id,
                "num_ref": num_ref,
                "amount": float(amount),
                "payload_json": json.dumps(payload, ensure_ascii=False),
                "received_at": now,
            },
        )

        order_row = None
        if pey_id:
            rows = _sb_request(
                settings,
                "GET",
                "orders",
                params={"select": "*", "pey_id": f"eq.{pey_id}", "order": "id.desc", "limit": "1"},
            )
            order_row = rows[0] if rows else None
        if order_row is None and num_ref:
            rows = _sb_request(
                settings,
                "GET",
                "orders",
                params={"select": "*", "num_ref": f"eq.{num_ref}", "order": "id.desc", "limit": "1"},
            )
            order_row = rows[0] if rows else None

        if order_row is None:
            return False, None, "Webhook válido recibido, pero sin orden local asociada."

        expected = float(order_row["amount"])
        if float(amount) + 1e-6 < expected:
            updated = _sb_request(
                settings,
                "PATCH",
                "orders",
                params={"id": f"eq.{order_row['id']}"},
                json_body={
                    "status": "ERROR",
                    "error_message": f"Monto recibido ({amount}) menor al esperado ({expected})",
                },
            )
            return False, _hydrate_order(updated[0]), "Monto menor al esperado."

        updated = _sb_request(
            settings,
            "PATCH",
            "orders",
            params={"id": f"eq.{order_row['id']}"},
            json_body={
                "status": "PAID",
                "transaction_id": transaction_id,
                "paid_at": now,
                "error_message": "",
            },
        )
        return False, _hydrate_order(updated[0]), "Orden marcada como pagada."

    with _sqlite_conn(settings.db_path) as conn:
        existing = conn.execute(
            "SELECT id FROM webhook_events WHERE webhook_id = ?",
            (webhook_id,),
        ).fetchone()
        if existing:
            return True, None, "Evento duplicado ignorado por idempotencia."

        conn.execute(
            """
            INSERT INTO webhook_events (webhook_id, event_type, pey_id, num_ref, amount, payload_json, received_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (webhook_id, event_type, pey_id, num_ref, float(amount), json.dumps(payload, ensure_ascii=False), now),
        )

        order_row = None
        if pey_id:
            order_row = conn.execute(
                "SELECT * FROM orders WHERE pey_id = ? ORDER BY id DESC LIMIT 1",
                (pey_id,),
            ).fetchone()
        if order_row is None and num_ref:
            order_row = conn.execute(
                "SELECT * FROM orders WHERE num_ref = ? ORDER BY id DESC LIMIT 1",
                (str(num_ref),),
            ).fetchone()

        if order_row is None:
            return False, None, "Webhook válido recibido, pero sin orden local asociada."

        expected = float(order_row["amount"])
        if float(amount) + 1e-6 < expected:
            conn.execute(
                "UPDATE orders SET status = 'ERROR', error_message = ? WHERE id = ?",
                (f"Monto recibido ({amount}) menor al esperado ({expected})", order_row["id"]),
            )
            updated = conn.execute("SELECT * FROM orders WHERE id = ?", (order_row["id"],)).fetchone()
            return False, _hydrate_order(dict(updated)), "Monto menor al esperado."

        conn.execute(
            """
            UPDATE orders
            SET status = 'PAID', transaction_id = ?, paid_at = ?, error_message = ''
            WHERE id = ?
            """,
            (transaction_id, now, order_row["id"]),
        )
        updated = conn.execute("SELECT * FROM orders WHERE id = ?", (order_row["id"],)).fetchone()
        return False, _hydrate_order(dict(updated)), "Orden marcada como pagada."


def get_daily_summary(settings: Settings, date_prefix: str | None = None) -> dict[str, Any]:
    """Calcula el corte de caja del día en hora CDMX para los 3 usos y por mesero."""
    target_date = date_prefix or cdmx_today_str()

    if settings.use_supabase:
        all_rows = _sb_request(
            settings,
            "GET",
            "orders",
            params={"select": "*", "order": "id.desc", "limit": "500"},
        )
    else:
        with _sqlite_conn(settings.db_path) as conn:
            all_rows = [
                dict(r)
                for r in conn.execute("SELECT * FROM orders ORDER BY id DESC LIMIT 500").fetchall()
            ]

    paid_orders: list[dict[str, Any]] = []
    pending_count = 0
    total_mxn = 0.0
    by_mode: dict[str, dict[str, Any]] = {
        "comida": {"orders": 0, "total": 0.0},
        "gasolinera": {"orders": 0, "total": 0.0},
        "combi": {"orders": 0, "total": 0.0},
    }
    by_staff: dict[str, dict[str, Any]] = {}
    item_counts: dict[str, int] = {}

    for raw in all_rows:
        order = _hydrate_order(dict(raw))
        ref_day = _to_cdmx_date(order.get("paid_at") or order.get("created_at") or "")
        if ref_day != target_date:
            continue

        if order["status"] == "PENDING":
            pending_count += 1
            continue
        if order["status"] != "PAID":
            continue

        paid_orders.append(order)
        amt = float(order["amount"])
        total_mxn += amt
        m = order["mode"]
        if m not in by_mode:
            by_mode[m] = {"orders": 0, "total": 0.0}
        by_mode[m]["orders"] += 1
        by_mode[m]["total"] = round(by_mode[m]["total"] + amt, 2)

        staff = order.get("staff_name") or "Caja Principal"
        if staff not in by_staff:
            by_staff[staff] = {"orders": 0, "total": 0.0}
        by_staff[staff]["orders"] += 1
        by_staff[staff]["total"] = round(by_staff[staff]["total"] + amt, 2)

        for it in order["items"]:
            name = it.get("name", "Consumo")
            qty = int(it.get("qty", 1))
            item_counts[name] = item_counts.get(name, 0) + qty

    top_item = max(item_counts.items(), key=lambda kv: kv[1])[0] if item_counts else "Sin ventas aún"
    saved_fee = round(total_mxn * 0.0406, 2)

    spoken_summary = (
        f"Corte del día: llevas {len(paid_orders)} cobros confirmados por {total_mxn:.2f} pesos directo en tu cuenta, "
        f"con cero pesos de comisión. Te ahorraste aproximadamente {saved_fee:.2f} pesos frente a una terminal bancaria. "
        f"Lo más vendido hoy fue: {top_item}."
    )

    return {
        "date": target_date,
        "paid_orders_count": len(paid_orders),
        "pending_orders_count": pending_count,
        "total_mxn": round(total_mxn, 2),
        "estimated_fee_saved_mxn": saved_fee,
        "top_item": top_item,
        "by_mode": by_mode,
        "by_staff": by_staff,
        "item_counts": item_counts,
        "spoken_summary": spoken_summary,
        "paid_orders": paid_orders,
    }
