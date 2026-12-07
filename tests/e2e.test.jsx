// End-to-end flows: the real app (live mode) driven through its screens,
// against the simulated KLG backend in fakeBackend.js.
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App';
import { DataProvider } from '../src/context/DataContext';
import { SessionProvider } from '../src/context/SessionContext';
import { installFakeBackend, makeOrder } from './fakeBackend';
import { resetOrderModes } from '../src/hooks/useOrderModes';

function renderApp(path = '/login') {
  return render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <SessionProvider><DataProvider><App /></DataProvider></SessionProvider>
    </MemoryRouter>
  );
}

async function signIn(identifier, password) {
  fireEvent.change(await screen.findByLabelText('Email or mobile number'), { target: { value: identifier } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

const click = (name) => fireEvent.click(screen.getByRole('button', { name }));
const swipe = async (label) => fireEvent.keyDown(await screen.findByRole('button', { name: label }), { key: 'Enter' });
const confirmDialog = async (confirmLabel) => {
  const dlg = (await screen.findAllByRole('alertdialog')).at(-1); // topmost
  fireEvent.click(within(dlg).getByRole('button', { name: confirmLabel }));
};

describe('sign-in', () => {
  it('shows a clear error for a wrong password', async () => {
    installFakeBackend();
    renderApp();
    await signIn('desk@klg.test', 'nope');
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email/phone or password.');
  });

  it('refuses admin roles that cannot use the delivery app', async () => {
    installFakeBackend();
    renderApp();
    await signIn('kitchen@klg.test', 'kitchen-pass');
    expect(await screen.findByRole('alert')).toHaveTextContent(/"Self" role can't use the delivery app/);
  });

  it('signs in again by itself when the 24 h token expires (alerts keep working next day)', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 1 }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    await screen.findAllByText('KLG-T1');
    const first = JSON.parse(localStorage.getItem('klg.session')).token;
    be.state.tokens.clear(); // token expired on the server
    click('Accept Order');
    await waitFor(() => expect(JSON.parse(localStorage.getItem('klg.session') || '{}').token).not.toBe(first));
    expect(screen.queryByText(/Your session expired/)).toBeNull();
    expect(screen.getAllByText('KLG-T1').length).toBeGreaterThan(0);
  });

  it('renews an expired saved session when the app is opened the next day', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 1 }));
    const old = be.sign('admin', 'a1', 'Delivery', -60); // expired a minute ago
    localStorage.setItem('klg.session', JSON.stringify({ role: 'admin', token: old, adminRole: 'Delivery', adminId: 'a1', name: 'Front Desk' }));
    localStorage.setItem('klg.autologin', JSON.stringify({ identifier: 'desk@klg.test', password: 'desk-pass' }));
    renderApp('/admin/delivery-orders');
    await screen.findAllByText('KLG-T1');
    await waitFor(() => expect(JSON.parse(localStorage.getItem('klg.session')).token).not.toBe(old));
  });

  // SKIPPED, open question: since 64d028b ("sessions permanent") the app never signs
  // out by itself. When the saved password was changed, renewal fails quietly and the
  // phone stays on screen with every request refused and no message. Decide whether
  // to bring back the "password was changed" notice, then re-enable or rewrite this.
  it.skip('goes back to sign-in when the saved password no longer works', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 1 }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    await screen.findAllByText('KLG-T1');
    be.state.admins[0].password = 'changed';
    be.state.tokens.clear();
    click('Accept Order');
    expect(await screen.findByRole('alert')).toHaveTextContent('password was changed');
    expect(localStorage.getItem('klg.session')).toBeNull();
    expect(localStorage.getItem('klg.autologin')).toBeNull();
  });
});

// Flow since e09bea8: accept -> assign driver straight away -> driver accepts,
// starts and delivers. No Parcel Ready step, no admin Mark Delivered.
describe('full delivery: accept -> assign driver -> driver starts -> delivered', () => {
  it('runs the whole lifecycle against the backend rules', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 1001 }));
    const order = () => be.state.orders[0];
    const asAdmin = async () => { localStorage.clear(); const v = renderApp(); await signIn('desk@klg.test', 'desk-pass'); await screen.findAllByText('KLG-T1001'); return v; };
    const asDriver = async () => { localStorage.clear(); const v = renderApp(); await signIn('9000000001', 'ravi-pass'); await screen.findAllByText('Order #T1001'); return v; };

    // 1. Delivery staff accept the new order -> Preparing. No driver is contacted by itself.
    let view = await asAdmin();
    expect(screen.getByText(/auto-accepts in/)).toBeInTheDocument();
    click('Accept Order');
    await waitFor(() => expect(order().orderStatus).toBe('PREPARING'));
    expect(order().assignmentMode).not.toBe('AUTO');
    expect(screen.queryByRole('button', { name: 'Parcel Ready' })).toBeNull();

    // 2. Right after accepting, the main button is Assign Driver (offline drivers can't be picked)
    fireEvent.click(await screen.findByRole('button', { name: 'Assign Driver' }));
    expect(await screen.findByRole('dialog', { name: 'Assign Driver' })).toBeInTheDocument();
    expect(screen.getByText('All online drivers').closest('[role="radio"]')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Sita Driver').closest('[role="radio"]')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByText('Ravi Driver').closest('[role="radio"]'));
    click('Assign to Ravi Driver');
    await waitFor(() => expect(order()).toMatchObject({ riderId: 'r1', riderAcceptedAt: null }));
    expect(await screen.findByText('Waiting for driver to accept')).toBeInTheDocument();
    view.unmount();

    // 3. Driver gets the ringing "incoming delivery" screen and accepts
    view = await asDriver();
    const incoming = await screen.findByRole('alertdialog', { name: 'Order #T1001' });
    expect(within(incoming).getByText('Delivery assigned to you')).toBeInTheDocument();
    fireEvent.click(within(incoming).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(order().riderAcceptedAt).not.toBeNull());
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Order #T1001' })).toBeNull());

    // 4. Driver starts (no wait for a parcel-ready step) and delivers (COD -> confirm cash)
    await swipe('Swipe to start delivery');
    await waitFor(() => expect(order().orderStatus).toBe('OUT_FOR_DELIVERY'));
    await swipe('Swipe to mark delivered');
    await confirmDialog('Cash received');
    await waitFor(() => expect(order().orderStatus).toBe('DELIVERED'));
    expect(be.state.riders[0].status).toBe('AVAILABLE');
    expect(order().statusHistory.map((h) => h.status)).toEqual(['PENDING', 'PREPARING', 'ACCEPTED', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    fireEvent.click(screen.getByRole('link', { name: /History/ }));
    expect(await screen.findByText('Order #T1001')).toBeInTheDocument();
  });

  it('only the driver marks an order delivered: the admin has no Mark Delivered button', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 1002, orderStatus: 'OUT_FOR_DELIVERY', riderId: 'r1', riderName: 'Ravi Driver', riderAcceptedAt: 'x' }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    expect(await screen.findByText('Picked up · on the way')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark Delivered' })).toBeNull();
    expect(be.state.orders[0].orderStatus).toBe('OUT_FOR_DELIVERY');
  });

  it('Live tracking button opens the map with the driver live, and follows the driver', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({
      n: 1004, orderStatus: 'OUT_FOR_DELIVERY', riderId: 'r1', riderName: 'Ravi Driver', riderAcceptedAt: 'x',
      deliveryTracking: { latitude: 12.95123, longitude: 77.58456, accuracy: 10, updatedAt: new Date(Date.now() - 20000).toISOString() },
    }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    fireEvent.click(await screen.findByRole('button', { name: 'Live tracking Ravi Driver' }));
    const sheet = await screen.findByRole('dialog', { name: 'Live tracking · KLG-T1004' });
    expect(within(sheet).getByText(/Ravi Driver live · updated \d+ s ago/)).toBeInTheDocument();
    // the driver moves; the open sheet re-reads within a few seconds
    be.state.orders[0].deliveryTracking = { latitude: 12.96, longitude: 77.588, updatedAt: new Date().toISOString() };
    await waitFor(() => expect(within(sheet).getByTitle('Ravi Driver live location').getAttribute('src'))
      .toContain(`saddr=${encodeURIComponent('12.9600,77.5880')}`), { timeout: 7000 });
    expect(within(sheet).getByText(/Ravi Driver live · updated just now/)).toBeInTheDocument();
  }, 10000);

  it('Live tracking before the driver accepts shows the customer map and says when tracking starts', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 1007, orderStatus: 'PREPARING', riderId: 'r1', riderName: 'Ravi Driver' }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    fireEvent.click(await screen.findByRole('button', { name: 'Live tracking Ravi Driver' }));
    const sheet = await screen.findByRole('dialog', { name: 'Live tracking · KLG-T1007' });
    expect(within(sheet).getByText(/Live location starts when Ravi Driver accepts the order/)).toBeInTheDocument();
    expect(within(sheet).getByTitle('Customer location map')).toBeInTheDocument();
  });

  it('after accept, the admin sees the driver going to the restaurant', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({
      n: 1009, orderStatus: 'PREPARING', riderId: 'r1', riderName: 'Ravi Driver', riderAcceptedAt: 'x',
      deliveryTracking: { latitude: 12.94, longitude: 77.57, updatedAt: new Date(Date.now() - 15000).toISOString() },
    }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    fireEvent.click(await screen.findByRole('button', { name: 'Live tracking Ravi Driver' }));
    const sheet = await screen.findByRole('dialog', { name: 'Live tracking · KLG-T1009' });
    expect(within(sheet).getByText(/Ravi Driver live · going to the restaurant · updated \d+ s ago/)).toBeInTheDocument();
    expect(within(sheet).getByTitle('Ravi Driver live location').getAttribute('src')).toContain(`q=${encodeURIComponent('12.9400,77.5700')}`);
  });

  it('the driver phone shares GPS from accept, before pickup', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 1010, orderStatus: 'PREPARING', riderId: 'r1', riderName: 'Ravi Driver', riderAcceptedAt: 'x' }));
    const watch = (ok) => { ok({ coords: { latitude: 12.931, longitude: 77.561, accuracy: 8 } }); return 1; };
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: watch, clearWatch: () => {} } });
    let view;
    try {
      view = renderApp();
      await signIn('ravi@klg.test', 'ravi-pass');
      await waitFor(() => expect(be.state.orders[0].deliveryTracking).toMatchObject({ latitude: 12.931, longitude: 77.561 }));
      expect(await screen.findAllByText('Live location shared with the restaurant')).not.toHaveLength(0);
    } finally {
      view?.unmount();
      delete navigator.geolocation;
    }
  });

  it('order details shows the live route from the driver to the customer', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({
      n: 1008, orderStatus: 'OUT_FOR_DELIVERY', riderId: 'r1', riderName: 'Ravi Driver', riderAcceptedAt: 'x',
      deliveryTracking: { latitude: 12.95123, longitude: 77.58456, accuracy: 10, updatedAt: new Date(Date.now() - 20000).toISOString() },
    }));
    let view = renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    await waitFor(() => expect(localStorage.getItem('klg.session')).not.toBeNull());
    view.unmount();
    view = renderApp('/admin/delivery-orders/KLG-T1008');
    const map = await screen.findByTitle('Ravi Driver live location');
    // route from the driver's position to the customer's pin
    expect(map.getAttribute('src')).toContain(`saddr=${encodeURIComponent('12.9512,77.5846')}`);
    expect(map.getAttribute('src')).toContain(`daddr=${encodeURIComponent('12.9700,77.5900')}`);
  });

  it('says when the driver phone stopped sending location, or has not sent any yet', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({
      n: 1005, orderStatus: 'OUT_FOR_DELIVERY', riderId: 'r1', riderName: 'Ravi Driver', riderAcceptedAt: 'x',
      deliveryTracking: { latitude: 12.95, longitude: 77.58, updatedAt: new Date(Date.now() - 6 * 60000).toISOString() },
    }));
    be.state.orders.push(makeOrder({ n: 1006, orderStatus: 'OUT_FOR_DELIVERY', riderId: 'r2', riderName: 'Sita Driver', riderAcceptedAt: 'x' }));
    let view = renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    await waitFor(() => expect(localStorage.getItem('klg.session')).not.toBeNull());
    view.unmount();
    view = renderApp('/admin/delivery-orders/KLG-T1005');
    expect(await screen.findByText(/stopped sending location · last seen 6 min ago/)).toBeInTheDocument();
    view.unmount();
    renderApp('/admin/delivery-orders/KLG-T1006');
    expect(await screen.findByText(/Waiting for Sita Driver's location/)).toBeInTheDocument();
  });

  it('a ready parcel without a driver opens Assign Driver', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 1003, orderStatus: 'PACKING' }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    fireEvent.click(await screen.findByRole('button', { name: 'Assign Driver' }));
    expect(await screen.findByRole('dialog', { name: 'Assign Driver' })).toBeInTheDocument();
    expect(screen.getByText('Order', { exact: false, selector: '.sheet-sub' })).toHaveTextContent('KLG-T1003');
  });
});

describe('auto offers', () => {
  it('admin offers to all online drivers; a driver can decline', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 2002, orderStatus: 'PACKING' }));
    const view = renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    fireEvent.click(await screen.findByRole('button', { name: 'Assign Driver' }));
    click('Send to all online drivers (1)');
    await waitFor(() => expect(be.state.orders[0]).toMatchObject({ assignmentMode: 'AUTO', offeredRiderIds: ['r1'] }));
    expect(await screen.findByText(/offered to 1 online driver/)).toBeInTheDocument();

    view.unmount();
    localStorage.clear();
    renderApp();
    await signIn('ravi@klg.test', 'ravi-pass');
    const incoming = await screen.findByRole('alertdialog', { name: 'Order #T2002' });
    expect(within(incoming).getByText('New delivery request')).toBeInTheDocument();
    fireEvent.click(within(incoming).getByRole('button', { name: 'Decline' }));
    await confirmDialog('Decline');
    await waitFor(() => expect(be.state.orders[0].rejectedRiderIds).toEqual(['r1']));
    expect(await screen.findByText('Waiting for orders')).toBeInTheDocument();
  });
});

describe('driver rules from the backend are shown to the driver', () => {
  it('cannot accept while offline, then can after going online', async () => {
    const be = installFakeBackend();
    be.state.riders[1].status = 'OFFLINE';
    be.state.orders.push(makeOrder({ n: 3003, orderStatus: 'READY', riderId: 'r2', riderName: 'Sita Driver' }));
    renderApp();
    await signIn('9000000002', 'sita-pass');
    await swipe('Swipe to accept delivery');
    expect(await screen.findByText('Go online to accept deliveries.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('checkbox')[0]); // Online toggle
    await waitFor(() => expect(be.state.riders[1].status).toBe('AVAILABLE'));
    await swipe('Swipe to accept delivery');
    await waitFor(() => expect(be.state.orders[0].riderAcceptedAt).not.toBeNull());
  });

  it('a driver can accept a second order while the first is still active', async () => {
    const be = installFakeBackend();
    be.state.riders[1].status = 'AVAILABLE';
    be.state.orders.push(makeOrder({ n: 3004, orderStatus: 'READY', riderId: 'r2', riderName: 'Sita Driver' }));
    be.state.orders.push(makeOrder({ n: 3005, orderStatus: 'READY', riderId: 'r2', riderName: 'Sita Driver' }));
    renderApp();
    await signIn('9000000002', 'sita-pass');
    const swipeFirst = async () => fireEvent.keyDown((await screen.findAllByRole('button', { name: 'Swipe to accept delivery' }))[0], { key: 'Enter' });
    await swipeFirst();
    await waitFor(() => expect(be.state.orders.filter((o) => o.riderAcceptedAt).length).toBe(1));
    await swipeFirst();
    await waitFor(() => expect(be.state.orders.filter((o) => o.riderAcceptedAt).length).toBe(2));
    expect(screen.queryByText(/already have an active delivery/i)).not.toBeInTheDocument();
  });
});

describe('drivers management', () => {
  it('admin adds a driver without an email, even when another driver already has none', async () => {
    const be = installFakeBackend();
    // like the live DB: one driver already saved with no email (unique email index)
    be.state.riders.push({ _id: 'r9', name: 'Old No-Mail', phone: '9000000099', password: 'x', status: 'OFFLINE', vehicleNumber: '', createdAt: new Date().toISOString() });
    const view = renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    await waitFor(() => expect(localStorage.getItem('klg.session')).not.toBeNull());
    view.unmount();
    renderApp('/admin/drivers'); // session persists across app restarts
    expect(await screen.findByText('Ravi Driver')).toBeInTheDocument();
    fireEvent.click((await screen.findAllByRole('button', { name: /Add/ }))[0]);
    expect(screen.queryByText(/Email/)).toBeNull(); // no email field when adding a driver
    expect(screen.queryByPlaceholderText('driver@example.com')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('e.g. Ramesh Kumar'), { target: { value: 'Kiran New' } });
    fireEvent.change(screen.getByPlaceholderText('10-digit number'), { target: { value: '9000000009' } });
    fireEvent.change(screen.getByPlaceholderText('At least 6 characters'), { target: { value: 'kiran-pass' } });
    fireEvent.change(screen.getByPlaceholderText('KA-05-AB-1234'), { target: { value: 'ka03ef9999' } });
    click('Add driver');
    await waitFor(() => expect(be.state.riders.at(-1)).toMatchObject({ name: 'Kiran New', phone: '9000000009', password: 'kiran-pass', vehicleNumber: 'KA03EF9999' }));
    // hidden unique email from the mobile number, so the unique email index never clashes
    expect(be.state.riders.at(-1).email).toBe('9000000009@driver.klg.invalid');
    expect(screen.queryByText('Driver added')).toBeTruthy();
    expect(screen.queryByText(/driver\.klg\.invalid/)).toBeNull(); // never shown

    // a second new driver works too
    fireEvent.click((await screen.findAllByRole('button', { name: /Add/ }))[0]);
    fireEvent.change(screen.getByPlaceholderText('e.g. Ramesh Kumar'), { target: { value: 'Meena New' } });
    fireEvent.change(screen.getByPlaceholderText('10-digit number'), { target: { value: '9000000010' } });
    fireEvent.change(screen.getByPlaceholderText('At least 6 characters'), { target: { value: 'meena-pass' } });
    fireEvent.change(screen.getByPlaceholderText('KA-05-AB-1234'), { target: { value: 'ka03ef1111' } });
    click('Add driver');
    await waitFor(() => expect(be.state.riders.at(-1)).toMatchObject({ name: 'Meena New', email: '9000000010@driver.klg.invalid' }));
  });
});

describe('ordering on / off (same switches as the admin website)', () => {
  const bar = () => within(document.querySelector('.m-modes'));
  const topBar = async () => {
    await waitFor(() => expect(document.querySelector('.m-modes')).not.toBeNull());
    return bar();
  };

  // Since e09bea8 only Delivery has a switch, next to the Delivery Orders heading (no Pickup switch).
  it('the order desk (Delivery role) turns Delivery off and on next to the heading', async () => {
    const be = installFakeBackend();
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    const delivery = (await topBar()).getByRole('checkbox', { name: 'Delivery Orders' });
    expect(delivery).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Self Order (Pickup) Orders' })).toBeNull();

    fireEvent.click(delivery); // OFF asks first
    await confirmDialog('Turn OFF');
    await waitFor(() => expect(be.state.settings.deliveryHours.enabled).toBe(false));
    expect(be.state.settings.pickupHours.enabled).toBe(true);
    await waitFor(() => expect(bar().getByRole('checkbox', { name: 'Delivery Orders' })).not.toBeChecked());

    fireEvent.click(bar().getByRole('checkbox', { name: 'Delivery Orders' })); // ON is instant
    await waitFor(() => expect(be.state.settings.deliveryHours.enabled).toBe(true));
  });

  it('cancelling the OFF question changes nothing', async () => {
    const be = installFakeBackend();
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    fireEvent.click((await topBar()).getByRole('checkbox', { name: 'Delivery Orders' }));
    await confirmDialog('Go back');
    expect(be.state.settings.deliveryHours.enabled).toBe(true);
    expect(bar().getByRole('checkbox', { name: 'Delivery Orders' })).toBeChecked();
  });

  it('Settings shows the same Delivery switch', async () => {
    const be = installFakeBackend();
    be.state.settings.deliveryHours.enabled = false;
    const view = renderApp();
    await signIn('owner@klg.test', 'owner-pass');
    await waitFor(() => expect(localStorage.getItem('klg.session')).not.toBeNull());
    view.unmount();
    renderApp('/admin/settings');
    const page = within(document.querySelector('.main'));
    expect(await page.findByRole('checkbox', { name: 'Delivery Orders' })).not.toBeChecked();
    expect(page.queryByRole('checkbox', { name: 'Self Order (Pickup) Orders' })).toBeNull();
  });

  it('before the server update: Admin still works, the order desk is told to update', async () => {
    let be = installFakeBackend();
    be.state.oldServer = true;
    let view = renderApp();
    await signIn('owner@klg.test', 'owner-pass');
    fireEvent.click((await topBar()).getByRole('checkbox', { name: 'Delivery Orders' }));
    await confirmDialog('Turn OFF');
    await waitFor(() => expect(be.state.settings.deliveryHours.enabled).toBe(false));
    view.unmount();
    localStorage.clear();
    resetOrderModes(); // what Log out does

    be = installFakeBackend();
    be.state.oldServer = true;
    view = renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    await waitFor(() => expect(localStorage.getItem('klg.session')).not.toBeNull());
    view.unmount();
    renderApp('/admin/settings');
    expect(await screen.findByText('Needs the latest KLG server update.')).toBeInTheDocument();
    expect(document.querySelector('.m-modes')).toBeNull();
  });
});

describe('menu items on / off (top bar, no PIN)', () => {
  const openItems = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Menu items on / off' }));
    return screen.findByRole('checkbox', { name: 'Dosa' });
  };

  it('opens straight to the items; switching one OFF hides it for customers, ON brings it back', async () => {
    const be = installFakeBackend();
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    const dosa = await openItems();
    expect(screen.queryByLabelText('Staff PIN')).toBeNull();
    expect(dosa).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Lemon Tea' })).not.toBeChecked();
    expect(screen.getByText(/1 hidden/)).toBeInTheDocument();

    fireEvent.click(dosa);
    await waitFor(() => expect(be.state.menuItems.find((i) => i.name === 'Dosa').isAvailable).toBe(false));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Lemon Tea' }));
    await waitFor(() => expect(be.state.menuItems.find((i) => i.name === 'Lemon Tea').isAvailable).toBe(true));
  });

  it('search and category filter the list', async () => {
    installFakeBackend();
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    await openItems();
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'beverages' } });
    expect(screen.queryByRole('checkbox', { name: 'Dosa' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Coffee' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search items…'), { target: { value: 'lemon' } });
    expect(screen.queryByRole('checkbox', { name: 'Coffee' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Lemon Tea' })).toBeInTheDocument();
  });

  it('before the server update it says so', async () => {
    const be = installFakeBackend();
    be.state.oldServer = true;
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    fireEvent.click(await screen.findByRole('button', { name: 'Menu items on / off' }));
    expect(await screen.findByText('Needs the latest KLG server update.')).toBeInTheDocument();
  });
});

describe('Menu Items page (add + hide)', () => {
  const openPage = async (email, password) => {
    let view = renderApp();
    await signIn(email, password);
    await waitFor(() => expect(localStorage.getItem('klg.session')).not.toBeNull());
    view.unmount();
    view = renderApp('/admin/menu-items');
    await screen.findByRole('checkbox', { name: 'Dosa' });
    return view;
  };

  it('adds a new item with the same multipart call as the website; it shows in the list', async () => {
    const be = installFakeBackend();
    await openPage('owner@klg.test', 'owner-pass');
    click('Add item');
    const sheet = await screen.findByRole('dialog', { name: 'Add menu item' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add item' }));
    expect(within(sheet).getByText('Enter the item name')).toBeInTheDocument();
    expect(be.state.calls.some((c) => c.path === '/admin/menu')).toBe(false);

    fireEvent.change(within(sheet).getByPlaceholderText('e.g. Masala Dosa'), { target: { value: 'Masala Dosa' } });
    fireEvent.change(within(sheet).getByLabelText('Item category'), { target: { value: 'south-indian' } });
    fireEvent.change(within(sheet).getByLabelText('Price'), { target: { value: '70' } });
    fireEvent.change(within(sheet).getByLabelText('Delivery price'), { target: { value: '85' } });
    fireEvent.change(within(sheet).getByLabelText('Parcel amount'), { target: { value: '10' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add item' }));

    await waitFor(() => expect(be.state.menuItems.find((i) => i.name === 'Masala Dosa')).toBeTruthy());
    const added = be.state.menuItems.find((i) => i.name === 'Masala Dosa');
    expect(added).toMatchObject({ category: 'south-indian', price: 70, deliveryPrice: 85, parcelCharge: 10, prepTime: 15, isVeg: true, isAvailable: true });
    expect(await screen.findByRole('checkbox', { name: 'Masala Dosa' })).toBeChecked();
    expect(screen.getByText('Masala Dosa added')).toBeInTheDocument();
  });

  it('warns when the server does not store the parcel amount yet', async () => {
    const be = installFakeBackend();
    be.state.noParcelField = true;
    await openPage('owner@klg.test', 'owner-pass');
    click('Add item');
    const sheet = await screen.findByRole('dialog', { name: 'Add menu item' });
    fireEvent.change(within(sheet).getByPlaceholderText('e.g. Masala Dosa'), { target: { value: 'Idli' } });
    fireEvent.change(within(sheet).getByLabelText('Price'), { target: { value: '40' } });
    fireEvent.change(within(sheet).getByLabelText('Parcel amount'), { target: { value: '5' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add item' }));
    expect(await screen.findByText(/did not save the parcel amount/)).toBeInTheDocument();
  });

  it('hides an item from customers with its switch', async () => {
    const be = installFakeBackend();
    await openPage('desk@klg.test', 'desk-pass');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Coffee' }));
    await waitFor(() => expect(be.state.menuItems.find((i) => i.name === 'Coffee').isAvailable).toBe(false));
  });

  it('a Delivery login that cannot add items gets a clear message', async () => {
    const be = installFakeBackend();
    await openPage('desk@klg.test', 'desk-pass');
    click('Add item');
    const sheet = await screen.findByRole('dialog', { name: 'Add menu item' });
    fireEvent.change(within(sheet).getByPlaceholderText('e.g. Masala Dosa'), { target: { value: 'Vada' } });
    fireEvent.change(within(sheet).getByLabelText('Price'), { target: { value: '30' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add item' }));
    expect(await within(sheet).findByText(/cannot add menu items/)).toBeInTheDocument();
    expect(be.state.menuItems.some((i) => i.name === 'Vada')).toBe(false);
  });

  it('edits an existing item: the form opens with its current values and saves the parcel amount', async () => {
    const be = installFakeBackend();
    await openPage('owner@klg.test', 'owner-pass');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Dosa' }));
    const sheet = await screen.findByRole('dialog', { name: 'Edit Dosa' });
    expect(await within(sheet).findByLabelText('Price')).toHaveValue('50');
    expect(within(sheet).getByLabelText('Delivery price')).toHaveValue('60');
    expect(within(sheet).getByLabelText('Parcel amount')).toHaveValue('');
    fireEvent.change(within(sheet).getByLabelText('Parcel amount'), { target: { value: '8' } });
    fireEvent.change(within(sheet).getByLabelText('Price'), { target: { value: '55' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(be.state.menuItems.find((i) => i.id === 'm2').parcelCharge).toBe(8));
    expect(be.state.menuItems.find((i) => i.id === 'm2')).toMatchObject({ name: 'Dosa', price: 55, deliveryPrice: 60, isAvailable: true });
    const put = be.state.calls.find((c) => c.method === 'PUT');
    expect(put.path).toBe('/admin/menu/m2');
    expect(put.body.isBestseller).toBe('true'); // kept, not reset
    expect(await screen.findByText('Dosa saved')).toBeInTheDocument();
  });

  it('a Delivery login that cannot edit items gets a clear message', async () => {
    installFakeBackend();
    await openPage('desk@klg.test', 'desk-pass');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Coffee' }));
    const sheet = await screen.findByRole('dialog', { name: 'Edit Coffee' });
    expect(await within(sheet).findByText(/cannot edit menu items/)).toBeInTheDocument();
  });
});

describe('new order popup and auto-accept', () => {
  it('pops up with Accept and Reject; Accept moves the order to Preparing', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 2001 }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    const dlg = await screen.findByRole('dialog', { name: 'New delivery order' });
    expect(within(dlg).getByText(/Auto-accepts/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(be.state.orders[0].orderStatus).toBe('PREPARING'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New delivery order' })).toBeNull());
    // Drivers are only contacted later, from Assign Driver once the parcel is ready.
    expect(be.state.orders[0].assignmentMode).not.toBe('AUTO');
  });

  it('Reject cancels the order after confirming', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 2002 }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    const dlg = await screen.findByRole('dialog', { name: 'New delivery order' });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Reject' }));
    await confirmDialog('Reject Order');
    await waitFor(() => expect(be.state.orders[0].orderStatus).toBe('CANCELLED'));
  });

  it('accepts by itself once the order has waited 60 seconds', async () => {
    const be = installFakeBackend();
    const at = new Date(Date.now() - 61_000).toISOString();
    be.state.orders.push(makeOrder({ n: 2003, createdAt: at, pendingAt: at }));
    renderApp();
    await signIn('desk@klg.test', 'desk-pass');
    await waitFor(() => expect(be.state.orders[0].orderStatus).toBe('PREPARING'), { timeout: 4000 });
  });
});

describe('driver home', () => {
  it('bell lists what the driver must do next; job card shows the 3 steps', async () => {
    const be = installFakeBackend();
    be.state.orders.push(makeOrder({ n: 4004, orderStatus: 'PACKING', riderId: 'r1', riderName: 'Ravi Driver', riderAcceptedAt: 'x' }));
    renderApp();
    await signIn('9000000001', 'ravi-pass');
    expect(await screen.findByText("You're Online")).toBeInTheDocument();
    // Since e09bea8 the steps are Accept -> Start -> Deliver (no "parcel ready" wait)
    expect(screen.getByText('Swipe to start delivery to customer address')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Step 2 of 3' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Notifications (1)' }));
    const sheet = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(within(sheet).getByText('Delivery assigned')).toBeInTheDocument();
  });
});
