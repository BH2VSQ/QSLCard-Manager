import dgram from 'node:dgram';
import os from 'node:os';
import { isIP } from 'node:net';

const DISCOVERY_MESSAGE = 'QSL_MANAGER_DISCOVER_V1';
const SERVICE_ID = 'qsl-card-manager';

function ipv4ToNumber(ip) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return parts.reduce((value, part) => ((value << 8) | part) >>> 0, 0);
}

function matchesSubnet(ip, remoteIp, netmask) {
  const local = ipv4ToNumber(ip);
  const remote = ipv4ToNumber(remoteIp);
  const mask = ipv4ToNumber(netmask);
  return local != null && remote != null && mask != null && (local & mask) === (remote & mask);
}

function getLocalAddress(remoteIp) {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const [interfaceName, addresses] of Object.entries(interfaces)) {
    for (const address of addresses || []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      candidates.push({ interfaceName, address });
      if (matchesSubnet(address.address, remoteIp, address.netmask)) return address.address;
    }
  }
  // When the requester is behind a routed subnet, return the first usable
  // interface address as a best-effort endpoint instead of localhost.
  return candidates[0]?.address.address || null;
}

/** Start the UDP responder used by the Android LAN server picker. */
export function startLanDiscovery({ httpPort = 7055, discoveryPort = 7056, hostOverride = process.env.QSL_DISCOVERY_HOST } = {}) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

  socket.on('message', (message, remote) => {
    if (message.toString('utf8').trim() !== DISCOVERY_MESSAGE) return;
    const configuredHost = String(hostOverride || '').trim();
    const host = configuredHost && isIP(configuredHost) === 4
      ? configuredHost
      : getLocalAddress(remote.address);
    if (!host) return;
    const response = Buffer.from(JSON.stringify({
      service: SERVICE_ID,
      protocol: 1,
      name: os.hostname() || 'QSLCard-Manager',
      host,
      port: Number(httpPort),
      api_url: `http://${host}:${Number(httpPort)}/api`,
    }));
    socket.send(response, remote.port, remote.address, error => {
      if (error) console.warn('LAN discovery response failed:', error.message);
    });
  });

  socket.on('error', error => {
    console.warn(`LAN discovery UDP listener unavailable on ${discoveryPort}/udp:`, error.message);
    socket.close();
  });

  socket.bind(Number(discoveryPort), '0.0.0.0', () => {
    console.log(`🔎 LAN discovery listening on UDP ${discoveryPort}`);
  });
  socket.unref();
  return socket;
}
