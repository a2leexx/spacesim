export interface GameMenuHandlers {
    onContinue: () => void;
    onNewGame: () => void;
}

// Start/pause menu: "Continue" resumes the current game or loads the save,
// "New game" starts a fresh world. The menu owns no game logic; it only reports
// the player's choice and reflects whether a resume/load is available.
export class GameMenu {
    private root: HTMLDivElement;
    private continueButton: HTMLButtonElement;

    constructor(private handlers: GameMenuHandlers) {
        this.root = document.createElement('div');
        this.root.className = 'game-menu';

        const panel = document.createElement('div');
        panel.className = 'game-menu-panel';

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

        panel.append(title, this.continueButton, newButton);
        this.root.append(panel);
        document.body.append(this.root);
    }

    open(canContinue: boolean): void {
        this.continueButton.disabled = !canContinue;
        this.root.classList.add('open');
    }

    close(): void {
        this.root.classList.remove('open');
    }

    get isOpen(): boolean {
        return this.root.classList.contains('open');
    }
}
