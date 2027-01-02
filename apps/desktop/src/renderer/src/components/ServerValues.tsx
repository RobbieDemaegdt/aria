/** An MCP server's variables (one that starts a program) or headers (one at an address), in its form. ARIA never shows a value it has. */
import type { IntegrationServer, McpServerTransport } from "@aria/protocol";
import { Plus, X } from "lucide-react";

export interface ServerValue {
  name: string;
  /** Empty: as it was. */
  value: string;
  /** The server has it: the name stays as it is. `needed`: it has no value yet. */
  known?: "saved" | "needed";
  gone?: true;
}

const field = "rounded-md border border-line bg-canvas px-2 py-1 text-xs outline-none focus:border-accent";

/** The ones a server has, and the ones it still needs. */
export function serverValues(server: Pick<IntegrationServer, "transport" | "envKeys" | "headerKeys" | "needs">): ServerValue[] {
  const saved = (server.transport === "stdio" ? server.envKeys : server.headerKeys) ?? [];
  // Its token and its arguments have fields of their own.
  const needed = (server.needs ?? []).filter((name) => name !== "arguments" && !(name === "token" && server.transport !== "stdio") && !saved.includes(name));
  return [...needed.map((name) => ({ name, value: "", known: "needed" as const })), ...saved.map((name) => ({ name, value: "", known: "saved" as const }))];
}

/** What to save: the ones you filled in, and null for the ones you took out. */
export function valueChanges(values: readonly ServerValue[]): Record<string, string | null> {
  return Object.fromEntries(values.filter(({ name, value, gone }) => name.trim() !== "" && (gone || value !== "")).map(({ name, value, gone }) => [name.trim(), gone ? null : value]));
}

export function ServerValues({ transport, values, onChange }: { transport: McpServerTransport; values: readonly ServerValue[]; onChange: (values: readonly ServerValue[]) => void }) {
  const variables = transport === "stdio";
  const one = variables ? "variable" : "header";
  const set = (index: number, change: Partial<ServerValue>) => onChange(values.map((value, i) => (i === index ? { ...value, ...change } : value)));
  return (
    <fieldset className="min-w-0 space-y-1.5" data-testid="mcp-form-values">
      <legend className="mb-1 text-muted">
        {variables ? "Environment variables" : "Other headers"} (optional). One whose name says it&apos;s a key, such as {variables ? "API_TOKEN" : "X-Api-Key"}, is kept encrypted.
      </legend>
      {values.map(({ name, value, known, gone }, i) =>
        gone ? null : (
          <div key={i} className="flex flex-wrap items-center gap-1.5" data-testid="mcp-form-value" data-name={name}>
            <input
              aria-label={`Name of the ${one}`}
              className={`${field} w-48 min-w-0 font-mono phone:w-full`}
              placeholder={variables ? "API_TOKEN" : "X-Api-Key"}
              spellCheck={false}
              autoComplete="off"
              value={name}
              disabled={known !== undefined}
              onChange={(e) => set(i, { name: e.target.value })}
            />
            <input
              type="password"
              aria-label={name === "" ? "Its value" : `Value of ${name}`}
              className={`${field} min-w-0 flex-1 ${known === "needed" && value === "" ? "border-warn" : ""}`}
              placeholder={known === "saved" ? "Leave blank to keep its value" : known === "needed" ? "Not here yet: enter it" : "Value"}
              autoComplete="off"
              value={value}
              onChange={(e) => set(i, { value: e.target.value })}
            />
            <button
              type="button"
              aria-label={name === "" ? `Remove this ${one}` : `Remove ${name}`}
              className="rounded p-1 text-muted hover:bg-raised hover:text-fg"
              onClick={() => onChange(known ? values.map((v, n) => (n === i ? { ...v, gone: true } : v)) : values.filter((_, n) => n !== i))}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ),
      )}
      <button type="button" data-testid="mcp-form-add-value" className="inline-flex items-center gap-1 text-accent hover:underline" onClick={() => onChange([...values, { name: "", value: "" }])}>
        <Plus className="h-3 w-3" /> Add a {one}
      </button>
    </fieldset>
  );
}
