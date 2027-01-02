/** Add an ARIA… (docs/linux-plan.md, Phase I): the link from its Devices page or its command, or its address and the short code. */
import { readAppLink, type Adding, type AppShellState } from "@aria/protocol";
import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/CardParts";
import { Copyable } from "../components/Copyable";
import { Card, FIELD, Screen, Wrong } from "./parts";
import { tell } from "./state";

export function AddAria({ app }: { app: AppShellState }) {
  const { adding, service } = app;
  const underway = adding?.step === "failed" ? undefined : adding;
  return (
    <Screen title="Add an ARIA" testId="add-aria" close={app.here.on || app.elsewhere.length > 0}>
      <p className="text-muted">Open an ARIA that runs somewhere else in this window: on your server, or on another PC. Its tasks run there, and this computer is one of its devices.</p>
      {underway && <Underway adding={underway} />}
      {/* It keeps what you typed, for when it goes wrong. */}
      <div hidden={underway !== undefined}>
        <LinkForm error={adding?.step === "failed" ? adding.error : undefined} />
      </div>
      {!underway && service && (
        <Card title="ARIA runs as a service on this computer" testId="add-aria-service">
          <p className="text-xs text-muted">{service.address ? `It answers at ${service.address}. In a terminal, this gives you the link:` : "It doesn't answer other devices yet, and this window counts as one. In a terminal:"}</p>
          {!service.address && <Copyable text={`sudo ${service.command} devices on`} testId="add-aria-service-on" />}
          <Copyable text={`sudo ${service.command} devices add`} testId="add-aria-service-add" />
        </Card>
      )}
      {!underway && (
        <Card title="Where the link is">
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted">
            <li>
              On a server: <code className="font-mono text-fg">sudo aria devices add</code> in its terminal (ARIA Preview: <code className="font-mono text-fg">sudo aria-preview devices add</code>).
            </li>
            <li>On a PC with ARIA&apos;s app: Customize › General › Devices › Add a device.</li>
          </ul>
        </Card>
      )}
    </Screen>
  );
}

function LinkForm({ error }: { error: string | undefined }) {
  const [link, setLink] = useState("");
  const [code, setCode] = useState("");
  const typed = link.trim();
  const whole = readAppLink(typed) !== undefined;
  return (
    <form
      className="space-y-3 rounded-lg border border-line bg-panel p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed && (whole || code.trim())) tell({ do: "add", link: typed, ...(whole ? {} : { code: code.trim() }) });
      }}
    >
      <label className="block font-medium">
        The link for the app, or the address
        <input data-testid="add-aria-link" autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://192.168.1.5:47800/#add=…" autoComplete="off" spellCheck={false} className={`mt-1 font-mono text-xs ${FIELD}`} />
      </label>
      {typed !== "" && !whole && (
        <label className="block font-medium">
          The short code
          <input data-testid="add-aria-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-EFGH" autoComplete="off" spellCheck={false} className={`mt-1 max-w-48 font-mono text-xs ${FIELD}`} />
        </label>
      )}
      <Wrong error={error} testId="add-aria-error" />
      <Button testId="add-aria-go" type="submit" primary disabled={!typed || (!whole && !code.trim())}>
        Add
      </Button>
    </form>
  );
}

function Underway({ adding }: { adding: Exclude<Adding, { step: "failed" }> }) {
  const stop = (
    <Button testId="add-aria-stop" onClick={() => tell({ do: "stopAdding" })}>
      Stop
    </Button>
  );
  if (adding.step === "looking") {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-line bg-panel p-4" data-testid="add-aria-looking">
        <LoaderCircle className="h-4 w-4 animate-spin text-accent" />
        <span className="flex-1">Looking for {adding.address}…</span>
        {stop}
      </div>
    );
  }
  if (adding.step === "compare") {
    return (
      <Card title={`Is this ${adding.name}?`} testId="add-aria-compare">
        <p className="text-muted">
          Compare this with the fingerprint shown there, where you got the code. When it isn&apos;t the same, somebody in between answers in its place: stop then.
        </p>
        <p className="text-xs text-muted">An older ARIA doesn&apos;t show it there. Update that one first, and add it with its link: then the app compares it for you.</p>
        <p className="select-all rounded border border-line bg-canvas p-2.5 font-mono text-xs wrap-anywhere" data-testid="add-aria-fingerprint">
          {adding.fingerprint}
        </p>
        <div className="flex gap-2">
          <Button testId="add-aria-same" primary onClick={() => tell({ do: "same" })}>
            It&apos;s the same
          </Button>
          {stop}
        </div>
      </Card>
    );
  }
  return (
    <Card title={`Let this app in on ${adding.name}`} testId="add-aria-waiting">
      <p className="text-muted">It asks there whether to let this computer in. Both show the same number:</p>
      <p className="font-mono text-3xl tracking-widest" data-testid="add-aria-digits">
        {adding.digits}
      </p>
      {stop}
    </Card>
  );
}
