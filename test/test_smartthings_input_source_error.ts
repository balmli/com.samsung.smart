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

// Through the real HTTP client: the command goes to a local server instead of SmartThings.
describe("SmartThings set input source errors over HTTP", function () {
    const httpMin = require("http.min");
    const http = require("http");
    const originalPost = httpMin.post;
    let server: any;
    let base: string;
    let answer: {status: number; type: string; body: string};
    let received: any;

    before(async function () {
        server = http.createServer((req: any, res: any) => {
            let body = "";
            req.on("data", (chunk: any) => (body += chunk));
            req.on("end", () => {
                received = {headers: req.headers, body};
                res.writeHead(answer.status, {"content-type": answer.type});
                res.end(answer.body);
            });
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        base = `http://127.0.0.1:${server.address().port}`;
        httpMin.post = (options: any, data: any) =>
            originalPost({...options, uri: options.uri.replace("https://api.smartthings.com", base)}, data);
    });

    after(function () {
        httpMin.post = originalPost;
        server.close();
    });

    function createRealClient() {
        const device: any = {
            homey: {
                __: (key: string, args: any) => `${key}: ${args.message} (${args.statusCode} ${args.statusMessage})`,
            },
        };
        const client = new SmartThingsClientImpl({
            device,
            // @ts-ignore
            config: {getSetting: (key: string) => (key === "smartthings" ? true : "token"), setSetting: async () => undefined},
            logger: {info: () => undefined, verbose: () => undefined, error: () => undefined, debug: () => undefined},
        });
        // @ts-ignore
        client.getSmartThingsDevice = async () => "device-id";
        return client;
    }

    it("shows the status and text when a gateway answers 502 with HTML", async function () {
        answer = {status: 502, type: "text/html", body: "<html>upstream error</html>"};
        expect(await failure(createRealClient())).to.equal(
            "errors.smartthings.failed_changing_input_source: <html>upstream error</html> (502 Bad Gateway)",
        );
    });

    it("shows SmartThings' own JSON error message", async function () {
        answer = {
            status: 422,
            type: "application/json",
            body: JSON.stringify({error: {message: "Invalid input source"}}),
        };
        expect(await failure(createRealClient())).to.equal(
            "errors.smartthings.failed_changing_input_source: Invalid input source (422 Unprocessable Entity)",
        );
    });

    it("sends the command as JSON with the token", async function () {
        answer = {status: 200, type: "application/json", body: JSON.stringify({results: []})};
        expect(await failure(createRealClient())).to.equal("resolved");
        expect(received.headers["content-type"]).to.equal("application/json");
        expect(received.headers.authorization).to.equal("Bearer token");
        expect(JSON.parse(received.body).commands[0].arguments).to.eql(["HDMI1"]);
    });
});
