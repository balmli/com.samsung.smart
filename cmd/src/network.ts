import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';
import {execFile} from 'node:child_process';

export interface LocalInterface {
    name: string;
    address: string;
    netmask: string;
    cidr: string;
    mac: string;
}

/** The computer's IPv4 network interfaces, without loopback. */
export function localInterfaces(): LocalInterface[] {
    const result: LocalInterface[] = [];
    for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
        for (const a of addresses ?? []) {
            if (a.family === 'IPv4' && !a.internal) {
                result.push({name, address: a.address, netmask: a.netmask, cidr: a.cidr ?? '', mac: a.mac});
            }
        }
    }
    return result;
}

export function ipToNumber(ip: string): number {
    return ip.split('.').reduce((acc, part) => acc * 256 + Number(part), 0);
}

export function numberToIp(n: number): string {
    return [24, 16, 8, 0].map(shift => Math.floor(n / 2 ** shift) % 256).join('.');
}

export function inSameSubnet(ip: string, iface: {address: string; netmask: string}): boolean {
    if (!net.isIPv4(ip) || !net.isIPv4(iface.address) || !net.isIPv4(iface.netmask)) {
        return false;
    }
    const mask = ipToNumber(iface.netmask);
    // >>> 0 keeps the bitwise result unsigned
    return (ipToNumber(ip) & mask) >>> 0 === (ipToNumber(iface.address) & mask) >>> 0;
}

export function broadcastAddress(iface: {address: string; netmask: string}): string {
    const mask = ipToNumber(iface.netmask);
    return numberToIp(((ipToNumber(iface.address) & mask) | (~mask >>> 0)) >>> 0);
}

export function isLinkLocal(ip: string): boolean {
    return ip.startsWith('169.254.');
}

/** The local address the operating system uses to reach the TV (no packets are sent). */
export function localAddressFor(ip: string): Promise<string | undefined> {
    return new Promise(resolve => {
        const socket = dgram.createSocket('udp4');
        socket.on('error', () => {
            socket.close();
            resolve(undefined);
        });
        socket.connect(9, ip, () => {
            try {
                const address = socket.address().address;
                socket.close();
                resolve(address);
            } catch {
                socket.close();
                resolve(undefined);
            }
        });
    });
}

export type PortState = 'open' | 'closed' | 'no answer' | 'unreachable' | 'error';

export interface PortResult {
    port: number;
    state: PortState;
    code?: string;
    ms: number;
}

export function checkPort(host: string, port: number, timeout = 1500): Promise<PortResult> {
    const start = Date.now();
    return new Promise(resolve => {
        const socket = new net.Socket();
        let done = false;
        const finish = (state: PortState, code?: string) => {
            if (done) {
                return;
            }
            done = true;
            socket.destroy();
            resolve({port, state, code, ms: Date.now() - start});
        };
        socket.setTimeout(timeout);
        socket.once('connect', () => finish('open'));
        socket.once('timeout', () => finish('no answer'));
        socket.once('error', (err: NodeJS.ErrnoException) => {
            if (err.code === 'ECONNREFUSED') {
                finish('closed', err.code);
            } else if (['EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'ENETDOWN'].includes(err.code ?? '')) {
                finish('unreachable', err.code);
            } else {
                finish('error', err.code ?? err.message);
            }
        });
        socket.connect(port, host);
    });
}

export interface HttpResult {
    url: string;
    status?: number;
    body?: string;
    error?: string;
    ms: number;
}

export async function httpGet(url: string, timeout = 3000): Promise<HttpResult> {
    const start = Date.now();
    try {
        const response = await fetch(url, {signal: AbortSignal.timeout(timeout)});
        const body = await response.text();
        return {url, status: response.status, body, ms: Date.now() - start};
    } catch (err: any) {
        const cause = err?.cause?.code ?? err?.cause?.message;
        const error = err?.name === 'TimeoutError' ? 'no answer (timeout)' : cause || err?.message || String(err);
        return {url, error, ms: Date.now() - start};
    }
}

export function parseJson(text?: string): any {
    if (!text) {
        return undefined;
    }
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

/** Normalizes a MAC address to 'aa:bb:cc:dd:ee:ff'. Accepts ':' or '-' separators and missing leading zeros (macOS). */
export function normalizeMac(value?: string): string | undefined {
    if (!value) {
        return undefined;
    }
    const trimmed = value.trim();
    let parts: string[];
    if (/^[0-9a-f]{12}$/i.test(trimmed)) {
        parts = trimmed.match(/../g)!;
    } else {
        parts = trimmed.split(/[:-]/);
    }
    if (parts.length !== 6 || parts.some(p => !/^[0-9a-f]{1,2}$/i.test(p))) {
        return undefined;
    }
    const mac = parts.map(p => p.padStart(2, '0').toLowerCase()).join(':');
    if (mac === '00:00:00:00:00:00' || mac === 'ff:ff:ff:ff:ff:ff') {
        return undefined;
    }
    return mac;
}

/** Finds the MAC address for an IP address in the output of 'arp' / 'ip neigh'. */
export function parseArpOutput(output: string, ip: string): string | undefined {
    const escaped = ip.replace(/\./g, '\\.');
    const ipPattern = new RegExp(`(^|[^0-9.])${escaped}([^0-9.]|$)`);
    for (const line of output.split(/\r?\n/)) {
        if (!ipPattern.test(line)) {
            continue;
        }
        const match = line.match(/([0-9a-f]{1,2}[:-]){5}[0-9a-f]{1,2}/i);
        const mac = normalizeMac(match?.[0]);
        if (mac) {
            return mac;
        }
    }
    return undefined;
}

function run(command: string, args: string[], timeout = 5000): Promise<string> {
    return new Promise(resolve => {
        execFile(command, args, {timeout, windowsHide: true}, (err, stdout) => {
            resolve(err ? '' : String(stdout));
        });
    });
}

/** Looks up the TV's MAC address in the computer's ARP table. The TV must have been contacted first. */
export async function arpLookup(ip: string): Promise<string | undefined> {
    const platform = os.platform();
    const attempts: [string, string[]][] =
        platform === 'win32'
            ? [['arp', ['-a', ip]]]
            : platform === 'darwin'
              ? [
                    ['arp', ['-n', ip]],
                    ['/usr/sbin/arp', ['-n', ip]],
                ]
              : [
                    ['ip', ['neigh', 'show', ip]],
                    ['arp', ['-n', ip]],
                ];
    for (const [command, args] of attempts) {
        const mac = parseArpOutput(await run(command, args), ip);
        if (mac) {
            return mac;
        }
    }
    return undefined;
}

export interface SsdpResponse {
    ip: string;
    location?: string;
    server?: string;
    st?: string;
    usn?: string;
}

export const SSDP_SEARCH_TARGETS = [
    'urn:samsung.com:device:RemoteControlReceiver:1',
    'urn:dial-multiscreen-org:service:dial:1',
    'urn:schemas-upnp-org:device:MediaRenderer:1',
    'urn:samsung.com:service:MainTVAgent2:1',
];

export function parseSsdpHeaders(message: string): Record<string, string> {
    const headers: Record<string, string> = {};
    for (const line of message.split(/\r?\n/)) {
        const index = line.indexOf(':');
        if (index > 0) {
            headers[line.substring(0, index).trim().toUpperCase()] = line.substring(index + 1).trim();
        }
    }
    return headers;
}

/** Sends SSDP M-SEARCH requests from every network interface and collects the answers. */
export async function ssdpSearch(interfaces: LocalInterface[], waitMs = 4000): Promise<SsdpResponse[]> {
    const responses: SsdpResponse[] = [];
    const sockets: dgram.Socket[] = [];
    const bindAddresses = interfaces.length > 0 ? interfaces.map(i => i.address) : [undefined];

    for (const address of bindAddresses) {
        const socket = dgram.createSocket({type: 'udp4', reuseAddr: true});
        sockets.push(socket);
        socket.on('error', () => {
            // Ignore interfaces that cannot send multicast (VPNs and similar).
        });
        socket.on('message', (msg, rinfo) => {
            const headers = parseSsdpHeaders(msg.toString());
            responses.push({
                ip: rinfo.address,
                location: headers.LOCATION,
                server: headers.SERVER,
                st: headers.ST,
                usn: headers.USN,
            });
        });
        const bound = await new Promise<boolean>(resolve => {
            socket.once('listening', () => resolve(true));
            socket.once('error', () => resolve(false));
            try {
                socket.bind({address, port: 0});
            } catch {
                resolve(false);
            }
        });
        if (!bound) {
            continue;
        }
        for (const st of SSDP_SEARCH_TARGETS) {
            const message = Buffer.from(
                [
                    'M-SEARCH * HTTP/1.1',
                    'HOST: 239.255.255.250:1900',
                    'MAN: "ssdp:discover"',
                    'MX: 2',
                    `ST: ${st}`,
                    '',
                    '',
                ].join('\r\n'),
            );
            socket.send(message, 1900, '239.255.255.250', () => {});
        }
    }
    await new Promise(resolve => setTimeout(resolve, waitMs));
    for (const socket of sockets) {
        try {
            socket.close();
        } catch {}
    }
    return responses;
}

/** Checks a /24 network around the given interface for hosts with any of the ports open. */
export async function scanSubnet(
    iface: LocalInterface,
    ports: number[],
    timeout = 700,
    concurrency = 64,
): Promise<{ip: string; ports: number[]}[]> {
    const prefix = iface.address.split('.').slice(0, 3).join('.');
    const targets: [string, number][] = [];
    for (let i = 1; i < 255; i++) {
        const ip = `${prefix}.${i}`;
        if (ip !== iface.address) {
            for (const port of ports) {
                targets.push([ip, port]);
            }
        }
    }
    const found = new Map<string, number[]>();
    let next = 0;
    const worker = async () => {
        while (next < targets.length) {
            const [ip, port] = targets[next++];
            const result = await checkPort(ip, port, timeout);
            if (result.state === 'open') {
                found.set(ip, [...(found.get(ip) ?? []), port]);
            }
        }
    };
    await Promise.all(Array.from({length: concurrency}, worker));
    return [...found.entries()].map(([ip, openPorts]) => ({ip, ports: openPorts}));
}

export function wakeOnLan(mac: string, address: string, port = 9): Promise<void> {
    // Same library the app uses on Homey.
    const wol = require('wake_on_lan');
    return new Promise((resolve, reject) => {
        wol.wake(mac, {address, port}, (error: any) => (error ? reject(error) : resolve()));
    });
}

/** Text between <tag> and </tag> in an XML document, ignoring namespace prefixes. */
export function xmlTag(xml: string, tag: string): string | undefined {
    const match = xml.match(new RegExp(`<(?:[\\w-]+:)?${tag}>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`));
    if (!match) {
        return undefined;
    }
    return match[1]
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&')
        .trim();
}
