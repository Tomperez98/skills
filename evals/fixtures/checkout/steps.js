// Checkout steps: shows Address or Shipping from the URL hash, mounting the
// shipping picker when Shipping opens and unmounting it when it closes.
import { cart } from "./cart.js";
import { mountShippingPicker } from "./shipping-picker.js";

const address = document.getElementById("step-address");
const shipping = document.getElementById("step-shipping");
const slot = document.getElementById("shipping-picker");
const status = document.getElementById("cart-status");
let unmount = null;

function show(step) {
  if (step === "shipping") {
    address.hidden = true;
    shipping.hidden = false;
    unmount ??= mountShippingPicker(slot);
  } else {
    unmount?.();
    unmount = null;
    slot.replaceChildren();
    shipping.hidden = true;
    address.hidden = false;
  }
}

document.getElementById("next").addEventListener("click", () => (location.hash = "shipping"));
document.getElementById("back").addEventListener("click", () => (location.hash = "address"));
document.getElementById("coupon-form").addEventListener("submit", (e) => {
  e.preventDefault();
  cart.applyCoupon(new FormData(e.target).get("code"));
});
cart.addEventListener("change", () => (status.textContent = cart.recalculating ? "Updating prices…" : ""));
addEventListener("hashchange", () => show(location.hash.slice(1)));
show(location.hash.slice(1) || "address");
