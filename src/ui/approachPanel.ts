import { fmt, fmtTime } from './hud';

export interface ApproachBodyOption {
    id: string;
    name: string;
}

export interface ApproachRowView {
    key: string;
    name: string;
    altitude: number;
    timeUntil: number;
    relativeSpeed: number;
}

export interface ApproachPanelCallbacks {
    onFrameChange(choice: string): void;
    onBodyFilterChange(bodyId: string | null): void;
    onHorizonChange(duration: number | null): void;
    onSelect(key: string): void;
}

const HORIZON_PRESETS: Record<string, number> = {
    '30d': 30 * 86400,
    '90d': 90 * 86400,
    '180d': 180 * 86400,
    '1y': 365 * 86400,
};
const MAX_MANUAL_HORIZON_SECONDS = 100 * 365 * 86400;
const UNIT_SECONDS: Record<string, number> = {
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
    w: 7 * 86400,
    y: 365 * 86400,
};

export type HorizonParse = { ok: true; duration: number | null } | { ok: false };

export function parseHorizonInput(input: string): HorizonParse {
    const compact = input.trim().toLowerCase().replace(/\s+/g, '');
    if (compact === '' || compact === 'auto') return { ok: true, duration: null };
    if (!/^(?:\d+(?:\.\d+)?[smhdwy])+$/.test(compact)) return { ok: false };
    const parts = compact.match(/\d+(?:\.\d+)?[smhdwy]/g) ?? [];
    let total = 0;
    for (const part of parts) {
        const match = /^(\d+(?:\.\d+)?)([smhdwy])$/.exec(part)!;
        total += Number(match[1]) * UNIT_SECONDS[match[2]];
    }
    if (!(total > 0) || total > MAX_MANUAL_HORIZON_SECONDS) return { ok: false };
    return { ok: true, duration: total };
}

export function formatRelativeSpeed(speed: number): string {
    if (!Number.isFinite(speed)) return '∞';
    if (speed >= 1000) return `${(speed / 1000).toFixed(2)} km/s`;
    return `${speed.toFixed(0)} m/s`;
}

export function formatApproachRow(row: ApproachRowView): string {
    const tPlus = fmtTime(Math.max(0, row.timeUntil));
    return `${row.name} · alt ${fmt(row.altitude)} · T+ ${tPlus} · ${formatRelativeSpeed(row.relativeSpeed)}`;
}

export const COARSE_TOP_BAR_CLEARANCE = 58;

// Vertical placement of the approaches card. On coarse pointers the card lives
// below the top touch bar (and below an open maneuver card in portrait), with
// max-height capped to the actual space left above the map help line. Landscape
// places the two cards side by side, so approaches starts at top-bar clearance.
export function approachPanelVerticalLayout(
    anchorBottom: number,
    anchorOpen: boolean,
    coarse: boolean,
    landscape: boolean,
    viewportHeight: number,
    bottomReserve = 48
): { top: number; maxHeight: number | null } {
    if (!coarse) {
        return {
            top: anchorOpen ? Math.round(anchorBottom + 8) : 12,
            maxHeight: null,
        };
    }
    const top =
        !landscape && anchorOpen
            ? Math.max(COARSE_TOP_BAR_CLEARANCE, Math.round(anchorBottom + 6))
            : COARSE_TOP_BAR_CLEARANCE;
    const maxHeight = Math.max(100, Math.round(viewportHeight - top - bottomReserve));
    return { top, maxHeight };
}

// Signature of section/row identity and order only (excludes changing numbers).
// Used so live T+/altitude text edits update buttons in place instead of
// detaching the <button> under a finger between pointerdown and click.
export function approachStructureSignature(
    entries: { kind: string; lines: { key: string }[] }[]
): string {
    return entries.map((e) => `${e.kind}:${e.lines.map((l) => l.key).join(',')}`).join('|');
}

export class ApproachPanel {
    private root: HTMLDivElement;
    private frameSelect: HTMLSelectElement;
    private bodySelect: HTMLSelectElement;
    private horizonSelect: HTMLSelectElement;
    private horizonInput: HTMLInputElement;
    private statusEl: HTMLDivElement;
    private lastAppliedManualText = '';
    private list: HTMLDivElement;
    private optionsSignature = '';
    private structureSignature = '';
    private rowButtons = new Map<string, HTMLButtonElement>();

    constructor(
        container: HTMLElement,
        private anchor: HTMLElement | null,
        private callbacks: ApproachPanelCallbacks
    ) {
        this.root = document.createElement('div');
        this.root.className = 'approach-panel';
        this.root.addEventListener('pointerdown', (e) => e.stopPropagation());

        const title = document.createElement('button');
        title.type = 'button';
        title.className = 'approach-title panel-title-btn';
        title.textContent = 'APPROACHES';
        title.setAttribute('aria-expanded', 'true');
        title.addEventListener('click', () => {
            this.setCollapsed(!this.root.classList.contains('collapsed'));
        });
        this.root.appendChild(title);

        const frameRow = document.createElement('label');
        frameRow.className = 'approach-select-row';
        frameRow.append('Frame');
        this.frameSelect = document.createElement('select');
        this.frameSelect.className = 'approach-select';
        this.frameSelect.setAttribute('aria-label', 'Approach display frame');
        this.frameSelect.addEventListener('change', () => {
            this.callbacks.onFrameChange(this.frameSelect.value);
        });
        frameRow.appendChild(this.frameSelect);
        this.root.appendChild(frameRow);

        const bodyRow = document.createElement('label');
        bodyRow.className = 'approach-select-row';
        bodyRow.append('Body');
        this.bodySelect = document.createElement('select');
        this.bodySelect.className = 'approach-select';
        this.bodySelect.setAttribute('aria-label', 'Approach body filter');
        this.bodySelect.addEventListener('change', () => {
            this.callbacks.onBodyFilterChange(this.bodySelect.value || null);
        });
        bodyRow.appendChild(this.bodySelect);
        this.root.appendChild(bodyRow);

        const horizonRow = document.createElement('label');
        horizonRow.className = 'approach-select-row';
        horizonRow.append('Horizon');
        this.horizonSelect = document.createElement('select');
        this.horizonSelect.className = 'approach-select';
        this.horizonSelect.setAttribute('aria-label', 'Forecast horizon');
        const horizonOptions: [string, string][] = [
            ['auto', 'Auto'],
            ['30d', '30 d'],
            ['90d', '90 d'],
            ['180d', '180 d'],
            ['1y', '1 y'],
            ['manual', 'Manual…'],
        ];
        this.horizonSelect.replaceChildren(
            ...horizonOptions.map(([value, label]) => this.makeOption(value, label))
        );
        this.horizonSelect.addEventListener('change', () => {
            if (this.horizonSelect.value === 'manual') {
                this.horizonInput.style.display = 'block';
                if (!this.horizonInput.value.trim()) this.horizonInput.value = '90d';
                this.applyManualHorizon();
                this.horizonInput.focus();
                this.horizonInput.select();
            } else {
                this.horizonInput.style.display = 'none';
                this.horizonInput.classList.remove('invalid');
                this.lastAppliedManualText = '';
                this.callbacks.onHorizonChange(HORIZON_PRESETS[this.horizonSelect.value] ?? null);
            }
        });
        horizonRow.appendChild(this.horizonSelect);
        this.root.appendChild(horizonRow);

        this.horizonInput = document.createElement('input');
        this.horizonInput.type = 'text';
        this.horizonInput.className = 'approach-input';
        this.horizonInput.placeholder = 'e.g. 45d, 1y2w';
        this.horizonInput.setAttribute('aria-label', 'Manual forecast horizon');
        this.horizonInput.style.display = 'none';
        this.horizonInput.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.code === 'Enter') {
                e.preventDefault();
                this.applyManualHorizon();
                this.horizonInput.blur();
            } else if (e.code === 'Escape') {
                e.preventDefault();
                this.horizonSelect.value = 'auto';
                this.horizonInput.value = '';
                this.horizonInput.style.display = 'none';
                this.horizonInput.classList.remove('invalid');
                this.lastAppliedManualText = '';
                this.callbacks.onHorizonChange(null);
                this.horizonInput.blur();
            }
        });
        this.horizonInput.addEventListener('blur', () => this.applyManualHorizon());
        this.root.appendChild(this.horizonInput);

        this.statusEl = document.createElement('div');
        this.statusEl.className = 'approach-status';
        this.root.appendChild(this.statusEl);

        this.list = document.createElement('div');
        this.list.className = 'approach-list';
        this.root.appendChild(this.list);

        container.appendChild(this.root);
    }

    setVisible(visible: boolean): void {
        this.root.classList.toggle('open', visible);
    }

    setCollapsed(collapsed: boolean): void {
        this.root.classList.toggle('collapsed', collapsed);
        this.root
            .querySelector('.approach-title')
            ?.setAttribute('aria-expanded', String(!collapsed));
    }

    private syncSelectOptions(
        bodies: ApproachBodyOption[],
        targetAvailable: boolean,
        frameChoice: string,
        bodyFilter: string | null
    ): void {
        const signature = JSON.stringify([bodies.map((b) => `${b.id}:${b.name}`), targetAvailable]);
        if (signature !== this.optionsSignature) {
            this.optionsSignature = signature;
            const frameOptions: [string, string][] = [['hud', 'HUD ref']];
            if (targetAvailable) frameOptions.push(['target', 'Target']);
            for (const b of bodies) frameOptions.push([b.id, b.name]);
            this.frameSelect.replaceChildren(
                ...frameOptions.map(([value, label]) => this.makeOption(value, label))
            );

            const bodyOptions: [string, string][] = [['', 'All']];
            for (const b of bodies) bodyOptions.push([b.id, b.name]);
            this.bodySelect.replaceChildren(
                ...bodyOptions.map(([value, label]) => this.makeOption(value, label))
            );
        }

        const validFrame =
            frameChoice === 'hud' ||
            (frameChoice === 'target' && targetAvailable) ||
            bodies.some((b) => b.id === frameChoice);
        if (document.activeElement !== this.frameSelect) {
            this.frameSelect.value = validFrame ? frameChoice : 'hud';
        }
        const validBody = !bodyFilter || bodies.some((b) => b.id === bodyFilter);
        if (document.activeElement !== this.bodySelect) {
            this.bodySelect.value = validBody && bodyFilter ? bodyFilter : '';
        }
    }

    private applyManualHorizon(): void {
        const parsed = parseHorizonInput(this.horizonInput.value);
        this.horizonInput.classList.toggle('invalid', !parsed.ok);
        if (!parsed.ok) return;
        const text = this.horizonInput.value.trim();
        if (parsed.duration !== null && text === this.lastAppliedManualText) return;
        this.lastAppliedManualText = text;
        if (parsed.duration === null) {
            this.horizonSelect.value = 'auto';
            this.horizonInput.style.display = 'none';
        }
        this.callbacks.onHorizonChange(parsed.duration);
    }

    private makeOption(value: string, label: string): HTMLOptionElement {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        return option;
    }

    update(
        bodies: ApproachBodyOption[],
        targetAvailable: boolean,
        frameChoice: string,
        bodyFilter: string | null,
        coast: ApproachRowView[],
        maneuver: ApproachRowView[] | null,
        selectedKey: string | null,
        truncated: boolean
    ): void {
        const status = truncated ? 'horizon cut short' : '';
        if (this.statusEl.textContent !== status) this.statusEl.textContent = status;
        this.statusEl.classList.toggle('warn', truncated);
        const anchorOpen = this.anchor?.classList.contains('open') ?? false;
        const anchorBottom =
            anchorOpen && this.anchor ? this.anchor.getBoundingClientRect().bottom : 12;
        const coarse =
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(pointer: coarse)').matches;
        const landscape = window.innerWidth > window.innerHeight;
        const layout = approachPanelVerticalLayout(
            anchorBottom,
            anchorOpen,
            coarse,
            landscape,
            window.innerHeight
        );
        this.root.classList.toggle('landscape', coarse && landscape);
        this.root.style.top = `${layout.top}px`;
        this.root.style.maxHeight = layout.maxHeight === null ? '' : `${layout.maxHeight}px`;
        this.syncSelectOptions(bodies, targetAvailable, frameChoice, bodyFilter);

        const entries: { title: string; kind: string; rows: ApproachRowView[] }[] = [
            { title: 'COAST', kind: 'coast', rows: coast },
        ];
        if (maneuver) entries.push({ title: 'MANEUVER', kind: 'maneuver', rows: maneuver });

        const rendered = entries.map((section) => ({
            ...section,
            lines: section.rows.map((row) => ({
                key: row.key,
                text: formatApproachRow(row),
                warn: row.altitude < 0,
            })),
        }));
        const structure = approachStructureSignature(rendered);

        const nextButtons = new Map<string, HTMLButtonElement>();
        for (const section of rendered) {
            for (const line of section.lines) {
                let button = this.rowButtons.get(line.key);
                if (!button) {
                    button = document.createElement('button');
                    button.type = 'button';
                    const key = line.key;
                    button.addEventListener('click', () => this.callbacks.onSelect(key));
                }
                if (button.textContent !== line.text) button.textContent = line.text;
                button.className = [
                    'approach-row',
                    section.kind,
                    line.warn ? 'warn' : '',
                    line.key === selectedKey ? 'selected' : '',
                ]
                    .filter(Boolean)
                    .join(' ');
                nextButtons.set(line.key, button);
            }
        }
        this.rowButtons = nextButtons;

        if (structure === this.structureSignature) return;
        this.structureSignature = structure;

        const children: HTMLElement[] = [];
        for (const section of rendered) {
            const heading = document.createElement('div');
            heading.className = `approach-section ${section.kind}`;
            heading.textContent = section.title;
            children.push(heading);
            if (section.lines.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'approach-empty';
                empty.textContent = 'none in horizon';
                children.push(empty);
            }
            for (const line of section.lines) {
                children.push(nextButtons.get(line.key)!);
            }
        }
        this.list.replaceChildren(...children);
    }

    dispose(): void {
        this.root.remove();
    }
}
