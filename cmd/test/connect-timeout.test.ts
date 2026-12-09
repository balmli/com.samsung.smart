import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {createClients, translate, TV_ANSWER_TIMEOUT_MS} from '../src/clients';
import {CaptureLog, TimeoutError} from '../src/log';
import {describeConnectError} from '../src/steps/control';

const POPUP_HINT = 'The question on the TV was not answered, or the TV never showed it.';

describe('waiting for the permission popup', () => {
    it("the Samsung client's own timeouts are longer than the CLI's limit", () => {
        const {client} = createClients('Samsung', '192.0.2.10', new CaptureLog());
        assert.ok(client.pairTimeout > TV_ANSWER_TIMEOUT_MS, `pairTimeout ${client.pairTimeout}`);
        assert.ok(client.connectTimeout > TV_ANSWER_TIMEOUT_MS, `connectTimeout ${client.connectTimeout}`);
    });

    it('a pairing that runs out of time on the client side still explains the popup', async () => {
        const {client} = createClients('Samsung', '192.0.2.10', new CaptureLog());
        // A TV that accepts the socket but never answers the popup.
        const {EventEmitter} = await import('node:events');
        client.createWebSocket = () => Object.assign(new EventEmitter(), {close() {}});
        client.pairTimeout = 20;
        const err = await client.pair().catch((e: unknown) => e);
        assert.match(describeConnectError(err), new RegExp(POPUP_HINT.replace(/[.,]/g, '\\$&')));
    });

    it("explains the CLI's own limit and the client's connect timeout", () => {
        assert.ok(describeConnectError(new TimeoutError('Waiting for "Allow" on the TV', 60000)).endsWith(POPUP_HINT));
        assert.ok(describeConnectError(translate('errors.conn.connection_timedout')).endsWith(POPUP_HINT));
    });

    it('other errors are shown as they are', () => {
        assert.equal(describeConnectError(new Error('connect ECONNREFUSED')), 'connect ECONNREFUSED');
    });
});
