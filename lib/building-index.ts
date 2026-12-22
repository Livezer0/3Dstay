import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseBuildingIndex, type NamedBuilding } from "./buildings";

let index: Promise<Map<string, NamedBuilding>> | null = null;

/** A named building of the map by its OpenStreetMap id, from the same file the search box uses. */
export async function findBuilding(id: string): Promise<NamedBuilding | null> {
  index ??= readFile(join(process.cwd(), "public", "geo", "buildings.json"), "utf8")
    .then((text) => new Map(parseBuildingIndex(JSON.parse(text) as unknown).map((b) => [b.id, b])))
    .catch((e: unknown) => {
      index = null;
      throw e;
    });
  return (await index).get(id) ?? null;
}
