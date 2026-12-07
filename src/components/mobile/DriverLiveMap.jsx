// Admin view of the driver's live position.
// The driver's phone posts GPS to /rider/orders/:id/location (native service,
// every few seconds) from the moment the driver accepts the order; the server
// returns it on the order as deliveryTracking. (A server that only takes GPS
// once the order is OUT_FOR_DELIVERY shows nothing before pickup.) While the
// Live tracking sheet is open the app re-reads orders every LIVE_MS.
import { useEffect, useState } from 'react';
import { Bike, MapPin, Navigation } from 'lucide-react';
import BottomSheet from './BottomSheet';
import { useData } from '../../context/DataContext';

const STALE_MS = 2 * 60 * 1000;
const LIVE_MS = 5000;
const ACTIVE = ['PENDING', 'PREPARING', 'PACKING', 'OUT_FOR_DELIVERY'];

// ~11 m steps: the map only reloads when the driver has actually moved.
const pt = (lat, lng) => `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`;

export function agoText(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

/** Show the Live tracking button for this order? (a driver is on it and it is not finished) */
export const canTrack = (order, driver) => !!(driver || order.riderName) && ACTIVE.includes(order.status);

export default function DriverLiveMap({ order, customer, driver, big = false }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);

  const tr = order.tracking;
  const who = driver?.name || order.riderName || 'Driver';
  const dest = customer?.lat != null && customer?.lng != null ? pt(customer.lat, customer.lng) : customer?.address || '';
  const frameCls = `card map-card live-map-frame ${big ? 'big' : ''}`;

  const toPickup = order.status !== 'OUT_FOR_DELIVERY';

  // No GPS yet: show where the order is going, and say when tracking starts.
  if (!tr) {
    const before = toPickup && !order.riderAccepted;
    return (
      <div className="live-map">
        <p className="live-pill off" role="status">
          <Bike size={14} />
          {before
            ? `Live location starts when ${who} accepts the order.`
            : `Waiting for ${who}'s location… (the driver's phone must allow location)`}
        </p>
        {dest && (
          <div className={frameCls}>
            <span className="map-chip"><MapPin size={13} /> Customer</span>
            <iframe title="Customer location map" src={`https://maps.google.com/maps?q=${encodeURIComponent(dest)}&z=15&output=embed`} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
          </div>
        )}
      </div>
    );
  }

  const from = pt(tr.latitude, tr.longitude);
  // On the way: route from the driver to the customer. Before pickup (riding to
  // the restaurant) or with no address: the driver's pin.
  const route = dest && !toPickup;
  const src = route
    ? `https://maps.google.com/maps?saddr=${encodeURIComponent(from)}&daddr=${encodeURIComponent(dest)}&output=embed`
    : `https://maps.google.com/maps?q=${encodeURIComponent(from)}&z=16&output=embed`;
  const openHref = route
    ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(from)}&destination=${encodeURIComponent(dest)}&travelmode=two-wheeler`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(from)}`;
  const age = now - new Date(tr.updatedAt).getTime();
  const stale = !(age < STALE_MS);

  return (
    <div className="live-map">
      <p className={`live-pill ${stale ? 'off' : ''}`} role="status">
        {stale ? <Bike size={14} /> : <span className="live-dot" />}
        {stale
          ? `${who}'s phone stopped sending location · last seen ${agoText(age)}`
          : `${who} live${toPickup ? ' · going to the restaurant' : ''} · updated ${agoText(age)}`}
      </p>
      <div className={frameCls}>
        <span className="map-chip"><Bike size={13} /> {toPickup ? `${who} → Restaurant` : `${who} → Customer`}</span>
        <iframe title={`${who} live location`} src={src} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
        <a className="map-go" href={openHref} target="_blank" rel="noreferrer"><Navigation size={16} /> Open in Maps</a>
      </div>
    </div>
  );
}

/** Live tracking button + full-screen map sheet that refreshes every 5 s while open. */
export function LiveTrackingButton({ order, customer, driver, className = 'btn btn-soft btn-sm' }) {
  const [open, setOpen] = useState(false);
  const { db, actions } = useData();
  useEffect(() => {
    if (!open) return undefined;
    actions?.reloadQuiet?.();
    const t = setInterval(() => actions?.reloadQuiet?.(), LIVE_MS);
    return () => clearInterval(t);
  }, [open, actions]);
  // Always draw the newest copy of the order (the list re-reads while open).
  const live = db?.orders.find((o) => o.id === order.id) || order;
  const who = driver?.name || order.riderName || 'driver';
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-label={`Live tracking ${who}`}>
        <span className="live-dot" /> Live tracking
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title={`Live tracking · ${order.id}`} tall>
        {open && <DriverLiveMap order={live} customer={customer} driver={driver} big />}
      </BottomSheet>
    </>
  );
}
