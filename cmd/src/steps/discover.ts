import net from 'node:net';
import os from 'node:os';

import {createClients} from '../clients';
import type {Context} from '../context';
import {TOTAL_STEPS} from '../context';
import {detectDriver, modelYear} from '../detect';
import {addCheck, Candidate, DRIVER_NAMES, TV_PORTS, TvDescription} from '../model';
import {
    arpLookup,
    checkPort,
    httpGet,
    inSameSubnet,
    isLinkLocal,
    localAddressFor,
    localInterfaces,
    normalizeMac,
    parseJson,
    scanSubnet,
    ssdpSearch,
    xmlTag,
} from '../network';
import {ask, choose, confirm, out, waitForEnter} from '../ui';

function usableInterfaces(ctx: Context) {
    return ctx.report.network.interfaces.filter(i => !isLinkLocal(i.address));
}

/** Step 1: the computer's own network connections. */
export async function checkComputer(ctx: Context): Promise<boolean> {
    out.step(1, TOTAL_STEPS, 'This computer');
    const interfaces = localInterfaces();
    ctx.report.network.interfaces = interfaces;
    out.detail(
        'Operating system',
        `${ctx.report.computer.os} ${ctx.report.computer.osVersion} (${ctx.report.computer.arch})`,
    );
    out.detail('Node.js', ctx.report.computer.node);
    for (const i of interfaces) {
        out.detail(`Network ${i.name}`, `${i.address} / ${i.netmask}`);
    }
    const usable = usableInterfaces(ctx);
    if (usable.length === 0) {
        out.fail('This computer has no working network connection.');
        addCheck(ctx.report, {
            id: 'network',
            title: 'Computer network',
            status: 'fail',
            summary: 'No network connection with a normal IP address was found on this computer.',
        });
        return false;
    }
    out.pass(`Network connection found (${usable.map(i => i.address).join(', ')}).`);
    addCheck(ctx.report, {
        id: 'network',
        title: 'Computer network',
        status: 'pass',
        summary: `${usable.length} network connection(s): ${usable.map(i => `${i.address}/${i.netmask}`).join(', ')}`,
    });
    return true;
}

async function describeCandidate(ip: string): Promise<{name?: string; model?: string}> {
    const v2 = parseJson((await httpGet(`http://${ip}:8001/api/v2/`, 1500)).body);
    if (v2?.device) {
        return {name: v2.name ?? v2.device.name, model: v2.device.modelName};
    }
    const ms = parseJson((await httpGet(`http://${ip}:8001/ms/1.0/`, 1500)).body);
    if (ms?.ModelName) {
        return {name: ms.DeviceName, model: ms.ModelName};
    }
    return {};
}

function looksLikeSamsung(r: {server?: string; usn?: string; st?: string}): boolean {
    return /samsung/i.test(`${r.server} ${r.usn} ${r.st}`);
}

async function askForIp(): Promise<string | undefined> {
    out.text('  You find the IP address of the TV on the TV under');
    out.text('  Settings > General > Network > Network Status > IP Settings (menus differ a little between models),');
    out.text('  or in the list of connected devices in your router.');
    for (;;) {
        const answer = await ask('Type the IP address of the TV (for example 192.168.1.50), or press Enter to stop:');
        if (!answer) {
            return undefined;
        }
        if (net.isIPv4(answer)) {
            return answer;
        }
        out.text('  That is not a valid IP address. It should look like 192.168.1.50.');
    }
}

/** Step 2: find the TV on the network, or use the IP address given on the command line. */
export async function findTv(ctx: Context): Promise<boolean> {
    out.step(2, TOTAL_STEPS, 'Find the TV');
    out.instruction('Turn the TV on with its remote, so that you see a picture on the screen.');
    await waitForEnter('Press Enter when the TV is on...');

    const {report} = ctx;
    let ip: string | undefined = ctx.options.ip;
    if (ip) {
        report.discovery.chosenBy = 'command line';
        out.info(`Using the IP address from the command line: ${ip}`);
    } else {
        out.progress('Searching for Samsung TVs on your network. This takes about 15 seconds...');
        const usable = usableInterfaces(ctx);
        const [ssdp, scans] = await Promise.all([
            ssdpSearch(usable, 4000),
            Promise.all(usable.slice(0, 3).map(i => scanSubnet(i, [8001, 55000]))),
        ]);
        report.discovery.ssdp = ssdp;
        report.discovery.scanned = scans.flat();

        const candidates = new Map<string, Candidate>();
        for (const r of ssdp.filter(looksLikeSamsung)) {
            candidates.set(r.ip, {ip: r.ip, source: 'UPnP search'});
        }
        for (const s of report.discovery.scanned) {
            if (!candidates.has(s.ip)) {
                candidates.set(s.ip, {ip: s.ip, source: `port ${s.ports.join(', ')} open`});
            }
        }
        for (const c of candidates.values()) {
            Object.assign(c, await describeCandidate(c.ip));
        }
        // Hosts found only by the port scan must look like a Samsung TV.
        report.discovery.candidates = [...candidates.values()].filter(
            c => c.model || c.source === 'UPnP search' || c.source.includes('55000'),
        );

        const label = (c: Candidate) =>
            [c.name, c.model ? `(${c.model})` : undefined, `at ${c.ip}`].filter(Boolean).join(' ');
        const found = report.discovery.candidates;
        if (found.length === 0) {
            out.warn('No Samsung TV was found automatically.');
            ip = await askForIp();
            report.discovery.chosenBy = 'typed by user after no TV was found';
        } else if (found.length === 1) {
            out.pass(`Found ${label(found[0])}`);
            if (await confirm('Is this the TV you want to test?')) {
                ip = found[0].ip;
                report.discovery.chosenBy = 'found automatically';
            } else {
                ip = await askForIp();
                report.discovery.chosenBy = 'typed by user';
            }
        } else {
            out.pass(`Found ${found.length} possible TVs:`);
            const picked = await choose<string | undefined>('Which TV do you want to test?', [
                ...found.map(c => ({label: label(c), value: c.ip})),
                {label: 'None of these, I will type the IP address', value: undefined},
            ]);
            ip = picked ?? (await askForIp());
            report.discovery.chosenBy = picked ? 'picked from list' : 'typed by user';
        }
    }

    if (!ip) {
        out.fail('No TV selected.');
        addCheck(report, {id: 'find', title: 'Find the TV', status: 'fail', summary: 'No TV was found or selected.'});
        return false;
    }
    report.tv.ip = ip;
    addCheck(report, {
        id: 'find',
        title: 'Find the TV',
        status: 'pass',
        summary: `TV at ${ip} (${report.discovery.chosenBy}).`,
    });
    return true;
}

function portLine(port: number, state: string, use: string) {
    return `${String(port).padEnd(6)} ${state.padEnd(12)} ${use}`;
}

/** Step 3: network path from this computer to the TV, and which ports answer. */
export async function checkPorts(ctx: Context): Promise<boolean> {
    out.step(3, TOTAL_STEPS, 'Network connection to the TV');
    const {report} = ctx;
    const ip = report.tv.ip!;
    const usable = usableInterfaces(ctx);

    report.network.localAddress = await localAddressFor(ip);
    report.network.sameSubnet = usable.some(i => inSameSubnet(ip, i));
    if (report.network.sameSubnet) {
        out.pass(`The TV is on the same local network as this computer (${report.network.localAddress}).`);
    } else {
        out.warn(
            `The TV (${ip}) is not on the same local network as this computer. A VPN, a guest network or a second router can block the connection.`,
        );
    }

    out.progress('Checking network ports on the TV...');
    report.tv.ports = await Promise.all(TV_PORTS.map(p => checkPort(ip, p.port, 2500)));
    out.text(`       ${'Port'.padEnd(6)} ${'State'.padEnd(12)} Used for`);
    for (const p of report.tv.ports) {
        const use = TV_PORTS.find(t => t.port === p.port)!.use;
        out.text(`       ${portLine(p.port, p.state, use)}`);
    }

    report.tv.macFromArp = await arpLookup(ip);
    out.detail('MAC address of the TV (from this computer)', report.tv.macFromArp ?? 'not found');

    const open = report.tv.ports.filter(p => p.state === 'open');
    if (open.length === 0) {
        const allUnreachable = report.tv.ports.every(p => p.state === 'unreachable');
        const macHint =
            allUnreachable && os.platform() === 'darwin'
                ? ' On macOS, check that Terminal is allowed under System Settings > Privacy & Security > Local Network.'
                : '';
        out.fail(`The TV does not answer on any port. Is the TV on, and is the IP address right?${macHint}`);
        addCheck(report, {
            id: 'ports',
            title: 'Network ports',
            status: 'fail',
            summary: `No ports answered on ${ip}.${macHint}`,
        });
        return false;
    }
    out.pass(`Open ports: ${open.map(p => p.port).join(', ')}`);
    addCheck(report, {
        id: 'ports',
        title: 'Network ports',
        status: report.network.sameSubnet ? 'pass' : 'warn',
        summary: `Open: ${open.map(p => p.port).join(', ')}.${report.network.sameSubnet ? '' : ' The TV is on another network than this computer.'}`,
    });
    return true;
}

async function fetchDescriptions(ctx: Context): Promise<TvDescription[]> {
    const ip = ctx.report.tv.ip!;
    let responses = ctx.report.discovery.ssdp.filter(r => r.ip === ip && r.location);
    if (responses.length === 0) {
        const more = await ssdpSearch(usableInterfaces(ctx), 3000);
        ctx.report.discovery.ssdp.push(...more);
        responses = more.filter(r => r.ip === ip && r.location);
    }
    const locations = [...new Set(responses.map(r => r.location!))];
    const descriptions: TvDescription[] = [];
    for (const location of locations) {
        const result = await httpGet(location, 3000);
        if (!result.body) {
            continue;
        }
        const xml = result.body;
        descriptions.push({
            location,
            friendlyName: xmlTag(xml, 'friendlyName'),
            manufacturer: xmlTag(xml, 'manufacturer'),
            modelName: xmlTag(xml, 'modelName'),
            modelNumber: xmlTag(xml, 'modelNumber'),
            modelDescription: xmlTag(xml, 'modelDescription'),
            productCap: xmlTag(xml, 'ProductCap'),
            services: [...xml.matchAll(/<serviceType>([^<]+)<\/serviceType>/g)].map(m => m[1]),
        });
    }
    return descriptions;
}

async function readInfo(ctx: Context) {
    const {report, log} = ctx;
    const ip = report.tv.ip!;
    // The same requests the Samsung and Samsung (encrypted) drivers make when you add a TV in Homey.
    report.tv.apiV2 = await createClients('Samsung', ip, log).client.getInfo(ip, 3000);
    if (!report.tv.apiV2) {
        const raw = await httpGet(`http://${ip}:8001/api/v2/`, 3000);
        report.tv.apiV2Error = raw.error ?? `HTTP ${raw.status}`;
    }
    report.tv.ms10 = await createClients('SamsungEncrypted', ip, log).client.getInfo(ip, 3000);
    if (!report.tv.ms10) {
        const raw = await httpGet(`http://${ip}:8001/ms/1.0/`, 3000);
        report.tv.ms10Error = raw.error ?? `HTTP ${raw.status}`;
    }
}

/** Step 4: read model, firmware and features from the TV, and pick the driver. */
export async function readTvDetails(ctx: Context): Promise<boolean> {
    out.step(4, TOTAL_STEPS, 'TV details and the right Homey driver');
    const {report} = ctx;
    out.progress('Reading information from the TV...');
    await readInfo(ctx);

    if (String(report.tv.apiV2?.device?.PowerState).toLowerCase() === 'standby') {
        out.warn('The TV says it is in standby.');
        out.instruction('Turn the TV on with its remote.');
        await waitForEnter('Press Enter when the TV is on...');
        await readInfo(ctx);
    }

    report.tv.descriptions = await fetchDescriptions(ctx);
    report.tv.macFromTv = normalizeMac(report.tv.apiV2?.device?.wifiMac);
    report.tv.detection = detectDriver({apiV2: report.tv.apiV2, ms10: report.tv.ms10, ports: report.tv.ports});

    const d = report.tv.apiV2?.device;
    const ms = report.tv.ms10;
    const desc = report.tv.descriptions.find(x => x.productCap) ?? report.tv.descriptions[0];
    const firmware = [d?.firmwareVersion, ms?.FirmwareVersion].find(f => f && f !== 'Unknown');
    out.detail('Name', report.tv.apiV2?.name ?? d?.name ?? ms?.DeviceName ?? desc?.friendlyName);
    out.detail('Model', d?.modelName ?? ms?.ModelName ?? desc?.modelName);
    out.detail('Model year', modelYear(report.tv.apiV2, desc?.productCap));
    out.detail('Platform code', d?.model ?? ms?.Model);
    out.detail('Operating system', d?.OS);
    out.detail('Firmware', firmware);
    out.detail('Network type', d?.networkType ?? ms?.NetworkType);
    out.detail('Power state', d?.PowerState);
    out.detail('Secure connection (token)', d ? (d.TokenAuthSupport === 'true' ? 'yes' : 'no') : undefined);
    out.detail('Frame TV', d ? (d.FrameTVSupport === 'true' ? 'yes' : 'no') : undefined);
    out.detail('Remote API version', report.tv.apiV2?.version);
    out.detail('MAC address reported by the TV', report.tv.macFromTv);

    const detection = report.tv.detection;
    if (!detection.driver) {
        out.fail(`No driver in the Samsung SmartTV app fits this TV. ${detection.reason}`);
        if (detection.unsupported) {
            out.text(`       ${detection.unsupported}`);
        }
        addCheck(report, {
            id: 'info',
            title: 'TV details and driver',
            status: 'fail',
            summary: `${detection.reason} ${detection.unsupported ?? ''}`.trim(),
        });
        return false;
    }
    out.pass(`In Homey, add this TV with the "${DRIVER_NAMES[detection.driver]}" driver.`);
    out.text(`       Why: ${detection.reason}`);
    addCheck(report, {
        id: 'info',
        title: 'TV details and driver',
        status: 'pass',
        summary: `Driver: ${DRIVER_NAMES[detection.driver]}. ${detection.reason}`,
    });
    ctx.clients = createClients(detection.driver, report.tv.ip!, ctx.log);
    return true;
}
