/**
 * ARIA's own tools for the native loop: an `AriaTool`'s zod schema becomes the JSON schema the model sees, its input is
 * checked against that schema before it runs (a streamed input can come in cut off or malformed), and what it returns,
 * or the error it throws, goes back to the model as text. The session goes on either way.
 *
 * The runtime's built-in tools (`view`, `glob`, `grep` and `skill`: builtins.ts) are made the same way, but each asks the
 * policy itself for every path it reads (`BuiltinContext.mayRead`).
 */
import { z } from "zod";
import type { ModelImage, ModelToolSpec } from "./model.ts";

/** What a built-in tool may do while it runs. */
export interface BuiltinContext {
  /** Asks the policy to read `path`: undefined when it may, else what to tell the model (the transcript says so too). */
  mayRead(path: string): Promise<string | undefined>;
  signal: AbortSignal;
}

/** What a built-in tool gives the model: text, or text and the pictures it shows (`view` of a picture). */
export type BuiltinResult = string | { text: string; images?: ModelImage[] };

/** One of the runtime's built-in tools: like an ARIA tool, but it reads, and asks the policy for each path it reads. */
export interface BuiltinTool<TArgs, TResult extends BuiltinResult = string> {
  name: string;
  description: string;
  parameters: z.ZodType<TArgs>;
  /** What the model gets back; a throw is a failed call, its message what the model gets. */
  run(args: TArgs, context: BuiltinContext): Promise<TResult>;
}

/** A list of built-in tools with different arguments, each `run` getting only what its own `parameters` parsed. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- BuiltinTool<unknown> won't do: its run takes its arguments.
export type AnyBuiltinTool = BuiltinTool<any, BuiltinResult>;

/** What the model sees of a tool: its name, what it's for and its arguments. */
export function toolSpec(tool: { name: string; description: string; parameters: z.ZodType }): ModelToolSpec {
  const { $schema: _schema, ...inputSchema } = z.toJSONSchema(tool.parameters, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return { name: tool.name, description: tool.description, inputSchema };
}

/** The tool's arguments, or what to tell the model when its input doesn't fit the tool's schema. */
export function parseInput(tool: { parameters: z.ZodType }, input: unknown): { ok: true; args: unknown } | { ok: false; error: string } {
  const parsed = tool.parameters.safeParse(input);
  if (parsed.success) return { ok: true, args: parsed.data };
  return { ok: false, error: JSON.stringify({ INVALID_JSON: JSON.stringify(input ?? null), problem: z.prettifyError(parsed.error) }) };
}

/** What a tool returned, as the text the model gets. */
export const resultText = (value: unknown): string => (typeof value === "string" ? value : (JSON.stringify(value ?? null) ?? "null"));
