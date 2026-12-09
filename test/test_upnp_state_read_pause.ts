const expect = require("chai").expect;

import {Logger} from "../lib/Logger";
import {SamsungConfigImpl} from "../lib/SamsungConfig";
import {STATE_READ_MAX_FAILURES, STATE_READ_PAUSE_MS, UPnPClientImpl} from "../lib/UPnPClient";

const logger = new Logger({
    logFunc: () => {},
    errorFunc: () => {},
});

const createClient = (answer: () => Promise<any>, registered = true) => {
    const client = new UPnPClientImpl({config: new SamsungConfigImpl({logger}), logger});
    if (registered) {
        client._services.set('urn:schemas-upnp-org:service:RenderingControl:1', {controlURL: '/smp_21_'});
    }
    let requests = 0;
    // @ts-ignore
    client.soapRequest = async () => {
        requests++;
        return answer();
    };
    return {client, requests: () => requests};
};

const failing = () => Promise.reject(new Error('UPnP command "GetVolume" failed: 500 Internal Server Error'));
const volume = (v: number) => () => Promise.resolve({data: `<CurrentVolume>${v}</CurrentVolume>`});

describe("UPnPClient state read pause", function () {

    it("keeps reading after fewer failures than the limit", async function () {
        const {client, requests} = createClient(failing);
        for (let i = 0; i < STATE_READ_MAX_FAILURES - 1; i++) {
            expect(await client.getVolume()).to.eql(undefined);
        }
        expect(client.isStateReadPaused()).to.eql(false);
        await client.getMute();
        expect(requests()).to.eql(STATE_READ_MAX_FAILURES);
    });

    it("pauses volume and mute reads after repeated failures", async function () {
        const {client, requests} = createClient(failing);
        for (let i = 0; i < STATE_READ_MAX_FAILURES / 2; i++) {
            await client.getVolume();
            await client.getMute();
        }
        expect(client.isStateReadPaused()).to.eql(true);
        expect(await client.getVolume()).to.eql(undefined);
        expect(await client.getMute()).to.eql(undefined);
        expect(requests()).to.eql(STATE_READ_MAX_FAILURES);
    });

    it("does not count failures while UPnP is not registered yet", async function () {
        const {client, requests} = createClient(failing, false);
        for (let i = 0; i < STATE_READ_MAX_FAILURES * 3; i++) {
            await client.getVolume();
        }
        expect(client.isStateReadPaused()).to.eql(false);
        expect(requests()).to.eql(STATE_READ_MAX_FAILURES * 3);
        client._services.set('urn:schemas-upnp-org:service:RenderingControl:1', {});
        await client.getVolume();
        expect(client.isStateReadPaused()).to.eql(false);
    });

    it("reads again when the pause is over, and pauses again if it still fails", async function () {
        const {client, requests} = createClient(failing);
        for (let i = 0; i < STATE_READ_MAX_FAILURES; i++) {
            await client.getVolume();
        }
        client._stateReadPausedUntil = Date.now() - 1;
        expect(client.isStateReadPaused()).to.eql(false);
        await client.getVolume();
        expect(requests()).to.eql(STATE_READ_MAX_FAILURES + 1);
        expect(client.isStateReadPaused()).to.eql(true);
        expect(client._stateReadPausedUntil! - Date.now()).to.be.greaterThan(STATE_READ_PAUSE_MS - 1000);
    });

    it("a successful read resets the failure count", async function () {
        let fail = true;
        const {client} = createClient(() => (fail ? failing() : volume(12)()));
        for (let i = 0; i < STATE_READ_MAX_FAILURES - 1; i++) {
            await client.getVolume();
        }
        fail = false;
        expect(await client.getVolume()).to.eql(12);
        fail = true;
        for (let i = 0; i < STATE_READ_MAX_FAILURES - 1; i++) {
            await client.getVolume();
        }
        expect(client.isStateReadPaused()).to.eql(false);
    });

    it("does not pause setting the volume", async function () {
        const {client, requests} = createClient(failing);
        for (let i = 0; i < STATE_READ_MAX_FAILURES; i++) {
            await client.getVolume();
        }
        // setVolume rejects on failure, but is still sent while state reads are paused.
        await client.setVolume(10).catch(() => undefined);
        expect(requests()).to.eql(STATE_READ_MAX_FAILURES + 1);
    });
});
