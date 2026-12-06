import { type DataSource } from "typeorm";
import { resourceEntity } from "./entities.js";

export class OutboxStore {
  constructor(private readonly db: DataSource) {}
  private repository() {
    return this.db.getRepository(resourceEntity("outbox"));
  }
  async pending(field: "schema_version" | "event_type", value: string) {
    return this.repository()
      .createQueryBuilder("event")
      .where("event.published_at IS NULL")
      .andWhere("event.envelope ->> :field = :value", { field, value })
      .andWhere("(event.locked_until IS NULL OR event.locked_until < :now)", {
        now: new Date(),
      })
      .orderBy("event.created_at", "ASC")
      .limit(20)
      .getMany();
  }
  async claim(id: unknown, claimId: string): Promise<boolean> {
    const result = await this.repository()
      .createQueryBuilder()
      .update()
      .set({ claim_id: claimId, locked_until: new Date(Date.now() + 30000) })
      .where("id = :id", { id })
      .andWhere('"publishedAt" IS NULL')
      .andWhere('("lockedUntil" IS NULL OR "lockedUntil" < :now)', {
        now: new Date(),
      })
      .execute();
    return result.affected === 1;
  }
  async published(id: unknown, claimId: string): Promise<void> {
    await this.repository()
      .createQueryBuilder()
      .update()
      .set({ published_at: new Date(), locked_until: null, claim_id: null })
      .where("id = :id", { id })
      .andWhere('"claimId" = :claimId', { claimId })
      .execute();
  }
}
