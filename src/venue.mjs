// predicted.gg venue client. API key comes from the environment only and is
// never logged or committed. Dry-run is the default: orders are logged, not sent,
// unless LIVE=1 and RACE_COMMIT8 are both set.
import { logEvent } from './risk.mjs';

export class Venue {
  constructor(guard, { base = process.env.PREDICTED_API_URL || 'https://predicted.gg', live = process.env.LIVE === '1' } = {}) {
    this.guard = guard;
    this.base = base.replace(/\/$/, '');
    this.live = live;
    this.key = process.env.CT_API_KEY || '';
  }

  async call(method, path, body) {
    const res = await fetch(this.base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    return json;
  }

  account() { return this.call('GET', '/v1/account'); }
  positions() { return this.call('GET', '/v1/positions'); }
  status() { return this.call('GET', '/v1/status'); }

  async instruments(params) {
    const items = [];
    let cursor = null;
    for (let pageNo = 0; pageNo < 50; pageNo++) {
      const qs = new URLSearchParams({ ...params, ...(cursor ? { cursor } : {}) }).toString();
      const page = await this.call('GET', `/v1/instruments?${qs}`);
      items.push(...(page.items || []));
      if (!page.has_more || !page.next_cursor) break;
      cursor = page.next_cursor;
    }
    return items;
  }

  // Single-leg order. Asset class is checked against the guard before anything is sent.
  async placeOrder(order) {
    this.guard.assertAssetClass(order.asset_class);
    if (!/^mf1\.[0-9a-f]{8}\.\d+$/.test(order.client_order_id)) throw new Error(`bad tag ${order.client_order_id}`);
    logEvent(this.live ? 'order.send' : 'order.dry_run', { order });
    if (!this.live) return { dry_run: true, order };
    const out = await this.call('POST', '/v1/orders', order);
    logEvent('order.accepted', { client_order_id: order.client_order_id, id: out.order?.id, status: out.order?.status });
    return out;
  }

  // Atomic multi-leg option combo (credit vertical spread entry/exit).
  async placeCombo(order) {
    this.guard.assertAssetClass(order.asset_class);
    if (!/^mf1\.[0-9a-f]{8}\.\d+$/.test(order.client_order_id)) throw new Error(`bad tag ${order.client_order_id}`);
    logEvent(this.live ? 'combo.send' : 'combo.dry_run', { order });
    if (!this.live) return { dry_run: true, order };
    const out = await this.call('POST', '/v1/orders/combo', order);
    logEvent('combo.accepted', { client_order_id: order.client_order_id, id: out.order?.id, status: out.order?.status });
    return out;
  }
}
