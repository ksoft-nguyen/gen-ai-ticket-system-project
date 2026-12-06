import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createTicket, listTickets } from "../api/tickets";
export function TicketsPage() {
  const navigate = useNavigate();
  const cache = useQueryClient();
  const tickets = useQuery({
    queryKey: ["tickets"],
    queryFn: listTickets,
    refetchInterval: 3000,
  });
  const [title, setTitle] = useState("Payment API UAT deployment fails");
  const [description, setDescription] = useState(
    "Deployment health checks fail; database connection timeout observed.",
  );
  const mutation = useMutation({
    mutationFn: createTicket,
    onSuccess: async (ticket) => {
      await cache.invalidateQueries({ queryKey: ["tickets"] });
      navigate(`/live/tickets/${ticket.id}`);
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    mutation.mutate({
      projectId: "demo-sdlc",
      type: "SOFTWARE_SUPPORT",
      title,
      description,
    });
  }
  return (
    <>
      <p className="eyebrow">ENGINEERING / SERVICE DESK</p>
      <h1>Incidents & decisions</h1>
      <section className="panel">
        <h2>Create a synthetic incident</h2>
        <form onSubmit={submit}>
          <label htmlFor="title">Title</label>
          <input
            id="title"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <label htmlFor="description">Description</label>
          <textarea
            id="description"
            value={description}
            maxLength={10000}
            onChange={(e) => setDescription(e.target.value)}
            required
          />
          <button disabled={mutation.isPending}>Create incident</button>
        </form>
        {mutation.error && <p role="alert">{mutation.error.message}</p>}
      </section>
      <section className="panel">
        <h2>Recent tickets</h2>
        {tickets.isPending && <p>Loading incidents…</p>}
        {tickets.error && <p role="alert">{tickets.error.message}</p>}
        <ul className="tickets">
          {tickets.data?.map((t) => (
            <li key={t.id}>
              <Link to={`/live/tickets/${t.id}`}>{t.title}</Link>
              <span className="status">{t.status.replaceAll("_", " ")}</span>
            </li>
          ))}
        </ul>
        {tickets.data?.length === 0 && <p>No incidents yet.</p>}
      </section>
    </>
  );
}
