/** Messages between the world service and the web app. Anything not listed here stays private. */
import { z } from "zod";
import { AnswerText } from "./action";
import { Sha256Hex, WorldEvent } from "./event";
import { Day, QuestionId, ResidentId } from "./ids";
import { Market } from "./market";
import { LocationId } from "./world";

export const PublicResident = z.object({
  id: ResidentId,
  name: z.string(),
  job: z.string(),
  location: LocationId,
  money: z.number(),
});
export type PublicResident = z.infer<typeof PublicResident>;

export const PublicBusiness = z.object({ location: LocationId, ownerId: ResidentId, open: z.boolean() });

export const TownView = z.object({
  clock: z.object({ tick: z.number().int().min(0), day: Day, minute: z.number().int().min(0).max(1439) }),
  tickMs: z.number().positive(),
  residents: z.array(PublicResident),
  businesses: z.array(PublicBusiness),
  markets: z.array(Market),
});
export type TownView = z.infer<typeof TownView>;

/** One confirmed HCS message and the events it carried. */
export const LogEntry = z.object({ consensusTimestamp: z.string(), url: z.url(), events: z.array(WorldEvent) });
export type LogEntry = z.infer<typeof LogEntry>;

export const Snapshot = TownView.extend({ log: z.array(LogEntry) });
export type Snapshot = z.infer<typeof Snapshot>;

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("snapshot"), snapshot: Snapshot }),
  z.object({ type: z.literal("tick"), view: TownView, events: z.array(WorldEvent) }),
  z.object({ type: z.literal("log"), entries: z.array(LogEntry) }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;

export const QuestionText = z.string().trim().min(1).max(280);
export const AskRequest = z.object({ question: QuestionText });
export type AskRequest = z.infer<typeof AskRequest>;

/** The answer a payer gets. Whether it is true stays secret until the salt is revealed. */
export const AskReply = z.object({
  questionId: QuestionId,
  residentId: ResidentId,
  answer: AnswerText,
  commitment: Sha256Hex,
  receipt: z.object({ topicId: z.string(), sequenceNumber: z.number().int(), consensusTimestamp: z.string(), url: z.url() }),
});
export type AskReply = z.infer<typeof AskReply>;

export const DemoAskRequest = AskRequest.extend({ residentId: ResidentId });
export const DemoAskReply = AskReply.extend({ payment: z.object({ transaction: z.string(), url: z.url() }) });
export type DemoAskReply = z.infer<typeof DemoAskReply>;
