import "server-only";
import { isSupabaseConfigured } from "@/lib/env";
import { mockRepo } from "./mock";
import { supabaseRepo } from "./supabase";
import type { Repo } from "./types";

export * from "./types";

/** Supabase when configured, otherwise the in-memory mock catalogue. */
export function getRepo(): Repo {
  return isSupabaseConfigured() ? supabaseRepo : mockRepo;
}
