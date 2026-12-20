import type { SasMode } from '../sim/sas';

export interface Command {
    pitch: number;
    yaw: number;
    roll: number;
    throttleUp: boolean;
    throttleDown: boolean;
    fullThrottle: boolean; // Z edge
    cut: boolean; // X edge — cut engine (throttle to 0)
    warp: number; // edge: -1 / 0 / +1
    map: boolean; // edge
    debugPhysics: boolean; // edge — toggle Rapier debug rendering
    sasToggle: boolean; // edge — T
    sasMode: SasMode | null; // edge — G/H, N/B, R/F, V
    resetRef: boolean; // edge — Backquote
}

export function defaultCommand(): Command {
    return {
        pitch: 0,
        yaw: 0,
        roll: 0,
        throttleUp: false,
        throttleDown: false,
        fullThrottle: false,
        cut: false,
        warp: 0,
        map: false,
        debugPhysics: false,
        sasToggle: false,
        sasMode: null,
        resetRef: false,
    };
}

export function mapKeys(pressed: Set<string>) {
    return {
        pitch: (pressed.has('KeyW') ? 1 : 0) - (pressed.has('KeyS') ? 1 : 0),
        yaw: (pressed.has('KeyD') ? 1 : 0) - (pressed.has('KeyA') ? 1 : 0),
        roll: (pressed.has('KeyE') ? 1 : 0) - (pressed.has('KeyQ') ? 1 : 0),
        throttleUp: pressed.has('ShiftLeft') || pressed.has('ShiftRight'),
        throttleDown: pressed.has('ControlLeft') || pressed.has('ControlRight'),
    };
}

export class Input {
    command = defaultCommand();
    private pressed = new Set<string>();
    // Touch/virtual sources, merged with the keyboard in consume(). Axes are
    // -1..1; edge flags are set once and cleared by consume() like key edges.
    private touch = { pitch: 0, yaw: 0, roll: 0, throttleUp: false, throttleDown: false };

    setTouchAxis(axis: 'pitch' | 'yaw' | 'roll', value: number): void {
        this.touch[axis] = value;
    }

    setTouchThrottle(up: boolean, down: boolean): void {
        this.touch.throttleUp = up;
        this.touch.throttleDown = down;
    }

    // Fire a command edge from a UI button (same effects as the matching key).
    press(action: 'full' | 'cut' | 'warp+' | 'warp-' | 'map' | 'sas' | 'reset'): void {
        if (action === 'full') this.command.fullThrottle = true;
        else if (action === 'cut') this.command.cut = true;
        else if (action === 'warp+') this.command.warp = 1;
        else if (action === 'warp-') this.command.warp = -1;
        else if (action === 'map') this.command.map = true;
        else if (action === 'sas') this.command.sasToggle = true;
        else if (action === 'reset') this.command.resetRef = true;
    }

    // Select a concrete SAS mode from the touch menu (same effect as G/H/N/B/R/F/V).
    setSasMode(mode: SasMode): void {
        this.command.sasMode = mode;
    }

    attach(target: Window = window): void {
        target.addEventListener('keydown', this.onKeyDown);
        target.addEventListener('keyup', this.onKeyUp);
    }

    detach(target: Window = window): void {
        target.removeEventListener('keydown', this.onKeyDown);
        target.removeEventListener('keyup', this.onKeyUp);
    }

    private onKeyDown = (e: KeyboardEvent): void => {
        if (e.repeat) return;
        this.pressed.add(e.code);
        if (e.code === 'Period') this.command.warp = 1;
        if (e.code === 'Comma') this.command.warp = -1;
        if (e.code === 'KeyZ') this.command.fullThrottle = true;
        if (e.code === 'KeyX') this.command.cut = true;
        if (e.code === 'KeyM') this.command.map = true;
        if (e.code === 'KeyP') this.command.debugPhysics = true;
        if (e.code === 'KeyT') this.command.sasToggle = true;
        if (e.code === 'KeyG') this.command.sasMode = 'prograde';
        if (e.code === 'KeyH') this.command.sasMode = 'retrograde';
        if (e.code === 'KeyN') this.command.sasMode = 'normal';
        if (e.code === 'KeyB') this.command.sasMode = 'antinormal';
        if (e.code === 'KeyR') this.command.sasMode = 'radial-out';
        if (e.code === 'KeyF') this.command.sasMode = 'radial-in';
        if (e.code === 'KeyV') this.command.sasMode = 'maneuver';
        if (e.code === 'Backquote') this.command.resetRef = true;
        if (e.code === 'Space') e.preventDefault();
    };

    private onKeyUp = (e: KeyboardEvent): void => {
        this.pressed.delete(e.code);
    };

    consume(): Command {
        const c = mapKeys(this.pressed);
        // Combine keyboard and touch axes; clamp so opposing inputs don't exceed 1.
        const clamp = (v: number): number => Math.max(-1, Math.min(1, v));
        this.command.pitch = clamp(c.pitch + this.touch.pitch);
        this.command.yaw = clamp(c.yaw + this.touch.yaw);
        this.command.roll = clamp(c.roll + this.touch.roll);
        this.command.throttleUp = c.throttleUp || this.touch.throttleUp;
        this.command.throttleDown = c.throttleDown || this.touch.throttleDown;
        const out = { ...this.command };
        this.command.warp = 0;
        this.command.fullThrottle = false;
        this.command.cut = false;
        this.command.map = false;
        this.command.debugPhysics = false;
        this.command.sasToggle = false;
        this.command.sasMode = null;
        this.command.resetRef = false;
        return out;
    }
}
