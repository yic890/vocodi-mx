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
  currentAudio: new Audio(),
  audioUnlocked: false,
  audioCtx: null,
  qrTimerId: null,
  pollTimerId: null,
};

const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

const SVG_VOLUME_ON =
  '<svg class="ico" viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
const SVG_VOLUME_OFF =
  '<svg class="ico" viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

const MODE_ICONS = {
  comida:
    '<svg class="ico" viewBox="0 0 24 24"><path d="M4 17h16"/><path d="M5 17a7 7 0 0 1 14 0"/><circle cx="12" cy="7.5" r="1.5"/><path d="M3 20h18"/></svg>',
  gasolinera:
    '<svg class="ico" viewBox="0 0 24 24"><path d="M4 20V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5V20"/><path d="M2 20h14"/><rect x="6.5" y="7" width="5" height="4" rx="0.8"/><path d="M14 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V9l-2.5-2.5"/></svg>',
  combi:
    '<svg class="ico" viewBox="0 0 24 24"><path d="M2 16V9a2 2 0 0 1 2-2h10.5c1.1 0 2.1.5 2.7 1.4l2.8 3.6c.6.8 1 1.7 1 2.7V16h-2.2"/><path d="M14.2 16H8.8"/><path d="M4.2 16H2"/><path d="M2 12.2h18"/><path d="M6.5 7v5.2M10.8 7v5.2M14.5 7v5.2"/><circle cx="6.5" cy="16.5" r="2.2"/><circle cx="16.5" cy="16.5" r="2.2"/></svg>',
};

const THEME_META_COLORS = {
  "lavanda-negro": "#ede9fe",
  "morado-negro": "#09090f",
  "lavanda-suave": "#faf8ff",
};

function applyTheme(theme) {
  const safeTheme = THEME_META_COLORS[theme] ? theme : "lavanda-negro";
  document.documentElement.setAttribute("data-theme", safeTheme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_META_COLORS[safeTheme]);
  const sel = document.getElementById("theme-select");
  if (sel && sel.value !== safeTheme) sel.value = safeTheme;
  try {
    localStorage.setItem("yeiya_theme", safeTheme);
  } catch {
    // Ignorar si almacenamiento está bloqueado
  }
}

const themeSelect = document.getElementById("theme-select");
if (themeSelect) {
  themeSelect.addEventListener("change", (e) => applyTheme(e.target.value));
}
try {
  applyTheme(localStorage.getItem("yeiya_theme") || "lavanda-negro");
} catch {
  applyTheme("lavanda-negro");
}

const fmtMXN = (n) =>
  `$${Number(n || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function unlockAudioPlayer() {
  if (state.audioUnlocked) return;
  try {
    state.currentAudio.src = SILENT_WAV_DATA_URI;
    const p = state.currentAudio.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        state.currentAudio.pause();
        state.audioUnlocked = true;
      }).catch(() => {});
    }
  } catch {
    // Ignorar si no se pudo desbloquear aún
  }
}

function playChime() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!state.audioCtx) state.audioCtx = new AudioContextClass();
    if (state.audioCtx.state === "suspended") state.audioCtx.resume();
    const now = state.audioCtx.currentTime;
    [880, 1174.66].forEach((freq, idx) => {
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
    // Ignorar
  }
}

function stopCurrentVoice() {
  if (state.currentAudio) {
    state.currentAudio.pause();
    state.currentAudio.currentTime = 0;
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
  if (box) box.textContent = `"${text}"`;
  if (!state.voiceEnabled) return;

  stopCurrentVoice();
  playChime();

  try {
    const url = `/api/tts?text=${encodeURIComponent(text)}&voice=${encodeURIComponent(state.selectedVoice)}`;
    state.currentAudio.src = url;
    await state.currentAudio.play();
  } catch (err) {
    console.warn("TTS neuronal fallback a navegador:", err);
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
    voiceBtn.innerHTML = `${SVG_VOLUME_ON}<span>Activa</span>`;
    voiceBtn.className = "btn-voice on";
    voiceBtn.setAttribute("aria-pressed", "true");
  } else {
    voiceBtn.innerHTML = `${SVG_VOLUME_OFF}<span>Silencio</span>`;
    voiceBtn.className = "btn-voice off";
    voiceBtn.setAttribute("aria-pressed", "false");
  }
}

voiceBtn.addEventListener("click", () => {
  state.voiceEnabled = !state.voiceEnabled;
  updateVoiceButtonUI();
  if (state.voiceEnabled) {
    unlockAudioPlayer();
    speak("Bocina y confirmaciones por voz activadas para el turno.");
  } else {
    stopCurrentVoice();
    const box = document.getElementById("last-voice-box");
    if (box) box.textContent = "Bocina silenciada manualmente.";
  }
});

// Modal QR para instalar/abrir en celular
const appQrModal = document.getElementById("app-qr-modal");
document.getElementById("btn-open-app-qr").addEventListener("click", async () => {
  appQrModal.classList.remove("hidden");
  const currentUrl = window.location.origin;
  document.getElementById("app-qr-url").textContent = currentUrl;
  try {
    const res = await fetch(`/api/app-qr?url=${encodeURIComponent(currentUrl)}`);
    const data = await res.json();
    if (data.qr_image) document.getElementById("app-qr-img").src = data.qr_image;
  } catch {
    document.getElementById("app-qr-url").textContent = `Abre manualmente: ${currentUrl}`;
  }
});
document.getElementById("btn-close-app-qr").addEventListener("click", () => {
  appQrModal.classList.add("hidden");
});

const staffInput = document.getElementById("staff-name-input");
const savedStaff = localStorage.getItem("yeiya_staff_name");
if (savedStaff) staffInput.value = savedStaff;
staffInput.addEventListener("input", () => {
  localStorage.setItem("yeiya_staff_name", staffInput.value);
});

function activateTab(target) {
  document.querySelectorAll(".tab, .m-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === target);
  });
  document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
  const pane = document.getElementById(`tab-${target}`);
  if (pane) pane.classList.add("active");

  const isSaleTab = ["comida", "gasolinera", "combi"].includes(target);
  document.body.classList.toggle("hide-checkout-mobile", !isSaleTab);
  closeMobileCheckout();

  if (isSaleTab) {
    if (state.mode !== target) {
      state.mode = target;
      state.cart = [];
      renderCart();
      renderProducts();
    }
    if (target !== "comida") stopAR();
  }
  if (target === "corte") loadCorte();
}

function openMobileCheckout() {
  document.getElementById("checkout-panel").classList.add("mobile-open");
}

function closeMobileCheckout() {
  document.getElementById("checkout-panel").classList.remove("mobile-open");
}

document.getElementById("btn-close-mobile-checkout").addEventListener("click", closeMobileCheckout);

document.querySelectorAll(".tab, .m-tab").forEach((btn) => {
  btn.addEventListener("click", () => activateTab(btn.dataset.tab));
});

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
      el.className = "status-dot pill-ok";
    } else {
      el.textContent = `Falta Pey · ${dbTag} · ${aiTag}`;
      el.className = "status-dot pill-warn";
    }
  } catch {
    const el = document.getElementById("env-status");
    el.textContent = "Sin red";
    el.className = "status-dot pill-err";
  }
}

async function loadPeyAccounts() {
  const detail = document.getElementById("account-detail");
  try {
    const res = await fetch("/api/pey/accounts");
    const data = await res.json();
    if (!res.ok) {
      const msg = data?.detail?.message || "No se pudo validar la cuenta en Pey.";
      detail.innerHTML = `<span class="text-danger">${escapeHtml(msg)}</span>`;
      return;
    }

    if (!data.configured_by_id) {
      detail.innerHTML = `<div><strong>${escapeHtml(data.message)}</strong></div>`;
      return;
    }

    const list = Array.isArray(data.accounts) ? data.accounts : [];
    if (!list.length) {
      detail.textContent = "Sin datos de cuenta bancaria.";
      return;
    }

    detail.innerHTML = list
      .map((acc) => {
        const st = String(acc.codiStatus || acc.status || "-").toUpperCase();
        const c = String(acc.clabe || "");
        const last4 = c ? `****${c.slice(-4)}` : "";
        const nm = acc.accountHolderName || acc.name || acc.alias || "Cuenta CoDi";
        const cls = st === "ACTIVE" ? "text-lav" : "text-danger";
        return `<div>• <strong>${escapeHtml(nm)}</strong> (${escapeHtml(last4)}) — <strong class="${cls}">${escapeHtml(st)}</strong></div>`;
      })
      .join("");
  } catch {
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

async function deleteProduct(productId) {
  const res = await fetch(`/api/products/${productId}`, { method: "DELETE" });
  if (res.ok) await loadProducts();
}

function getCartQtyForProduct(product) {
  const match = state.cart.find((c) => c.product_id === product.id && c.name === product.name);
  return match ? match.qty : 0;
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
    const qty = getCartQtyForProduct(p);
    const btn = document.createElement("button");
    btn.type = "button";
    const modeIcon = MODE_ICONS[p.mode] || MODE_ICONS.comida;
    btn.className = qty > 0 ? "product-btn in-cart" : "product-btn";
    btn.innerHTML = `
      <div>
        <div class="prod-top-row">
          <span class="prod-icon-badge" aria-hidden="true">${modeIcon}</span>
          <div class="p-badge">${escapeHtml(p.badge || p.mode)}</div>
        </div>
        <div class="p-name">${escapeHtml(p.name)}</div>
        <div class="p-desc">${escapeHtml(p.description || "")}</div>
      </div>
      <div class="p-price">${fmtMXN(p.price)}</div>
    `;
    if (qty > 0) {
      const qtyPill = document.createElement("span");
      qtyPill.className = "prod-qty-pill";
      qtyPill.textContent = String(qty);
      btn.appendChild(qtyPill);
    } else if (p.mode === "comida") {
      const del = document.createElement("span");
      del.className = "prod-del-btn";
      del.title = "Quitar platillo";
      del.textContent = "✕";
      del.addEventListener("click", (evt) => {
        evt.stopPropagation();
        deleteProduct(p.id);
      });
      btn.appendChild(del);
    }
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
  renderProducts();
}

function renderCart() {
  const list = document.getElementById("cart-items");
  const totalEl = document.getElementById("cart-total");
  const arTotalEl = document.getElementById("ar-total-amount");
  const mobileTotal = document.getElementById("mobile-cart-total");

  if (!state.cart.length) {
    list.innerHTML = '<p class="subcopy small">Toca productos para cobrar.</p>';
    totalEl.textContent = "$0.00 MXN";
    if (arTotalEl) arTotalEl.textContent = "$0.00 MXN";
    if (mobileTotal) mobileTotal.textContent = "$0.00 MXN";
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
        <div class="small subcopy">${fmtMXN(sub)}</div>
      </div>
      <div class="cart-qty-controls">
        <button class="chip-btn" data-dec="${idx}" type="button">-</button>
        <span><strong>${item.qty}</strong></span>
        <button class="chip-btn" data-inc="${idx}" type="button">+</button>
        <button class="chip-btn" data-rm="${idx}" type="button">✕</button>
      </div>
    `;
    row.querySelector("[data-dec]").addEventListener("click", () => {
      if (item.qty > 1) item.qty -= 1;
      else state.cart.splice(idx, 1);
      renderCart();
      renderProducts();
    });
    row.querySelector("[data-inc]").addEventListener("click", () => {
      item.qty += 1;
      renderCart();
      renderProducts();
    });
    row.querySelector("[data-rm]").addEventListener("click", () => {
      state.cart.splice(idx, 1);
      renderCart();
      renderProducts();
    });
    list.appendChild(row);
  });

  const formatted = `${fmtMXN(total)} MXN`;
  totalEl.textContent = formatted;
  if (arTotalEl) arTotalEl.textContent = formatted;
  if (mobileTotal) mobileTotal.textContent = formatted;
}

document.getElementById("btn-go-checkout").addEventListener("click", () => {
  if (window.innerWidth <= 820) {
    openMobileCheckout();
  } else {
    document.getElementById("checkout-panel").scrollIntoView({ behavior: "smooth" });
  }
});

document.getElementById("btn-quick-penny").addEventListener("click", () => {
  const label = state.mode === "gasolinera" ? `Prueba ${state.pump} $0.01` : "Prueba Real $0.01";
  state.cart = [{ product_id: null, name: label, price: 0.01, qty: 1 }];
  renderCart();
  renderProducts();
});

const customerInput = document.getElementById("customer-name-input");
const phoneInput = document.getElementById("push-phone");
const btnClearCustomer = document.getElementById("btn-clear-customer");
const btnClearStaff = document.getElementById("btn-clear-staff");
const btnClearPhone = document.getElementById("btn-clear-phone");
const ownerBadge = document.getElementById("cart-owner-badge");

function updateNameUI() {
  const cust = (customerInput?.value || "").trim();
  const staff = (staffInput?.value || "").trim();
  const phone = (phoneInput?.value || "").trim();
  if (btnClearCustomer) btnClearCustomer.classList.toggle("hidden", !cust);
  if (btnClearStaff) btnClearStaff.classList.toggle("hidden", !staff);
  if (btnClearPhone) btnClearPhone.classList.toggle("hidden", !phone);
  if (ownerBadge) {
    const parts = [];
    if (cust) parts.push(`Cliente: ${cust}`);
    if (staff) parts.push(`Atiende: ${staff}`);
    ownerBadge.textContent = parts.join(" · ");
    ownerBadge.classList.toggle("hidden", parts.length === 0);
  }
}

document.getElementById("btn-clear-cart").addEventListener("click", () => {
  state.cart = [];
  const descEl = document.getElementById("custom-amount-desc");
  const amtEl = document.getElementById("custom-amount-input");
  if (descEl) descEl.value = "";
  if (amtEl) amtEl.value = "";
  if (phoneInput) phoneInput.value = "";
  if (manualPanel) manualPanel.classList.add("hidden");
  if (state.activeOrder && state.activeOrder.status !== "PENDING") {
    state.activeOrder = null;
    document.getElementById("active-order-card")?.classList.add("hidden");
  }
  updateNameUI();
  renderCart();
  renderProducts();
});

const manualPanel = document.getElementById("manual-amount-panel");
const btnToggleManual = document.getElementById("btn-toggle-manual");
const btnCloseManual = document.getElementById("btn-close-manual");

if (btnToggleManual && manualPanel) {
  btnToggleManual.addEventListener("click", () => {
    const opening = manualPanel.classList.contains("hidden");
    manualPanel.classList.toggle("hidden", !opening);
    if (opening) document.getElementById("custom-amount-desc")?.focus();
  });
}
if (btnCloseManual && manualPanel) {
  btnCloseManual.addEventListener("click", () => manualPanel.classList.add("hidden"));
}

customerInput?.addEventListener("input", updateNameUI);
staffInput?.addEventListener("input", updateNameUI);
phoneInput?.addEventListener("input", updateNameUI);
btnClearCustomer?.addEventListener("click", () => {
  customerInput.value = "";
  updateNameUI();
  customerInput.focus();
});
btnClearStaff?.addEventListener("click", () => {
  staffInput.value = "";
  localStorage.setItem("yeiya_staff_name", "");
  updateNameUI();
  staffInput.focus();
});
btnClearPhone?.addEventListener("click", () => {
  phoneInput.value = "";
  updateNameUI();
  phoneInput.focus();
});
updateNameUI();

document.getElementById("btn-add-custom-amount").addEventListener("click", () => {
  const amtInput = document.getElementById("custom-amount-input");
  const descInput = document.getElementById("custom-amount-desc");
  const amt = parseFloat(amtInput.value);
  if (!amt || amt <= 0) return alert("Ingresa un monto válido mayor a cero.");
  const customDesc = descInput.value.trim();
  const label =
    customDesc ||
    (state.mode === "gasolinera"
      ? `Carga libre ${state.pump}`
      : state.mode === "combi"
      ? "Pasaje exacto"
      : "Consumo directo");
  state.cart.push({ product_id: null, name: label, price: amt, qty: 1 });
  amtInput.value = "";
  descInput.value = "";
  if (manualPanel) manualPanel.classList.add("hidden");
  renderCart();
  renderProducts();
});

document.getElementById("btn-gas-add-custom").addEventListener("click", () => {
  const amt = parseFloat(document.getElementById("gas-custom-amount").value);
  if (!amt || amt <= 0) return alert("Ingresa un monto válido mayor a cero.");
  state.cart = [{ product_id: null, name: `Carga ${state.pump}`, price: amt, qty: 1 }];
  renderCart();
  renderProducts();
});

// AR Cámara (si existe en el DOM)
async function startAR() {
  const box = document.getElementById("ar-container");
  const video = document.getElementById("ar-video");
  if (!box || !video) return;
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

document.getElementById("btn-toggle-ar")?.addEventListener("click", startAR);
document.getElementById("btn-close-ar")?.addEventListener("click", stopAR);

function startQrCountdown(seconds) {
  if (state.qrTimerId) clearInterval(state.qrTimerId);
  const timerEl = document.getElementById("active-timer");
  let remaining = seconds;
  timerEl.classList.remove("hidden");

  const renderTick = () => {
    const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
    const ss = String(remaining % 60).padStart(2, "0");
    timerEl.textContent = remaining > 0 ? `Vigente: ${mm}:${ss}` : "Solicitud expirada — genera un nuevo cobro";
    if (remaining <= 0) clearInterval(state.qrTimerId);
    remaining -= 1;
  };
  renderTick();
  state.qrTimerId = setInterval(renderTick, 1000);
}

function startOrderPolling(folio) {
  stopOrderPolling();
  if (!folio || folio === "ERROR") return;
  state.pollTimerId = setInterval(async () => {
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(folio)}`);
      if (!res.ok) return;
      const data = await res.json();
      const fresh = data.order;
      if (!fresh) return;
      if (fresh.status !== "PENDING") {
        stopOrderPolling();
        const wasPending = state.activeOrder && state.activeOrder.status === "PENDING";
        showActiveOrder(fresh, fresh.error_message || "");
        if (fresh.status === "PAID" && wasPending) {
          speak(buildClientVoiceText(fresh));
        }
        loadPendingOrders();
        loadCorte();
      }
    } catch {
      // Ignorar
    }
  }, 4000);
}

function stopOrderPolling() {
  if (state.pollTimerId) {
    clearInterval(state.pollTimerId);
    state.pollTimerId = null;
  }
}

function buildClientVoiceText(order) {
  const amt = Number(order.amount || 0);
  const amtStr = Number.isInteger(amt) ? String(amt) : amt.toFixed(2);
  const cust = order.customer_name ? ` de ${order.customer_name}` : "";
  if (order.mode === "gasolinera") {
    return `${order.station_label || "Bomba"} pagó ${amtStr} pesos${cust}, favor de despachar.`;
  }
  if (order.mode === "combi") {
    return `Boleto ${order.num_ref} pagado por ${amtStr} pesos${cust}, ${order.station_label || "tramo"}.`;
  }
  return `Pago confirmado de ${amtStr} pesos${cust}. Orden ${order.num_ref}.`;
}

function getReceiptUrl(order) {
  return `${window.location.origin}/recibo/${encodeURIComponent(order.folio)}`;
}

function formatReceiptText(order) {
  const itemsText = (order.items || [])
    .map((i) => `- ${i.qty}x ${i.name} (${fmtMXN(i.price * i.qty)})`)
    .join("\n");
  const lines = [
    `*NOTA DE PAGO · Yeiya Pay (CoDi 0% comisión)*`,
    `Folio: ${order.folio}`,
    `Estado: ${order.status === "PAID" ? "PAGADO" : order.status}`,
    order.customer_name ? `Cliente: ${order.customer_name}` : null,
    order.staff_name ? `Atendió: ${order.staff_name}` : null,
    `Referencia: ${order.station_label || order.mode}`,
    itemsText ? `Detalle:\n${itemsText}` : null,
    `Total pagado: ${fmtMXN(order.amount)} MXN`,
    order.transaction_id ? `ID Transacción Pey: ${order.transaction_id}` : null,
    `Verifica este comprobante oficial aquí: ${getReceiptUrl(order)}`,
  ].filter(Boolean);
  return lines.join("\n");
}

function openWhatsAppReceipt(order) {
  const text = formatReceiptText(order);
  const digits = String(order.phone_number || "").replace(/\D/g, "");
  const waUrl =
    digits.length === 10
      ? `https://wa.me/52${digits}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(waUrl, "_blank", "noopener");
}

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
    customer_name: document.getElementById("customer-name-input").value.trim(),
    staff_name: document.getElementById("staff-name-input").value.trim(),
    note: document.getElementById("custom-amount-desc").value.trim(),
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
      loadPendingOrders();
      return;
    }

    state.cart = [];
    document.getElementById("custom-amount-desc").value = "";
    if (manualPanel) manualPanel.classList.add("hidden");
    renderCart();
    renderProducts();
    updateNameUI();

    showActiveOrder(data.order, "");
    loadPendingOrders();
    if (window.innerWidth <= 820) {
      openMobileCheckout();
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
  const pushInfo = document.getElementById("active-push-info");
  const qrWrap = document.getElementById("active-qr-wrap");
  const qrImg = document.getElementById("active-qr-img");
  const paidBanner = document.getElementById("active-paid-banner");
  const paidActions = document.getElementById("active-paid-actions");
  const receiptLink = document.getElementById("btn-view-receipt");
  const pendingActions = document.getElementById("active-pending-actions");
  const errEl = document.getElementById("active-error");

  card.classList.remove("hidden");
  folioEl.textContent = `${order.folio || "Orden"} · ${fmtMXN(order.amount || 0)}`;
  const extraParts = [order.concept, order.customer_name ? `Cliente: ${order.customer_name}` : ""].filter(Boolean);
  conceptEl.textContent = extraParts.join(" · ");

  badgeEl.textContent = order.status || "PENDING";
  badgeEl.className =
    order.status === "PAID"
      ? "status-dot pill-ok"
      : order.status === "ERROR" || order.status === "CANCELLED"
      ? "status-dot pill-err"
      : "status-dot pill-warn";

  if (order.status === "PAID") {
    if (state.qrTimerId) clearInterval(state.qrTimerId);
    stopOrderPolling();
    timerEl.classList.add("hidden");
    pushInfo.classList.add("hidden");
    qrWrap.classList.add("hidden");
    pendingActions.classList.add("hidden");
    paidBanner.classList.remove("hidden");
    paidActions.classList.remove("hidden");
    if (receiptLink) receiptLink.href = getReceiptUrl(order);
  } else if (order.status === "PENDING") {
    paidBanner.classList.add("hidden");
    paidActions.classList.add("hidden");
    pendingActions.classList.remove("hidden");
    startOrderPolling(order.folio);

    if (order.qr_image) {
      qrImg.src = order.qr_image;
      qrWrap.classList.remove("hidden");
      pushInfo.classList.add("hidden");
      startQrCountdown(600);
    } else if (order.payment_method === "push") {
      qrWrap.classList.add("hidden");
      const tail = String(order.phone_number || "").slice(-4);
      pushInfo.textContent = `CoDi Push enviado al celular terminado en ${tail || "****"}. Esperando autorización en su banco...`;
      pushInfo.classList.remove("hidden");
      startQrCountdown(600);
    } else {
      timerEl.classList.add("hidden");
      qrWrap.classList.add("hidden");
      pushInfo.classList.add("hidden");
    }
  } else {
    if (state.qrTimerId) clearInterval(state.qrTimerId);
    stopOrderPolling();
    timerEl.classList.add("hidden");
    pushInfo.classList.add("hidden");
    qrWrap.classList.add("hidden");
    paidBanner.classList.add("hidden");
    paidActions.classList.add("hidden");
    pendingActions.classList.add("hidden");
  }

  if (errorMsg || order.error_message) {
    errEl.textContent = errorMsg || order.error_message;
    errEl.classList.remove("hidden");
  } else {
    errEl.classList.add("hidden");
  }
}

async function cancelOrder(folio) {
  if (!folio) return;
  const res = await fetch(`/api/orders/${encodeURIComponent(folio)}/cancel`, { method: "POST" });
  if (res.ok) {
    const data = await res.json();
    if (state.activeOrder && state.activeOrder.folio === folio) {
      showActiveOrder(data.order, "");
    }
    await loadPendingOrders();
    await loadCorte();
  }
}

document.getElementById("btn-cancel-active").addEventListener("click", () => {
  if (state.activeOrder) cancelOrder(state.activeOrder.folio);
});

document.getElementById("btn-send-wa").addEventListener("click", () => {
  if (state.activeOrder) openWhatsAppReceipt(state.activeOrder);
});

document.getElementById("btn-copy-note").addEventListener("click", async () => {
  if (!state.activeOrder) return;
  try {
    await navigator.clipboard.writeText(formatReceiptText(state.activeOrder));
    alert("Nota verificable copiada al portapapeles.");
  } catch {
    alert(formatReceiptText(state.activeOrder));
  }
});

async function loadPendingOrders() {
  try {
    const res = await fetch("/api/orders?limit=25");
    const data = await res.json();
    const pending = (data.orders || []).filter((o) => o.status === "PENDING");
    const card = document.getElementById("pending-orders-card");
    const badge = document.getElementById("pending-count-badge");
    const list = document.getElementById("pending-orders-list");

    badge.textContent = String(pending.length);
    if (!pending.length) {
      card.classList.add("hidden");
      list.innerHTML = "";
      return;
    }

    card.classList.remove("hidden");
    list.innerHTML = "";
    pending.forEach((o) => {
      const row = document.createElement("div");
      row.className = "cart-row";
      const who = o.customer_name ? ` · ${o.customer_name}` : "";
      row.innerHTML = `
        <div>
          <div><strong>${escapeHtml(o.folio)}</strong> · ${fmtMXN(o.amount)}</div>
          <div class="small subcopy">${escapeHtml(o.station_label || o.mode)}${escapeHtml(who)}</div>
        </div>
        <div class="cart-qty-controls">
          <button class="chip-btn" data-open="${escapeHtml(o.folio)}" type="button">Ver</button>
          <button class="chip-btn" data-cancel="${escapeHtml(o.folio)}" type="button">✕</button>
        </div>
      `;
      row.querySelector("[data-open]").addEventListener("click", () => showActiveOrder(o, ""));
      row.querySelector("[data-cancel]").addEventListener("click", () => cancelOrder(o.folio));
      list.appendChild(row);
    });
  } catch {
    // Silencioso
  }
}

document.getElementById("btn-pay-qr").addEventListener("click", () => submitOrder("qr"));
document.getElementById("btn-pay-push").addEventListener("click", () => submitOrder("push"));
document.getElementById("btn-ar-pay-qr")?.addEventListener("click", () => submitOrder("qr"));
document.getElementById("btn-ar-pay-push")?.addEventListener("click", () => submitOrder("push"));

// Escáner de carta con IA
document.getElementById("form-scan-menu").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fileInput = document.getElementById("scan-file");
  const feedback = document.getElementById("scan-feedback");
  if (!fileInput.files.length) return alert("Selecciona o toma una foto de la carta primero.");

  const fd = new FormData();
  fd.append("file", fileInput.files[0]);
  fd.append("save_to_catalog", "true");
  feedback.textContent = "Comprimiendo foto y analizando con cascada IA...";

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
  const [corteRes, ordersRes] = await Promise.all([fetch("/api/corte-dia"), fetch("/api/orders?limit=40")]);
  const corte = await corteRes.json();
  const ordersData = await ordersRes.json();

  document.getElementById("kpi-total").textContent = fmtMXN(corte.total_mxn);
  document.getElementById("kpi-paid").textContent = corte.paid_orders_count;
  document.getElementById("kpi-saved").textContent = fmtMXN(corte.estimated_fee_saved_mxn);
  document.getElementById("kpi-top").textContent = corte.top_item || "-";
  state.lastSpokenSummary = corte.spoken_summary;

  const barLabel = document.getElementById("savings-bar-label");
  if (barLabel) {
    barLabel.textContent =
      corte.total_mxn > 0
        ? `${fmtMXN(corte.total_mxn)} íntegros · Ahorraste ${fmtMXN(corte.estimated_fee_saved_mxn)}`
        : "100% libre de comisiones";
  }

  const modeBox = document.getElementById("corte-by-mode");
  modeBox.innerHTML = "";
  Object.entries(corte.by_mode || {}).forEach(([m, info]) => {
    const tag = document.createElement("div");
    tag.className = "kpi-card";
    tag.innerHTML = `<span>${m.toUpperCase()} (${info.orders})</span><strong>${fmtMXN(info.total)}</strong>`;
    modeBox.appendChild(tag);
  });

  const staffBox = document.getElementById("corte-by-staff");
  staffBox.innerHTML = "";
  const staffEntries = Object.entries(corte.by_staff || {});
  if (!staffEntries.length) {
    staffBox.innerHTML = '<p class="subcopy small">Sin ventas confirmadas hoy.</p>';
  } else {
    staffEntries.forEach(([s, info]) => {
      const tag = document.createElement("div");
      tag.className = "kpi-card";
      tag.innerHTML = `<span>${escapeHtml(s)} (${info.orders})</span><strong>${fmtMXN(info.total)}</strong>`;
      staffBox.appendChild(tag);
    });
  }

  const tbody = document.getElementById("orders-tbody");
  tbody.innerHTML = "";
  (ordersData.orders || []).forEach((o) => {
    const tr = document.createElement("tr");
    const who = o.customer_name ? `${o.customer_name} · ` : "";
    tr.innerHTML = `
      <td>${escapeHtml(o.folio)}</td>
      <td>${escapeHtml(who)}${escapeHtml(o.mode)} (${escapeHtml(o.station_label)})</td>
      <td>${escapeHtml(o.staff_name || "Caja")}</td>
      <td>${fmtMXN(o.amount)}</td>
      <td>${escapeHtml(o.status)}</td>
      <td></td>
    `;
    const actionCell = tr.lastElementChild;
    if (o.status === "PAID") {
      const wrap = document.createElement("div");
      wrap.className = "row-gap";
      const waBtn = document.createElement("button");
      waBtn.type = "button";
      waBtn.className = "chip-btn";
      waBtn.textContent = "WhatsApp";
      waBtn.addEventListener("click", () => openWhatsAppReceipt(o));

      const recLink = document.createElement("a");
      recLink.className = "chip-btn";
      recLink.href = getReceiptUrl(o);
      recLink.target = "_blank";
      recLink.textContent = "Recibo";

      wrap.appendChild(waBtn);
      wrap.appendChild(recLink);
      actionCell.appendChild(wrap);
    } else if (o.status === "PENDING") {
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "chip-btn";
      cancelBtn.textContent = "Quitar";
      cancelBtn.addEventListener("click", () => cancelOrder(o.folio));
      actionCell.appendChild(cancelBtn);
    } else {
      actionCell.textContent = "-";
    }
    tbody.appendChild(tr);
  });
}

document.getElementById("btn-speak-corte").addEventListener("click", async () => {
  state.voiceEnabled = true;
  updateVoiceButtonUI();
  unlockAudioPlayer();
  await loadCorte();
  if (state.lastSpokenSummary) speak(state.lastSpokenSummary);
});

function connectWS() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws/live`);
  const badge = document.getElementById("ws-status");

  ws.onopen = () => {
    badge.textContent = "En vivo";
    badge.className = "status-dot pill-ok";
  };
  ws.onclose = () => {
    badge.textContent = "Reconectando...";
    badge.className = "status-dot pill-warn";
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
        loadPendingOrders();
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
loadPendingOrders();
connectWS();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/service-worker.js").catch(() => {});
}
