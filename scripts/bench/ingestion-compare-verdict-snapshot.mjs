// One stable plain-data copy of an untrusted effect. Every later read, the comparison against the
// recomputed effect included, uses this copy, so no getter, `toJSON`, proxy trap or other hook can
// show the validation different values from the ones that are classified.

const MAX_DEPTH = 32;
const INDEX = /^(?:0|[1-9]\d*)$/;

function refuse() {
  throw new Error("hostile effect");
}

const isScalar = (v) =>
  v === null || v === undefined || typeof v === "string" || typeof v === "boolean";

/** Own data properties only: an accessor or a symbol key is refused, nothing is invoked. */
function dataEntries(v) {
  return Reflect.ownKeys(v).map((key) => {
    const d = typeof key === "symbol" ? undefined : Object.getOwnPropertyDescriptor(v, key);
    return d !== undefined && Object.hasOwn(d, "value") ? [key, d.value] : refuse();
  });
}

const put = (out, key, value) =>
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });

function copyArray(v, depth) {
  if (Object.getPrototypeOf(v) !== Array.prototype) refuse();
  const out = [];
  let length = null;
  for (const [key, value] of dataEntries(v)) {
    if (key === "length") length = value;
    else if (INDEX.test(key)) put(out, key, copy(value, depth) ?? null);
    else refuse();
  }
  return out.length === length ? out : refuse();
}

function copyObject(v, depth) {
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) refuse();
  const out = {};
  for (const [key, value] of dataEntries(v)) {
    if (key === "toJSON") refuse();
    const c = copy(value, depth);
    if (c !== undefined) put(out, key, c);
  }
  return out;
}

function copy(v, depth) {
  if (isScalar(v)) return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : refuse();
  if (typeof v !== "object" || depth >= MAX_DEPTH) return refuse();
  return Array.isArray(v) ? copyArray(v, depth + 1) : copyObject(v, depth + 1);
}

/**
 * Non-objects pass through. An object becomes a plain copy, or `{}` when it holds an accessor, a
 * function, a symbol key, `toJSON`, a non-plain prototype or a non-JSON number: `{}` is malformed and
 * never equals a derived effect, so it is refused as inconsistent rather than trusted.
 */
export function effectSnapshot(effect) {
  if (effect === null || typeof effect !== "object") return effect;
  try {
    return copy(effect, 0);
  } catch {
    return {};
  }
}
