import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {buildAdvice} from '../src/advice';
import {translate} from '../src/clients';
import {detectDriver, modelYear} from '../src/detect';
import {CaptureLog, redactKnownPatterns} from '../src/log';
import {addCheck, newReport, Report} from '../src/model';
import {broadcastAddress, inSameSubnet, normalizeMac, parseArpOutput, parseSsdpHeaders, xmlTag} from '../src/network';
import {redactObject, renderReport, reportFileName} from '../src/report';

const open = (...ports: number[]) => ports.map(port => ({port, state: 'open' as const, ms: 1}));
const closed = (...ports: number[]) => ports.map(port => ({port, state: 'closed' as const, ms: 1}));

const apiV2 = (modelName: string, extra: Record<string, unknown> = {}) => ({
    device: {
        modelName,
        model: '20_PONTUSM_FTV',
        TokenAuthSupport: 'true',
        FrameTVSupport: 'false',
        PowerState: 'on',
        ...extra,
    },
    name: '[TV] Living room',
    type: 'Samsung SmartTV',
    version: '2.0.25',
});

function report(): Report {
    return newReport('test', {os: 'macOS', osVersion: '24.0', arch: 'arm64', node: 'v24.0.0'}, {});
}

describe('detectDriver', () => {
    it('picks the Samsung driver for TVs that answer /api/v2/', () => {
        const d = detectDriver({apiV2: apiV2('QE55Q80TATXXC'), ports: open(8001, 8002)});
        assert.equal(d.driver, 'Samsung');
        assert.equal(d.modelName, 'QE55Q80TATXXC');
    });

    it('picks the encrypted driver for H/J models, even when they answer /api/v2/', () => {
        assert.equal(detectDriver({apiV2: apiV2('UE48JU6400'), ports: open(8001)}).driver, 'SamsungEncrypted');
        const d = detectDriver({ms10: {ModelName: 'UE40H6400', Model: '14_X'}, ports: open(8001, 8000)});
        assert.equal(d.driver, 'SamsungEncrypted');
        assert.equal(d.modelClass, 'sakep');
    });

    it('uses the platform code for TVs upgraded with an Evolution Kit', () => {
        const d = detectDriver({ms10: {ModelName: 'UE55ES8000', Model: '14_GOLFP_SEK_E'}, ports: open(8001)});
        assert.equal(d.driver, 'SamsungEncrypted');
    });

    it('picks the legacy driver when only port 55000 answers', () => {
        assert.equal(detectDriver({ports: [...open(55000), ...closed(8001)]}).driver, 'SamsungLegacy');
    });

    it('rejects Samsung speakers', () => {
        const d = detectDriver({apiV2: {...apiV2('HW-Q90R'), type: 'Samsung Speaker'}, ports: open(8001)});
        assert.equal(d.driver, undefined);
        assert.match(d.unsupported!, /speaker/i);
    });

    it('finds no driver when nothing answers', () => {
        const d = detectDriver({ports: closed(8001, 8002, 55000)});
        assert.equal(d.driver, undefined);
        assert.match(d.reason, /did not answer/);
    });
});

describe('modelYear', () => {
    it('reads the year from the platform code or the UPnP ProductCap', () => {
        assert.equal(modelYear(apiV2('X')), 2020);
        assert.equal(modelYear(undefined, 'Tizen,Y2018,WebURIPlayable'), 2018);
        assert.equal(modelYear(undefined, undefined), undefined);
    });
});

describe('network helpers', () => {
    it('normalizes MAC addresses from Windows, macOS and the TV', () => {
        assert.equal(normalizeMac('8C-79-F5-0A-0B-0C'), '8c:79:f5:0a:0b:0c');
        assert.equal(normalizeMac('8c:79:f5:a:b:c'), '8c:79:f5:0a:0b:0c');
        assert.equal(normalizeMac('8c79f50a0b0c'), '8c:79:f5:0a:0b:0c');
        assert.equal(normalizeMac('ff:ff:ff:ff:ff:ff'), undefined);
        assert.equal(normalizeMac('(incomplete)'), undefined);
    });

    it('parses arp output on Windows', () => {
        const output = [
            '',
            'Interface: 192.168.1.20 --- 0x7',
            '  Internet Address      Physical Address      Type',
            '  192.168.1.1           aa-bb-cc-dd-ee-ff     dynamic',
            '  192.168.1.50          8c-79-f5-0a-0b-0c     dynamic',
            '  192.168.1.255         ff-ff-ff-ff-ff-ff     static',
        ].join('\r\n');
        assert.equal(parseArpOutput(output, '192.168.1.50'), '8c:79:f5:0a:0b:0c');
        assert.equal(parseArpOutput(output, '192.168.1.5'), undefined);
    });

    it('parses arp output on macOS and ip neigh on Linux', () => {
        assert.equal(
            parseArpOutput('? (192.168.1.50) at 8c:79:f5:a:b:c on en0 ifscope [ethernet]', '192.168.1.50'),
            '8c:79:f5:0a:0b:0c',
        );
        assert.equal(parseArpOutput('192.168.1.50 (192.168.1.50) -- no entry', '192.168.1.50'), undefined);
        assert.equal(
            parseArpOutput('192.168.1.50 dev eth0 lladdr 8c:79:f5:0a:0b:0c REACHABLE', '192.168.1.50'),
            '8c:79:f5:0a:0b:0c',
        );
    });

    it('does subnet math', () => {
        const iface = {address: '192.168.1.20', netmask: '255.255.255.0'};
        assert.equal(inSameSubnet('192.168.1.50', iface), true);
        assert.equal(inSameSubnet('192.168.2.50', iface), false);
        assert.equal(broadcastAddress(iface), '192.168.1.255');
        assert.equal(broadcastAddress({address: '10.0.5.9', netmask: '255.255.0.0'}), '10.0.255.255');
    });

    it('reads SSDP headers and XML tags', () => {
        const headers = parseSsdpHeaders(
            'HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.50:9197/dmr\r\nServer: SHP, UPnP/1.0, Samsung UPnP SDK/1.0\r\n\r\n',
        );
        assert.equal(headers.LOCATION, 'http://192.168.1.50:9197/dmr');
        assert.match(headers.SERVER, /Samsung/);
        const xml =
            '<root><device><friendlyName>[TV] Stue &amp; kjøkken</friendlyName><sec:ProductCap>Tizen,Y2020</sec:ProductCap></device></root>';
        assert.equal(xmlTag(xml, 'friendlyName'), '[TV] Stue & kjøkken');
        assert.equal(xmlTag(xml, 'ProductCap'), 'Tizen,Y2020');
    });
});

describe('translate', () => {
    it('uses the app texts from locales/en.json', () => {
        assert.equal(translate('errors.app_request_404'), 'Application not found');
        assert.equal(
            translate('errors.connection_refused', {address: '192.168.1.50', port: 8001}),
            'Connection to TV is refused (192.168.1.50:8001)',
        );
        assert.equal(translate('no.such.key'), 'no.such.key');
    });
});

describe('redaction', () => {
    it('removes Wi-Fi names, tokens and keys from data and logs', () => {
        const data = redactObject({
            device: {ssid: 'MyWifi', modelName: 'X'},
            isSupport: '{"ssid":"MyWifi"}',
            token: 123,
        });
        assert.equal(data.device.ssid, '<redacted>');
        assert.equal(data.device.modelName, 'X');
        assert.doesNotMatch(data.isSupport, /MyWifi/);
        assert.equal(data.token, '<redacted>');
        assert.equal(
            redactKnownPatterns('wss://tv:8002/api/v2/channels/x?name=aG9tZXk=&token=12345678'),
            'wss://tv:8002/api/v2/channels/x?name=aG9tZXk=&token=<redacted>',
        );
    });

    it('never writes known secrets into the report', () => {
        const log = new CaptureLog();
        log.addSecret('98765432');
        log.write('app', ['pair: got token', '98765432']);
        const r = report();
        r.tv.ip = '192.168.1.50';
        addCheck(r, {id: 'pair', title: 'Connect and pair', status: 'pass', summary: 'token 98765432'});
        const text = renderReport(r, log);
        assert.doesNotMatch(text, /98765432/);
        assert.match(text, /# Samsung TV diagnostics report/);
    });
});

describe('report file name', () => {
    it('is safe on Windows and macOS', () => {
        const name = reportFileName(new Date(2026, 11, 8, 9, 5, 7));
        assert.equal(name, 'samsung-tv-report-2026-12-08-090507.md');
        assert.doesNotMatch(name, /[:\\/*?"<>|]/);
    });
});

describe('buildAdvice', () => {
    it('tells the user what to check when no TV is found', () => {
        const r = report();
        addCheck(r, {id: 'network', title: '', status: 'pass', summary: ''});
        addCheck(r, {id: 'find', title: '', status: 'fail', summary: ''});
        const texts = buildAdvice(r)
            .map(a => a.text)
            .join('\n');
        assert.match(texts, /turned on/);
        assert.match(texts, /same network/);
        assert.match(texts, /share the report/);
    });

    it('points to Device Connection Manager when pairing is refused', () => {
        const r = report();
        r.tv.apiV2 = apiV2('QE55Q80TATXXC');
        r.tv.detection = {driver: 'Samsung', reason: ''};
        addCheck(r, {id: 'pair', title: '', status: 'fail', summary: ''});
        const advice = buildAdvice(r);
        assert.ok(advice.some(a => a.level === 'action' && a.text.includes('"Samsung" driver')));
        assert.ok(advice.some(a => a.text.includes('Device Connection Manager')));
    });

    it('explains Wake-on-LAN settings, and Wi-Fi limits, when the TV does not wake up', () => {
        const r = report();
        r.tv.apiV2 = apiV2('QE55Q80TATXXC', {networkType: 'wireless'});
        r.tv.detection = {driver: 'Samsung', reason: ''};
        addCheck(r, {id: 'wol', title: '', status: 'fail', summary: ''});
        const texts = buildAdvice(r)
            .map(a => a.text)
            .join('\n');
        assert.match(texts, /Power On with Mobile/);
        assert.match(texts, /Wi-Fi/);
    });

    it('flags when Wake-on-LAN only worked when sent differently than Homey does', () => {
        const r = report();
        r.tv.detection = {driver: 'Samsung', reason: ''};
        r.tv.wake = [
            {method: 'Like Homey', sent: true},
            {method: 'Subnet broadcast', sent: true, cameOnAfterSeconds: 6},
        ];
        addCheck(r, {id: 'wol', title: '', status: 'pass', summary: ''});
        assert.ok(buildAdvice(r).some(a => a.text.includes('not the way Homey sends it')));
    });

    it('suggests installing an app that the TV does not have', () => {
        const r = report();
        r.tv.detection = {driver: 'Samsung', reason: ''};
        r.tv.installedApps = [{appId: '111299001912', name: 'YouTube'}];
        r.tv.apps = [{name: 'Netflix', launch: {ok: false, error: 'Application not found'}}];
        addCheck(r, {id: 'netflix', title: '', status: 'fail', summary: ''});
        assert.ok(buildAdvice(r).some(a => a.text.includes('Netflix does not seem to be installed')));
    });
});
