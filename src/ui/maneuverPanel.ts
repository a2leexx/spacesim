import { fmt, fmtTime } from './hud';
import type { ManeuverInfo } from '../game';
import { formatNodeCountdown } from './maneuverTime';

export type ManeuverAxis = 'prograde' | 'normal' | 'radial';

export interface ManeuverPanelCallbacks {
    adjust(axis: ManeuverAxis, delta: number): void;
    shiftTime(orbits: number): void;
    execute(): void;
    cancel(): void;
    remove(): void;
}

const ADJUST_STEP = 10;

export class ManeuverPanel {
    private root: HTMLDivElement;
    private title: HTMLButtonElement;
    private status: HTMLDivElement;
    private values = new Map<ManeuverAxis, HTMLSpanElement>();
    private timeValue!: HTMLSpanElement;
    private adjustButtons: HTMLButtonElement[] = [];
    private dvLine: HTMLDivElement;
    private orbitLine: HTMLDivElement;
    private executeButton: HTMLButtonElement;
    private cancelButton: HTMLButtonElement;
    private deleteButton: HTMLButtonElement;

    constructor(
        container: HTMLElement,
        private callbacks: ManeuverPanelCallbacks
    ) {
        this.root = document.createElement('div');
        this.root.className = 'maneuver-panel';
        this.root.addEventListener('pointerdown', (e) => e.stopPropagation());

        this.title = document.createElement('button');
        this.title.type = 'button';
        this.title.className = 'maneuver-title panel-title-btn';
        this.title.setAttribute('aria-expanded', 'true');
        this.title.addEventListener('click', () => {
            this.setCollapsed(!this.root.classList.contains('collapsed'));
        });
        this.root.appendChild(this.title);

        this.status = document.createElement('div');
        this.status.className = 'maneuver-status';
        this.root.appendChild(this.status);

        const axes: { axis: ManeuverAxis; label: string; color: string }[] = [
            { axis: 'prograde', label: 'PRO', color: '#65e08a' },
            { axis: 'normal', label: 'NRM', color: '#6bb6ff' },
            { axis: 'radial', label: 'RAD', color: '#ffb454' },
        ];
        for (const { axis, label, color } of axes) {
            const row = document.createElement('div');
            row.className = 'maneuver-axis';
            const name = document.createElement('span');
            name.className = 'maneuver-axis-label';
            name.textContent = label;
            name.style.color = color;
            const dec = this.adjustButton('−', () => this.callbacks.adjust(axis, -ADJUST_STEP));
            const value = document.createElement('span');
            value.className = 'maneuver-axis-value';
            const inc = this.adjustButton('+', () => this.callbacks.adjust(axis, ADJUST_STEP));
            this.values.set(axis, value);
            this.adjustButtons.push(dec, inc);
            row.append(name, dec, value, inc);
            this.root.appendChild(row);
        }

        const timeRow = document.createElement('div');
        timeRow.className = 'maneuver-axis';
        const timeName = document.createElement('span');
        timeName.className = 'maneuver-axis-label';
        timeName.style.color = '#ffdd66';
        timeName.textContent = 'TIME';
        const timeDec = this.adjustButton('−', () => this.callbacks.shiftTime(-1));
        this.timeValue = document.createElement('span');
        this.timeValue.className = 'maneuver-axis-value';
        const timeInc = this.adjustButton('+', () => this.callbacks.shiftTime(1));
        this.adjustButtons.push(timeDec, timeInc);
        timeRow.append(timeName, timeDec, this.timeValue, timeInc);
        this.root.appendChild(timeRow);

        this.dvLine = document.createElement('div');
        this.dvLine.className = 'maneuver-summary';
        this.root.appendChild(this.dvLine);

        this.orbitLine = document.createElement('div');
        this.orbitLine.className = 'maneuver-summary';
        this.root.appendChild(this.orbitLine);

        const actions = document.createElement('div');
        actions.className = 'maneuver-actions';
        this.executeButton = this.actionButton('Execute', 'primary', () => {
            this.callbacks.execute();
        });
        this.cancelButton = this.actionButton('Cancel', '', () => {
            this.callbacks.cancel();
        });
        this.deleteButton = this.actionButton('Delete', '', () => {
            this.callbacks.remove();
        });
        actions.append(this.executeButton, this.cancelButton, this.deleteButton);
        this.root.appendChild(actions);

        container.appendChild(this.root);
    }

    private adjustButton(label: string, action: () => void): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'maneuver-axis-button';
        b.textContent = label;
        let holdTimer: number | undefined;
        let repeatTimer: number | undefined;
        const stop = (): void => {
            if (holdTimer !== undefined) window.clearTimeout(holdTimer);
            if (repeatTimer !== undefined) window.clearInterval(repeatTimer);
            holdTimer = undefined;
            repeatTimer = undefined;
        };
        b.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            if (b.disabled) return;
            action();
            stop();
            holdTimer = window.setTimeout(() => {
                repeatTimer = window.setInterval(action, 70);
            }, 300);
        });
        b.addEventListener('pointerup', stop);
        b.addEventListener('pointercancel', stop);
        b.addEventListener('pointerleave', stop);
        b.addEventListener('click', (e) => e.preventDefault());
        return b;
    }

    private actionButton(label: string, kind: string, action: () => void): HTMLButtonElement {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `maneuver-action ${kind}`.trim();
        b.textContent = label;
        b.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            if (b.disabled) return;
            action();
        });
        return b;
    }

    private setText(el: HTMLElement, text: string): void {
        if (el.textContent !== text) el.textContent = text;
    }

    private setDisabled(el: HTMLButtonElement, disabled: boolean): void {
        if (el.disabled !== disabled) el.disabled = disabled;
    }

    update(info: ManeuverInfo | null, refName: string): void {
        if (!info) {
            this.root.classList.remove('open');
            this.adjustButtons.forEach((b) => this.setDisabled(b, true));
            return;
        }
        this.root.classList.add('open');
        this.setText(this.title, `MANEUVER · ${refName}`);
        if (info.phase === 'warping') {
            this.setText(
                this.status,
                `warp · burn in ${fmtTime(Math.max(0, info.timeToBurnStart))}`
            );
        } else if (info.phase === 'aligning') {
            this.setText(this.status, 'aligning…');
        } else if (info.phase === 'burning') {
            this.setText(this.status, `burning · left ${fmt(info.remainingDv)}`);
        } else {
            this.setText(this.status, `T− node ${fmtTime(Math.max(0, info.timeToNode))}`);
        }
        for (const axis of ['prograde', 'normal', 'radial'] as const) {
            const value = info.node[axis];
            const span = this.values.get(axis)!;
            this.setText(span, `${value >= 0 ? '+' : ''}${value.toFixed(0)} m/s`);
        }
        this.setText(this.timeValue, formatNodeCountdown(Math.max(0, info.timeToNode)));
        this.setText(
            this.dvLine,
            `Δv ${fmt(info.forecast.dv)} · burn ${fmtTime(info.forecast.burnDuration)}`
        );
        this.setText(
            this.orbitLine,
            `apo ${fmt(info.predictedApoapsis)} · peri ${fmt(info.predictedPeriapsis)}`
        );

        const locked = info.executing;
        this.adjustButtons.forEach((b) => this.setDisabled(b, locked));
        this.setDisabled(
            this.executeButton,
            locked || !(info.forecast.dv > 1e-6) || !info.forecast.burnDirection
        );
        this.setDisabled(this.cancelButton, !locked);
        this.setDisabled(this.deleteButton, locked);
    }

    setCollapsed(collapsed: boolean): void {
        this.root.classList.toggle('collapsed', collapsed);
        this.title.setAttribute('aria-expanded', String(!collapsed));
    }

    get element(): HTMLElement {
        return this.root;
    }

    dispose(): void {
        this.root.remove();
    }
}
