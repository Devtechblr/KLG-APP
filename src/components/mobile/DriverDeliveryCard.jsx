import { useNavigate, useOutletContext } from 'react-router-dom';
import { MapPin, Phone, Navigation, ChefHat, Clock, ChevronRight, Check, LocateFixed } from 'lucide-react';
import StatusBadge from './StatusBadge';
import SwipeButton from './SwipeButton';
import { fmtDateTime, fmtTime, inr, navHref, telHref } from '../../utils/format';
import { useData, useUi } from '../../context/DataContext';

// The steps a driver moves an order through once assigned.
export const DRIVER_STEP = {
  ASSIGNED: { to: 'OUT_FOR_DELIVERY', label: 'Swipe to start delivery' },
  PICKED_UP: { to: 'OUT_FOR_DELIVERY', label: 'Swipe to start delivery' },
  OUT_FOR_DELIVERY: { to: 'DELIVERED', label: 'Swipe to mark delivered' },
};
export const KITCHEN = ['PENDING', 'ACCEPTED', 'PREPARING'];
const PRE_DISPATCH = ['PENDING', 'ACCEPTED', 'PREPARING', 'PACKING', 'READY'];

// Real API: accept the offer/assignment -> start delivery -> complete.
// RIDER_ACCEPT is an app-only step that calls POST /rider/orders/:id/accept.
export function driverStep(order) {
  if (!('riderAccepted' in order)) return DRIVER_STEP[order.status] || null; // demo data
  if (order.status === 'OUT_FOR_DELIVERY') return DRIVER_STEP.OUT_FOR_DELIVERY;
  if (!PRE_DISPATCH.includes(order.status) && order.status !== 'ASSIGNED') return null;
  if (order.status === 'PENDING') return null; // restaurant hasn't accepted yet
  if (!order.riderAccepted) return { to: 'RIDER_ACCEPT', label: order.offer ? 'Swipe to accept offer' : 'Swipe to accept delivery' };
  // Once driver has accepted, they can directly start delivery and deliver to customer address
  return { to: 'OUT_FOR_DELIVERY', label: 'Swipe to start delivery' };
}
export const shortId = (id) => '#' + id.split('-').pop();
export const needsCash = (o) => o.paymentMethod === 'COD' && o.paymentStatus !== 'PAID';

// Shared by the card and the order screen.
export function useDriverAdvance() {
  const { actions, customerById } = useData();
  const { confirm } = useUi();
  return async (order) => {
    const step = driverStep(order);
    if (!step) return;

    if (step.to === 'DELIVERED' && needsCash(order)) {
      const ok = await confirm({
        title: `Collected ${inr(order.total, 2)}?`,
        message: `Confirm you received the cash from ${customerById[order.customerId]?.name}.`,
        confirmLabel: 'Cash received',
      });
      if (!ok) return;
    }
    return actions.setStatus(order.id, step.to, 'Updated by driver');
  };
}

export function useDriverDecline() {
  const { actions } = useData();
  const { confirm } = useUi();
  return async (order) => {
    const ok = await confirm({ title: 'Decline this offer?', message: `Order ${order.id} will be offered to other drivers.`, confirmLabel: 'Decline', danger: true });
    if (ok) actions.setStatus(order.id, 'RIDER_REJECT');
  };
}

export const driverWaitText = (order) => 'Order assigned · swipe to start delivery';

// 3 steps the driver sees on every active job.
const JOB_STEPS = ['Accept', 'Start', 'Deliver'];
export function jobStep(order) {
  if (order.status === 'DELIVERED') return 3;
  if (['OUT_FOR_DELIVERY', 'PICKED_UP'].includes(order.status)) return 2;
  if (order.riderAccepted || order.status === 'ASSIGNED') return 1;
  return 0;
}
export function nextHint(order) {
  const n = jobStep(order);
  if (n === 0) return 'Accept this delivery';
  if (n === 1) return 'Swipe to start delivery to customer address';
  return needsCash(order) ? `Deliver and collect ${inr(order.total)} cash` : 'Deliver to customer address';
}

export function JobSteps({ order }) {
  const n = jobStep(order);
  return (
    <ol className="job-steps" aria-label={`Step ${Math.min(n + 1, 3)} of 3`}>
      {JOB_STEPS.map((label, i) => (
        <li key={label} className={i < n ? 'done' : i === n ? 'now' : ''}>
          <span>{i < n ? <Check size={12} /> : i + 1}</span>{label}
        </li>
      ))}
    </ol>
  );
}

export function LiveLocationPill({ sharing, toPickup = false }) {
  if (!sharing) return null;
  const who = toPickup ? 'the restaurant' : 'customer';
  return sharing === 'denied'
    ? <p className="live-pill off"><LocateFixed size={14} /> Location is off · allow location so {toPickup ? 'the restaurant' : 'the customer'} can track you</p>
    : <p className="live-pill"><span className="live-dot" /> Live location shared with {who}</p>;
}

// Location is shared from accept: riding to the restaurant, then the delivery.
export const sharesLocation = (o) => o.status === 'OUT_FOR_DELIVERY' || (o.riderAccepted && !o.offer && !['DELIVERED', 'CANCELLED'].includes(o.status));

export default function DriverDeliveryCard({ order, customer, done = false }) {
  const navigate = useNavigate();
  const advance = useDriverAdvance();
  const decline = useDriverDecline();
  const step = driverStep(order);
  const finishedAt = done ? [...order.timeline].reverse().find((t) => t.status === order.status)?.at : null;
  const open = () => navigate(`/driver/order/${order.id}`);
  const { sharing } = useOutletContext() || {};

  return (
    <article className={`card jcard ${done ? 'is-done' : ''}`}>
      <button className="jc-head" onClick={open} aria-label={`Open order ${order.id}`}>
        <span>
          <strong className="jc-id">Order {shortId(order.id)}</strong>
          <small className="muted"><Clock size={12} /> {done && finishedAt ? fmtDateTime(finishedAt) : fmtTime(order.createdAt)}</small>
        </span>
        {order.offer ? <StatusBadge tone="orange" label="Offer" dot={false} /> : <StatusBadge status={order.status} dot={false} />}
        <ChevronRight size={18} className="muted" />
      </button>

      <div className="jc-body">
        <p className="jc-line"><span className="muted">Customer:</span> <b>{customer?.name}</b></p>
        <p className="jc-line jc-addr"><MapPin size={14} /> <span>{customer?.address}</span>{order.distanceKm ? <em>{order.distanceKm} km</em> : null}</p>
        <p className="jc-line">
          <span className="muted">{order.items.reduce((s, i) => s + i.qty, 0)} items</span>
          <span className="dot-sep" />
          <b>{inr(order.total)}</b>
          <span className={`jc-pay ${needsCash(order) && !done ? 'cash' : ''}`}>
            {order.paymentMethod === 'ONLINE' ? 'Paid online' : needsCash(order) ? 'Collect cash' : 'Cash collected'}
          </span>
        </p>
      </div>

      {!done && (
        <>
          <JobSteps order={order} />
          <p className="job-next">{nextHint(order)}</p>
          {sharesLocation(order) && <LiveLocationPill sharing={sharing} toPickup={order.status !== 'OUT_FOR_DELIVERY'} />}
          <div className="jc-quick">
            <a className="qa" href={telHref(customer?.phone)}><span className="qa-ic green"><Phone size={20} /></span>Call</a>
            <a className="qa" href={navHref(customer)} target="_blank" rel="noreferrer"><span className="qa-ic purple"><Navigation size={20} /></span>Navigate</a>
          </div>
          {step ? (
            <SwipeButton label={step.label} onConfirm={() => advance(order)} tone={step.to === 'DELIVERED' ? 'green' : 'orange'} />
          ) : (
            <div className="driver-wait">
              <ChefHat size={16} />
              {driverWaitText(order)}
            </div>
          )}
          {order.offer && <button className="btn btn-ghost btn-block" onClick={() => decline(order)}>Decline offer</button>}
        </>
      )}
    </article>
  );
}
