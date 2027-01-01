/** A model that isn't one: a server on this machine that answers a session's requests with the next step of a script. */
import http from "node:http";
import type { AddressInfo } from "node:net";

/** A tool the model calls, or what it says. The end of a script is "done". */
export type Step = { tool: string; args: Record<string, unknown> } | { say: string };

export interface ModelRequest {
  /** The tools the session offers it. */
  tools: string[];
  messages: Array<{ role: string; content: unknown }>;
}

export interface ScriptedModel {
  url: string;
  requests: ModelRequest[];
  close(): void;
}

/** `next` gives the step for a request; `turn` counts the ones for the same conversation (by its first user message). */
export async function scriptedModel(next: (request: ModelRequest, turn: number) => Step | undefined): Promise<ScriptedModel> {
  const requests: ModelRequest[] = [];
  const turns = new Map<string, number>();
  let calls = 0;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const asked = (body ? JSON.parse(body) : {}) as { model?: string; stream?: boolean; tools?: Array<{ name?: string; function?: { name: string } }>; messages?: ModelRequest["messages"] };
      const request: ModelRequest = { tools: (asked.tools ?? []).map((tool) => tool.function?.name ?? tool.name ?? ""), messages: asked.messages ?? [] };
      requests.push(request);
      const firstAssistant = request.messages.findIndex((m) => m.role === "assistant");
      const initialUsers = (firstAssistant < 0 ? request.messages : request.messages.slice(0, firstAssistant))
        .filter((m) => m.role === "user")
        .filter((m) => !(typeof m.content === "string" && m.content.startsWith("<system_reminder>")));
      const key = JSON.stringify(initialUsers.map((m) => m.content));
      const turn = turns.get(key) ?? 0;
      turns.set(key, turn + 1);
      const step = next(request, turn) ?? { say: "done" };
      const message =
        "say" in step
          ? { role: "assistant", content: step.say }
          : { role: "assistant", content: null, tool_calls: [{ index: 0, id: `call-${++calls}`, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.args) } }] };
      const finish = "say" in step ? "stop" : "tool_calls";
      const base = { id: "scripted", created: 1, model: asked.model ?? "scripted" };
      if (!asked.stream) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message, finish_reason: finish }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
        return;
      }
      res.setHeader("content-type", "text/event-stream");
      for (const choice of [{ delta: message, finish_reason: null }, { delta: {}, finish_reason: finish }]) {
        res.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, ...choice }] })}\n\n`);
      }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    requests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
