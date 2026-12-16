// The one source of the current time. Tests replace it with setNow().
let override = null;
export const now = () => (override === null ? Date.now() : override);
export const setNow = (ms) => {
  override = ms;
};
