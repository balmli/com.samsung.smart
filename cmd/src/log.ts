import {inspect} from 'node:util';

import {Logger} from '../../lib/Logger';
import {paint} from './ui';

/**
 * Collects everything the app's protocol code logs, so it can go into the report.
 * Secrets (pairing tokens, encryption keys) are replaced when the log is written out.
 */
export class CaptureLog {
    readonly lines: string[] = [];
    private readonly secrets = new Set<string>();
    private readonly listeners = new Set<(line: string) => void>();
    private readonly started = Date.now();

    constructor(public echo = false) {}

    addSecret(value: unknown) {
        if (typeof value === 'string' && value.length >= 4) {
            this.secrets.add(value);
        } else if (typeof value === 'number') {
            this.addSecret(String(value));
        }
    }

    write(source: string, args: unknown[]) {
        const text = args.map(formatArg).join(' ');
        const seconds = ((Date.now() - this.started) / 1000).toFixed(1).padStart(6);
        const line = `${seconds}s ${source} ${text}`;
        this.lines.push(line);
        for (const listener of this.listeners) {
            listener(line);
        }
        if (this.echo) {
            console.log(paint('gray', this.redact(line)));
        }
    }

    note(text: string) {
        this.write('cli', [text]);
    }

    /** Calls the listener for every new line, until the returned function is called. */
    subscribe(listener: (line: string) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    redact(text: string, patterns = true): string {
        let result = patterns ? redactKnownPatterns(text) : text;
        for (const secret of this.secrets) {
            result = result.split(secret).join('<redacted>');
        }
        return result;
    }

    redactedLines(): string[] {
        return this.lines.map(line => this.redact(line));
    }

    /** A logger with the same interface the app's drivers use. */
    createAppLogger(): any {
        // @ts-ignore Logger is written in loose JavaScript style
        return new Logger({
            logLevel: 'debug',
            logFunc: (...args: unknown[]) => this.write('app', args),
            errorFunc: (...args: unknown[]) => this.write('app', args),
        });
    }
}

export function redactKnownPatterns(text: string): string {
    return text
        .replace(/([?&]token=)[^&\s"']+/gi, '$1<redacted>')
        .replace(
            /("?(?:token|aesKey|identityAesKey|sessionId|identitySessionId|ssid|SSID)"?\s*[:=]\s*"?)[^",}\s]+/g,
            '$1<redacted>',
        );
}

function formatArg(arg: unknown): string {
    if (typeof arg === 'string') {
        return arg;
    }
    if (arg instanceof Error) {
        return arg.message;
    }
    return inspect(arg, {depth: 4, breakLength: Infinity, maxStringLength: 2000, maxArrayLength: 50});
}

/** Error text from the app's code, which rejects with strings, Errors or nothing at all. */
export function errorText(err: unknown): string {
    if (err === undefined || err === null || err === false) {
        return 'no details (the TV closed or refused the request)';
    }
    if (err instanceof Error) {
        return err.message;
    }
    if (typeof err === 'string') {
        return err;
    }
    return inspect(err, {depth: 2, breakLength: Infinity});
}

export class TimeoutError extends Error {
    constructor(what: string, ms: number) {
        super(`${what} did not finish within ${Math.round(ms / 1000)} seconds`);
        this.name = 'TimeoutError';
    }
}

export async function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError(what, ms)), ms);
    });
    try {
        return await Promise.race([promise, timeout]);
    } finally {
        clearTimeout(timer);
    }
}
