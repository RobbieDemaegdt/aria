/** The Wi-Fi between a phone and the PC, for the specs about ARIA's own server: it carries everything, until it's unplugged. */
import net from "node:net";

export class Wifi {
  /** The phone's side of it: the same after it was unplugged. */
  port = 0;
  private server: net.Server | undefined;
  private readonly sockets = new Set<net.Socket>();

  async plug(toPort: number): Promise<void> {
    await this.listen((phoneSide) => {
      const pcSide = this.track(net.connect(toPort, "127.0.0.1"));
      // Either side can go first; the other follows.
      phoneSide.on("close", () => pcSide.destroy());
      pcSide.on("close", () => phoneSide.destroy());
      phoneSide.pipe(pcSide).pipe(phoneSide);
    });
  }

  /** The PC just went to sleep: what comes is taken, and never answered. */
  async sleep(): Promise<void> {
    await this.unplug();
    await this.listen(() => undefined);
  }

  /** Everything is cut, and refused from now on. */
  async unplug(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise((resolve) => (this.server ? this.server.close(resolve) : resolve(undefined)));
    this.server = undefined;
  }

  private async listen(taken: (phoneSide: net.Socket) => void): Promise<void> {
    this.server = net.createServer((socket) => taken(this.track(socket)));
    await new Promise<void>((resolve) => this.server!.listen(this.port, "127.0.0.1", resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
  }

  private track(socket: net.Socket): net.Socket {
    this.sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => this.sockets.delete(socket));
    return socket;
  }
}
