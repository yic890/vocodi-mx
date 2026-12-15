const state = {
  mode: "comida",
  pump: "Bomba 1",
  products: [],
  cart: [],
  voiceEnabled: false,
  activeOrder: null,
  arStream: null,
  lastSpokenSummary: "",
};

const fmtMXN = (n) =>
  `$${Number(n || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function speak(text) {
  const box = document.getElementById("last-voice-box");
  if (box) box.textContent = `🔊 "${text}"`;
  if (!state.voiceEnabled || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "es-MX";
    utter.rate = 1.0;
    window.speechSynthesis.speak(utter);
  } catch (err) {
    console.warn("Speech error:", err);
  }
}

document.getElementById("btn-enable-voice").addEventListener("click", () => {
  state.voiceEnabled = true;
  const btn = document.getElementById("btn-enable-voice");
  btn.textContent = "🔊 Bocina Activa";
  btn.classList.remove("btn-accent");
  btn.classList.add("btn-success");
  speak("Bocina y confirmaciones por voz activadas para el turno.");
});

// Navegación por pestañas
document.querySelectorAll(".tab").forEach((tabBtn) => {
  tabBtn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
    tabBtn.classList.add("active");
    const target = tabBtn.dataset.tab;
    document.getElementById(`tab-${target}`).classList.add("active");
    if (["comida", "gasolinera", "combi"].includes(target)) {
      if (state.mode !== target) {
        state.mode = target;
        state.cart = [];
        renderCart();
      }
      if (target !== "comida") stopAR();
    }
    if (target === "corte") loadCorte();
  });
});

// Selector de bomba en Gasolinera
document.querySelectorAll("#pump-selector .select-pill").forEach((pill) => {
  pill.addEventListener("click", () => {
    document.querySelectorAll("#pump-selector .select-pill").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");
    state.pump = pill.dataset.pump;
  });
});

async function loadHealth() {
  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    const el = document.getElementById("env-status");
    const dbTag = data.db_backend === "supabase" ? "Supabase" : "SQLite";
    const aiTag = (data.ai_providers || []).length ? `IA:${data.ai_providers.length}` : "IA:0";
    if (data.pey_api_key_configured && data.pey_webhook_secret_configured) {
      el.textContent = `Pey OK · ${dbTag} · ${aiTag}`;
      el.className = "pill pill-ok";
    } else {
      el.textContent = `Falta .env Pey · ${dbTag} · ${aiTag}`;
      el.className = "pill pill-warn";
    }
  } catch {
    const el = document.getElementById("env-status");
    el.textContent = "Error de conexión";
    el.className = "pill pill-err";
  }
}

async function loadProducts() {
  const res = await fetch("/api/products");
  const data = await res.json();
  state.products = data.products || [];
  renderProducts();
  renderARCards();
}

function renderProducts() {
  const byMode = {
    comida: document.getElementById("comida-products"),
    gasolinera: document.getElementById("gasolinera-products"),
    combi: document.getElementById("combi-products"),
  };
  Object.values(byMode).forEach((el) => (el.innerHTML = ""));

  state.products.forEach((p) => {
    const container = byMode[p.mode];
    if (!container) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "product-btn";
    btn.innerHTML = `
      <div class="p-badge">${escapeHtml(p.badge || p.mode)}</div>
      <div class="p-name">${escapeHtml(p.name)}</div>
      <div class="p-desc">${escapeHtml(p.description || "")}</div>
      <div class="p-price">${fmtMXN(p.price)}</div>
    `;
    btn.addEventListener("click", () => addToCart(p));
    container.appendChild(btn);
  });
}

// Vista AR exclusiva para Puesto de Comida: SOLO precio + descripción (sin platillos 3D) + botones CoDi
function renderARCards() {
  const grid = document.getElementById("ar-price-cards");
  if (!grid) return;
  grid.innerHTML = "";
  const comidaItems = state.products.filter((p) => p.mode === "comida");
  comidaItems.forEach((p) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "ar-card";
    card.innerHTML = `
      <div class="ar-price">${fmtMXN(p.price)}</div>
      <div class="ar-desc">${escapeHtml(p.description || p.name)}</div>
    `;
    card.addEventListener("click", () => addToCart(p));
    grid.appendChild(card);
  });
}

function addToCart(product) {
  const found = state.cart.find((c) => c.product_id === product.id && c.name === product.name);
  if (found) {
    found.qty += 1;
  } else {
    state.cart.push({
      product_id: product.id || null,
      name: product.name,
      price: Number(product.price),
      qty: 1,
    });
  }
  renderCart();
}

function renderCart() {
  const list = document.getElementById("cart-items");
  const totalEl = document.getElementById("cart-total");
  const arTotalEl = document.getElementById("ar-total-amount");

  if (!state.cart.length) {
    list.innerHTML = '<p class="muted small">Selecciona productos o un monto para cobrar.</p>';
    totalEl.textContent = "$0.00 MXN";
    if (arTotalEl) arTotalEl.textContent = "$0.00 MXN";
    return;
  }

  let total = 0;
  list.innerHTML = "";
  state.cart.forEach((item, idx) => {
    const sub = item.price * item.qty;
    total += sub;
    const row = document.createElement("div");
    row.className = "cart-row";
    row.innerHTML = `
      <span>${item.qty}x ${escapeHtml(item.name)}</span>
      <span><strong>${fmtMXN(sub)}</strong> <button class="btn btn-sm btn-ghost" data-rm="${idx}" type="button">✕</button></span>
    `;
    row.querySelector("[data-rm]").addEventListener("click", () => {
      state.cart.splice(idx, 1);
      renderCart();
    });
    list.appendChild(row);
  });

  const formatted = `${fmtMXN(total)} MXN`;
  totalEl.textContent = formatted;
  if (arTotalEl) arTotalEl.textContent = formatted;
}

document.getElementById("btn-clear-cart").addEventListener("click", () => {
  state.cart = [];
  renderCart();
});

document.getElementById("btn-gas-add-custom").addEventListener("click", () => {
  const amt = parseFloat(document.getElementById("gas-custom-amount").value);
  if (!amt || amt <= 0) return alert("Ingresa un monto válido mayor a cero.");
  state.cart = [{ product_id: null, name: `Carga ${state.pump}`, price: amt, qty: 1 }];
  renderCart();
});

// AR Cámara
async function startAR() {
  const box = document.getElementById("ar-container");
  const video = document.getElementById("ar-video");
  box.classList.remove("hidden");
  renderARCards();
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    try {
      state.arStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      video.srcObject = state.arStream;
    } catch {
      console.warn("Sin cámara disponible; mostrando fondo simulado AR.");
    }
  }
}

function stopAR() {
  const box = document.getElementById("ar-container");
  const video = document.getElementById("ar-video");
  if (state.arStream) {
    state.arStream.getTracks().forEach((t) => t.stop());
    state.arStream = null;
  }
  if (video) video.srcObject = null;
  if (box) box.classList.add("hidden");
}

document.getElementById("btn-toggle-ar").addEventListener("click", startAR);
document.getElementById("btn-close-ar").addEventListener("click", stopAR);

// Crear orden / cobrar con Pey
async function submitOrder(method) {
  if (!state.cart.length) {
    return alert("Primero agrega al menos un producto o monto a cobrar.");
  }
  const phone = (document.getElementById("push-phone").value || "").trim();
  if (method === "push" && phone.replace(/\D/g, "").length !== 10) {
    return alert("Para cobrar por CoDi Push escribe el celular de 10 dígitos del cliente.");
  }

  let stationLabel = "Mostrador";
  if (state.mode === "gasolinera") stationLabel = state.pump;
  if (state.mode === "combi") stationLabel = document.getElementById("combi-dest").value.trim() || "Ruta";

  const payload = {
    mode: state.mode,
    station_label: stationLabel,
    items: state.cart,
    payment_method: method,
    phone_number: phone,
  };

  try {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = data?.detail?.message || data?.detail || "Error creando cobro en Pey";
      showActiveOrder(data?.detail?.order || { folio: "ERROR", status: "ERROR", concept: "" }, msg);
      return;
    }
    showActiveOrder(data.order, "");
  } catch (err) {
    alert("Error de red al conectar con el servidor: " + err.message);
  }
}

function showActiveOrder(order, errorMsg) {
  state.activeOrder = order;
  const card = document.getElementById("active-order-card");
  const folioEl = document.getElementById("active-folio");
  const badgeEl = document.getElementById("active-badge");
  const conceptEl = document.getElementById("active-concept");
  const qrWrap = document.getElementById("active-qr-wrap");
  const qrImg = document.getElementById("active-qr-img");
  const paidBanner = document.getElementById("active-paid-banner");
  const errEl = document.getElementById("active-error");

  card.classList.remove("hidden");
  folioEl.textContent = `${order.folio || "Orden"} · ${fmtMXN(order.amount || 0)}`;
  conceptEl.textContent = order.concept || "";
  badgeEl.textContent = order.status || "PENDING";
  badgeEl.className =
    order.status === "PAID" ? "pill pill-ok" : order.status === "ERROR" ? "pill pill-err" : "pill pill-warn";

  if (order.status === "PAID") {
    paidBanner.classList.remove("hidden");
    qrWrap.classList.add("hidden");
  } else {
    paidBanner.classList.add("hidden");
    if (order.qr_image) {
      qrImg.src = order.qr_image;
      qrWrap.classList.remove("hidden");
    } else {
      qrWrap.classList.add("hidden");
    }
  }

  if (errorMsg || order.error_message) {
    errEl.textContent = errorMsg || order.error_message;
    errEl.classList.remove("hidden");
  } else {
    errEl.classList.add("hidden");
  }
}

document.getElementById("btn-pay-qr").addEventListener("click", () => submitOrder("qr"));
document.getElementById("btn-pay-push").addEventListener("click", () => submitOrder("push"));
document.getElementById("btn-ar-pay-qr").addEventListener("click", () => submitOrder("qr"));
document.getElementById("btn-ar-pay-push").addEventListener("click", () => submitOrder("push"));

// Escáner de carta con IA
document.getElementById("form-scan-menu").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fileInput = document.getElementById("scan-file");
  const feedback = document.getElementById("scan-feedback");
  if (!fileInput.files.length) return alert("Selecciona o toma una foto de la carta primero.");

  const fd = new FormData();
  fd.append("file", fileInput.files[0]);
  fd.append("save_to_catalog", "true");
  feedback.textContent = "Analizando carta...";

  const res = await fetch("/api/menu/scan", { method: "POST", body: fd });
  const data = await res.json();
  if (data.warning) {
    feedback.textContent = data.warning;
  } else {
    feedback.textContent = `Se agregaron ${data.saved_items?.length || 0} productos desde la carta (${data.provider}).`;
    await loadProducts();
  }
});

// Alta manual producto comida
document.getElementById("form-add-product").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    mode: "comida",
    name: document.getElementById("prod-name").value,
    description: document.getElementById("prod-desc").value,
    price: parseFloat(document.getElementById("prod-price").value),
    badge: "Local",
  };
  const res = await fetch("/api/products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.ok) {
    e.target.reset();
    await loadProducts();
  }
});

// Calculadora de ahorro CoDi vs terminal
const calcInput = document.getElementById("calc-daily");
function updateCalc() {
  const daily = parseFloat(calcInput.value || 0);
  const feeRate = 0.0406; // ~3.5% + IVA
  document.getElementById("calc-loss-month").textContent = `${fmtMXN(daily * 30 * feeRate)} MXN`;
  document.getElementById("calc-loss-year").textContent = `${fmtMXN(daily * 365 * feeRate)} MXN`;
}
calcInput.addEventListener("input", updateCalc);
updateCalc();

// Corte del día
async function loadCorte() {
  const [corteRes, ordersRes] = await Promise.all([fetch("/api/corte-dia"), fetch("/api/orders")]);
  const corte = await corteRes.json();
  const ordersData = await ordersRes.json();

  document.getElementById("kpi-total").textContent = fmtMXN(corte.total_mxn);
  document.getElementById("kpi-paid").textContent = corte.paid_orders_count;
  document.getElementById("kpi-saved").textContent = fmtMXN(corte.estimated_fee_saved_mxn);
  document.getElementById("kpi-top").textContent = corte.top_item || "-";
  state.lastSpokenSummary = corte.spoken_summary;

  const modeBox = document.getElementById("corte-by-mode");
  modeBox.innerHTML = "";
  Object.entries(corte.by_mode || {}).forEach(([m, info]) => {
    const tag = document.createElement("div");
    tag.className = "kpi-card";
    tag.innerHTML = `<span>${m.toUpperCase()} (${info.orders})</span><strong>${fmtMXN(info.total)}</strong>`;
    modeBox.appendChild(tag);
  });

  const tbody = document.getElementById("orders-tbody");
  tbody.innerHTML = "";
  (ordersData.orders || []).forEach((o) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(o.folio)}</td>
      <td>${escapeHtml(o.mode)} · ${escapeHtml(o.station_label)}</td>
      <td>${fmtMXN(o.amount)}</td>
      <td>${escapeHtml(o.payment_method)}</td>
      <td>${escapeHtml(o.status)}</td>
      <td>${escapeHtml(o.transaction_id || o.pey_id || "-")}</td>
    `;
    tbody.appendChild(tr);
  });
}

document.getElementById("btn-speak-corte").addEventListener("click", async () => {
  state.voiceEnabled = true;
  await loadCorte();
  if (state.lastSpokenSummary) speak(state.lastSpokenSummary);
});

// WebSocket en tiempo real para recibir Webhooks de Pey al instante
function connectWS() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws/live`);
  const badge = document.getElementById("ws-status");

  ws.onopen = () => {
    badge.textContent = "WS conectado";
    badge.className = "pill pill-ok";
  };
  ws.onclose = () => {
    badge.textContent = "WS reconectando...";
    badge.className = "pill pill-warn";
    setTimeout(connectWS, 2500);
  };
  ws.onmessage = (evt) => {
    try {
      const msg = JSON.parse(evt.data);
      if (msg.event === "order_paid") {
        const { order, announcement } = msg.data;
        if (state.activeOrder && state.activeOrder.folio === order.folio) {
          showActiveOrder(order, "");
        }
        speak(announcement);
        loadCorte();
      }
    } catch (e) {
      console.warn(e);
    }
  };
}

function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

loadHealth();
loadProducts();
connectWS();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/service-worker.js").catch(() => {});
}
