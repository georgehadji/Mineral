import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { httpCalc } from './calc-client.ts';

async function answering(status: number, body: string, use: (url: string) => Promise<void>) {
  const server = createServer((_request, response) => response.writeHead(status).end(body));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

it('names the service and the status when the answer is not JSON', () =>
  answering(502, '<html>bad gateway</html>', async (url) => {
    await expect(httpCalc(url)('dcf', {}, 'USD')).rejects.toThrow(/dcf failed: .*502 with <html>/);
  }));

it('passes on the reason the engine gave', () =>
  answering(422, '{"detail":"growth is not below the discount rate"}', async (url) => {
    await expect(httpCalc(url)('dcf', {}, 'USD')).rejects.toThrow(/growth is not below/);
  }));

it('says how to start a service that is not there', async () => {
  await expect(httpCalc('http://127.0.0.1:1')('dcf', {}, 'USD')).rejects.toThrow(/pnpm analytics/);
});
