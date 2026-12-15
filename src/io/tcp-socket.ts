// Raw TCP socket transport (LXI instruments, usually port 5025).
import net from 'node:net';
import { ClosedError, ReadBuffer, type Transport } from './transport';

export class TcpSocketTransport implements Transport {
  private reader = new ReadBuffer();
  private closedPromise: Promise<void>;

  private constructor(private socket: net.Socket, private label: string) {
    socket.setNoDelay(true);
    socket.on('data', (d: Buffer) => this.reader.push(d));
    socket.on('error', (e) => this.reader.fail(new ClosedError(`Lost connection to ${label}: ${e.message}`)));
    this.closedPromise = new Promise((resolve) => socket.once('close', () => {
      this.reader.fail(new ClosedError(`The instrument at ${label} closed the connection.`));
      resolve();
    }));
  }

  /** Connects within `timeoutMs`. Rejects with "Could not connect to host:port ..." on failure. */
  static connect(host: string, port: number, opts: { timeoutMs: number }): Promise<TcpSocketTransport> {
    const label = `${host}:${port}`;
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`Could not connect to ${label} within ${opts.timeoutMs} ms.`));
      }, opts.timeoutMs);
      socket.once('error', (e) => {
        clearTimeout(timer);
        socket.destroy();
        reject(new Error(`Could not connect to ${label}: ${e.message}`));
      });
      socket.once('connect', () => {
        clearTimeout(timer);
        socket.removeAllListeners('error');
        resolve(new TcpSocketTransport(socket, label));
      });
    });
  }

  write(data: string): Promise<void> {
    if (this.reader.failed || this.socket.destroyed) return Promise.reject(new ClosedError());
    return new Promise((resolve, reject) => {
      this.socket.write(Buffer.from(data, 'latin1'), (err) => (err ? reject(new ClosedError(err.message)) : resolve()));
    });
  }

  read(opts: { timeoutMs: number; termination: string }): Promise<string> {
    return this.reader.read(opts);
  }

  readBytes(count: number, opts: { timeoutMs: number }): Promise<string> {
    return this.reader.readBytes(count, opts);
  }

  /** A raw socket has no device clear; drop whatever is buffered. */
  async clear(): Promise<void> {
    this.reader.clear();
  }

  /** Destroys the socket: a pending read rejects at once. */
  close(): Promise<void> {
    this.reader.fail(new ClosedError());
    this.socket.destroy();
    return this.closedPromise;
  }
}
