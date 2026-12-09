const expect = require("chai").expect;

import {createSamsungClient} from "./test_create_samsung_client";
import {DeviceSettings} from "../lib/types";
const samsungClient = createSamsungClient();
samsungClient.config.setSetting(DeviceSettings.delay_keys, 100);


describe("sendKeys", function () {

    // Override, for testing
    // @ts-ignore
    samsungClient.sendKey = aKey => aKey;
    // @ts-ignore
    samsungClient._delay = ms => ms;

    describe("simple", function () {
        it("simple 1", function () {
            return samsungClient.sendKeys('KEY_16_9')
                .then(x => {
                    expect(x).to.eql(['KEY_16_9', 100]);
                })
        });
        it("simple 2", function () {
            return samsungClient.sendKeys('KEY_16_9,2500,KEY_PLAY')
                .then(x => {
                    expect(x).to.eql(['KEY_16_9', 100, 2500, 'KEY_PLAY', 100]);
                })
        });
        it("simple 3", function () {
            return samsungClient.sendKeys('KEY_16_9,250,KEY_PLAY,250')
                .then(x => {
                    expect(x).to.eql(['KEY_16_9', 100, 250, 'KEY_PLAY', 100, 250]);
                })
        });
    });

    describe("mult", function () {
        it("mult 1", function () {
            return samsungClient.sendKeys('KEY_16_9*2')
                .then(x => {
                    expect(x).to.eql(['KEY_16_9', 100, 'KEY_16_9', 100]);
                })
        });
        it("mult 2", function () {
            return samsungClient.sendKeys('KEY_16_9*3,250,KEY_PLAY')
                .then(x => {
                    expect(x).to.eql(['KEY_16_9', 100, 'KEY_16_9', 100, 'KEY_16_9', 100, 250, 'KEY_PLAY', 100]);
                })
        });
    });
});

describe("sendKeys stops at the first failure", function () {
    it("rejects and does not send the keys after a failed key", async function () {
        const client = createSamsungClient();
        const sent: string[] = [];
        // @ts-ignore
        client.sendKey = async (aKey: string) => {
            sent.push(aKey);
            if (aKey === 'KEY_1') {
                throw new Error('connection timed out');
            }
        };
        // @ts-ignore
        client._delay = async (ms: number) => ms;

        let error: any;
        try {
            await client.sendKeys(['KEY_1', 'KEY_2', 'KEY_3']);
        } catch (err) {
            error = err;
        }
        expect(error?.message).to.equal('connection timed out');
        // Give anything still queued a chance to run.
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(sent).to.eql(['KEY_1']);
    });

    it("setChannel stops at the first failed digit", async function () {
        const client = createSamsungClient();
        const sent: string[] = [];
        // @ts-ignore
        client.sendKey = async (aKey: string) => {
            sent.push(aKey);
            throw new Error('not open');
        };
        // @ts-ignore
        client._delay = async (ms: number) => ms;

        let error: any;
        try {
            await client.setChannel(123);
        } catch (err) {
            error = err;
        }
        expect(error?.message).to.equal('not open');
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(sent).to.eql(['KEY_1']);
    });
});
