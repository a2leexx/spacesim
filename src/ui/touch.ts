import type { Input } from './input';
import type { SasMode } from '../sim/sas';

// Concrete SAS modes offered in the touch menu, with short labels. HOLD is the
// plain on/off toggle (same as the T key); the rest mirror G/H/N/B/R/F/V.
const SAS_MODES: { mode: SasMode; label: string }[] = [
    { mode: 'hold', label: 'HOLD' },
    { mode: 'prograde', label: 'PRO' },
    { mode: 'retrograde', label: 'RETRO' },
    { mode: 'normal', label: 'NRM' },
    { mode: 'antinormal', label: 'ANRM' },
    { mode: 'radial-out', label: 'R+' },
    { mode: 'radial-in', label: 'R−' },
    { mode: 'maneuver', label: 'MNV' },
];

// Touch overlay for coarse-pointer devices. The camera is already pannable via
// OrbitControls' own gestures; this adds what gestures cannot: flight axes
// (a left stick for pitch/yaw), throttle (right buttons + full/cut), roll, and
// top-bar toggles. Debug and ref-reset stay keyboard-only.
// Maximum knob offset (px) that keeps the knob inside the CSS-sized stick ring.
export function maxStickTravel(stickWidth: number, knobWidth: number): number {
    return Math.max(4, stickWidth / 2 - knobWidth / 2);
}

// Clamps knob travel to maxTravel and normalizes yaw/pitch to [-1, 1] from the
// true center offset, so full deflection always yields full axis input.
export function stickOffsetToAxes(
    dx: number,
    dy: number,
    maxTravel: number
): { x: number; y: number; yaw: number; pitch: number } {
    const m = Math.max(1, maxTravel);
    const len = Math.hypot(dx, dy);
    const k = len > m ? m / len : 1;
    const x = dx * k;
    const y = dy * k;
    return { x, y, yaw: x / m, pitch: -y / m };
}

export class TouchControls {
    private el: HTMLDivElement;
    private stick!: HTMLDivElement;
    private knob!: HTMLDivElement;
    private sasButton!: HTMLButtonElement;
    private sasMenu!: HTMLDivElement;
    private sasMenuOpen = false;
    private sasModeButtons = new Map<SasMode, HTMLButtonElement>();
    private throttleUp = false;
    private throttleDown = false;
    private rollLeft = false;
    private rollRight = false;
    private mapOpen = false;
    private resetStickInput: () => void = () => {};

    constructor(
        container: HTMLElement,
        private input: Input,
        private callbacks: { toggleMenu?: () => void } = {}
    ) {
        this.el = document.createElement('div');
        this.el.id = 'touch';
        this.build();
        container.appendChild(this.el);

        const coarse = window.matchMedia('(pointer: coarse)');
        const update = (): void => this.setActive(coarse.matches);
        update();
        coarse.addEventListener?.('change', update);
    }

    setActive(on: boolean): void {
        this.el.classList.toggle('active', on);
        // Keyboard hints are meaningless on touch; hide them there. Move the HUD
        // down so the top button bar does not cover it.
        const help = document.getElementById('help');
        if (help) help.style.display = on ? 'none' : '';
        document.getElementById('hud')?.classList.toggle('touch', on);
        if (!on) {
            this.closeSasMenu();
            this.releaseFlightInputs();
        }
    }

    // Hides bottom flight controls over the map and clears any held flight axes
    // so entering or leaving map view never leaves pitch/roll/throttle stuck.
    setMapOpen(mapOpen: boolean): void {
        if (this.mapOpen === mapOpen) return;
        this.mapOpen = mapOpen;
        this.el.classList.toggle('map-open', mapOpen);
        if (mapOpen) {
            this.releaseFlightInputs();
            this.closeSasMenu();
        }
    }

    releaseFlightInputs(): void {
        this.throttleUp = false;
        this.throttleDown = false;
        this.rollLeft = false;
        this.rollRight = false;
        this.el
            .querySelectorAll('#touch-roll button.on, #touch-right button.on')
            .forEach((b) => b.classList.remove('on'));
        this.updateThrottle();
        this.updateRoll();
        this.resetStickInput();
    }

    private build(): void {
        const top = document.createElement('div');
        top.id = 'touch-top';
        const menuButton = this.button(top, '≡', () => this.callbacks.toggleMenu?.());
        menuButton.setAttribute('aria-label', 'Toggle menu');
        // Tapping SAS opens the mode menu. HOLD is the plain on/off toggle.
        this.sasButton = this.button(top, 'SAS', () => this.toggleSasMenu());
        this.button(top, '≪', () => this.input.press('warp-'));
        this.button(top, '≫', () => this.input.press('warp+'));
        this.button(top, 'MAP', () => this.input.press('map'));
        this.el.appendChild(top);

        this.sasMenu = document.createElement('div');
        this.sasMenu.id = 'touch-sas';
        for (const { mode, label } of SAS_MODES) {
            const b = this.button(this.sasMenu, label, () => this.chooseSas(mode));
            this.sasModeButtons.set(mode, b);
        }
        this.el.appendChild(this.sasMenu);

        // Left stick: pitch (Y) / yaw (X).
        this.stick = document.createElement('div');
        this.stick.id = 'stick';
        this.knob = document.createElement('div');
        this.knob.id = 'stick-knob';
        this.stick.appendChild(this.knob);
        this.bindStick();
        this.el.appendChild(this.stick);

        // Roll buttons beside the stick; roll sticks while a button is held.
        const roll = document.createElement('div');
        roll.id = 'touch-roll';
        this.holdButton(roll, '⟲', (on) => {
            this.rollLeft = on;
            this.updateRoll();
        });
        this.holdButton(roll, '⟳', (on) => {
            this.rollRight = on;
            this.updateRoll();
        });
        this.el.appendChild(roll);

        // Right cluster: throttle up/down (hold), full (Z), cut (X).
        const right = document.createElement('div');
        right.id = 'touch-right';
        this.holdButton(right, '▲', (on) => {
            this.throttleUp = on;
            this.updateThrottle();
        });
        this.button(right, 'Z', () => this.input.press('full'));
        this.holdButton(right, '▼', (on) => {
            this.throttleDown = on;
            this.updateThrottle();
        });
        this.button(right, 'X', () => this.input.press('cut'));
        this.el.appendChild(right);
    }

    private updateThrottle(): void {
        this.input.setTouchThrottle(this.throttleUp, this.throttleDown);
    }

    private toggleSasMenu(): void {
        if (this.sasMenuOpen) this.closeSasMenu();
        else this.openSasMenu();
    }

    private openSasMenu(): void {
        this.sasMenuOpen = true;
        this.sasMenu.classList.add('open');
        this.sasButton.classList.add('on');
        document.getElementById('hud')?.classList.add('sas-open');
    }

    private closeSasMenu(): void {
        this.sasMenuOpen = false;
        this.sasMenu.classList.remove('open');
        this.sasButton.classList.remove('on');
        document.getElementById('hud')?.classList.remove('sas-open');
    }

    private chooseSas(mode: SasMode): void {
        if (mode === 'hold') {
            this.input.press('sas');
        } else {
            this.input.setSasMode(mode);
        }
        // Reflect the choice in the menu, then dismiss it.
        for (const [m, b] of this.sasModeButtons) b.classList.toggle('on', m === mode);
        this.closeSasMenu();
    }

    private updateRoll(): void {
        this.input.setTouchAxis('roll', (this.rollRight ? 1 : 0) - (this.rollLeft ? 1 : 0));
    }

    private button(parent: HTMLElement, label: string, onClick: () => void): HTMLButtonElement {
        const b = document.createElement('button');
        b.textContent = label;
        b.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            onClick();
        });
        parent.appendChild(b);
        return b;
    }

    // Fires onHold(true) while pressed and onHold(false) on release/cancel.
    private holdButton(
        parent: HTMLElement,
        label: string,
        onHold: (down: boolean) => void
    ): HTMLButtonElement {
        const b = document.createElement('button');
        b.textContent = label;
        b.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            b.classList.add('on');
            b.setPointerCapture(e.pointerId);
            onHold(true);
        });
        const release = (): void => {
            b.classList.remove('on');
            onHold(false);
        };
        b.addEventListener('pointerup', release);
        b.addEventListener('pointercancel', release);
        b.addEventListener('lostpointercapture', release);
        parent.appendChild(b);
        return b;
    }

    private bindStick(): void {
        let pointerId: number | null = null;

        const apply = (clientX: number, clientY: number): void => {
            const r = this.stick.getBoundingClientRect();
            const maxTravel = maxStickTravel(r.width, this.knob.offsetWidth);
            const out = stickOffsetToAxes(
                clientX - (r.left + r.width / 2),
                clientY - (r.top + r.height / 2),
                maxTravel
            );
            this.knob.style.transform = `translate(${out.x}px, ${out.y}px)`;
            this.input.setTouchAxis('yaw', out.yaw);
            this.input.setTouchAxis('pitch', out.pitch);
        };

        const reset = (): void => {
            pointerId = null;
            this.knob.style.transform = 'translate(0px, 0px)';
            this.input.setTouchAxis('yaw', 0);
            this.input.setTouchAxis('pitch', 0);
        };

        this.stick.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            pointerId = e.pointerId;
            this.stick.setPointerCapture(e.pointerId);
            apply(e.clientX, e.clientY);
        });
        this.stick.addEventListener('pointermove', (e) => {
            if (e.pointerId !== pointerId) return;
            apply(e.clientX, e.clientY);
        });
        this.resetStickInput = reset;
        const end = (e: PointerEvent): void => {
            if (e.pointerId === pointerId) reset();
        };
        this.stick.addEventListener('pointerup', end);
        this.stick.addEventListener('pointercancel', end);
        this.stick.addEventListener('lostpointercapture', end);
    }
}
