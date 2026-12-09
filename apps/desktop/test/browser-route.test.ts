import { describe, expect, it, vi } from 'vitest';
import { createBrowserRouteHost } from '../src/main/browser-route.js';

describe('官方浏览器的网络路由', () => {
  it('逐 URL 核对 PAC，只允许明确的 DIRECT；代理和解析异常交给浏览器', async () => {
    const resolveProxy = vi
      .fn<(url: string) => Promise<string>>()
      .mockResolvedValueOnce('DIRECT')
      .mockResolvedValueOnce('PROXY proxy.example:8080; DIRECT')
      .mockRejectedValueOnce(new Error('unavailable'));
    const host = createBrowserRouteHost(resolveProxy);
    try {
      await host.ready;
      const { EVOWORK_BROWSER_ROUTE_ENDPOINT: endpoint, EVOWORK_BROWSER_ROUTE_TOKEN: token } =
        host.environment;
      const target = 'https://docs.example.test/search?q=report';
      const request = (auth: string) =>
        fetch(endpoint!, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + auth },
          body: target,
        });
      expect((await request('other')).status).toBe(403);
      expect(resolveProxy).not.toHaveBeenCalled();
      for (const route of ['direct', 'browser', 'browser'])
        expect(await (await request(token!)).text()).toBe(route);
      expect(resolveProxy.mock.calls).toEqual([[target], [target], [target]]);
    } finally {
      host.close();
    }
  });
});
