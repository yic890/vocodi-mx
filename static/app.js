const state = {
  mode: "comida",
  pump: "Bomba 1",
  products: [],
  cart: [],
  voiceEnabled: false,
  selectedVoice: "dalia",
  activeOrder: null,
  arStream: null,
  lastSpokenSummary: "",
  currentAudio: null,
  audioCtx: null,
  qrTimerId: null,
};

const fmtMXN = (n) =>
  `$${Number(n || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function playChime() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!state.audioCtx) state.audioCtx = new AudioContextClass();
    if (state.audioCtx.state === "suspended") state.audioCtx.resume();
    const now = state.audioCtx.currentTime;
    const notes = [880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = state.audioCtx.createOscillator();
      const gain = state.audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(state.audioCtx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.3);
    });
  } catch {
    // Silencioso si el navegador bloquea AudioContext
  }
}

function stopCurrentVoice() {
  if (state.currentAudio) {
    state.currentAudio.pause();
    state.currentAudio = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function speakBrowserFallback(text) {
  if (!("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "es-MX";
    const voices = window.speechSynthesis.getVoices() || [];
    const preferred =
      voices.find((v) => /es[-_]mx/i.test(v.lang) && /natural|dalia|jorge|google/i.test(v.name)) ||
      voices.find((v) => /es/i.test(v.lang) && /natural|google/i.test(v.name)) ||
      voices.find((v) => /es[-_]mx/i.test(v.lang)) ||
      voices.find((v) => /es/i.test(v.lang));
    if (preferred) utter.voice = preferred;
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch (err) {
    console.warn("Speech fallback error:", err);
  }
}

async function speak(text) {
  const box = document.getElementById("last-voice-box");
  if (box) box.textContent = `🔊 "${text}"`;
  if (!state.voiceEnabled) return;

  stopCurrentVoice();
  playChime();

  try {
    const url = `/api/tts?text=${encodeURIComponent(text)}&voice=${encodeURIComponent(state.selectedVoice)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error("TTS backend no disponible");
    const blob = await res.blob();
    const audioUrl = URL.createObjectURL(blob);
    const audio = new Audio(audioUrl);
    state.currentAudio = audio;
    audio.onended = () => URL.revokeObjectURL(audioUrl);
    await new Promise((resolve) => setTimeout(resolve, 230));
    await audio.play();
  } catch {
    speakBrowserFallback(text);
  }
}

const voiceBtn = document.getElementById("btn-toggle-voice");
const voiceSelect = document.getElementById("voice-select");

voiceSelect.addEventListener("change", () => {
  state.selectedVoice = voiceSelect.value;
  if (state.voiceEnabled) {
    speak(`Voz cambiada a ${state.selectedVoice === "jorge" ? "Jorge" : "Dalia"}.`);
  }
});

function updateVoiceButtonUI() {
  if (state.voiceEnabled) {
    voiceBtn.textContent = "🔊 Bocina Activa (Silenciar)";
    voiceBtn.classList.remove("btn-accent");
    voiceBtn.classList.add("btn-success");
    voiceBtn.setAttribute("aria-pressed", "true");
  } else {
    voiceBtn.textContent = "🔇 Bocina Silenciada (Activar)";
    voiceBtn.classList.remove("btn-success");
    voiceBtn.classList.add("btn-accent");
    voiceBtn.setAttribute("aria-pressed", "false");
  }
}

voiceBtn.addEventListener("click", () => {
  state.voiceEnabled = !state.voiceEnabled;
  updateVoiceButtonUI();
  if (state.voiceEnabled) {
    speak("Bocina y confirmaciones por voz activadas para el turno.");
  } else {
    stopCurrentVoice();
    const box = document.getElementById("last-voice-box");
    if (box) box.textContent = "🔇 Bocina silenciada manualmente.";
  }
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

async function loadPeyAccounts() {
  const pill = document.getElementById("account-pill");
  const detail = document.getElementById("account-detail");
  try {
    const res = await fetch("/api/pey/accounts");
    const data = await res.json();
    if (!res.ok) {
      const msg = data?.detail?.message || "Sin acceso a cuentas Pey";
      pill.textContent = "🏦 Cuenta Pey: revisar";
      pill.className = "pill pill-warn";
      detail.innerHTML = `<span class="text-danger">${escapeHtml(msg)}</span>`;
      return;
    }

    const raw = data.accounts;
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.bankAccounts)
      ? raw.bankAccounts
      : Array.isArray(raw?.data)
      ? raw.data
      : [];

    if (!list.length) {
      pill.textContent = "🏦 Sin cuenta CLABE";
      pill.className = "pill pill-warn";
      detail.textContent = "No hay cuentas conectadas todavía en portal.pey.mx -> Finanzas.";
      return;
    }

    const activeAcc = list.find((a) => String(a.codiStatus || a.status || "").toUpperCase() === "ACTIVE");
    const shown = activeAcc || list[0];
    const status = String(shown.codiStatus || shown.status || "DESCONOCIDO").toUpperCase();
    const clabe = String(shown.clabe || "");
    const tail = clabe ? `****${clabe.slice(-4)}` : "";
    const holder = shown.accountHolderName || shown.name || shown.alias || "Cuenta CoDi";

    pill.textContent = `🏦 ${holder} (${tail}) · ${status}`;
    pill.className = status === "ACTIVE" ? "pill pill-ok" : "pill pill-warn";

    detail.innerHTML = list
      .map((acc) => {
        const st = String(acc.codiStatus || acc.status || "-").toUpperCase();
        const c = String(acc.clabe || "");
        const last4 = c ? `****${c.slice(-4)}` : "";
        const nm = acc.accountHolderName || acc.name || acc.alias || "Cuenta";
        const cls = st === "ACTIVE" ? "text-success" : "text-danger";
        return `<div>• <strong>${escapeHtml(nm)}</strong> (${escapeHtml(last4)}) — <strong class="${cls}">${escapeHtml(st)}</strong></div>`;
      })
      .join("");
  } catch {
    pill.textContent = "🏦 Cuenta Pey: offline";
    pill.className = "pill pill-err";
    detail.textContent = "No se pudo consultar la cuenta bancaria en Pey.";
  }
}

document.getElementById("btn-refresh-account").addEventListener("click", loadPeyAccounts);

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
      <div>
        <div class="p-badge">${escapeHtml(p.badge || p.mode)}</div>
        <div class="p-name">${escapeHtml(p.name)}</div>
        <div class="p-desc">${escapeHtml(p.description || "")}</div>
      </div>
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
  const mobileBar = document.getElementById("mobile-cart-bar");
  const mobileTotal = document.getElementById("mobile-cart-total");

  if (!state.cart.length) {
    list.innerHTML = '<p class="muted small">Selecciona productos o un monto para cobrar.</p>';
    totalEl.textContent = "$0.00 MXN";
    if (arTotalEl) arTotalEl.textContent = "$0.00 MXN";
    if (mobileBar) mobileBar.classList.add("hidden");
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
      <div>
        <div><strong>${escapeHtml(item.name)}</strong></div>
        <div class="small muted">${fmtMXN(sub)}</div>
      </div>
      <div class="cart-qty-controls">
        <button class="btn btn-sm btn-secondary" data-dec="${idx}" type="button">-</button>
        <span><strong>${item.qty}</strong></span>
        <button class="btn btn-sm btn-secondary" data-inc="${idx}" type="button">+</button>
        <button class="btn btn-sm btn-ghost" data-rm="${idx}" type="button">✕</button>
      </div>
    `;
    row.querySelector("[data-dec]").addEventListener("click", () => {
      if (item.qty > 1) item.qty -= 1;
      else state.cart.splice(idx, 1);
      renderCart();
    });
    row.querySelector("[data-inc]").addEventListener("click", () => {
      item.qty += 1;
      renderCart();
    });
    row.querySelector("[data-rm]").addEventListener("click", () => {
      state.cart.splice(idx, 1);
      renderCart();
    });
    list.appendChild(row);
  });

  const formatted = `${fmtMXN(total)} MXN`;
  totalEl.textContent = formatted;
  if (arTotalEl) arTotalEl.textContent = formatted;
  if (mobileTotal) mobileTotal.textContent = formatted;
  if (mobileBar) mobileBar.classList.remove("hidden");
}

document.getElementById("btn-go-checkout").addEventListener("click", () => {
  document.getElementById("checkout-panel").scrollIntoView({ behavior: "smooth" });
});

document.getElementById("btn-quick-penny").addEventListener("click", () => {
  const label = state.mode === "gasolinera" ? `Prueba ${state.pump} $0.01` : "Prueba Real $0.01";
  state.cart = [{ product_id: null, name: label, price: 0.01, qty: 1 }];
  renderCart();
});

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

function startQrCountdown(seconds) {
  if (state.qrTimerId) clearInterval(state.qrTimerId);
  const timerEl = document.getElementById("active-timer");
  let remaining = seconds;
  timerEl.classList.remove("hidden");

  const renderTick = () => {
    const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
    const ss = String(remaining % 60).padStart(2, "0");
    timerEl.textContent = remaining > 0 ? `⏳ QR vigente: ${mm}:${ss}` : "QR expirado";
    if (remaining <= 0) clearInterval(state.qrTimerId);
    remaining -= 1;
  };
  renderTick();
  state.qrTimerId = setInterval(renderTick, 1000);
}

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
    if (window.innerWidth <= 820) {
      document.getElementById("active-order-card").scrollIntoView({ behavior: "smooth" });
    }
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
  const timerEl = document.getElementById("active-timer");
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
    if (state.qrTimerId) clearInterval(state.qrTimerId);
    timerEl.classList.add("hidden");
    paidBanner.classList.remove("hidden");
    qrWrap.classList.add("hidden");
  } else {
    paidBanner.classList.add("hidden");
    if (order.qr_image) {
      qrImg.src = order.qr_image;
      qrWrap.classList.remove("hidden");
      startQrCountdown(600);
    } else {
      timerEl.classList.add("hidden");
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
  feedback.textContent = "Analizando carta con cascada IA...";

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
  const feeRate = 0.0406;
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
    tag.className = "kpi-card glass";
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
  updateVoiceButtonUI();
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
loadPeyAccounts();
loadProducts();
connectWS();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/service-worker.js").catch(() => {});
}
