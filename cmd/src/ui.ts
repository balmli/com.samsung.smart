import readline from 'node:readline/promises';
import {styleText} from 'node:util';

// Plain ASCII markers so the output looks the same in Windows PowerShell, cmd.exe and macOS Terminal.
const MARK = {
    pass: '[ OK ]',
    fail: '[FAIL]',
    warn: '[WARN]',
    skip: '[SKIP]',
    info: '[INFO]',
};

type Style = Parameters<typeof styleText>[0];

export function paint(style: Style, text: string): string {
    try {
        // styleText leaves the text alone when colors are not supported or NO_COLOR is set.
        return styleText(style, text, {stream: process.stdout});
    } catch {
        return text;
    }
}

let rl: readline.Interface | undefined;
let onInterrupt: (() => void) | undefined;

function getReadline(): readline.Interface {
    if (!rl) {
        rl = readline.createInterface({input: process.stdin, output: process.stdout});
        rl.on('SIGINT', () => {
            if (onInterrupt) {
                onInterrupt();
            } else {
                process.exit(130);
            }
        });
    }
    return rl;
}

export function setInterruptHandler(handler: () => void) {
    onInterrupt = handler;
    process.on('SIGINT', handler);
}

export function closeUi() {
    rl?.close();
    rl = undefined;
}

export const out = {
    banner(title: string, lines: string[]) {
        const width = Math.max(title.length, ...lines.map(l => l.length)) + 4;
        const rule = '='.repeat(width);
        console.log();
        console.log(paint('cyan', rule));
        console.log(paint(['bold', 'cyan'], `  ${title}`));
        console.log(paint('cyan', rule));
        for (const line of lines) {
            console.log(`  ${line}`);
        }
        console.log();
    },
    step(n: number, total: number, title: string) {
        console.log();
        console.log(paint(['bold', 'blue'], `--- Step ${n} of ${total}: ${title} ---`));
    },
    text(text = '') {
        console.log(text);
    },
    instruction(text: string) {
        console.log(paint(['bold', 'yellow'], `>> ${text}`));
    },
    pass(text: string) {
        console.log(`${paint('green', MARK.pass)} ${text}`);
    },
    fail(text: string) {
        console.log(`${paint('red', MARK.fail)} ${text}`);
    },
    warn(text: string) {
        console.log(`${paint('yellow', MARK.warn)} ${text}`);
    },
    skip(text: string) {
        console.log(`${paint('gray', MARK.skip)} ${text}`);
    },
    info(text: string) {
        console.log(`${paint('cyan', MARK.info)} ${text}`);
    },
    detail(label: string, value: unknown) {
        if (value === undefined || value === null || value === '') {
            return;
        }
        console.log(`       ${paint('gray', `${label}:`)} ${value}`);
    },
    progress(text: string) {
        console.log(paint('gray', `       ${text}`));
    },
};

export async function ask(question: string, defaultValue = ''): Promise<string> {
    try {
        const answer = await getReadline().question(`${paint('bold', '?')} ${question} `);
        return answer.trim() || defaultValue;
    } catch {
        // Input closed (for example when stdin is not a terminal): use the default.
        return defaultValue;
    }
}

export async function confirm(question: string, defaultYes = true): Promise<boolean> {
    const hint = defaultYes ? '[Y/n]' : '[y/N]';
    for (;;) {
        const answer = (await ask(`${question} ${hint}`, defaultYes ? 'y' : 'n')).toLowerCase();
        if (['y', 'yes', 'j', 'ja'].includes(answer)) {
            return true;
        }
        if (['n', 'no', 'nei'].includes(answer)) {
            return false;
        }
        out.text('  Please answer y (yes) or n (no).');
    }
}

export type Observation = 'yes' | 'no' | 'unsure';

/** Ask the user what they saw on the TV. */
export async function observe(question: string): Promise<Observation> {
    for (;;) {
        const answer = (await ask(`${question} [y = yes, n = no, ? = not sure]`, '?')).toLowerCase();
        if (['y', 'yes', 'j', 'ja'].includes(answer)) {
            return 'yes';
        }
        if (['n', 'no', 'nei'].includes(answer)) {
            return 'no';
        }
        if (['?', 'not sure', 'unsure', 'u'].includes(answer)) {
            return 'unsure';
        }
        out.text('  Please answer y, n or ?.');
    }
}

export async function waitForEnter(text = 'Press Enter to continue...') {
    await ask(text);
}

export async function choose<T>(question: string, options: {label: string; value: T}[]): Promise<T> {
    options.forEach((option, index) => out.text(`  ${index + 1}) ${option.label}`));
    for (;;) {
        const answer = await ask(`${question} [1-${options.length}]`, '1');
        const index = Number(answer) - 1;
        if (Number.isInteger(index) && index >= 0 && index < options.length) {
            return options[index].value;
        }
        out.text(`  Please type a number between 1 and ${options.length}.`);
    }
}

export async function countdown(seconds: number, text: string) {
    for (let s = seconds; s > 0; s -= 5) {
        out.progress(`${text} (${s} s left)`);
        await sleep(Math.min(5, s) * 1000);
    }
}

export function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}
