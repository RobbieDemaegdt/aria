/** What the `aria` command says and asks. Text from elsewhere (a device's name, GitHub's answer) can't move the cursor or change colors. */
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

export interface Terminal {
  say(text?: string): void;
  /** Drawn as it is: only what this program made itself. */
  draw(text: string): void;
  ask(question: string): Promise<string>;
  /** What's typed isn't shown. */
  askHidden(question: string): Promise<string>;
  /** Somebody can answer. */
  interactive: boolean;
}

/** Control characters out, line ends stay. */
export const plain = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, "");

/** Stopped with Ctrl+C or Ctrl+D, or nobody there to answer. */
export class Stopped extends Error {
  constructor() {
    super("Stopped.");
  }
}

export function terminal(input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stdout): Terminal {
  const question = async (text: string, hidden: boolean): Promise<string> => {
    const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
    // From here on the terminal itself doesn't show what's typed. Only then the question: an answer can be quick.
    const lines = createInterface({ input, output: hidden ? nowhere : output, terminal: input.isTTY === true });
    if (hidden) output.write(plain(text));
    try {
      return await new Promise<string>((resolve, reject) => {
        lines.on("SIGINT", () => reject(new Stopped()));
        lines.on("close", () => reject(new Stopped()));
        lines.question(hidden ? "" : plain(text)).then(resolve, reject);
      });
    } finally {
      lines.close();
      if (hidden) output.write("\n");
    }
  };
  return {
    say: (text = "") => void output.write(`${plain(text)}\n`),
    draw: (text) => void output.write(`${text}\n`),
    ask: async (text) => (await question(text, false)).trim(),
    askHidden: async (text) => (await question(text, true)).trim(),
    interactive: input.isTTY === true && output.isTTY === true,
  };
}

/** Asks until the answer is one of these; Enter takes the first when `enter` says so. */
export async function choose<T extends string>(io: Terminal, question: string, answers: Readonly<Record<string, T>>, enter?: T): Promise<T> {
  for (;;) {
    const said = (await io.ask(question)).toLowerCase();
    if (said === "" && enter !== undefined) return enter;
    const answer = Object.hasOwn(answers, said) ? answers[said] : undefined;
    if (answer !== undefined) return answer;
    io.say(`Answer ${Object.keys(answers).filter((key) => key.length === 1).join(", ")}.`);
  }
}

export const yes = async (io: Terminal, question: string, enter: "yes" | "no"): Promise<boolean> =>
  (await choose(io, `${question} ${enter === "yes" ? "[Y/n]" : "[y/N]"} `, { y: "yes", n: "no", yes: "yes", no: "no" }, enter)) === "yes";
