import { render, screen, waitFor } from "@testing-library/react";
import { getDocsFromServer, type Firestore } from "firebase/firestore";
import { describe, expect, it, vi } from "vitest";
import type { BoardPost } from "@shared/types";
import { RetainedPageContext } from "../../contexts/RetainedPageContext";
import { useRevisitRemovedPosts } from "./useRevisitRemovedPosts";

const posts = [{ id: "kept" }, { id: "deleted" }] as BoardPost[];
function List() {
  const removed = useRevisitRemovedPosts({} as Firestore, posts, "scope", null);
  return <ul>{posts.filter(post => !removed.has(post.id)).map(post => <li key={post.id}>{post.id}</li>)}</ul>;
}
const view = (visible: boolean) => <RetainedPageContext.Provider value={visible}><List /></RetainedPageContext.Provider>;

describe("retained board list revisit", () => {
  it("drops posts the server no longer lists, only after the screen was hidden", async () => {
    vi.mocked(getDocsFromServer).mockResolvedValue({ docs: [{ id: "kept" }] } as never);
    const rendered = render(view(true));
    rendered.rerender(view(false));
    expect(getDocsFromServer).not.toHaveBeenCalled();
    rendered.rerender(view(true));
    await waitFor(() => expect(screen.queryByText("deleted")).not.toBeInTheDocument());
    expect(screen.getByText("kept")).toBeInTheDocument();
    expect(getDocsFromServer).toHaveBeenCalledTimes(1);
  });
});
