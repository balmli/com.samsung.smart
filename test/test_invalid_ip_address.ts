import {expect} from "chai";

import {DeviceSettings} from "../lib/types";
import {HomeyDeviceMock} from "./HomeyDevice";
import {SamsungClientImpl} from "../drivers/Samsung/SamsungClient";

const TOKEN = "SECRET123";

const silentLogger = {
    info: () => undefined,
    verbose: () => undefined,
    error: () => undefined,
    debug: () => undefined,
};

// A client with the real WebSocket library and a stored pairing token.
function createClient(ipAddress: string, logged: any[] = []) {
    const settings: Record<string, any> = {
        [DeviceSettings.ipaddress]: ipAddress,
        [DeviceSettings.tokenAuthSupport]: true,
        [DeviceSettings.token]: TOKEN,
        [DeviceSettings.frameTVSupport]: true,
    };
    const config = {
        getSetting: (key: string) => settings[key],
        setSetting: async () => undefined,
    };
    const logger = {...silentLogger, info: (...args: any[]) => logged.push(args)};
    const device = new HomeyDeviceMock({logger});
    return new SamsungClientImpl({
        // @ts-ignore
        device,
        // @ts-ignore
        config,
        port: 8001,
        // @ts-ignore
        homeyIpUtil: undefined,
        logger,
    });
}

const errorText = (err: any) => (err instanceof Error ? err.message : String(err));

describe("Samsung client with an invalid IP address setting", function () {
    for (const ipAddress of ["", "192.168 .1.10"]) {
        it(`sendKey with "${ipAddress}" rejects without showing or logging the token`, async function () {
            const logged: any[] = [];
            const client = createClient(ipAddress, logged);
            let error: any;
            await client.sendKey("KEY_MUTE").catch((err: any) => (error = err));
            expect(errorText(error)).to.equal("errors.conn.invalid_ip_address");
            expect(JSON.stringify(logged)).to.not.contain(TOKEN);
        });
    }

    it("Set Art Mode rejects without showing the token", async function () {
        const client = createClient("");
        let error: any;
        await client.artMode(true).catch((err: any) => (error = err));
        expect(errorText(error)).to.equal("errors.conn.invalid_ip_address");
    });

    it("a space before or after the address is ignored", function () {
        const client = createClient(" 192.168.1.10 ");
        // @ts-ignore
        expect(client.getWsUri(true, TOKEN)).to.match(/^wss:\/\/192\.168\.1\.10:8002\//);
    });
});
