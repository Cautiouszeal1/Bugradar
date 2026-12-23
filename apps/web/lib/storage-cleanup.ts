import "server-only";

import { createSupabaseAdminClient, hasAdminClient } from "@/lib/supabase/admin";

const PAGE = 1000;

/**
 * Deletes every evidence object under a prefix (storage objects don't cascade
 * with database rows). Layout: {userId}/{websiteId}/{scanId}/{file}.
 */
export async function removeEvidenceUnder(prefix: string, depth = 3): Promise<void> {
  if (!hasAdminClient() || !/^[0-9a-f-]{36}(\/[0-9a-f-]{36}){0,2}$/.test(prefix)) return;
  const bucket = createSupabaseAdminClient().storage.from("evidence");

  async function walk(path: string, level: number): Promise<void> {
    // Each round empties the first page (files removed, folders emptied, and
    // empty folders vanish), so listing from the start again makes progress.
    for (let round = 0; round < 50; round += 1) {
      const { data, error } = await bucket.list(path, { limit: PAGE });
      if (error || !data || data.length === 0) return;
      const files = data
        .filter((entry) => entry.id !== null)
        .map((entry) => `${path}/${entry.name}`);
      const folders = level < depth ? data.filter((entry) => entry.id === null) : [];
      if (files.length === 0 && folders.length === 0) return;
      if (files.length > 0) await bucket.remove(files);
      for (const folder of folders) await walk(`${path}/${folder.name}`, level + 1);
      if (data.length < PAGE) return;
    }
  }

  await walk(prefix, prefix.split("/").length);
}
