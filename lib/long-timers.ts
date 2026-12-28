/**
 * The longest delay `setTimeout()` and `setInterval()` support (about 24.8
 * days). They fire a longer one (e.g. 30 days) after 1 millisecond.
 */
const MAX_TIMER_DELAY = 2 ** 31 - 1;

/**
 * Same as `setInterval()`, but supports a delay of any length.
 *
 * A long delay is divided into equal parts, and the callback runs on the last
 * one. This uses a single timer, so `clearInterval()` works as usual on the
 * returned value.
 */
export function setLongInterval(
  callback: Function,
  delay: number,
): ReturnType<typeof setInterval> {
  if (!(delay > MAX_TIMER_DELAY)) {
    return setInterval(() => callback(), delay);
  }
  const parts = Math.ceil(delay / MAX_TIMER_DELAY);
  let remainingParts = parts;

  return setInterval(
    () => {
      remainingParts--;
      if (remainingParts > 0) {
        return;
      }
      remainingParts = parts;
      callback();
    },
    delay === Infinity ? MAX_TIMER_DELAY : delay / parts,
  );
}

/**
 * Same as `setTimeout()`, but supports a delay of any length.
 * `clearTimeout()` works as usual on the returned value.
 */
export function setLongTimeout(
  callback: Function,
  delay: number,
): ReturnType<typeof setTimeout> {
  if (!(delay > MAX_TIMER_DELAY)) {
    return setTimeout(() => callback(), delay);
  }
  const ref = setLongInterval(() => {
    clearInterval(ref);
    callback();
  }, delay);
  return ref;
}
