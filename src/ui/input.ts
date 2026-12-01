import type { OrbitSasMode } from '../sim/sas';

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
    sasMode: OrbitSasMode | null; // edge — G/H, N/B, R/F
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
        if (e.code === 'Backquote') this.command.resetRef = true;
        if (e.code === 'Space') e.preventDefault();
    };

    private onKeyUp = (e: KeyboardEvent): void => {
        this.pressed.delete(e.code);
    };

    consume(): Command {
        const c = mapKeys(this.pressed);
        this.command.pitch = c.pitch;
        this.command.yaw = c.yaw;
        this.command.roll = c.roll;
        this.command.throttleUp = c.throttleUp;
        this.command.throttleDown = c.throttleDown;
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
