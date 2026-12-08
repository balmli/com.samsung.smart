const expect = require("chai").expect;

import net from "net";
import {DeviceSettings} from "../lib/types";
import {createSamsungClient} from "./test_create_samsung_client";

describe("pingPort", function () {

    it("returns true for an open port", async function () {
        const server = net.createServer();
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
        const port = (server.address() as net.AddressInfo).port;
        try {
            const samsungClient = createSamsungClient();
            samsungClient.config.setSetting(DeviceSettings.ipaddress, '127.0.0.1');
            expect(await samsungClient.pingPort('127.0.0.1', port, 1000)).to.eql(true);
        } finally {
            server.close();
        }
    });

    it("returns false for a closed port", async function () {
        const server = net.createServer();
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
        const port = (server.address() as net.AddressInfo).port;
        await new Promise<void>(resolve => server.close(() => resolve()));
        const samsungClient = createSamsungClient();
        expect(await samsungClient.pingPort('127.0.0.1', port, 1000)).to.eql(false);
    });
});
