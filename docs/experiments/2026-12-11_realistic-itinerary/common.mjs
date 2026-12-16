// Shared experiment paths and deterministic identifiers.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MODES = ["walk", "transit", "car"];
export const INPUTS = ["random", "arranged"];

export const local = (name) => fileURLToPath(new URL(name, import.meta.url));
export const readJson = (name) => JSON.parse(readFileSync(local(name), "utf8"));
export const writeJson = (name, value) => writeFileSync(local(name), JSON.stringify(value, (_key, item) =>
  item === Infinity ? "Infinity" : item, 2) + "\n");
export const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export const isMain = (url) => process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === url;
export const apiRevision = (apiDir) => execFileSync("git", ["-C", resolve(apiDir), "rev-parse", "HEAD"],
  { encoding: "utf8" }).trim();

export function apiImport(apiDir, relativePath) {
  return import(pathToFileURL(resolve(apiDir, relativePath)).href);
}

export async function openDb(apiDir) {
  if (process.env.MYSQL_DATABASE !== "travel_bench2") throw new Error("MYSQL_DATABASE must be travel_bench2");
  process.env.TRIPFLOW_SKIP_DOTENV = "1";
  const { getDbPool } = await apiImport(apiDir, "src/database/mysql.js");
  return getDbPool();
}

export const tripPoints = (trip) => trip.start ? [trip.start, ...trip.stops] : trip.stops;

export function isPartition(trip, orders, unscheduled) {
  const ids = new Set(trip.stops.map(({ id }) => id));
  const output = [...orders.flat(), ...unscheduled];
  return output.length === ids.size && new Set(output).size === ids.size && output.every((id) => ids.has(id));
}
