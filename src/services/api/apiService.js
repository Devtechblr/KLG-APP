// Production data service: talks to the shared KLG backend REST API.
// The backend's source of truth is MongoDB; this app never writes to Firestore directly.
import { api } from './http';
import { buildDb, hiddenDriverEmail } from './adapters';
import { POLL_MS } from '../../config';

const SESSION_KEY = 'klg.session';
const session = () => { try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch { return null; } };

// ---- Sign-in -------------------------------------------------------------
// POST /admin/login accepts an admin email, or a driver's email / 10-digit phone.
// It returns role 'Driver' for riders; the same JWT works on /rider/* routes.
export async function signIn(identifier, password) {
  const res = await api('/admin/login', { method: 'POST', auth: false, body: { email: identifier.trim(), password } });
  const who = res.admin || {};
  if (who.role === 'Driver') {
    return { role: 'driver', token: res.token, driverId: String(who.id), name: who.name, phone: who.phone, email: who.email };
  }
  return { role: 'admin', token: res.token, adminRole: who.role, adminId: String(who.id), name: who.name || 'Admin', email: who.email };
}

// ---- Loading -------------------------------------------------------------
async function loadAdmin(s) {
  const [orders, riders] = await Promise.all([
    api('/admin/orders', { query: { orderType: 'DELIVERY', limit: 300, page: 1 } }),
    api('/admin/riders'),
  ]);
  return buildDb({
    orders: orders.data || [],
    riders: riders.data || [],
    adminUser: { id: s.adminId, name: s.name, email: s.email, role: s.adminRole },
  });
}

async function loadDriver(s) {
  const [profile, available, active, completed, notifs, stats] = await Promise.all([
    api('/rider/profile'),
    api('/rider/orders/available').catch(() => ({ orders: [] })),
    api('/rider/orders/active'),
    api('/rider/orders/completed').catch(() => ({ orders: [] })),
    api('/rider/notifications').catch(() => ({ notifications: [] })),
    api('/rider/stats').catch(() => null),
  ]);
  const me = profile.rider;
  const db = buildDb({
    orders: [...(completed.orders || []), ...(available.orders || []), ...(active.orders || [])],
    riders: [{ ...me, _id: me.id }],
    meId: String(me.id || s.driverId),
    notifications: notifs.notifications || [],
  });
  db.stats = stats; // { totalRides, totalKm, todaysRides, todaysKm, weekRides, ... } from the server
  return db;
}

// ---- Actions -------------------------------------------------------------
const ADMIN_STATUS_ROUTE = {
  ACCEPTED: 'accept',
  PREPARING: 'preparing',
  PACKING: 'packing',
  READY: 'ready',
  OUT_FOR_DELIVERY: 'out-for-delivery',
  DELIVERED: 'delivered',
  CANCELLED: 'cancel',
};

async function adminSetStatus(order, status, note) {
  const route = ADMIN_STATUS_ROUTE[status];
  if (!route) throw new Error(`"${status}" can't be set from the app.`);
  await api(`/admin/orders/${order._id}/${route}`, { method: 'PATCH', body: status === 'CANCELLED' ? { reason: note || 'Cancelled by restaurant' } : {} });
}

// Driver steps. RIDER_ACCEPT / RIDER_REJECT are app-only pseudo statuses.
async function driverSetStatus(order, status) {
  const path = `/rider/orders/${encodeURIComponent(order.id)}`;
  if (status === 'RIDER_ACCEPT') return api(`${path}/accept`, { method: 'POST', body: {} });
  if (status === 'RIDER_REJECT') return api(`${path}/reject`, { method: 'POST', body: {} });
  if (status === 'OUT_FOR_DELIVERY') return api(`${path}/start`, { method: 'POST', body: {} });
  if (status === 'DELIVERED') return api(`${path}/complete`, { method: 'POST', body: {} });
  throw new Error('This step is done by the restaurant.');
}

export const apiService = {
  mode: 'api',

  async loadAll() {
    const s = session();
    if (!s?.token) return buildDb({});
    return s.role === 'driver' ? loadDriver(s) : loadAdmin(s);
  },

  // Live updates: re-read every POLL_MS while the app is visible.
  subscribe(onChange, onError) {
    let stopped = false;
    let busy = false;
    const tick = async () => {
      const s = session();
      // Keeps polling while the app is in the background, so a new order rings
      // within one poll even if the server's push is late or missing.
      if (stopped || busy || !s?.token) return;
      busy = true;
      try { onChange(await apiService.loadAll()); } catch (e) { onError?.(e); } finally { busy = false; }
    };
    const id = setInterval(tick, POLL_MS);
    const onVis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', onVis);
    return () => { stopped = true; clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  },

  async save() { return true; }, // writes go through the specific actions below
  async reset() { return apiService.loadAll(); },

  actions: {
    setStatus: (order, status, note) => (session()?.role === 'driver' ? driverSetStatus(order, status) : adminSetStatus(order, status, note)),
    assignDriver: (order, driverId) => api(`/admin/orders/${order._id}/assign-rider`, { method: 'PATCH', body: { riderId: driverId, mode: 'MANUAL' } }),
    autoAssign: (order) => api(`/admin/orders/${order._id}/assign-rider`, { method: 'PATCH', body: { mode: 'AUTO' } }),
    upsertDriver: (d) => {
      const body = { name: d.name, phone: d.phone, vehicleNumber: d.vehicleNo, status: d.online ? 'AVAILABLE' : 'OFFLINE' };
      if (d.email) body.email = d.email;
      // The app has no email field, but the server's riders collection has a
      // unique email index: only ONE driver may be saved without an email. A new
      // driver gets a hidden one from their (unique) mobile number. ".invalid" is
      // reserved, never delivers mail, and is hidden again in toDriver().
      else if (!d.id) body.email = hiddenDriverEmail(d.phone);
      if (d.password) body.password = d.password;
      return d.id ? api(`/admin/riders/${d.id}`, { method: 'PUT', body }) : api('/admin/riders', { method: 'POST', body });
    },
    toggleDriverOnline: (driver) => (session()?.role === 'driver'
      ? api('/rider/status', { method: 'PATCH', body: { status: driver.online ? 'OFFLINE' : 'AVAILABLE' } })
      : api(`/admin/riders/${driver.id}/status`, { method: 'PATCH', body: { status: driver.online ? 'OFFLINE' : 'AVAILABLE' } })),
    // Delivery / Self Order (Pickup) ON-OFF switches — same setting as the admin
    // website's Settings → Operating Hours. /admin/order-modes is open to the
    // Delivery role; until that server update is live, fall back to
    // /admin/settings (Super Admin / Admin only).
    getOrderModes: async () => {
      try {
        const { data = {} } = await api('/admin/order-modes');
        return { delivery: data.deliveryEnabled !== false, pickup: data.pickupEnabled !== false };
      } catch (e) {
        if (e.status !== 404) throw e;
        // Old server: only Super Admin / Admin can read it there.
        const { data = {} } = await api('/admin/settings').catch((e2) => { throw e2.status === 403 ? e : e2; });
        return { delivery: data.deliveryHours?.enabled !== false, pickup: data.pickupHours?.enabled !== false };
      }
    },
    setOrderMode: async (mode, enabled) => {
      const field = mode === 'pickup' ? 'pickupEnabled' : 'deliveryEnabled';
      try {
        const { data = {} } = await api('/admin/order-modes', { method: 'PATCH', body: { [field]: enabled } });
        return { delivery: data.deliveryEnabled !== false, pickup: data.pickupEnabled !== false };
      } catch (e) {
        if (e.status !== 404) throw e;
        await api('/admin/settings', { method: 'PUT', body: { [field]: enabled } }).catch((e2) => { throw e2.status === 403 ? e : e2; });
        return null;
      }
    },
    // Menu items ON/OFF for all customers (Super Admin / Admin / Delivery login).
    staffMenu: async () => {
      const { data = {} } = await api('/admin/staff/menu-items');
      return { items: data.items || [], categories: data.categories || [] };
    },
    setItemAvailable: async (id, isAvailable) => {
      const { data } = await api(`/admin/staff/menu-items/${id}`, { method: 'PATCH', body: { isAvailable } });
      return data;
    },
    // New menu item: same call as the admin website's Food Items → Add item
    // (POST /admin/menu, multipart; the photo goes in the "image" field).
    createMenuItem: async (item, imageFile) => {
      const form = new FormData();
      Object.entries(item).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') form.append(k, String(v)); });
      if (imageFile) form.append('image', imageFile);
      const { data } = await api('/admin/menu', { method: 'POST', body: form, timeoutMs: 60000 });
      return data;
    },
    // Full item (price, parcel amount…) for editing: the staff list only has
    // name / photo / ON-OFF, so read it from the website's admin list.
    menuItemDetails: async (id) => {
      const { data } = await api('/admin/menu?limit=1000');
      const list = Array.isArray(data) ? data : data?.items || [];
      const found = list.find((i) => (i._id || i.id) === id);
      if (!found) throw Object.assign(new Error('Item not found. Pull down to refresh the list.'), { status: 404 });
      return found;
    },
    // Edit: same call as the website's Food Items → Edit (PUT /admin/menu/:id,
    // multipart). Every field is sent so nothing is left out.
    updateMenuItem: async (id, item, imageFile) => {
      const form = new FormData();
      Object.entries(item).forEach(([k, v]) => { if (v !== undefined && v !== null) form.append(k, String(v)); });
      if (imageFile) form.append('image', imageFile);
      const { data } = await api(`/admin/menu/${id}`, { method: 'PUT', body: form, timeoutMs: 60000 });
      return data;
    },
    // Customer menu banners (Super Admin / Admin). The image is a base64 data
    // URL, same as the admin website's Banners page.
    listBanners: async () => {
      const { data } = await api('/admin/banners');
      return Array.isArray(data) ? data : [];
    },
    createBanner: async (banner) => {
      const { data } = await api('/admin/banners', { method: 'POST', body: banner, timeoutMs: 60000 });
      return data;
    },
    updateBanner: async (id, changes) => {
      const { data } = await api(`/admin/banners/${encodeURIComponent(id)}`, { method: 'PUT', body: changes, timeoutMs: 60000 });
      return data;
    },
    deleteBanner: (id) => api(`/admin/banners/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    markNotificationRead: (id) => api(`/rider/notifications/${id}/read`, { method: 'POST', body: {} }),
    sendLocation: (order, coords) => api(`/rider/orders/${encodeURIComponent(order.id)}/location`, {
      method: 'POST', body: { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy },
    }),
  },
};
