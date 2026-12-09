# checkout

Plain HTML, CSS, and JavaScript modules; no build step and no dependencies. `node server.mjs` serves the checkout. `cart.js` is the cart (its contract is in the file), and `steps.js` switches between the Address and Shipping steps: it calls `mountShippingPicker(el)` from `shipping-picker.js` when the Shipping step opens and calls the function that returns when the step closes. The picker belongs in `shipping-picker.js` and `styles.css`.
