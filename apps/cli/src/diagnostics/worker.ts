import { qualifiedDiagnosticProfile } from '../process/title-entry.js';
import { diagnosticNative } from './native.js';
import { frame, incoming, outgoing, readFrame, type Outgoing } from './protocol.js';
import { DiagnosticService } from './service.js';

export async function runDiagnosticWorker(): Promise<number> {
  const channel = process.env['RELAVIUM_DIAGNOSTIC_CHANNEL'];
  if (!channel || !process.connected || !process.send) return 2;
  let native: Awaited<ReturnType<typeof diagnosticNative>> | undefined;
  try {
    if (qualifiedDiagnosticProfile(process.platform, process.arch))
      native = await diagnosticNative();
  } catch {
    /* Report unsupported only through the private handshake. */
  }
  if (!process.connected) return 1;
  return new Promise<number>((resolve) => {
    let service: DiagnosticService | undefined;
    let seq = 0;
    let done = false;
    const end = (status: number) => {
      if (done) return;
      done = true;
      process.off('message', receive);
      process.off('disconnect', disconnect);
      try {
        service?.close();
      } finally {
        resolve(status);
      }
    };
    const disconnect = () => end(0);
    const receive = (raw: unknown) => {
      if (done) return;
      try {
        const command = readFrame(incoming, channel, ++seq, raw);
        if (
          !command ||
          !process.connected ||
          !process.send ||
          process.env['RELAVIUM_DIAGNOSTIC_PARENT'] !== String(process.ppid)
        )
          return end(2);
        let reply: Outgoing;
        if (command.kind === 'open') {
          if (service || seq !== 1) return end(2);
          if (native) {
            service = new DiagnosticService(native, command.home);
            reply = { kind: 'ready' };
          } else reply = { kind: 'failed', reason: 'unsupported' };
        } else {
          if (!service) return end(2);
          reply = service.run(command);
        }
        process.send(frame(outgoing, channel, seq, reply), (error) => {
          if (error) end(1);
        });
      } catch {
        end(1);
      }
    };
    process.once('disconnect', disconnect);
    process.on('message', receive);
  });
}
