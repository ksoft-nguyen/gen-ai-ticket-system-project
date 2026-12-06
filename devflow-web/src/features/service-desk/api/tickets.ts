import { api } from "../../../shared/api/api-client";
import type { components } from "../../../shared/api/generated/business-api";
export type Ticket = components["schemas"]["Ticket"];
export type TicketInput = components["schemas"]["TicketInput"];
export const listTickets = () =>
  api<components["schemas"]["TicketSummary"][]>("/tickets");
export const getTicket = (id: string) =>
  api<Ticket>(`/tickets/${encodeURIComponent(id)}`);
export const createTicket = (input: TicketInput) =>
  api<Ticket>("/tickets", { method: "POST", body: JSON.stringify(input) });
