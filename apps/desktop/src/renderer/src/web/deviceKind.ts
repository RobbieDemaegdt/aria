/** What this device is, for the steps that differ (docs/lan-certificate-plan.md, D113): where its settings keep certificates. */
import { useEffect, useState } from "react";

export type DeviceKind = "samsung" | "android" | "ios" | "windows" | "mac" | "other";

/** `model`: what Chrome says when it's asked, since its user agent has "K" for every phone. An iPad says it's a Mac, but has a touch screen. */
export function deviceKind(agent: string, { touchPoints = 0, model = "" }: { touchPoints?: number; model?: string } = {}): DeviceKind {
  if (/Android/.test(agent)) return /SamsungBrowser|\bSM-/.test(agent) || /^SM-/.test(model) ? "samsung" : "android";
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1)) return "ios";
  if (/Windows/.test(agent)) return "windows";
  return /Macintosh/.test(agent) ? "mac" : "other";
}

/** It keeps certificates of its own on a phone, apart from the ones you install there. */
export const isFirefox = (agent: string): boolean => /\bFirefox\//.test(agent);

/** Chrome's own way to ask; not in TypeScript's list. */
interface AgentData {
  getHighEntropyValues(hints: string[]): Promise<{ model?: string }>;
}

export function useDeviceKind(): DeviceKind {
  const { userAgent, maxTouchPoints } = navigator;
  const [kind, setKind] = useState(() => deviceKind(userAgent, { touchPoints: maxTouchPoints }));
  useEffect(() => {
    let current = true;
    (navigator as { userAgentData?: AgentData }).userAgentData
      ?.getHighEntropyValues(["model"])
      .then(({ model }) => current && setKind(deviceKind(userAgent, { touchPoints: maxTouchPoints, model: model ?? "" })))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [userAgent, maxTouchPoints]);
  return kind;
}
