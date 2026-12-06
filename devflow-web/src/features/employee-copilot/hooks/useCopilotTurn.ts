import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { copilot } from "../api/copilot-client";
export function useCopilotTurn(
  projectId: string,
  conversationId: string | undefined,
  ticketId: string | undefined,
  onCreated: (id: string) => void,
) {
  const client = useQueryClient(),
    mounted = useRef(true),
    retry = useRef<{
      fingerprint: string;
      key: string;
      createKey: string;
      conversationId?: string;
    } | null>(null),
    lock = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const send = useMutation({
    mutationFn: async (text: string) => {
      const fingerprint = JSON.stringify([projectId, conversationId, text]);
      if (retry.current?.fingerprint !== fingerprint)
        retry.current = {
          fingerprint,
          key: crypto.randomUUID(),
          createKey: crypto.randomUUID(),
        };
      const command = retry.current;
      let id = conversationId || command.conversationId;
      if (!id) {
        id = (await copilot.create(projectId, command.createKey, ticketId)).id;
        command.conversationId = id;
      }
      const run = await copilot.send(projectId, id, text, command.key);
      if (mounted.current) {
        retry.current = null;
        onCreated(id);
        await client.invalidateQueries({ queryKey: ["copilot", projectId] });
      }
      return run;
    },
  });
  async function submit(text: string) {
    if (lock.current) return false;
    lock.current = true;
    try {
      await send.mutateAsync(text);
      return mounted.current;
    } finally {
      lock.current = false;
    }
  }
  return { ...send, submit };
}
