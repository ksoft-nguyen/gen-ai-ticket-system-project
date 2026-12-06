import { useEffect, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { copilot } from "../api/copilot-client";
import { ApiError } from "../../../shared/api/api-client";
export function useCopilotConversations(
  projectId: string,
  userId: string,
  search: string,
  status: string,
) {
  const [query, setQuery] = useState(search);
  useEffect(() => {
    const timeout = window.setTimeout(() => setQuery(search), 200);
    return () => clearTimeout(timeout);
  }, [search]);
  return useInfiniteQuery({
    queryKey: ["copilot", projectId, userId, "threads", query, status],
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      copilot.conversations(projectId, query, status, pageParam, signal),
    getNextPageParam: (page) => page.page.nextCursor || undefined,
    retry: false,
  });
}
export function useCopilotConversation(
  projectId: string,
  userId: string,
  id?: string,
) {
  return useQuery({
    queryKey: ["copilot", projectId, userId, "conversation", id],
    queryFn: async ({ signal }) => {
      const thread = await copilot.conversation(projectId, id!, signal);
      if (thread.projectId !== projectId)
        throw new ApiError(
          404,
          "Conversation unavailable in this project.",
          "NOT_FOUND",
        );
      return thread;
    },
    enabled: !!id,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.runs?.some((r) =>
        ["QUEUED", "RUNNING"].includes(r.status),
      )
        ? 1000
        : 15000,
  });
}
