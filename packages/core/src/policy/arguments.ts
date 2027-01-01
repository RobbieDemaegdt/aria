/** What a command's arguments can name: a file, a place its tool writes to, an address. For both shells (tasks/policy.ts, bash-auto.ts). */

/** Options that move where a tool reads, writes or connects (git also accepts any unambiguous prefix of a long one). */
const TARGET_LONG = ["--prefix", "--output", "--output-file", "--git-dir", "--work-tree", "--config", "--global", "--system", "--exec", "--exec-path", "--upload-pack", "--receive-pack", "--ext-diff", "--userconfig", "--registry", "--cache"];
const TARGET_SHORT = new Set(["-o"]);

export function isTargetOption(arg: string, cmdlet: boolean): boolean {
  const name = arg.split(/[=:]/)[0]!.toLowerCase();
  if (name.startsWith("--")) return name.length > 3 && TARGET_LONG.some((option) => option.startsWith(name));
  // A program's short option can carry its value attached (`-o../out`); PowerShell's parameters are whole words.
  return TARGET_SHORT.has(cmdlet ? name : name.slice(0, 2));
}

/**
 * The values in an argument that can name a file: the argument itself (unless it's an option or a dotnet `/switch`),
 * and whatever follows any `=` (and, after an option or switch, any `:`: `-Path:x`, MSBuild's `-p:OutputPath=x`), and
 * each item of a list. As a whole too: `a,b` can be one file's name.
 */
export function argValues(arg: string, switchLike: boolean): string[] {
  const values = new Set<string>();
  const option = arg.startsWith("-") || switchLike;
  if (!option) values.add(arg);
  for (let i = 0; i < arg.length; i++) if (arg[i] === "=" || (option && arg[i] === ":")) values.add(arg.slice(i + 1));
  return [...new Set([...values].flatMap((value) => [value, ...value.split(",").map((item) => item.trim())]))].filter(Boolean);
}

/**
 * A program's short options can be clustered, the first one that takes a value taking the rest of the argument
 * (`-nf../x`, `-aF../x`). Without knowing which letters take values, every tail of the option letters (up to the first
 * `=` or `:`, which end an option's name) could be that value.
 */
export function clusterTails(arg: string): string[] {
  if (!/^-[^-]/.test(arg)) return [];
  const end = arg.search(/[=:]/);
  const tails: string[] = [];
  for (let i = 2; i < (end === -1 ? arg.length : end); i++) tails.push(arg.slice(i));
  return tails.filter(Boolean);
}

export const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\//i;
/** Leading-slash GitHub API endpoint paths (`gh api /repos/owner/repo/pulls/1`), which Windows `path.resolve` would read as `C:\repos\…`. */
export const GH_API_PATH = /^\/(?:repos|orgs|users|gists|graphql|search|rate_limit|enterprises|advisories|app|applications|codes_of_conduct|emojis|events|feeds|gitignore|installation|issues|licenses|markdown|marketplace_listing|meta|networks|notifications|octocat|organizations|projects|repositories|starred|teams|user|versions|zen)(?:\/|$)/i;
