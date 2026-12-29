/** What ARIA reads of a command line, whichever shell it's for (powershell.ts, bash.ts). */

/** A variable a command sets: its value, when the text tells it. */
export interface ShellVariable {
  name: string;
  value?: string;
}

/** One command of a line: its text, its arguments as the program gets them, and why those can't be told from the text, if so. */
export interface ShellStatement {
  text: string;
  /**
   * The arguments as the program gets them. In PowerShell as Windows PowerShell 5.1 (the sandbox's shell on Windows) passes them: an
   * empty one ('', "", an empty here-string) left out.
   */
  args: string[];
  /** The arguments as PowerShell 7 passes them, empty ones included, when that's different. */
  withEmpty?: string[];
  unreadable?: string;
  /** What only bash's reader says. */
  bash?: BashFacts;
}

export interface BashFacts {
  /** Variables set for the command (`A=b cmd`), or by a line without one (`A=b`). */
  sets: ShellVariable[];
  /** The files it's redirected to and from; one whose name can't be told is undefined. */
  writes: Array<string | undefined>;
  reads: Array<string | undefined>;
  /** Arguments (by their place in `args`) with a file pattern in them (`src/*.ts`): the shell puts the matching files there. */
  patterns: number[];
  /** Arguments that can become several, or none, or an option: `$x` outside quotes, `{a,b}`, `"$@"`. */
  loose: number[];
  /** All that can't be told is a command's exit code (`$?`), which is a number. */
  onlyStatus?: true;
  /** It runs inside another command (`$(…)`, `<(…)`), whose text has it too. */
  nested?: true;
  /** ARIA doesn't know this form: `args` are only the words of the text. */
  opaque?: true;
  /** Its here-documents, as text. */
  documents?: string;
  /** It stands in a loop or a function: it can run more than once, and not where it's written. */
  again?: true;
  /** What it does is hand on that text: to a file or the screen, or as the argument of the command around it. No other command gets it. */
  onlyText?: true;
}
