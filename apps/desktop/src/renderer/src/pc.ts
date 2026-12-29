/** Words for a page on another device (D110): what a button does on the PC's own screen says so there. */
export const isRemote = (): boolean => typeof window !== "undefined" && window.ariaRemote === true;

/** " on the PC", on another device only. */
export const onThePc = (): string => (isRemote() ? " on the PC" : "");
