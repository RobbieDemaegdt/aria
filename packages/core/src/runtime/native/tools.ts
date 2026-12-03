/**
 * ARIA's own tools for the native loop: an `AriaTool`'s zod schema becomes the JSON schema the model sees, its input is
 * checked against that schema before it runs (a streamed input can come in cut off or malformed), and what it returns,
 * or the error it throws, goes back to the model as text. The session goes on either way.
 */
import { z } from "zod";
import type { AnyAriaTool } from "../types.ts";
import type { ModelToolSpec } from "./model.ts";

export function toolSpec(tool: AnyAriaTool): ModelToolSpec {
  const { $schema: _schema, ...inputSchema } = z.toJSONSchema(tool.parameters, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return { name: tool.name, description: tool.description, inputSchema };
}

/** The tool's arguments, or what to tell the model when its input doesn't fit the tool's schema. */
export function parseInput(tool: AnyAriaTool, input: unknown): { ok: true; args: unknown } | { ok: false; error: string } {
  const parsed = tool.parameters.safeParse(input);
  if (parsed.success) return { ok: true, args: parsed.data };
  return { ok: false, error: JSON.stringify({ INVALID_JSON: JSON.stringify(input ?? null), problem: z.prettifyError(parsed.error) }) };
}

/** What a tool returned, as the text the model gets. */
export const resultText = (value: unknown): string => (typeof value === "string" ? value : (JSON.stringify(value ?? null) ?? "null"));
