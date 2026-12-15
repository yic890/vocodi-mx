-- Ejecuta este script una sola vez en Supabase -> SQL Editor
-- Crea las 3 tablas que usa VozCoDi MX por API REST (HTTPS)

CREATE TABLE IF NOT EXISTS products (
  id BIGSERIAL PRIMARY KEY,
  mode TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price DOUBLE PRECISION NOT NULL,
  badge TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id BIGSERIAL PRIMARY KEY,
  folio TEXT NOT NULL UNIQUE,
  num_ref TEXT NOT NULL,
  mode TEXT NOT NULL,
  station_label TEXT NOT NULL DEFAULT '',
  items_json TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL,
  concept TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  phone_number TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING',
  pey_id TEXT NOT NULL DEFAULT '',
  transaction_id TEXT NOT NULL DEFAULT '',
  qr_string TEXT NOT NULL DEFAULT '',
  qr_image TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id BIGSERIAL PRIMARY KEY,
  webhook_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  pey_id TEXT NOT NULL DEFAULT '',
  num_ref TEXT NOT NULL DEFAULT '',
  amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
