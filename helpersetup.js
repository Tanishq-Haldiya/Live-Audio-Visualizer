// The "Get the Windows helper" dialog: download, steps, and a live check that the page can reach it.
// Opened from the welcome screen, the now-playing card and Settings → Lyrics.
class HelperSetup {
    // helper: NowPlayingHelper. isLive(): PC audio is being captured. onConnected(): the helper answered.
    // onUseAcrcloud(): the user prefers online recognition.
    constructor({ helper, isLive, onConnected, onUseAcrcloud }) {
        this.helper = helper;
        this.isLive = isLive;
        this.onConnected = onConnected;
        this.CHECK_MS = 2000;
        this.run = 0;

        this.dialog = document.getElementById('helperDialog');
        this.status = document.getElementById('helperStatus');
        this.statusText = document.getElementById('helperStatusText');
        this.checkButton = document.getElementById('helperCheck');

        // The helper only runs on Windows, so don't advertise it elsewhere
        const isWindows = /Windows/.test(navigator.userAgent);
        document.getElementById('welcomeHelper').classList.toggle('hidden', !isWindows);

        document.querySelectorAll('[data-open-helper]').forEach((b) => b.addEventListener('click', () => this.open()));
        document.getElementById('helperClose').addEventListener('click', () => this.dialog.close());
        document.getElementById('helperUseAcrcloud').addEventListener('click', () => {
            this.dialog.close();
            onUseAcrcloud();
        });
        this.checkButton.addEventListener('click', () => this.watch());
        this.dialog.addEventListener('click', (e) => {
            if (e.target === this.dialog) this.dialog.close(); // the backdrop
        });
        this.dialog.addEventListener('close', () => { this.run++; });
        // Keep the player's shortcuts (F, S, 1-5...) from firing behind the dialog
        this.dialog.addEventListener('keydown', (e) => e.stopPropagation());
    }

    open() {
        if (this.dialog.open) return;
        this.dialog.showModal();
        // The first check can trigger the browser's permission prompt: before PC audio is running,
        // wait until the user asks for it
        if (this.isLive()) this.watch();
        else this.show('unknown', 'Not checked yet');
    }

    show(state, text) {
        this.status.dataset.state = state;
        this.statusText.textContent = text;
    }

    // Checks until the dialog closes or a song arrives
    async watch() {
        const run = ++this.run;
        this.show('checking', 'Checking… If your browser asks for access, allow it.');
        while (true) {
            const data = await this.helper.check();
            if (run !== this.run) return;
            if (data) this.onConnected();
            const song = data && data.active && data.title;
            if (song) {
                this.show('ok', `Connected: ${data.title}${data.artist ? ` by ${data.artist}` : ''}`);
                return;
            }
            if (data) {
                this.show('waiting', 'Helper connected. Now play a song.');
            } else if (await HelperSetup.isBlocked()) {
                if (run !== this.run) return;
                this.show('missing', 'Helper not found yet. If its window is open, your browser may be blocking this site: allow local network access in the site settings, then reload.');
            } else {
                if (run !== this.run) return;
                this.show('missing', 'Helper not found on this PC yet. Is its window open?');
            }
            await new Promise((resolve) => setTimeout(resolve, this.CHECK_MS));
            if (run !== this.run) return;
        }
    }

    // Whether the user or browser denied local access. Browsers use different names or none at all.
    // Only a hint: some report "denied" where access works, and pages on this PC need no permission.
    static async isBlocked() {
        if (['localhost', '127.0.0.1'].includes(location.hostname)) return false;
        for (const name of ['loopback-network', 'local-network-access']) {
            try {
                const permission = await navigator.permissions.query({ name });
                if (permission.state === 'denied') return true;
            } catch (e) { /* unknown to this browser */ }
        }
        return false;
    }
}
