import { commandSchema, type Command } from "../contracts/legacy.js";
import amqp, {
  type ChannelModel,
  type ConfirmChannel,
  type ConsumeMessage,
} from "amqplib";
export interface Broker {
  connection: ChannelModel;
  channel: ConfirmChannel;
}
export async function connectBroker(url: string): Promise<Broker> {
  const connection = await amqp.connect(url);
  const channel = await connection.createConfirmChannel();
  await channel.prefetch(4);
  await channel.assertExchange("devflow.commands", "topic", { durable: true });
  await channel.assertExchange("devflow.dead", "topic", { durable: true });
  await channel.assertQueue("devflow.dead.q", {
    durable: true,
    arguments: { "x-queue-type": "quorum" },
  });
  await channel.bindQueue("devflow.dead.q", "devflow.dead", "#");
  for (const [queue, key] of [
    ["ai.triage.q", "ai.triage.requested.v1"],
    ["workflow.resume.q", "workflow.resume.v1"],
  ]) {
    await channel.assertQueue(queue!, {
      durable: true,
      arguments: {
        "x-queue-type": "quorum",
        "x-dead-letter-exchange": "devflow.dead",
        "x-delivery-limit": 5,
      },
    });
    await channel.bindQueue(queue!, "devflow.commands", key!);
  }
  return { connection, channel };
}
export async function publish(
  channel: ConfirmChannel,
  event: Command,
): Promise<void> {
  let returned = false;
  const onReturn = (message: ConsumeMessage) => {
    if (message.properties.messageId === event.message_id) returned = true;
  };
  channel.on("return", onReturn);
  try {
    await new Promise<void>((resolve, reject) =>
      channel.publish(
        "devflow.commands",
        event.event_type,
        Buffer.from(JSON.stringify(event)),
        {
          persistent: true,
          mandatory: true,
          messageId: event.message_id,
          correlationId: event.correlation_id,
          contentType: "application/json",
        },
        (error) => (error ? reject(error) : resolve()),
      ),
    );
    if (returned) throw new Error("Broker returned unroutable command");
  } finally {
    channel.off("return", onReturn);
  }
}
export async function consume(
  broker: Broker,
  queue: string,
  handler: (event: Command) => Promise<void>,
): Promise<void> {
  await broker.channel.consume(
    queue,
    (message) => {
      if (!message) return;
      void (async () => {
        try {
          const command = commandSchema.parse(
            JSON.parse(message.content.toString("utf8")),
          );
          for (let attempt = 0; ; attempt++) {
            try {
              await handler(command);
              break;
            } catch (error) {
              if (attempt >= 2) throw error;
              await new Promise((resolve) =>
                setTimeout(resolve, 500 * 2 ** attempt),
              );
            }
          }
          broker.channel.ack(message);
        } catch {
          broker.channel.nack(message, false, false);
        }
      })();
    },
    { noAck: false },
  );
}

export async function prepareAiStepQueue(broker: Broker): Promise<void> {
  await broker.channel.assertQueue("ai.step.q", {
    durable: true,
    arguments: {
      "x-queue-type": "quorum",
      "x-dead-letter-exchange": "devflow.dead",
      "x-delivery-limit": 5,
    },
  });
  await broker.channel.bindQueue(
    "ai.step.q",
    "devflow.commands",
    "workflow.step.requested.v2",
  );
}
export async function publishWorkspace(
  channel: ConfirmChannel,
  event: Record<string, unknown>,
): Promise<void> {
  if (
    event.schema_version !== "2.0" ||
    event.event_type !== "workflow.step.requested.v2" ||
    typeof event.message_id !== "string"
  )
    throw Error("Invalid workspace AI command");
  let returned = false;
  const onReturn = (message: ConsumeMessage) => {
    if (message.properties.messageId === event.message_id) returned = true;
  };
  channel.on("return", onReturn);
  try {
    await new Promise<void>((resolve, reject) =>
      channel.publish(
        "devflow.commands",
        String(event.event_type),
        Buffer.from(JSON.stringify(event)),
        {
          persistent: true,
          mandatory: true,
          messageId: String(event.message_id),
          correlationId: String(event.correlation_id),
          contentType: "application/json",
        },
        (error) => (error ? reject(error) : resolve()),
      ),
    );
    if (returned) throw Error("Unroutable AI step command");
  } finally {
    channel.off("return", onReturn);
  }
}
