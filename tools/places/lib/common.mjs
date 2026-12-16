import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PLACES_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const CACHE_DIR = path.join(PLACES_DIR, "cache");
const DEFAULT_API_ENV = path.resolve(PLACES_DIR, "../../apps/api/.env");

// Shared reference data only; same values as PUBLIC_PLACE_SOURCE_TYPES in
// apps/api/src/modules/places/places.access.js. Every other source type ('user' included) is private.
export const PUBLIC_SOURCE_TYPES = Object.freeze(["seed", "ai-lab"]);

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// "--name value" from argv, or fallback.
export function readArg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback;
}

export function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

// Reads one variable from the process env, else from the API .env file (--env-file to override).
// Only the requested value is kept; nothing is printed.
export function readSecret(name) {
  const fromEnv = process.env[name];
  if (typeof fromEnv === "string" && fromEnv.trim()) return fromEnv.trim();
  const file = readArg("env-file", DEFAULT_API_ENV);
  if (!fs.existsSync(file)) return "";
  const value = dotenv.parse(fs.readFileSync(file))[name];
  return typeof value === "string" ? value.trim() : "";
}

export function readJsonCache(name) {
  const file = path.join(CACHE_DIR, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

export function writeJsonCache(name, data) {
  const file = path.join(CACHE_DIR, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}

// Rolls back after a failed step. A failing rollback is logged with the original error instead of
// hiding it; the caller still rethrows the original error.
export async function rollbackAndLog(connection, originalError) {
  try {
    await connection.rollback();
  } catch (rollbackError) {
    console.error(
      `rollback failed (${rollbackError.message}) after error: ${originalError?.message ?? originalError}`,
    );
  }
}
