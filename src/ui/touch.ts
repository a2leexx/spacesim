import type { Input } from './input';

// Touch overlay for coarse-pointer devices. The camera is already pannable via
// OrbitControls' own gestures; this adds what gestures cannot: flight axes
// (a left stick for pitch/yaw), throttle (right buttons + full/cut), roll, and
// top-bar toggles. Debug and ref-reset stay keyboard-only.
export class TouchControls {
    private el: HTMLDivElement;
    private stick!: HTMLDivElement;
    private knob!: HTMLDivElement;
    private sasButton!: HTMLButtonElement;
    private throttleUp = false;
    private throttleDown = false;
    private rollLeft = false;
    private rollRight = false;

    constructor(
        container: HTMLElement,
        private input: Input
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
    }

    private build(): void {
        const top = document.createElement('div');
        top.id = 'touch-top';
        this.sasButton = this.button(top, 'SAS', () => {
            this.input.press('sas');
            this.sasButton.classList.toggle('on');
        });
        this.button(top, '≪', () => this.input.press('warp-'));
        this.button(top, '≫', () => this.input.press('warp+'));
        this.button(top, 'MAP', () => this.input.press('map'));
        this.el.appendChild(top);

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
        const radius = 66; // half the 132px stick
        const max = 46; // knob travel in px
        let pointerId: number | null = null;

        const apply = (dx: number, dy: number): void => {
            const len = Math.hypot(dx, dy);
            const k = len > max ? max / len : 1;
            const x = dx * k;
            const y = dy * k;
            this.knob.style.transform = `translate(${x}px, ${y}px)`;
            this.input.setTouchAxis('yaw', x / max);
            this.input.setTouchAxis('pitch', -y / max);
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
            const r = this.stick.getBoundingClientRect();
            apply(e.clientX - r.left - radius, e.clientY - r.top - radius);
        });
        this.stick.addEventListener('pointermove', (e) => {
            if (e.pointerId !== pointerId) return;
            const r = this.stick.getBoundingClientRect();
            apply(e.clientX - r.left - radius, e.clientY - r.top - radius);
        });
        const end = (e: PointerEvent): void => {
            if (e.pointerId === pointerId) reset();
        };
        this.stick.addEventListener('pointerup', end);
        this.stick.addEventListener('pointercancel', end);
        this.stick.addEventListener('lostpointercapture', end);
    }
}
