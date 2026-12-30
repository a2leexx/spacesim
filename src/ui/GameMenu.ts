import { MSAA_OPTIONS, RENDER_SCALES, type RenderSettings } from '../render/renderSettings';

export interface GameMenuHandlers {
    onContinue: () => void;
    onNewGame: () => void;
    onRenderSettingsChange: (settings: RenderSettings) => void;
    getRenderInfo: () => string;
}

// Start/pause menu: "Continue" resumes the current game or loads the save,
// "New game" starts a fresh world, "Settings" edits render scale and MSAA on the
// same paused screen. The menu owns no rendering logic; it reports choices.
export class GameMenu {
    private root: HTMLDivElement;
    private continueButton: HTMLButtonElement;
    private mainView: HTMLDivElement;
    private settingsView: HTMLDivElement;
    private infoEl: HTMLDivElement;
    private scaleButtons: Array<{ value: number; btn: HTMLButtonElement }> = [];
    private msaaButtons: Array<{ value: number; btn: HTMLButtonElement }> = [];
    private settings: RenderSettings = { renderScale: 1, msaa: 4 };

    constructor(private handlers: GameMenuHandlers) {
        this.root = document.createElement('div');
        this.root.className = 'game-menu';

        const panel = document.createElement('div');
        panel.className = 'game-menu-panel';

        this.mainView = document.createElement('div');
        this.mainView.className = 'game-menu-stack';

        const title = document.createElement('h1');
        title.className = 'game-menu-title';
        title.textContent = 'spacesim';

        this.continueButton = document.createElement('button');
        this.continueButton.className = 'game-menu-button primary';
        this.continueButton.textContent = 'Continue';
        this.continueButton.addEventListener('click', () => this.handlers.onContinue());

        const newButton = document.createElement('button');
        newButton.className = 'game-menu-button';
        newButton.textContent = 'New game';
        newButton.addEventListener('click', () => this.handlers.onNewGame());

        const settingsButton = document.createElement('button');
        settingsButton.className = 'game-menu-button';
        settingsButton.textContent = 'Settings';
        settingsButton.addEventListener('click', () => this.showSettings());

        this.mainView.append(title, this.continueButton, newButton, settingsButton);

        this.settingsView = document.createElement('div');
        this.settingsView.className = 'game-menu-stack game-menu-hidden';

        const settingsTitle = document.createElement('h1');
        settingsTitle.className = 'game-menu-title';
        settingsTitle.textContent = 'Settings';

        this.settingsView.append(settingsTitle);
        this.settingsView.append(this.buildScaleRow(), this.buildMsaaRow());

        this.infoEl = document.createElement('div');
        this.infoEl.className = 'game-menu-info';

        const backButton = document.createElement('button');
        backButton.className = 'game-menu-button';
        backButton.textContent = 'Back';
        backButton.addEventListener('click', () => this.showMain());

        this.settingsView.append(this.infoEl, backButton);
        panel.append(this.mainView, this.settingsView);
        this.root.append(panel);
        document.body.append(this.root);
        window.addEventListener('resize', () => {
            if (this.isSettingsOpen) this.refreshInfo();
        });
    }

    open(canContinue: boolean): void {
        this.continueButton.disabled = !canContinue;
        this.refreshInfo();
        this.showMain();
        this.root.classList.add('open');
    }

    close(): void {
        this.root.classList.remove('open');
    }

    get isOpen(): boolean {
        return this.root.classList.contains('open');
    }

    get isSettingsOpen(): boolean {
        return !this.settingsView.classList.contains('game-menu-hidden');
    }

    showMain(): void {
        this.mainView.classList.remove('game-menu-hidden');
        this.settingsView.classList.add('game-menu-hidden');
    }

    showSettings(): void {
        this.refreshInfo();
        this.mainView.classList.add('game-menu-hidden');
        this.settingsView.classList.remove('game-menu-hidden');
    }

    setRenderSettings(settings: RenderSettings): void {
        this.settings = settings;
        for (const { value, btn } of this.scaleButtons) {
            btn.classList.toggle('primary', value === settings.renderScale);
        }
        for (const { value, btn } of this.msaaButtons) {
            btn.classList.toggle('primary', value === settings.msaa);
        }
        this.refreshInfo();
    }

    private refreshInfo(): void {
        const text = this.handlers.getRenderInfo();
        if (this.infoEl.textContent !== text) this.infoEl.textContent = text;
    }

    private buildScaleRow(): HTMLDivElement {
        const box = document.createElement('div');
        const label = document.createElement('div');
        label.className = 'game-menu-label';
        label.textContent = 'Render scale';
        const row = document.createElement('div');
        row.className = 'game-menu-row';
        for (const value of RENDER_SCALES) {
            const btn = document.createElement('button');
            btn.className = 'game-menu-button game-menu-choice';
            btn.textContent = `${Math.round(value * 100)}%`;
            btn.addEventListener('click', () =>
                this.handlers.onRenderSettingsChange({ ...this.settings, renderScale: value })
            );
            this.scaleButtons.push({ value, btn });
            row.append(btn);
        }
        box.append(label, row);
        return box;
    }

    private buildMsaaRow(): HTMLDivElement {
        const box = document.createElement('div');
        const label = document.createElement('div');
        label.className = 'game-menu-label';
        label.textContent = 'MSAA';
        const row = document.createElement('div');
        row.className = 'game-menu-row';
        const labels: Record<number, string> = { 0: 'Выкл', 2: '2×', 4: '4×' };
        for (const value of MSAA_OPTIONS) {
            const btn = document.createElement('button');
            btn.className = 'game-menu-button game-menu-choice';
            btn.textContent = labels[value];
            btn.addEventListener('click', () =>
                this.handlers.onRenderSettingsChange({ ...this.settings, msaa: value })
            );
            this.msaaButtons.push({ value, btn });
            row.append(btn);
        }
        box.append(label, row);
        return box;
    }
}
