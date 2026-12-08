const expect = require("chai").expect;
const http = require('http');
const {WebSocketServer} = require('ws');

import {DeviceSettings} from "../lib/types";
import {createSamsungEncryptedClient} from "./test_create_samsung_encrypted_client";
import {ENDPOINT_CONNECT_TIMEOUT_MS} from "../drivers/SamsungEncrypted/SamsungEncryptedClient";

// A minimal fake of the TV's companion service on port 8000 (startService, socket.io 0.9 handshake and websocket).
const startFakeTv = async ({answerEndpoint}: {answerEndpoint: boolean}) => {
    const received: {at: number, data: string}[] = [];
    let connections = 0;
    const server = http.createServer((req: any, res: any) => {
        if (req.url.startsWith('/socket.io/1')) {
            res.end('mask:60:60:websocket');
        } else {
            res.end('ok');
        }
    });
    const wss = new WebSocketServer({server});
    wss.on('connection', (ws: any) => {
        connections++;
        ws.send('1::');
        ws.on('message', (msg: any) => {
            const data = msg.toString();
            received.push({at: Date.now(), data});
            if (data === '1::/com.samsung.companion' && answerEndpoint) {
                setTimeout(() => ws.send('1::/com.samsung.companion'), 200);
            }
        });
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(8000, '127.0.0.1', () => resolve());
    });
    return {
        received,
        connections: () => connections,
        closeClients: () => wss.clients.forEach((c: any) => c.close()),
        stop: async () => {
            wss.clients.forEach((c: any) => c.terminate());
            await new Promise<void>(resolve => server.close(() => resolve()));
        },
    };
};

const createClient = () => {
    const client = createSamsungEncryptedClient();
    client.config.setSetting(DeviceSettings.ipaddress, '127.0.0.1');
    client.config.setSetting(DeviceSettings.duid, 'DUID');
    client.config.setSetting(DeviceSettings.identitySessionId, '1');
    client.config.setSetting(DeviceSettings.identityAesKey, '746d54b5403741748206b7a5d94032b9');
    return client;
};

// The key message is the only callCommon message apart from the GetDUID request sent on every new connection.
const keysSent = (received: {at: number, data: string}[]) =>
    received.filter(r => r.data.includes('callCommon')).filter((r, i, all) => {
        const getDuidLength = Math.min(...all.map(a => a.data.length));
        return r.data.length > getDuidLength;
    });

const settle = () => new Promise(resolve => setTimeout(resolve, 100));

describe("samsung_encrypted connection", function () {
    this.timeout(5000);

    // The test clients share one config object with the other encrypted client tests.
    const sharedConfig = createSamsungEncryptedClient().config;
    const keys = [DeviceSettings.ipaddress, DeviceSettings.duid, DeviceSettings.identitySessionId, DeviceSettings.identityAesKey];
    let saved: any[] = [];
    before(() => {
        saved = keys.map(k => sharedConfig.getSetting(k));
    });
    after(() => {
        keys.forEach((k, i) => sharedConfig.setSetting(k, saved[i]));
    });

    it("sends the first key only after the TV accepted the companion endpoint", async function () {
        const tv = await startFakeTv({answerEndpoint: true});
        const client = createClient();
        try {
            await client.sendKey('KEY_VOLUP');
            await settle();
            const endpoint = tv.received.find(r => r.data === '1::/com.samsung.companion')!;
            const keys = keysSent(tv.received);
            expect(keys.length).to.eql(1);
            expect(keys[0].at - endpoint.at).to.be.at.least(150);
        } finally {
            client.socket?.terminate();
            await tv.stop();
        }
    });

    it("sends the key after a short wait when the TV does not answer the endpoint", async function () {
        const tv = await startFakeTv({answerEndpoint: false});
        const client = createClient();
        try {
            const start = Date.now();
            await client.sendKey('KEY_VOLUP');
            expect(Date.now() - start).to.be.at.least(ENDPOINT_CONNECT_TIMEOUT_MS - 100);
            await settle();
            expect(keysSent(tv.received).length).to.eql(1);
        } finally {
            client.socket?.terminate();
            await tv.stop();
        }
    });

    it("reuses the connection for the next key, and reconnects after the TV closed it", async function () {
        const tv = await startFakeTv({answerEndpoint: true});
        const client = createClient();
        try {
            await client.sendKey('KEY_VOLUP');
            await client.sendKey('KEY_VOLDOWN');
            expect(tv.connections()).to.eql(1);
            tv.closeClients();
            await new Promise(resolve => setTimeout(resolve, 200));
            expect(client.socket).to.eql(null);
            await client.sendKey('KEY_MUTE');
            await settle();
            expect(tv.connections()).to.eql(2);
            expect(keysSent(tv.received).length).to.eql(3);
        } finally {
            client.socket?.terminate();
            await tv.stop();
        }
    });
});
