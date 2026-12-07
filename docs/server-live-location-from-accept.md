# KLG server change: driver live location from accept

The KLG app (from this build on) sends the driver's GPS from the moment the
driver accepts an order, so the restaurant can see the driver riding to the
restaurant, not only after pickup.

The server today refuses that GPS before pickup:

```
POST /api/rider/orders/:orderId/location
400 "Location tracking is active only when delivery is OUT_FOR_DELIVERY"
```

Until the server is changed, the admin map shows the driver only after they
swipe "Start delivery" (same as before). Nothing breaks; the driver's phone
keeps trying and the map starts working as soon as the server is updated.

## Change (rider location handler)

Find the check that sends the message above, in the rider controller's
location handler (search for `Location tracking is active only`).

Replace:

```js
if (order.orderStatus !== 'OUT_FOR_DELIVERY') {
  return res.status(400).json({ message: 'Location tracking is active only when delivery is OUT_FOR_DELIVERY' });
}
```

with:

```js
// Live location from the moment the rider accepts (riding to the restaurant)
// until the order is delivered.
const riderOnTheWay = !!order.riderAcceptedAt && ['PENDING', 'PREPARING', 'PACKING'].includes(order.orderStatus);
if (order.orderStatus !== 'OUT_FOR_DELIVERY' && !riderOnTheWay) {
  return res.status(400).json({ message: 'Location tracking is active only after the rider accepts the order' });
}
```

Keep the existing checks that the order belongs to this rider (401/403) and
exists (404). Saving into `order.deliveryTracking` stays the same.

## Customer tracking page

`deliveryTracking` is now filled before pickup too. If the customer page on
order.krishnaleelagrand.com should show the rider only once the food is on
the way, it should keep showing the map only when `orderStatus` is
`OUT_FOR_DELIVERY` (check it does not show it just because
`deliveryTracking.latitude` is set).

## Check after deploy

1. Assign a driver and have them accept (order stays Preparing).
2. In the KLG app, open the order → **Live tracking**.
3. Within ~15 s it shows "<driver> live · going to the restaurant" with the
   driver's pin.
