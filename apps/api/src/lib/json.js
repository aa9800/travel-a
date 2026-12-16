// Parses a JSON column value. Already-parsed objects pass through; empty or invalid input gives the fallback.
export function parseJsonValue(value, fallback) {
  if (!value) {
    return fallback;
  }

  if (typeof value === "object") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
