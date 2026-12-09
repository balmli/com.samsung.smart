const expect = require("chai").expect;

import {SmartThingsClientImpl} from "../lib/SmartThings";

function createClient(answer: any) {
    const device: any = {
        homey: {
            __: (key: string, args: any) =>
                `${key}: ${args.message} (${args.statusCode} ${args.statusMessage})`,
        },
    };
    const client = new SmartThingsClientImpl({
        device,
        // @ts-ignore
        config: {getSetting: () => undefined, setSetting: async () => undefined},
        logger: {info: () => undefined, verbose: () => undefined, error: () => undefined},
    });
    // @ts-ignore
    client.getSmartThingsDevice = async () => "device-id";
    // @ts-ignore
    client.sendSmartThingsCommand = async () => answer;
    return client;
}

const failure = (client: SmartThingsClientImpl) =>
    client.setStInputSource("HDMI1").then(
        () => "resolved",
        (err: any) => (err instanceof Error ? err.message : String(err)),
    );

describe("SmartThings set input source errors", function () {
    it("shows the status when the error body is empty", async function () {
        const client = createClient({response: {statusCode: 503, statusMessage: "Service Unavailable"}, data: ""});
        expect(await failure(client)).to.equal(
            "errors.smartthings.failed_changing_input_source:  (503 Service Unavailable)",
        );
    });

    it("shows the text when the error body is not JSON", async function () {
        const client = createClient({response: {statusCode: 502, statusMessage: "Bad Gateway"}, data: "upstream error\n"});
        expect(await failure(client)).to.equal(
            "errors.smartthings.failed_changing_input_source: upstream error (502 Bad Gateway)",
        );
    });

    it("shows the status when the error body has another shape", async function () {
        const client = createClient({response: {statusCode: 400, statusMessage: "Bad Request"}, data: {requestId: "x"}});
        expect(await failure(client)).to.equal(
            "errors.smartthings.failed_changing_input_source:  (400 Bad Request)",
        );
    });

    it("shows SmartThings' own error message", async function () {
        const client = createClient({
            response: {statusCode: 422, statusMessage: "Unprocessable Entity"},
            data: {error: {message: "Invalid input source"}},
        });
        expect(await failure(client)).to.equal(
            "errors.smartthings.failed_changing_input_source: Invalid input source (422 Unprocessable Entity)",
        );
    });

    for (const data of [undefined, null]) {
        it(`shows the status when the error body is ${data}`, async function () {
            const client = createClient({response: {statusCode: 504, statusMessage: "Gateway Timeout"}, data});
            expect(await failure(client)).to.equal(
                "errors.smartthings.failed_changing_input_source:  (504 Gateway Timeout)",
            );
        });
    }

    it("shortens a long text body", async function () {
        const client = createClient({response: {statusCode: 502, statusMessage: "Bad Gateway"}, data: "x".repeat(500)});
        expect(await failure(client)).to.equal(
            `errors.smartthings.failed_changing_input_source: ${"x".repeat(200)} (502 Bad Gateway)`,
        );
    });
});
