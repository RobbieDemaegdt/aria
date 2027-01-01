import { systemWords, type SystemWords } from "@aria/protocol";
import { useAria } from "./store";

/** What the PC's system calls things (@aria/protocol's words.ts). On another device too: it's about the PC. */
export const useWords = (): SystemWords => systemWords(useAria((s) => s.pc));
