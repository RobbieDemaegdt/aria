/** Saving a small file next to your own ones: never over another file that has its name. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Saves it as `name`, or as "name (1)" and so on when that's taken. One that holds the same already is used again. */
export function saveBeside(folder: string, name: string, text: string): string {
  mkdirSync(folder, { recursive: true });
  const { name: stem, ext } = path.parse(name);
  for (let n = 0; n < 100; n++) {
    const file = path.join(folder, n === 0 ? name : `${stem} (${n})${ext}`);
    try {
      writeFileSync(file, text, { flag: "wx" });
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    try {
      if (readFileSync(file, "utf8") === text) return file;
    } catch {
      // A folder with that name, or a file ARIA can't read: the next one.
    }
  }
  throw new Error(`There are too many files called ${name} in ${folder}.`);
}
