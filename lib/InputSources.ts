/**
 * Input sources that the "Set input source" Flow card offers without SmartThings.
 * Each one is sent to the TV as a remote control key.
 */
export const KEY_INPUT_SOURCES: {id: string; name: string}[] = [
    {id: 'KEY_HDMI1', name: 'HDMI 1'},
    {id: 'KEY_HDMI2', name: 'HDMI 2'},
    {id: 'KEY_HDMI3', name: 'HDMI 3'},
    {id: 'KEY_HDMI4', name: 'HDMI 4'},
    {id: 'KEY_TV', name: 'TV'},
];

/**
 * SmartThings input source ids that existing Flows may hold, and the key that selects the same input.
 */
const SMARTTHINGS_TO_KEY: {[id: string]: string} = {
    hdmi1: 'KEY_HDMI1',
    hdmi2: 'KEY_HDMI2',
    hdmi3: 'KEY_HDMI3',
    hdmi4: 'KEY_HDMI4',
    tv: 'KEY_TV',
    dtv: 'KEY_TV',
    digitaltv: 'KEY_TV',
};

export const isKeyInputSource = (id: string): boolean => KEY_INPUT_SOURCES.some(source => source.id === id);

/**
 * The key for an input source id from a Flow: a key id from the fixed list, or a SmartThings id
 * such as "HDMI1" or "digitalTv". Returns undefined when there is no matching key.
 */
export const keyForInputSource = (id: string): string | undefined => {
    if (isKeyInputSource(id)) {
        return id;
    }
    return typeof id === 'string' ? SMARTTHINGS_TO_KEY[id.replace(/[\s_-]/g, '').toLowerCase()] : undefined;
};
