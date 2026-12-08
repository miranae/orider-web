import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { loadSegmentMetadataPage } from "../services/segmentMetadata";
import { usePagedSearch } from "./usePagedSearch";

export function useSegmentSearch(query: string, submission = 0) {
  const services = useFirebaseServices();
  const { user } = useAuth();
  const [keyword = "", ...terms] = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const key = keyword && keyword.length <= 200 ? JSON.stringify([query, user?.uid, submission]) : null;

  return usePagedSearch(key, async (cursor: string | null) => {
    const page = await loadSegmentMetadataPage({
      mode: "search", keyword, ...(cursor ? { cursor } : {}),
      ...(services.scope === "embedded" ? { publicOnly: true } : {}),
    }, services);
    const items = page.items.filter(({ name, city, state, region }) => {
      const text = [name, city, state, region].join(" ").toLowerCase();
      return terms.every(term => text.includes(term));
    });
    return { ...page, items, hasMore: Boolean(page.cursor) };
  });
}
