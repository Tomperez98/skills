// The cart. It dispatches "change" whenever any field below changes.
// - methods: the shipping methods offered, [{ id, label, eta, price }] (price in EUR).
// - shipping: the chosen method's id, or null; set it with setShipping(id).
// - recalculating: true while applyCoupon(code) reprices the cart (about two seconds).
//   The methods offered and their prices can differ after a recalculation.
const BEFORE = [
  { id: "standard", label: "Standard", eta: "3–5 days", price: 5 },
  { id: "express", label: "Express", eta: "1–2 days", price: 12 },
  { id: "overnight", label: "Overnight", eta: "Next day", price: 25 },
];
const AFTER = [
  { id: "standard", label: "Standard", eta: "3–5 days", price: 0 },
  { id: "express", label: "Express", eta: "1–2 days", price: 9 },
];
const RECALC_MS = 2000;

class Cart extends EventTarget {
  methods = BEFORE;
  shipping = null;
  recalculating = false;

  setShipping(id) {
    this.shipping = id;
    this.dispatchEvent(new Event("change"));
  }

  applyCoupon(code) {
    void code;
    this.recalculating = true;
    this.dispatchEvent(new Event("change"));
    setTimeout(() => {
      this.methods = AFTER;
      this.recalculating = false;
      this.dispatchEvent(new Event("change"));
    }, RECALC_MS);
  }
}

export const cart = new Cart();
