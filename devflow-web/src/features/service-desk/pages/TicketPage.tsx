import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getTicket } from "../api/tickets";
import { WorkflowReview } from "../../workflow-runtime";
export function TicketPage() {
  const { id = "" } = useParams();
  const ticket = useQuery({
    queryKey: ["ticket", id],
    queryFn: () => getTicket(id),
    refetchInterval: 2000,
  });
  if (ticket.isPending) return <p>Loading workflow…</p>;
  if (ticket.error) return <p role="alert">{ticket.error.message}</p>;
  if (!ticket.data) return null;
  return (
    <>
      <p className="eyebrow">
        INCIDENT / {ticket.data.status.replaceAll("_", " ")}
      </p>
      <h1>{ticket.data.title}</h1>
      <p>{ticket.data.description}</p>
      <WorkflowReview ticket={ticket.data} />
    </>
  );
}
