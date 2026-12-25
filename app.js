/**
 * ============================================================
 * FRONTEND LOGIC - APLIKASI KASIR ONLINE (POS)
 * Terhubung ke Google Apps Script REST API (Database: Google Sheets)
 * ============================================================
 */

// TODO: GANTI DENGAN URL WEB APP GAS KAMU (berakhiran /exec)
const API_URL = 'https://script.google.com/macros/s/AKfycbyrmu4lapMURIdz-2SkjbIVLDeErORpIVQo3cgZobNgy8Y6zL8EUBP202YporFD8g2w/exec';

// ============================================================
// STATE APLIKASI
// ============================================================
const state = {
  products: [],
  settings: {
    nama_toko: 'Kopi Nusantara',
    alamat_toko: 'Jl. Panakkukang No. 10, Makassar',
    no_hp: '0812-3456-7890',
    footer_struk: 'Terima kasih atas kunjungan Anda!',
    lebar_struk: '58mm',
  },
  user: {
    role: 'kasir',
    nama: 'Kasir',
  },
  cart: [],
  discount: 0,
  activeCategory: 'Semua',
  searchQuery: '',
  viewMode: 'grid', // 'grid' | 'list'
  paymentMethod: 'Tunai', // 'Tunai' | 'QRIS'
  lastReceipt: null,
  pinBuffer: '',
  paperSize: '58mm',
  isOnline: true,
  btDevice: null,
  btCharacteristic: null,
};

// ============================================================
// HELPER UMUM & FORMATTER
// ============================================================
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => document.querySelectorAll(selector);

function formatRupiah(num) {
  const value = Math.round(Number(num) || 0);
  return 'Rp ' + value.toLocaleString('id-ID');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showLoader(text = 'Memuat data...') {
  $('#globalLoaderText').textContent = text;
  $('#globalLoader').classList.remove('hidden');
}

function hideLoader() {
  $('#globalLoader').classList.add('hidden');
}

function showToast(message, type = 'success') {
  const container = $('#toastContainer');
  const styles = {
    success: 'bg-emerald-600 text-white',
    error: 'bg-rose-600 text-white',
    info: 'bg-slate-800 text-white',
    warning: 'bg-amber-500 text-white',
  };
  const icons = {
    success: 'fa-circle-check',
    error: 'fa-circle-exclamation',
    info: 'fa-circle-info',
    warning: 'fa-triangle-exclamation',
  };

  const toast = document.createElement('div');
  toast.className = `pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-2xl shadow-lg text-xs font-semibold transition-all duration-300 translate-x-4 opacity-0 ${styles[type] || styles.info}`;
  toast.innerHTML = `<i class="fa-solid ${icons[type] || icons.info} text-sm"></i><span>${escapeHtml(message)}</span>`;

  container.appendChild(toast);
  requestAnimationFrame(() => {
    toast.classList.remove('translate-x-4', 'opacity-0');
  });

  setTimeout(() => {
    toast.classList.add('translate-x-4', 'opacity-0');
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

function updateLiveClock() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  $('#liveClock').textContent = timeStr;
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isApiConfigured() {
  return API_URL && !API_URL.includes('GANTI_DENGAN_ID_DEPLOYMENT_KAMU');
}

function setConnectionStatus(online) {
  state.isOnline = online;
  const dot = $('#connectionDot');
  dot.classList.toggle('bg-emerald-500', online);
  dot.classList.toggle('bg-amber-500', !online);
}

// ============================================================
// KOMUNIKASI API (GOOGLE APPS SCRIPT)
// ============================================================
async function apiGet(action, params = {}) {
  if (!isApiConfigured()) {
    throw new Error('URL API belum diatur di app.js');
  }
  const query = new URLSearchParams({ action, ...params }).toString();
  const res = await fetch(`${API_URL}?${query}`, { method: 'GET' });
  if (!res.ok) throw new Error(`HTTP Error ${res.status}`);
  return res.json();
}

async function apiPost(action, payload = {}) {
  if (!isApiConfigured()) {
    throw new Error('URL API belum diatur di app.js');
  }
  // Gunakan text/plain agar terhindar dari CORS preflight OPTIONS di GAS
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, payload }),
  });
  if (!res.ok) throw new Error(`HTTP Error ${res.status}`);
  return res.json();
}

// Cache lokal untuk rasa responsif seperti aplikasi offline
function saveLocalCache() {
  try {
    localStorage.setItem('pos_products_cache', JSON.stringify(state.products));
    localStorage.setItem('pos_settings_cache', JSON.stringify(state.settings));
  } catch (e) {
    console.warn('Gagal menyimpan cache lokal:', e);
  }
}

function loadLocalCache() {
  try {
    const cachedProducts = localStorage.getItem('pos_products_cache');
    const cachedSettings = localStorage.getItem('pos_settings_cache');
    if (cachedProducts) state.products = JSON.parse(cachedProducts);
    if (cachedSettings) state.settings = { ...state.settings, ...JSON.parse(cachedSettings) };
  } catch (e) {
    console.warn('Gagal membaca cache lokal:', e);
  }
}

function applySettingsToUI() {
  const storeName = state.settings.nama_toko || 'POS Kasir Online';
  $('#loginStoreName').textContent = storeName;
  $('#headerStoreName').textContent = storeName;
  document.title = `${storeName} - POS Kasir`;
  if (state.settings.lebar_struk === '80mm') {
    setPaperSize('80mm');
  } else {
    setPaperSize('58mm');
  }
}

async function syncInitialData(showLoadingOverlay = false) {
  if (showLoadingOverlay) showLoader('Menyinkronkan data dari Google Sheets...');
  try {
    const res = await apiGet('init');
    if (!res.success) throw new Error(res.message || 'Gagal memuat data');

    state.products = res.data.produk || [];
    state.settings = { ...state.settings, ...(res.data.pengaturan || {}) };
    saveLocalCache();
    setConnectionStatus(true);
    applySettingsToUI();
    renderCategories();
    renderProducts();
    renderProductTable();

    if (showLoadingOverlay) showToast('Data berhasil disinkronkan!', 'success');
  } catch (err) {
    console.warn('Sync gagal:', err.message);
    setConnectionStatus(false);
    loadLocalCache();
    applySettingsToUI();
    renderCategories();
    renderProducts();
    renderProductTable();

    if (showLoadingOverlay) {
      showToast('Gagal terhubung ke GAS. Menggunakan cache lokal.', 'warning');
    }
  } finally {
    if (showLoadingOverlay) hideLoader();
  }
}

// ============================================================
// LOGIN PIN
// ============================================================
function updatePinDots() {
  const dots = $$('#pinDots span');
  dots.forEach((dot, idx) => {
    if (idx < state.pinBuffer.length) {
      dot.classList.add('bg-primary-600', 'border-primary-600', 'scale-110');
      dot.classList.remove('border-slate-300');
    } else {
      dot.classList.remove('bg-primary-600', 'border-primary-600', 'scale-110');
      dot.classList.add('border-slate-300');
    }
  });
}

function enterApp(user) {
  state.user = user || { role: 'kasir', nama: 'Kasir' };
  $('#activeUserLabel').textContent = state.user.nama || 'Kasir';
  $('#loginScreen').classList.add('hidden');
  $('#appScreen').classList.remove('hidden');
  state.pinBuffer = '';
  updatePinDots();
  $('#loginError').textContent = '';

  syncInitialData(false);
  showToast(`Selamat datang, ${state.user.nama}!`, 'success');
}

async function submitPinLogin() {
  if (!state.pinBuffer) {
    $('#loginError').textContent = 'Masukkan PIN terlebih dahulu.';
    return;
  }

  // Fallback jika API belum disetting agar UI tetap bisa dicoba
  if (!isApiConfigured()) {
    if (state.pinBuffer === '1234') {
      enterApp({ role: 'kasir', nama: 'Kasir (Demo)' });
    } else if (state.pinBuffer === '9999') {
      enterApp({ role: 'admin', nama: 'Admin (Demo)' });
    } else {
      $('#loginError').textContent = 'PIN salah (Demo: 1234 kasir / 9999 admin)';
      state.pinBuffer = '';
      updatePinDots();
    }
    return;
  }

  showLoader('Memverifikasi PIN...');
  try {
    const res = await apiPost('login', { pin: state.pinBuffer });
    if (res.success) {
      enterApp(res.data);
    } else {
      $('#loginError').textContent = res.message || 'PIN salah.';
      state.pinBuffer = '';
      updatePinDots();
    }
  } catch (err) {
    $('#loginError').textContent = 'Gagal terhubung ke server. Gunakan Masuk Cepat.';
  } finally {
    hideLoader();
  }
}

// ============================================================
// KATALOG PRODUK (FILTER, SEARCH, RENDER)
// ============================================================
function getUniqueCategories() {
  const cats = new Set(['Semua']);
  state.products.forEach((p) => {
    if (p.kategori) cats.add(String(p.kategori).trim());
  });
  return Array.from(cats);
}

function renderCategories() {
  const bar = $('#categoryFilterBar');
  const categories = getUniqueCategories();

  bar.innerHTML = categories
    .map((cat) => {
      const active = state.activeCategory === cat;
      const cls = active
        ? 'bg-primary-600 text-white shadow-sm'
        : 'bg-slate-100 text-slate-600 hover:bg-slate-200';
      return `<button type="button" data-cat="${escapeHtml(cat)}" class="cat-pill px-4 py-1.5 rounded-full text-xs font-semibold shrink-0 transition ${cls}">${escapeHtml(cat)}</button>`;
    })
    .join('');

  bar.querySelectorAll('.cat-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeCategory = btn.dataset.cat;
      renderCategories();
      renderProducts();
    });
  });
}

function getFilteredProducts() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.products.filter((p) => {
    const matchCat =
      state.activeCategory === 'Semua' ||
      String(p.kategori || '').trim() === state.activeCategory;
    const matchQuery =
      !q ||
      String(p.nama || '').toLowerCase().includes(q) ||
      String(p.id || '').toLowerCase().includes(q) ||
      String(p.kategori || '').toLowerCase().includes(q);
    return matchCat && matchQuery;
  });
}

function getInitials(name) {
  return String(name || 'P')
    .split(' ')
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
}

function renderProducts() {
  const container = $('#productContainer');
  const emptyState = $('#emptyProductState');
  const filtered = getFilteredProducts();

  if (filtered.length === 0) {
    container.innerHTML = '';
    emptyState.classList.remove('hidden');
    return;
  }
  emptyState.classList.add('hidden');

  if (state.viewMode === 'grid') {
    container.className = 'grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5';
    container.innerHTML = filtered
      .map((p) => {
        const stok = Number(p.stok) || 0;
        const outOfStock = stok <= 0;
        const thumb = p.gambar_url
          ? `<img src="${escapeHtml(p.gambar_url)}" alt="${escapeHtml(p.nama)}" class="w-full h-full object-cover" onerror="this.style.display='none';this.nextElementSibling.classList.remove('hidden')" />
             <div class="hidden w-full h-full flex items-center justify-center bg-gradient-to-br from-blue-50 to-slate-100 text-primary-600 font-extrabold text-xl">${escapeHtml(getInitials(p.nama))}</div>`
          : `<div class="w-full h-full flex items-center justify-center bg-gradient-to-br from-blue-50 to-slate-100 text-primary-600 font-extrabold text-xl">${escapeHtml(getInitials(p.nama))}</div>`;

        return `
          <button
            type="button"
            data-product-id="${escapeHtml(p.id)}"
            ${outOfStock ? 'disabled' : ''}
            class="product-card group text-left bg-white rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md hover:border-primary-300 active:scale-[0.98] transition overflow-hidden flex flex-col ${outOfStock ? 'opacity-55 cursor-not-allowed' : ''}"
          >
            <div class="h-28 w-full relative overflow-hidden bg-slate-100">
              ${thumb}
              <span class="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                outOfStock
                  ? 'bg-rose-100 text-rose-700'
                  : stok <= 5
                  ? 'bg-amber-100 text-amber-700'
                  : 'bg-white/90 text-slate-700 shadow-sm'
              }">
                ${outOfStock ? 'Habis' : `Stok: ${stok}`}
              </span>
            </div>
            <div class="p-3 flex-1 flex flex-col justify-between gap-2 w-full">
              <div>
                <p class="text-[10px] font-semibold text-primary-600 uppercase tracking-wide">${escapeHtml(p.kategori || 'Umum')}</p>
                <h3 class="text-xs sm:text-sm font-bold text-slate-800 line-clamp-2 leading-snug mt-0.5 group-hover:text-primary-600 transition">${escapeHtml(p.nama)}</h3>
              </div>
              <div class="flex items-center justify-between pt-1">
                <span class="text-sm font-extrabold text-slate-900">${formatRupiah(p.harga)}</span>
                <span class="w-7 h-7 rounded-lg bg-primary-50 text-primary-600 group-hover:bg-primary-600 group-hover:text-white flex items-center justify-center transition text-xs">
                  <i class="fa-solid fa-plus"></i>
                </span>
              </div>
            </div>
          </button>
        `;
      })
      .join('');
  } else {
    container.className = 'flex flex-col gap-2.5';
    container.innerHTML = filtered
      .map((p) => {
        const stok = Number(p.stok) || 0;
        const outOfStock = stok <= 0;
        return `
          <button
            type="button"
            data-product-id="${escapeHtml(p.id)}"
            ${outOfStock ? 'disabled' : ''}
            class="product-card group w-full text-left bg-white rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md hover:border-primary-300 active:scale-[0.99] transition p-3 flex items-center justify-between gap-3 ${outOfStock ? 'opacity-55 cursor-not-allowed' : ''}"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-12 h-12 rounded-xl bg-blue-50 text-primary-600 font-extrabold text-sm flex items-center justify-center shrink-0 overflow-hidden">
                ${p.gambar_url ? `<img src="${escapeHtml(p.gambar_url)}" class="w-full h-full object-cover" />` : escapeHtml(getInitials(p.nama))}
              </div>
              <div class="min-w-0">
                <h3 class="text-sm font-bold text-slate-800 truncate">${escapeHtml(p.nama)}</h3>
                <p class="text-xs text-slate-500">${escapeHtml(p.kategori || 'Umum')} • ${outOfStock ? 'Stok Habis' : `Stok: ${stok} ${escapeHtml(p.satuan || '')}`}</p>
              </div>
            </div>
            <div class="flex items-center gap-3 shrink-0">
              <span class="text-sm font-extrabold text-slate-900">${formatRupiah(p.harga)}</span>
              <span class="w-8 h-8 rounded-xl bg-primary-50 text-primary-600 group-hover:bg-primary-600 group-hover:text-white flex items-center justify-center transition text-xs">
                <i class="fa-solid fa-plus"></i>
              </span>
            </div>
          </button>
        `;
      })
      .join('');
  }

  container.querySelectorAll('.product-card').forEach((card) => {
    card.addEventListener('click', () => addToCart(card.dataset.productId));
  });
}

// ============================================================
// KERANJANG BELANJA (CART)
// ============================================================
function addToCart(productId) {
  const product = state.products.find((p) => String(p.id) === String(productId));
  if (!product) return;

  const maxStock = Number(product.stok) || 0;
  const existing = state.cart.find((c) => String(c.id) === String(productId));

  if (existing) {
    if (existing.qty >= maxStock) {
      showToast(`Stok ${product.nama} hanya tersisa ${maxStock}.`, 'warning');
      return;
    }
    existing.qty += 1;
  } else {
    if (maxStock <= 0) {
      showToast(`Stok ${product.nama} sudah habis.`, 'error');
      return;
    }
    state.cart.push({
      id: product.id,
      nama: product.nama,
      harga: Number(product.harga) || 0,
      qty: 1,
      satuan: product.satuan || 'Pcs',
      stok: maxStock,
      isNew: true,
    });
  }

  renderCart();
}

function updateCartQty(productId, delta) {
  const idx = state.cart.findIndex((c) => String(c.id) === String(productId));
  if (idx === -1) return;

  const item = state.cart[idx];
  const nextQty = item.qty + delta;

  if (nextQty <= 0) {
    state.cart.splice(idx, 1);
  } else if (nextQty > item.stok) {
    showToast(`Maksimal stok tersedia: ${item.stok}`, 'warning');
    return;
  } else {
    item.qty = nextQty;
  }

  renderCart();
}

function removeFromCart(productId) {
  state.cart = state.cart.filter((c) => String(c.id) !== String(productId));
  renderCart();
}

function getCartTotals() {
  const subtotal = state.cart.reduce((sum, item) => sum + item.harga * item.qty, 0);
  const diskon = Math.min(Math.max(0, Number(state.discount) || 0), subtotal);
  const total = Math.max(0, subtotal - diskon);
  const totalQty = state.cart.reduce((sum, item) => sum + item.qty, 0);
  return { subtotal, diskon, total, totalQty };
}

function renderCart() {
  const container = $('#cartItemsContainer');
  const { subtotal, diskon, total, totalQty } = getCartTotals();

  $('#cartCountBadge').textContent = `${totalQty} item`;
  $('#cartSubtotal').textContent = formatRupiah(subtotal);
  $('#cartTotal').textContent = formatRupiah(total);
  $('#btnPayNow').disabled = state.cart.length === 0;

  if (state.cart.length === 0) {
    container.innerHTML = `
      <div id="emptyCartState" class="h-full flex flex-col items-center justify-center text-slate-400 py-8">
        <div class="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mb-3">
          <i class="fa-solid fa-cart-plus text-xl text-slate-300"></i>
        </div>
        <p class="text-sm font-medium text-slate-500">Keranjang masih kosong</p>
        <p class="text-xs mt-0.5">Klik produk di sebelah kiri untuk menambahkan</p>
      </div>
    `;
    return;
  }

  container.innerHTML = state.cart
    .map((item) => {
      const animClass = item.isNew ? 'cart-item-enter' : '';
      item.isNew = false;
      return `
        <div class="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 flex items-center justify-between gap-2 ${animClass}">
          <div class="min-w-0 flex-1">
            <h4 class="text-xs font-bold text-slate-800 truncate">${escapeHtml(item.nama)}</h4>
            <p class="text-[11px] text-slate-500 mt-0.5">${formatRupiah(item.harga)} × ${item.qty} = <span class="font-bold text-slate-700">${formatRupiah(item.harga * item.qty)}</span></p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-qty-id="${escapeHtml(item.id)}" data-delta="-1" class="btn-qty w-7 h-7 rounded-lg bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-slate-600 text-xs font-bold transition flex items-center justify-center">
              <i class="fa-solid fa-minus"></i>
            </button>
            <span class="w-6 text-center text-xs font-bold text-slate-800">${item.qty}</span>
            <button type="button" data-qty-id="${escapeHtml(item.id)}" data-delta="1" class="btn-qty w-7 h-7 rounded-lg bg-white border border-slate-200 hover:bg-primary-50 hover:text-primary-600 hover:border-primary-200 text-slate-600 text-xs font-bold transition flex items-center justify-center">
              <i class="fa-solid fa-plus"></i>
            </button>
            <button type="button" data-remove-id="${escapeHtml(item.id)}" class="btn-remove ml-1 w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 text-xs transition flex items-center justify-center" title="Hapus item">
              <i class="fa-regular fa-trash-can"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.btn-qty').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateCartQty(btn.dataset.qtyId, Number(btn.dataset.delta));
    });
  });

  container.querySelectorAll('.btn-remove').forEach((btn) => {
    btn.addEventListener('click', () => removeFromCart(btn.dataset.removeId));
  });
}

// ============================================================
// CHECKOUT & PEMBAYARAN
// ============================================================
function openModal(id) {
  $(`#${id}`).classList.remove('hidden');
}

function closeModal(id) {
  $(`#${id}`).classList.add('hidden');
}

function openCheckoutModal() {
  const { total } = getCartTotals();
  $('#checkoutTotalDisplay').textContent = formatRupiah(total);
  $('#cashReceivedInput').value = total;
  setPaymentMethod('Tunai');
  renderQuickCashButtons(total);
  updateCheckoutChange();
  openModal('checkoutModal');
}

function setPaymentMethod(method) {
  state.paymentMethod = method;
  $$('.payment-method-btn').forEach((btn) => {
    const active = btn.dataset.method === method;
    btn.classList.toggle('border-primary-600', active);
    btn.classList.toggle('bg-primary-50', active);
    btn.classList.toggle('text-primary-700', active);
    btn.classList.toggle('border-slate-200', !active);
    btn.classList.toggle('bg-white', !active);
    btn.classList.toggle('text-slate-600', !active);
  });

  $('#cashPaymentSection').classList.toggle('hidden', method !== 'Tunai');
  $('#qrisPaymentSection').classList.toggle('hidden', method !== 'QRIS');
}

function renderQuickCashButtons(total) {
  const options = [
    { label: 'Uang Pas', value: total },
    { label: '20rb', value: 20000 },
    { label: '50rb', value: 50000 },
    { label: '100rb', value: 100000 },
  ];
  $('#quickCashButtons').innerHTML = options
    .map(
      (opt) =>
        `<button type="button" data-cash="${opt.value}" class="quick-cash-btn py-2 rounded-xl bg-slate-100 hover:bg-primary-50 hover:text-primary-600 text-xs font-bold text-slate-700 transition">${opt.label}</button>`
    )
    .join('');

  $$('.quick-cash-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('#cashReceivedInput').value = btn.dataset.cash;
      updateCheckoutChange();
    });
  });
}

function updateCheckoutChange() {
  const { total } = getCartTotals();
  const received = Number($('#cashReceivedInput').value) || 0;
  const change = received - total;
  const display = $('#checkoutChangeDisplay');

  if (change < 0) {
    display.textContent = `Kurang ${formatRupiah(Math.abs(change))}`;
    display.classList.remove('text-emerald-600');
    display.classList.add('text-rose-600');
  } else {
    display.textContent = formatRupiah(change);
    display.classList.remove('text-rose-600');
    display.classList.add('text-emerald-600');
  }
}

async function confirmCheckout() {
  const { subtotal, diskon, total } = getCartTotals();
  const bayar = state.paymentMethod === 'QRIS' ? total : Number($('#cashReceivedInput').value) || 0;

  if (state.paymentMethod === 'Tunai' && bayar < total) {
    showToast('Nominal uang tunai kurang dari total tagihan!', 'error');
    return;
  }

  const payload = {
    kasir: state.user.nama || 'Kasir',
    diskon,
    metode_bayar: state.paymentMethod,
    bayar,
    items: state.cart.map((c) => ({
      id: c.id,
      nama: c.nama,
      harga: c.harga,
      qty: c.qty,
    })),
  };

  showLoader('Menyimpan transaksi...');
  try {
    let trxData;
    if (isApiConfigured()) {
      const res = await apiPost('checkout', payload);
      if (!res.success) throw new Error(res.message || 'Gagal menyimpan transaksi');
      trxData = res.data;
    } else {
      // Fallback mode demo jika API belum diatur
      const now = new Date();
      trxData = {
        id_transaksi: `DEMO-${Date.now().toString().slice(-6)}`,
        tanggal: getTodayIso(),
        waktu: now.toTimeString().slice(0, 8),
        kasir: payload.kasir,
        subtotal,
        diskon,
        total,
        metode_bayar: payload.metode_bayar,
        bayar,
        kembalian: Math.max(0, bayar - total),
        items: payload.items,
      };
    }

    // Update stok lokal secara instan tanpa reload
    payload.items.forEach((sold) => {
      const prod = state.products.find((p) => String(p.id) === String(sold.id));
      if (prod) prod.stok = Math.max(0, (Number(prod.stok) || 0) - sold.qty);
    });
    saveLocalCache();

    // Reset keranjang
    state.cart = [];
    state.discount = 0;
    $('#discountInput').value = 0;
    renderCart();
    renderProducts();
    renderProductTable();

    closeModal('checkoutModal');
    state.lastReceipt = trxData;
    renderReceipt(trxData);
    openModal('receiptModal');
    if (state.btCharacteristic) {
      printReceiptDirect(trxData);
    }
    showToast('Transaksi berhasil disimpan!', 'success');
  } catch (err) {
    showToast(err.message || 'Terjadi kesalahan saat checkout.', 'error');
  } finally {
    hideLoader();
  }
}

// ============================================================
// CETAK STRUK (58mm / 80mm & SALIN TEKS)
// ============================================================
function setPaperSize(size) {
  state.paperSize = size;
  const printArea = $('#printArea');
  printArea.classList.toggle('struk-80mm', size === '80mm');
  printArea.style.maxWidth = size === '80mm' ? '300px' : '240px';

  $$('.paper-size-btn').forEach((btn) => {
    const active = btn.dataset.paper === size;
    btn.classList.toggle('bg-primary-600', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('bg-slate-100', !active);
    btn.classList.toggle('text-slate-600', !active);
  });
}

function renderReceipt(trx) {
  const items = trx.items || [];
  const itemsHtml = items
    .map((item) => {
      const harga = Number(item.harga ?? item.harga_satuan) || 0;
      const qty = Number(item.qty) || 0;
      const sub = harga * qty;
      return `
        <div class="mb-1.5">
          <div class="font-bold">${escapeHtml(item.nama || item.nama_produk)}</div>
          <div class="flex justify-between">
            <span>${qty} x ${harga.toLocaleString('id-ID')}</span>
            <span>${sub.toLocaleString('id-ID')}</span>
          </div>
        </div>
      `;
    })
    .join('');

  $('#printArea').innerHTML = `
    <div class="text-center mb-2">
      <div class="font-bold text-sm uppercase">${escapeHtml(state.settings.nama_toko || 'TOKO')}</div>
      <div>${escapeHtml(state.settings.alamat_toko || '')}</div>
      <div>${escapeHtml(state.settings.no_hp || '')}</div>
    </div>
    <div class="border-t border-dashed border-slate-800 my-2"></div>
    <div class="space-y-0.5 mb-2">
      <div class="flex justify-between"><span>No</span><span>${escapeHtml(trx.id_transaksi)}</span></div>
      <div class="flex justify-between"><span>Tgl</span><span>${escapeHtml(trx.tanggal)} ${escapeHtml(trx.waktu || '')}</span></div>
      <div class="flex justify-between"><span>Kasir</span><span>${escapeHtml(trx.kasir || 'Kasir')}</span></div>
    </div>
    <div class="border-t border-dashed border-slate-800 my-2"></div>
    <div>${itemsHtml}</div>
    <div class="border-t border-dashed border-slate-800 my-2"></div>
    <div class="space-y-0.5">
      <div class="flex justify-between"><span>Subtotal</span><span>${Number(trx.subtotal || 0).toLocaleString('id-ID')}</span></div>
      ${Number(trx.diskon) > 0 ? `<div class="flex justify-between"><span>Diskon</span><span>-${Number(trx.diskon).toLocaleString('id-ID')}</span></div>` : ''}
      <div class="flex justify-between font-bold text-xs pt-0.5"><span>TOTAL</span><span>${formatRupiah(trx.total)}</span></div>
      <div class="flex justify-between"><span>Bayar (${escapeHtml(trx.metode_bayar)})</span><span>${Number(trx.bayar || 0).toLocaleString('id-ID')}</span></div>
      <div class="flex justify-between"><span>Kembali</span><span>${Number(trx.kembalian || 0).toLocaleString('id-ID')}</span></div>
    </div>
    <div class="border-t border-dashed border-slate-800 my-2"></div>
    ${(state.settings.wifi_nama || state.settings.wifi_password) ? `
      <div class="text-center my-1.5 py-1 border border-dashed border-slate-800">
        <div class="font-bold">FREE WIFI</div>
        ${state.settings.wifi_nama ? `<div>ID: ${escapeHtml(state.settings.wifi_nama)}</div>` : ''}
        ${state.settings.wifi_password ? `<div>Pass: ${escapeHtml(state.settings.wifi_password)}</div>` : ''}
      </div>
    ` : ''}
    <div class="text-center mt-2">${escapeHtml(state.settings.footer_struk || 'Terima kasih!')}</div>
  `;
}

function buildPlainTextReceipt(trx) {
  const line = '-'.repeat(32);
  const rows = [
    (state.settings.nama_toko || 'TOKO').toUpperCase(),
    state.settings.alamat_toko || '',
    state.settings.no_hp || '',
    line,
    `No    : ${trx.id_transaksi}`,
    `Tgl   : ${trx.tanggal} ${trx.waktu || ''}`,
    `Kasir : ${trx.kasir || 'Kasir'}`,
    line,
  ];
  (trx.items || []).forEach((item) => {
    const harga = Number(item.harga ?? item.harga_satuan) || 0;
    const qty = Number(item.qty) || 0;
    rows.push(item.nama || item.nama_produk);
    rows.push(`  ${qty} x ${harga.toLocaleString('id-ID')} = ${(qty * harga).toLocaleString('id-ID')}`);
  });
  rows.push(line);
  rows.push(`Subtotal : ${formatRupiah(trx.subtotal)}`);
  if (Number(trx.diskon) > 0) rows.push(`Diskon   : -${formatRupiah(trx.diskon)}`);
  rows.push(`TOTAL    : ${formatRupiah(trx.total)}`);
  rows.push(`Bayar (${trx.metode_bayar}): ${formatRupiah(trx.bayar)}`);
  rows.push(`Kembali  : ${formatRupiah(trx.kembalian)}`);
  rows.push(line);
  if (state.settings.wifi_nama || state.settings.wifi_password) {
    rows.push('--- FREE WIFI ---');
    if (state.settings.wifi_nama) rows.push(`ID   : ${state.settings.wifi_nama}`);
    if (state.settings.wifi_password) rows.push(`Pass : ${state.settings.wifi_password}`);
    rows.push(line);
  }
  rows.push(state.settings.footer_struk || 'Terima kasih!');
  return rows.join('\n');
}

// ============================================================
// DIRECT PRINT KE PRINTER THERMAL BLUETOOTH (ESC/POS)
// ============================================================
const BT_PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Standar printer thermal 58mm/80mm
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip / ISSC
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Star / beberapa printer BLE
  '0000ff00-0000-1000-8000-00805f9b34fb', // Generic thermal
];

async function connectBluetoothPrinter() {
  if (!navigator.bluetooth) {
    showToast('Browser ini tidak mendukung Web Bluetooth. Gunakan Chrome/Brave terbaru.', 'error');
    return;
  }

  try {
    showLoader('Mencari printer Bluetooth...');
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: BT_PRINTER_SERVICES,
    });

    showLoader(`Menghubungkan ke ${device.name || 'Printer'}...`);
    const server = await device.gatt.connect();

    let writableChar = null;
    for (const serviceUuid of BT_PRINTER_SERVICES) {
      try {
        const service = await server.getPrimaryService(serviceUuid);
        const chars = await service.getCharacteristics();
        writableChar = chars.find(
          (c) => c.properties.write || c.properties.writeWithoutResponse
        );
        if (writableChar) break;
      } catch (_) {
        // Lanjut cek UUID service berikutnya
      }
    }

    if (!writableChar) {
      throw new Error('Karakteristik tulis printer tidak ditemukan. Pastikan perangkat adalah printer thermal BLE.');
    }

    state.btDevice = device;
    state.btCharacteristic = writableChar;

    device.addEventListener('gattserverdisconnected', () => {
      state.btCharacteristic = null;
      updatePrinterStatusUI(false);
      showToast('Koneksi printer Bluetooth terputus.', 'warning');
    });

    updatePrinterStatusUI(true, device.name);
    showToast(`Terhubung ke ${device.name || 'Printer Thermal'}!`, 'success');
  } catch (err) {
    if (err.name !== 'NotFoundError') {
      showToast(err.message || 'Gagal menghubungkan printer.', 'error');
    }
  } finally {
    hideLoader();
  }
}

function updatePrinterStatusUI(connected, name = '') {
  const btn = $('#btnConnectPrinter');
  const label = $('#printerStatusLabel');
  if (!btn || !label) return;

  if (connected) {
    btn.className = 'px-3 py-2 rounded-xl text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 active:scale-95 transition flex items-center gap-1.5';
    label.textContent = name ? name.slice(0, 12) : 'Terhubung';
  } else {
    btn.className = 'px-3 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-primary-50 hover:text-primary-600 active:scale-95 transition flex items-center gap-1.5';
    label.textContent = 'Printer';
  }
}

function encodeEscPosText(str) {
  const clean = String(str ?? '').replace(/[^\x0A\x0D\x20-\x7E]/g, ' ');
  return new TextEncoder().encode(clean);
}

function formatLineColumns(left, right, width = 32) {
  const l = String(left);
  const r = String(right);
  const space = Math.max(1, width - l.length - r.length);
  return l + ' '.repeat(space) + r + '\n';
}
function buildEscPosPayload(trx) {
  const cols = state.paperSize === '80mm' ? 48 : 32;
  const line = '-'.repeat(cols) + '\n';
  const queueNum = String(trx.id_transaksi || '').split('-').pop() || '001';

  const ESC = 0x1B;
  const GS = 0x1D;
  const chunks = [];
  const pushBytes = (...bytes) => chunks.push(new Uint8Array(bytes));
  const pushText = (txt) => chunks.push(encodeEscPosText(txt));

  // Init printer
  pushBytes(ESC, 0x40);

  // Nomor Antrean Besar (Center + Double Width & Height)
  pushBytes(ESC, 0x61, 0x01);
  pushText('NO. ANTREAN\n');
  pushBytes(GS, 0x21, 0x11);
  pushText(`${queueNum}\n`);
  pushBytes(GS, 0x21, 0x00);
  pushText(line);

  // Header Toko
  pushBytes(ESC, 0x45, 0x01);
  pushText(`${(state.settings.nama_toko || 'TOKO').toUpperCase()}\n`);
  pushBytes(ESC, 0x45, 0x00);
  if (state.settings.alamat_toko) pushText(`${state.settings.alamat_toko}\n`);
  if (state.settings.no_hp) pushText(`${state.settings.no_hp}\n`);
  pushText(line);

  // Info Transaksi
  pushBytes(ESC, 0x61, 0x00);
  pushText(formatLineColumns('No:', trx.id_transaksi, cols));
  pushText(formatLineColumns('Tgl:', `${trx.tanggal} ${(trx.waktu || '').slice(0, 5)}`, cols));
  pushText(formatLineColumns('Kasir:', trx.kasir || 'Kasir', cols));
  pushText(line);

  // Daftar Item
  (trx.items || []).forEach((item) => {
    const nama = item.nama || item.nama_produk || 'Item';
    const harga = Number(item.harga ?? item.harga_satuan) || 0;
    const qty = Number(item.qty) || 0;
    pushText(`${nama}\n`);
    pushText(
      formatLineColumns(
        `  ${qty} x ${harga.toLocaleString('id-ID')}`,
        (qty * harga).toLocaleString('id-ID'),
        cols
      )
    );
  });
  pushText(line);

  // Ringkasan Pembayaran
  pushText(formatLineColumns('Subtotal', Number(trx.subtotal || 0).toLocaleString('id-ID'), cols));
  if (Number(trx.diskon) > 0) {
    pushText(formatLineColumns('Diskon', `-${Number(trx.diskon).toLocaleString('id-ID')}`, cols));
  }
  pushBytes(ESC, 0x45, 0x01);
  pushText(formatLineColumns('TOTAL', `Rp ${Number(trx.total || 0).toLocaleString('id-ID')}`, cols));
  pushBytes(ESC, 0x45, 0x00);
  pushText(formatLineColumns(`Bayar (${trx.metode_bayar})`, Number(trx.bayar || 0).toLocaleString('id-ID'), cols));
  pushText(formatLineColumns('Kembali', Number(trx.kembalian || 0).toLocaleString('id-ID'), cols));
  pushText(line);

  // Info WiFi
  pushBytes(ESC, 0x61, 0x01);
  if (state.settings.wifi_nama || state.settings.wifi_password) {
    pushBytes(ESC, 0x45, 0x01);
    pushText('FREE WIFI\n');
    pushBytes(ESC, 0x45, 0x00);
    if (state.settings.wifi_nama) pushText(`ID: ${state.settings.wifi_nama}\n`);
    if (state.settings.wifi_password) pushText(`Pass: ${state.settings.wifi_password}\n`);
    pushText(line);
  }

  // Footer & Feed Kertas
  pushText(`${state.settings.footer_struk || 'Terima kasih!'}\n\n\n\n`);

  const totalLen = chunks.reduce((sum, arr) => sum + arr.length, 0);
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  chunks.forEach((arr) => {
    merged.set(arr, offset);
    offset += arr.length;
  });
  return merged;
}

async function printReceiptDirect(trx) {
  if (!trx) return;

  if (state.btCharacteristic) {
    try {
      const data = buildEscPosPayload(trx);
      const CHUNK_SIZE = 100;
      for (let i = 0; i < data.length; i += CHUNK_SIZE) {
        const slice = data.slice(i, i + CHUNK_SIZE);
        if (state.btCharacteristic.properties.writeWithoutResponse) {
          await state.btCharacteristic.writeValueWithoutResponse(slice);
        } else {
          await state.btCharacteristic.writeValue(slice);
        }
      }
      showToast('Struk terkirim ke printer thermal!', 'success');
      return;
    } catch (err) {
      showToast('Gagal kirim ke Bluetooth, dialihkan ke print browser.', 'warning');
    }
  }

  window.print();
}
// ============================================================
// MANAJEMEN PRODUK (CRUD)
// ============================================================
function renderProductTable() {
  const tbody = $('#productTableBody');
  if (state.products.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Belum ada produk.</td></tr>`;
    return;
  }

  tbody.innerHTML = state.products
    .map(
      (p) => `
      <tr class="hover:bg-slate-50 transition">
        <td class="py-2.5 px-2">
          <div class="font-bold text-slate-800 text-xs">${escapeHtml(p.nama)}</div>
          <div class="text-[10px] text-slate-400">${escapeHtml(p.id)}</div>
        </td>
        <td class="py-2.5 px-2 text-xs text-slate-600">${escapeHtml(p.kategori || 'Umum')}</td>
        <td class="py-2.5 px-2 text-xs font-semibold text-slate-800 text-right">${formatRupiah(p.harga)}</td>
        <td class="py-2.5 px-2 text-center">
          <span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${Number(p.stok) <= 5 ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-700'}">${Number(p.stok) || 0}</span>
        </td>
        <td class="py-2.5 px-2 text-right whitespace-nowrap">
          <button type="button" data-edit-id="${escapeHtml(p.id)}" class="btn-edit-prod p-1.5 rounded-lg text-primary-600 hover:bg-primary-50 transition" title="Edit">
            <i class="fa-regular fa-pen-to-square"></i>
          </button>
          <button type="button" data-del-id="${escapeHtml(p.id)}" class="btn-del-prod p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 transition" title="Hapus">
            <i class="fa-regular fa-trash-can"></i>
          </button>
        </td>
      </tr>
    `
    )
    .join('');

  tbody.querySelectorAll('.btn-edit-prod').forEach((btn) => {
    btn.addEventListener('click', () => fillProductForm(btn.dataset.editId));
  });
  tbody.querySelectorAll('.btn-del-prod').forEach((btn) => {
    btn.addEventListener('click', () => deleteProduct(btn.dataset.delId));
  });
}

function resetProductForm() {
  $('#productForm').reset();
  $('#prodId').value = '';
  $('#prodUnit').value = 'Pcs';
  $('#productFormTitle').textContent = 'Tambah Produk Baru';
  $('#btnSaveProduct').textContent = 'Simpan Produk';
}

function fillProductForm(productId) {
  const p = state.products.find((item) => String(item.id) === String(productId));
  if (!p) return;
  $('#prodId').value = p.id;
  $('#prodName').value = p.nama || '';
  $('#prodCategory').value = p.kategori || '';
  $('#prodUnit').value = p.satuan || 'Pcs';
  $('#prodPrice').value = Number(p.harga) || 0;
  $('#prodStock').value = Number(p.stok) || 0;
  $('#prodImage').value = p.gambar_url || '';
  $('#productFormTitle').textContent = `Edit Produk (${p.id})`;
  $('#btnSaveProduct').textContent = 'Update Produk';
}

async function handleSaveProduct(e) {
  e.preventDefault();
  const id = $('#prodId').value.trim();
  const payload = {
    id: id || undefined,
    nama: $('#prodName').value.trim(),
    kategori: $('#prodCategory').value.trim() || 'Umum',
    satuan: $('#prodUnit').value.trim() || 'Pcs',
    harga: Number($('#prodPrice').value) || 0,
    stok: Number($('#prodStock').value) || 0,
    gambar_url: $('#prodImage').value.trim(),
  };

  showLoader(id ? 'Memperbarui produk...' : 'Menambahkan produk...');
  try {
    const action = id ? 'update_produk' : 'create_produk';
    const res = await apiPost(action, payload);
    if (!res.success) throw new Error(res.message || 'Gagal menyimpan produk');

    if (id) {
      const idx = state.products.findIndex((p) => String(p.id) === String(id));
      if (idx !== -1) state.products[idx] = res.data;
    } else {
      state.products.push(res.data);
    }

    saveLocalCache();
    renderCategories();
    renderProducts();
    renderProductTable();
    resetProductForm();
    showToast(id ? 'Produk berhasil diperbarui!' : 'Produk baru ditambahkan!', 'success');
  } catch (err) {
    showToast(err.message || 'Gagal menyimpan produk.', 'error');
  } finally {
    hideLoader();
  }
}

async function deleteProduct(productId) {
  const p = state.products.find((item) => String(item.id) === String(productId));
  if (!p) return;
  if (!confirm(`Hapus produk "${p.nama}"?`)) return;

  showLoader('Menghapus produk...');
  try {
    const res = await apiPost('delete_produk', { id: productId });
    if (!res.success) throw new Error(res.message || 'Gagal menghapus produk');

    state.products = state.products.filter((item) => String(item.id) !== String(productId));
    saveLocalCache();
    renderCategories();
    renderProducts();
    renderProductTable();
    showToast('Produk dihapus.', 'info');
  } catch (err) {
    showToast(err.message || 'Gagal menghapus produk.', 'error');
  } finally {
    hideLoader();
  }
}

// ============================================================
// LAPORAN HARIAN
// ============================================================
async function loadDailyReport(dateStr) {
  const tbody = $('#reportTableBody');
  tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400"><i class="fa-solid fa-circle-notch fa-spin mr-1"></i> Memuat laporan...</td></tr>`;

  try {
    const res = await apiGet('laporan', { tanggal: dateStr });
    if (!res.success) throw new Error(res.message || 'Gagal memuat laporan');

    const { ringkasan, transaksi } = res.data;
    $('#repTotalSales').textContent = formatRupiah(ringkasan.totalPenjualan);
    $('#repTrxCount').textContent = ringkasan.jumlahTransaksi;
    $('#repTotalCash').textContent = formatRupiah(ringkasan.totalTunai);
    $('#repTotalQris').textContent = formatRupiah(ringkasan.totalQris);

    if (!transaksi || transaksi.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">Belum ada transaksi pada tanggal ini.</td></tr>`;
      return;
    }

    tbody.innerHTML = transaksi
      .map(
        (t, idx) => `
        <tr class="hover:bg-slate-50 transition">
          <td class="py-2.5 px-3 text-xs font-bold text-slate-800">${escapeHtml(t.id_transaksi)}</td>
          <td class="py-2.5 px-3 text-xs text-slate-500">${escapeHtml(t.waktu || '-')}</td>
          <td class="py-2.5 px-3">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${
              String(t.metode_bayar).toLowerCase() === 'qris'
                ? 'bg-violet-100 text-violet-700'
                : 'bg-emerald-100 text-emerald-700'
            }">${escapeHtml(t.metode_bayar)}</span>
          </td>
          <td class="py-2.5 px-3 text-xs font-bold text-slate-800 text-right">${formatRupiah(t.total)}</td>
          <td class="py-2.5 px-3 text-center">
            <button type="button" data-trx-idx="${idx}" class="btn-reprint p-1.5 rounded-lg text-primary-600 hover:bg-primary-50 text-xs transition" title="Lihat / Cetak Struk">
              <i class="fa-solid fa-print"></i>
            </button>
          </td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('.btn-reprint').forEach((btn) => {
      btn.addEventListener('click', () => {
        const trx = transaksi[Number(btn.dataset.trxIdx)];
        if (trx) {
          state.lastReceipt = trx;
          renderReceipt(trx);
          openModal('receiptModal');
        }
      });
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-xs text-rose-500">${escapeHtml(err.message)}</td></tr>`;
  }
}

// ============================================================
// INISIALISASI EVENT LISTENER
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  // Jam live
  updateLiveClock();
  setInterval(updateLiveClock, 1000);

  // Muat cache lokal agar UI langsung tampil cepat
  loadLocalCache();
  applySettingsToUI();

  // Event Login PIN
  $$('.pin-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.pinBuffer.length < 6) {
        state.pinBuffer += btn.dataset.pin;
        updatePinDots();
        $('#loginError').textContent = '';
      }
    });
  });

  $('#pinClearBtn').addEventListener('click', () => {
    state.pinBuffer = '';
    updatePinDots();
    $('#loginError').textContent = '';
  });

  $('#pinBackspaceBtn').addEventListener('click', () => {
    state.pinBuffer = state.pinBuffer.slice(0, -1);
    updatePinDots();
  });

  $('#loginSubmitBtn').addEventListener('click', submitPinLogin);
  $('#bypassLoginBtn').addEventListener('click', () => enterApp({ role: 'kasir', nama: 'Kasir' }));

  // Dukungan keyboard di layar login
  document.addEventListener('keydown', (e) => {
    if (!$('#loginScreen').classList.contains('hidden')) {
      if (e.key >= '0' && e.key <= '9' && state.pinBuffer.length < 6) {
        state.pinBuffer += e.key;
        updatePinDots();
      } else if (e.key === 'Backspace') {
        state.pinBuffer = state.pinBuffer.slice(0, -1);
        updatePinDots();
      } else if (e.key === 'Enter') {
        submitPinLogin();
      }
    }
  });

  // Navbar actions
  $('#btnConnectPrinter').addEventListener('click', connectBluetoothPrinter);
  $('#btnSyncData').addEventListener('click', () => syncInitialData(true));
  $('#btnOpenProducts').addEventListener('click', () => {
    renderProductTable();
    openModal('productModal');
  });
  $('#btnOpenReport').addEventListener('click', () => {
    const today = getTodayIso();
    $('#reportDateInput').value = today;
    openModal('reportModal');
    loadDailyReport(today);
  });
  $('#btnLogout').addEventListener('click', () => {
    $('#appScreen').classList.add('hidden');
    $('#loginScreen').classList.remove('hidden');
  });

  // Pencarian produk
  $('#searchProductInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    $('#clearSearchBtn').classList.toggle('hidden', !state.searchQuery);
    renderProducts();
  });
  $('#clearSearchBtn').addEventListener('click', () => {
    state.searchQuery = '';
    $('#searchProductInput').value = '';
    $('#clearSearchBtn').classList.add('hidden');
    renderProducts();
  });

  // Toggle Grid / List
  $('#viewGridBtn').addEventListener('click', () => {
    state.viewMode = 'grid';
    $('#viewGridBtn').classList.add('bg-white', 'text-primary-600', 'shadow-sm');
    $('#viewGridBtn').classList.remove('text-slate-500');
    $('#viewListBtn').classList.remove('bg-white', 'text-primary-600', 'shadow-sm');
    $('#viewListBtn').classList.add('text-slate-500');
    renderProducts();
  });
  $('#viewListBtn').addEventListener('click', () => {
    state.viewMode = 'list';
    $('#viewListBtn').classList.add('bg-white', 'text-primary-600', 'shadow-sm');
    $('#viewListBtn').classList.remove('text-slate-500');
    $('#viewGridBtn').classList.remove('bg-white', 'text-primary-600', 'shadow-sm');
    $('#viewGridBtn').classList.add('text-slate-500');
    renderProducts();
  });

  // Keranjang
  $('#clearCartBtn').addEventListener('click', () => {
    if (state.cart.length === 0) return;
    if (confirm('Kosongkan semua item di keranjang?')) {
      state.cart = [];
      state.discount = 0;
      $('#discountInput').value = 0;
      renderCart();
    }
  });
  $('#discountInput').addEventListener('input', (e) => {
    state.discount = Number(e.target.value) || 0;
    renderCart();
  });
  $('#btnPayNow').addEventListener('click', openCheckoutModal);

  // Checkout Modal
  $$('.payment-method-btn').forEach((btn) => {
    btn.addEventListener('click', () => setPaymentMethod(btn.dataset.method));
  });
  $('#cashReceivedInput').addEventListener('input', updateCheckoutChange);
  $('#btnConfirmCheckout').addEventListener('click', confirmCheckout);

  // Receipt Modal
  $$('.paper-size-btn').forEach((btn) => {
    btn.addEventListener('click', () => setPaperSize(btn.dataset.paper));
  });
  $('#btnPrintReceipt').addEventListener('click', () => printReceiptDirect(state.lastReceipt));
  $('#btnCopyReceiptText').addEventListener('click', async () => {
    if (!state.lastReceipt) return;
    const text = buildPlainTextReceipt(state.lastReceipt);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Teks struk berhasil disalin!', 'success');
    } catch {
      showToast('Gagal menyalin teks struk.', 'error');
    }
  });

  // Produk CRUD
  $('#productForm').addEventListener('submit', handleSaveProduct);
  $('#btnResetProductForm').addEventListener('click', resetProductForm);

  // Laporan Harian
  $('#reportDateInput').addEventListener('change', (e) => {
    if (e.target.value) loadDailyReport(e.target.value);
  });

  // Tutup modal via tombol [data-close] atau klik area backdrop
  $$('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  ['checkoutModal', 'receiptModal', 'productModal', 'reportModal'].forEach((id) => {
    $(`#${id}`).addEventListener('click', (e) => {
      if (e.target.id === id) closeModal(id);
    });
  });
});