/** What the chat's header calls the engine ARIA is on (D96): by the model's id, since ARIA's own runtime has several providers. */
import { expect, it } from "vitest";
import { engineOf } from "../src/renderer/src/models";

it("names who answers, and drops the provider from the model's name", () => {
  expect(engineOf("anthropic/claude-sonnet-5-5")).toEqual({ runtime: "native", name: "Claude", model: "claude-sonnet-5-5" });
  expect(engineOf("openai/gpt-6.1-terra")).toEqual({ runtime: "native", name: "OpenAI", model: "gpt-6.1-terra" });
});

it("is Copilot for every other id, also one with a slash that isn't a provider of ARIA's own", () => {
  for (const model of ["claude-sonnet-5.5", "gpt-6.2-sol", "someone/their-model", "/odd"]) expect(engineOf(model)).toEqual({ runtime: "copilot", name: "Copilot", model });
});
