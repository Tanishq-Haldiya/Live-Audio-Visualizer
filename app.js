// Audio Visualizer Application
class AudioVisualizer {
    constructor() {
        // Audio properties
        this.audioContext = null;
        this.analyser = null;
        this.dataArray = null;
        this.bufferLength = null;
        this.source = null;
        this.gainNode = null;
        this.mediaStream = null;
        this.timeDataArray = null;
        this.isPlaying = false;
        this.audioSourceType = 'none'; // 'mic', 'system', 'file', or 'none'
        
        // Canvas properties
        this.canvas = null;
        this.ctx = null;
        this.animationId = null;
        
        // Settings
        this.settings = {
            fftSize: 2048,
            smoothingTimeConstant: 0.8,
            gain: 1.0,
            visualizationType: 'bars',
            colorScheme: 'gradient'
        };
        
        // Color schemes
        this.colorSchemes = {
            rainbow: ['#ff0000', '#ff8000', '#ffff00', '#80ff00', '#00ff00', '#00ff80', '#00ffff', '#0080ff', '#0000ff', '#8000ff', '#ff00ff', '#ff0080'],
            gradient: ['#ff0044', '#ff5500', '#ffaa00', '#ffee00', '#44ff00', '#00ffaa', '#00d4ff', '#0055ff', '#8800ff', '#ff00cc'],
            sunset: ['#ff3366', '#ff6633', '#ff9933', '#ffcc00', '#cc3399', '#660099'],
            neon: ['#00ffff', '#00aaff', '#7f00ff', '#ff00ff', '#ff007f'],
            ocean: ['#003366', '#0066cc', '#0099ff', '#33ccff', '#66ffff'],
            fire: ['#660000', '#cc0000', '#ff3300', '#ff6600', '#ffcc00', '#ffff00'],
            purple: ['#330066', '#6600cc', '#9933ff', '#cc66ff', '#ff99ff']
        };
        
        // Spectrogram data for waterfall effect
        this.spectrogramData = [];
        
        // Particle system
        this.particles = [];
        
        // FPS tracking
        this.fps = 0;
        this.lastTime = 0;
        this.frameCount = 0;
        
        // File playback position tracking (for synced lyrics)
        this.fileStartTime = null;
        this.fileDuration = null;
        
        this.initializeElements();
        this.setupEventListeners();
        this.setupInactivityFade();
        this.setupLyrics();
    }
    
    setupLyrics() {
        this.lyrics = new LyricsController();
        this.lyrics.setPalette(this.colorSchemes[this.settings.colorScheme]);
        this.recognizer = new SongRecognizer({
            onStatus: (text, state) => this.lyrics.setWaiting(text, state),
            onPause: (paused) => this.lyrics.setPaused(paused),
            onMatch: (track) => {
                if (!track) {
                    this.lyrics.clear();
                    this.lyrics.setWaiting('Listening…', 'listening');
                    return;
                }
                this.lyrics.setClock(() => this.recognizer.getPosition());
                this.lyrics.setTrack(track);
            }
        });
        // Clicking a line seeks a file; for live audio it tells the app where the song is now
        this.lyrics.onSeek = (seconds) => {
            if (this.audioSourceType === 'file') this.seekFile(seconds);
            else if (this.helper.active) this.helper.setPosition(seconds);
            else this.recognizer.setPosition(seconds);
        };
        // Song info from Windows (exact and free); recognition takes over when there is none
        this.helper = new NowPlayingHelper({
            isAudible: () => !!this.dataArray && this.dataArray.some((v) => v > 0),
            onPause: (paused) => this.lyrics.setPaused(paused),
            onTrack: (track) => {
                this.recognizer.detach();
                this.lyrics.setPaused(false);
                this.lyrics.setClock(() => this.helper.getPosition());
                this.lyrics.setTrack(track);
            },
            onUnavailable: () => this.attachRecognizer(),
            onReachable: (reachable) => {
                this.lyrics.setHelperMissing(!reachable);
                if (!this.helper.active && !this.lyrics.autoIdentify) this.showSongSourceHint();
            }
        });
        this.helperSetup = new HelperSetup({
            helper: this.helper,
            isLive: () => this.audioSourceType === 'system',
            onConnected: () => {
                this.lyrics.setUseHelper(true); // setting it up means wanting to use it
                if (!this.helper.active) this.helper.refresh();
            },
            onUseAcrcloud: () => this.lyrics.setAutoIdentify(true)
        });
        this.lyrics.onUseHelperChange = () => {
            if (this.audioSourceType === 'system') this.startRecognition();
        };
        // Re-identify always goes back to the detected position, undoing a clicked line
        this.lyrics.onIdentifyRequest = () => {
            this.lyrics.resumeFollow();
            if (this.helper.active) {
                this.helper.resync();
                return;
            }
            this.helper.refresh(); // it may have been started since the last look
            if (!this.lyrics.autoIdentify) {
                this.showSongSourceHint();
                return;
            }
            this.recognizer.identifyNow();
        };
        this.lyrics.onAutoIdentifyChange = () => {
            if (this.audioSourceType !== 'mic' && this.audioSourceType !== 'system') return;
            if (this.helper.active) return; // no audio is being sent; applies if recognition takes over
            this.recognizer.detach();
            this.attachRecognizer(); // only shows a hint when it's turned off
        };
    }
    
    startRecognition() {
        this.recognizer.detach();
        this.helper.stop();
        // The helper knows what this PC plays, so it can't help with the microphone
        if (this.audioSourceType === 'system' && this.lyrics.useHelper) {
            this.lyrics.clear();
            this.helper.start(); // calls attachRecognizer() if it has nothing
        } else {
            this.attachRecognizer();
        }
    }

    // Nothing can name the song right now: say what would, on the card only
    showSongSourceHint() {
        const helper = this.audioSourceType === 'system' && this.lyrics.useHelper;
        this.lyrics.setStatus(helper
            ? (this.helper.reachable
                ? 'Helper connected. Play a song to see its lyrics'
                : 'To show lyrics, run the free Windows helper on this PC')
            : 'Turn on ACRCloud in Settings → Lyrics to recognize songs', 'idle');
    }

    attachRecognizer() {
        this.lyrics.clear();
        if (!this.source) return;
        if (!this.lyrics.autoIdentify) {
            this.showSongSourceHint();
            return;
        }
        this.lyrics.setWaiting('Listening…');
        this.recognizer.attach(this.audioContext, this.source);
    }
    
    getFilePosition() {
        if (this.fileStartTime === null || !this.fileDuration || !this.audioContext) return null;
        const latency = (this.audioContext.outputLatency || 0) + (this.audioContext.baseLatency || 0);
        const t = this.audioContext.currentTime - this.fileStartTime - latency;
        return ((t % this.fileDuration) + this.fileDuration) % this.fileDuration;
    }
    
    initializeElements() {
        // Get DOM elements
        this.canvas = document.getElementById('visualizerCanvas');
        this.ctx = this.canvas.getContext('2d');
        
        // Set canvas size
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());
    }
    
    resizeCanvas() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }
    
    setupEventListeners() {
        // Welcome screen
        document.getElementById('startButton').addEventListener('click', () => {
            this.showVisualizer('mic');
        });
        
        const startSystemBtn = document.getElementById('startSystemButton');
        if (startSystemBtn) {
            startSystemBtn.addEventListener('click', () => {
                this.showVisualizer('system');
            });
        }
        
        // Audio controls
        document.getElementById('startMic').addEventListener('click', () => {
            if (this.audioSourceType !== 'mic') this.startMicrophone();
        });

        document.getElementById('startSystemAudio').addEventListener('click', () => {
            if (this.audioSourceType !== 'system') this.startSystemAudio();
        });

        document.getElementById('openFile').addEventListener('click', () => {
            document.getElementById('audioFile').click();
        });
        
        document.getElementById('stopAudio').addEventListener('click', () => {
            this.stopAudio();
        });
        
        document.getElementById('audioFile').addEventListener('change', (e) => {
            this.handleFileUpload(e.target.files[0]);
        });
        
        // Settings controls
        document.querySelectorAll('#modeGroup [data-mode]').forEach((btn) => {
            btn.addEventListener('click', () => this.setVisualization(btn.dataset.mode));
        });
        
        document.getElementById('gainSlider').addEventListener('input', (e) => {
            this.settings.gain = parseFloat(e.target.value);
            document.getElementById('gainValue').textContent = parseFloat(e.target.value).toFixed(1);
            if (this.gainNode) {
                this.gainNode.gain.value = this.settings.gain;
            }
        });
        
        document.getElementById('fftSize').addEventListener('change', (e) => {
            this.settings.fftSize = parseInt(e.target.value);
            if (this.analyser) {
                this.analyser.fftSize = this.settings.fftSize;
                this.bufferLength = this.analyser.frequencyBinCount;
                this.dataArray = new Uint8Array(this.bufferLength);
            }
        });
        
        document.getElementById('smoothing').addEventListener('input', (e) => {
            this.settings.smoothingTimeConstant = parseFloat(e.target.value);
            document.getElementById('smoothingValue').textContent = e.target.value;
            if (this.analyser) {
                this.analyser.smoothingTimeConstant = this.settings.smoothingTimeConstant;
            }
        });
        
        document.getElementById('colorScheme').addEventListener('change', (e) => {
            this.settings.colorScheme = e.target.value;
            if (this.lyrics) this.lyrics.setPalette(this.colorSchemes[e.target.value]);
        });

        document.getElementById('showFps').addEventListener('change', (e) => {
            document.getElementById('fpsCounter').classList.toggle('hidden', !e.target.checked);
        });

        // Settings drawer
        document.getElementById('toggleSettings').addEventListener('click', () => this.toggleSettings());
        document.getElementById('closeSettings').addEventListener('click', () => this.toggleSettings(false));
        this.setupSettingsTabs();

        // Keyboard shortcuts (lyrics keys live in LyricsController)
        window.addEventListener('keydown', (e) => {
            const tag = (e.target && e.target.tagName) || '';
            if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
            if (document.getElementById('visualizerContainer').classList.contains('hidden')) return;
            const modes = ['bars', 'circular', 'waveform', 'spectrogram', 'particles'];
            if (e.key >= '1' && e.key <= '5') {
                this.setVisualization(modes[parseInt(e.key, 10) - 1]);
            } else if (e.key === 'f' || e.key === 'F') {
                this.toggleFullscreen();
            } else if (e.key === 's' || e.key === 'S') {
                this.toggleSettings();
            } else if (e.key === 'Escape') {
                this.toggleSettings(false);
            }
        });
        
        document.getElementById('fullscreen').addEventListener('click', () => {
            this.toggleFullscreen();
        });
        
        document.getElementById('dismissError').addEventListener('click', () => {
            document.getElementById('errorDisplay').classList.add('hidden');
        });
    }
    
    setupInactivityFade() {
        const container = document.getElementById('visualizerContainer');
        const drawer = document.getElementById('settingsDrawer');
        const errorDisplay = document.getElementById('errorDisplay');
        const interactive = ['dock', 'settingsDrawer', 'nowPlaying'].map((id) => document.getElementById(id)).filter(Boolean);
        let idleTimeout = null;
        let isHoveringControls = false;

        if (!container) return;

        interactive.forEach((el) => {
            el.addEventListener('mouseenter', () => {
                isHoveringControls = true;
                wakeUp();
            });
            el.addEventListener('mouseleave', () => {
                isHoveringControls = false;
                scheduleIdle();
            });
        });
        
        const scheduleIdle = () => {
            if (idleTimeout) {
                clearTimeout(idleTimeout);
            }
            if (this.isPlaying && !isHoveringControls) {
                idleTimeout = setTimeout(() => {
                    const hasError = errorDisplay && !errorDisplay.classList.contains('hidden');
                    const drawerOpen = drawer && drawer.classList.contains('open');
                    const active = document.activeElement;
                    const hasFocusedInput = active && interactive.some((el) => el.contains(active)) &&
                        ['INPUT', 'SELECT'].includes(active.tagName);
                    if (!isHoveringControls && !hasError && !hasFocusedInput && !drawerOpen && this.isPlaying) {
                        container.classList.add('ui-idle');
                    }
                }, 2500);
            }
        };
        
        const wakeUp = () => {
            container.classList.remove('ui-idle');
            scheduleIdle();
        };
        
        window.addEventListener('mousemove', wakeUp);
        window.addEventListener('mousedown', wakeUp);
        window.addEventListener('keydown', wakeUp);
        window.addEventListener('touchstart', wakeUp);
        
        this.resetUiIdle = wakeUp;
    }
    
    updateAudioButtons(activeSource) {
        const micBtn = document.getElementById('startMic');
        const sysBtn = document.getElementById('startSystemAudio');
        const stopBtn = document.getElementById('stopAudio');
        
        const fileBtn = document.getElementById('openFile');
        [[micBtn, 'mic'], [sysBtn, 'system'], [fileBtn, 'file']].forEach(([btn, type]) => {
            if (!btn) return;
            btn.classList.toggle('is-active', activeSource === type);
            btn.setAttribute('aria-pressed', String(activeSource === type));
        });
        if (stopBtn) stopBtn.disabled = (activeSource === 'none');
    }
    
    showVisualizer(sourceType = 'mic') {
        document.getElementById('welcomeScreen').classList.add('hidden');
        document.getElementById('visualizerContainer').classList.remove('hidden');
        this.startAnimation();
        if (sourceType === 'system') {
            this.startSystemAudio();
        } else {
            this.startMicrophone();
        }
    }
    
    async startMicrophone() {
        if (this.isPlaying) {
            this.stopAudio();
        }
        
        try {
            if (!this.audioContext) {
                this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            }
            
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }
            
            let stream;
            try {
                // Request studio-quality raw audio bypassing telephony voice filters (noise cancellation/echo suppression)
                stream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: false,
                        noiseSuppression: false,
                        autoGainControl: false
                    }
                });
            } catch (err) {
                // Fallback to basic audio constraint if strict constraints fail
                stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            }
            this.mediaStream = stream;
            this.audioSourceType = 'mic';
            
            this.setupAudioProcessing(stream);
            this.updateStatus('Recording (Microphone)', 'success');
            this.updateAudioButtons('mic');
            this.lyrics.setSource('mic');
            this.startRecognition();
            if (this.resetUiIdle) {
                this.resetUiIdle();
            }
            
        } catch (error) {
            console.error('Error accessing microphone:', error);
            this.showError('Could not access microphone. Please check permissions or upload an audio file.');
        }
    }
    
    async startSystemAudio() {
        if (this.isPlaying) {
            this.stopAudio();
        }
        
        try {
            if (!this.audioContext) {
                this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            }
            
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }
            
            let stream;
            try {
                // Request display media with system audio included
                stream = await navigator.mediaDevices.getDisplayMedia({
                    video: true,
                    audio: {
                        echoCancellation: false,
                        noiseSuppression: false,
                        autoGainControl: false,
                        systemAudio: 'include'
                    }
                });
            } catch (err) {
                if (err.name === 'NotAllowedError') {
                    return; // User cancelled the browser share dialog
                }
                // Fallback for browsers that only accept boolean audio constraint
                try {
                    stream = await navigator.mediaDevices.getDisplayMedia({
                        video: true,
                        audio: true
                    });
                } catch (fallbackErr) {
                    if (fallbackErr.name === 'NotAllowedError') {
                        return;
                    }
                    throw fallbackErr;
                }
            }
            
            const audioTracks = stream.getAudioTracks();
            if (!audioTracks || audioTracks.length === 0) {
                stream.getTracks().forEach(track => track.stop());
                this.showError('No system audio detected. In the share window, make sure to select "Entire Screen" and check the "Share system audio" box.');
                return;
            }
            
            // Stop video track immediately to eliminate video encoding and GPU rendering overhead
            stream.getVideoTracks().forEach(track => track.stop());
            
            this.mediaStream = stream;
            this.audioSourceType = 'system';
            
            // Handle user clicking the browser's native "Stop sharing" bar
            audioTracks[0].onended = () => {
                this.stopAudio();
            };
            
            this.setupAudioProcessing(stream);
            this.updateStatus('Live PC Audio', 'success');
            this.updateAudioButtons('system');
            this.lyrics.setSource('system');
            this.startRecognition();
            if (this.resetUiIdle) {
                this.resetUiIdle();
            }
            
        } catch (error) {
            console.error('Error capturing system audio:', error);
            this.showError('Could not capture system audio. Ensure your browser supports screen audio sharing.');
        }
    }
    
    async handleFileUpload(file) {
        if (!file) return;
        
        if (this.isPlaying) {
            this.stopAudio();
        }
        
        try {
            if (!this.audioContext) {
                this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            }
            
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }
            
            const tagsPromise = AudioTags.read(file);
            const arrayBuffer = await file.arrayBuffer();
            const audioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);
            
            this.audioSourceType = 'file';
            this.playAudioBuffer(audioBuffer);
            this.updateStatus('Playing File', 'success');
            this.updateAudioButtons('file');
            
            // Lyrics: song info comes from the file's tags (or its name); position is exact
            this.lyrics.clear();
            this.lyrics.setSource('file');
            const tags = await tagsPromise;
            if (this.audioSourceType === 'file' && this.source && this.source.buffer === audioBuffer) {
                if (tags && tags.title) {
                    this.lyrics.setClock(() => this.getFilePosition());
                    this.lyrics.setTrack({ title: tags.title, artist: tags.artist || '', album: tags.album || '', duration: audioBuffer.duration });
                } else {
                    this.lyrics.setWaiting('No song info in this file — lyrics unavailable', 'missing');
                }
            }
            if (this.resetUiIdle) {
                this.resetUiIdle();
            }
            
        } catch (error) {
            console.error('Error loading audio file:', error);
            this.showError('Could not load audio file. Please try a different file.');
        }
    }
    
    setupAudioProcessing(stream) {
        this.source = this.audioContext.createMediaStreamSource(stream);
        this.setupAnalyser();
        this.source.connect(this.gainNode);
        this.gainNode.connect(this.analyser);
        // Note: Microphone is intentionally NOT connected to destination to avoid acoustic feedback screech
        this.isPlaying = true;
    }
    
    // Jump to a position (seconds) in the uploaded file, e.g. when a lyric line is clicked
    seekFile(seconds) {
        if (this.audioSourceType !== 'file' || !this.source || !this.source.buffer) return;
        const buffer = this.source.buffer;
        const t = Math.max(0, Math.min(buffer.duration - 0.05, seconds));
        this.playAudioBuffer(buffer, t);
    }

    playAudioBuffer(audioBuffer, offset = 0) {
        if (this.source) {
            try { this.source.stop(); } catch (e) {}
            this.source.disconnect();
        }
        
        this.source = this.audioContext.createBufferSource();
        this.source.buffer = audioBuffer;
        this.source.loop = true;
        
        this.setupAnalyser();
        // Route to visualizer analyzer via gainNode
        this.source.connect(this.gainNode);
        this.gainNode.connect(this.analyser);
        // Route to speakers so the user can hear the audio file
        this.source.connect(this.audioContext.destination);
        
        this.source.start(0, offset);
        this.fileStartTime = this.audioContext.currentTime - offset;
        this.fileDuration = audioBuffer.duration;
        this.isPlaying = true;
    }
    
    setupAnalyser() {
        this.analyser = this.audioContext.createAnalyser();
        this.gainNode = this.audioContext.createGain();
        
        this.analyser.fftSize = this.settings.fftSize;
        this.analyser.smoothingTimeConstant = this.settings.smoothingTimeConstant;
        this.gainNode.gain.value = this.settings.gain;
        
        this.bufferLength = this.analyser.frequencyBinCount;
        this.dataArray = new Uint8Array(this.bufferLength);
        this.timeDataArray = new Uint8Array(this.bufferLength);
        
        if (this.settings.visualizationType === 'particles') {
            this.initializeParticles();
        }
    }
    
    stopAudio() {
        if (this.source) {
            if (this.source.stop) {
                try {
                    this.source.stop();
                } catch (e) {
                    // Ignore if already stopped
                }
            }
            this.source.disconnect();
            this.source = null;
        }
        
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach(track => track.stop());
            this.mediaStream = null;
        }
        
        const audioFileInput = document.getElementById('audioFile');
        if (audioFileInput) {
            audioFileInput.value = '';
        }
        
        if (this.helper) this.helper.stop();
        if (this.recognizer) this.recognizer.detach();
        if (this.lyrics) {
            this.lyrics.clear();
            this.lyrics.setSource('none');
        }
        this.fileStartTime = null;
        this.fileDuration = null;
        
        this.isPlaying = false;
        this.audioSourceType = 'none';
        this.systemAudioCutoffBin = null;
        if (this.resetUiIdle) {
            this.resetUiIdle();
        }
        this.updateStatus('Stopped', 'info');
        this.updateAudioButtons('none');
    }
    
    startAnimation() {
        const animate = (currentTime) => {
            // Calculate FPS
            if (currentTime - this.lastTime >= 1000) {
                this.fps = Math.round((this.frameCount * 1000) / (currentTime - this.lastTime));
                document.getElementById('fpsCounter').textContent = `FPS: ${this.fps}`;
                this.frameCount = 0;
                this.lastTime = currentTime;
            }
            this.frameCount++;
            
            // Clear canvas with trail effect for non-spectrogram modes
            if (this.settings.visualizationType !== 'spectrogram') {
                this.ctx.fillStyle = 'rgba(0, 0, 0, 0.15)';
                this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            }
            
            if (this.isPlaying && this.analyser && this.dataArray) {
                this.analyser.getByteFrequencyData(this.dataArray);
                
                switch (this.settings.visualizationType) {
                    case 'bars':
                        this.drawFrequencyBars();
                        break;
                    case 'circular':
                        this.drawCircularSpectrum();
                        break;
                    case 'waveform':
                        this.drawWaveform();
                        break;
                    case 'spectrogram':
                        this.drawSpectrogram();
                        break;
                    case 'particles':
                        this.updateParticles();
                        this.drawParticles();
                        break;
                }
            }
            
            if (this.lyrics) {
                this.lyrics.update();
            }
            
            this.animationId = requestAnimationFrame(animate);
        };
        
        animate(0);
    }
    
    getActiveBinCount() {
        if (this.audioSourceType === 'system' && this.audioContext) {
            const nyquist = this.audioContext.sampleRate / 2;
            const minScanBin = Math.max(16, Math.floor((12000 / nyquist) * this.bufferLength));
            const maxScanBin = Math.min(this.bufferLength - 1, Math.floor((22000 / nyquist) * this.bufferLength));
            
            // Initialize if not set
            if (!this.systemAudioCutoffBin) {
                this.systemAudioCutoffBin = Math.floor((15500 / nyquist) * this.bufferLength);
            }
            
            // Dynamically scan for highest active frequency bin in the stream
            let highestActiveBin = 0;
            for (let b = maxScanBin; b >= minScanBin; b--) {
                if (this.dataArray[b] > 2) {
                    highestActiveBin = b;
                    break;
                }
            }
            
            if (highestActiveBin > 0) {
                if (highestActiveBin >= this.systemAudioCutoffBin) {
                    // Instantly expand to capture any higher frequencies (e.g. cymbals or high-res audio)
                    this.systemAudioCutoffBin = highestActiveBin + 1;
                } else {
                    // Very slow, smooth decay (~1.5 bins/sec at 60fps) so quiet musical moments don't jitter
                    this.systemAudioCutoffBin = Math.max(
                        highestActiveBin + 1,
                        this.systemAudioCutoffBin - 0.025
                    );
                }
            }
            
            return Math.max(minScanBin, Math.min(maxScanBin, Math.round(this.systemAudioCutoffBin)));
        }
        // Microphone keeps 100% full spectrum resolution
        return this.bufferLength;
    }
    
    // A palette blended into 1024 evenly spaced colours, built once per scheme
    getBlendTable(scheme) {
        this.blendTables = this.blendTables || {};
        if (!this.blendTables[scheme]) {
            const stops = this.colorSchemes[scheme].map((hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)));
            this.blendTables[scheme] = Array.from({ length: 1024 }, (_, i) => {
                const pos = (i / 1023) * (stops.length - 1);
                const a = Math.min(stops.length - 2, Math.floor(pos));
                const rgb = stops[a].map((v, k) => Math.round(v + (stops[a + 1][k] - v) * (pos - a)));
                return `rgb(${rgb.join(',')})`;
            });
        }
        return this.blendTables[scheme];
    }
    
    drawFrequencyBars() {
        const centerY = this.canvas.height / 2;
        const activeBins = this.getActiveBinCount();
        const barWidth = this.canvas.width / activeBins;
        const gap = barWidth > 3 ? 1 : (barWidth > 1.5 ? 0.5 : 0);
        const renderWidth = Math.max(1, barWidth - gap);
        const maxHalfHeight = (this.canvas.height / 2) - 15;
        const scheme = this.settings.colorScheme;
        const colors = this.colorSchemes[scheme] || this.colorSchemes.rainbow;
        const isGradientMode = scheme === 'gradient' || scheme === 'sunset' || scheme === 'neon';
        
        // Subtle central horizon reference line
        this.ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
        this.ctx.fillRect(0, centerY - 0.5, this.canvas.width, 1);
        
        // Continuous colour transition across all bars. One solid colour per bar looks the same as a
        // canvas gradient fill but is far cheaper where the canvas isn't GPU-accelerated.
        const blend = isGradientMode ? this.getBlendTable(scheme) : null;
        
        for (let i = 0; i < activeBins; i++) {
            // DC offset suppression on bin 0 (0 Hz electrical bias) so it doesn't spike artificially
            const rawVal = (i === 0) ? this.dataArray[1] * 0.5 : this.dataArray[i];
            const intensity = rawVal / 255;
            
            // Symmetrical half-height above and below the horizontal center line
            const halfHeight = Math.max(1.5, Math.min(maxHalfHeight, intensity * (this.canvas.height * 0.44) * this.settings.gain));
            
            const x = i * barWidth;
            const y = centerY - halfHeight;
            const height = halfHeight * 2;
            
            if (blend) {
                this.ctx.fillStyle = blend[Math.min(blend.length - 1, Math.floor(((i + 0.5) / activeBins) * blend.length))];
            } else {
                const colorIndex = Math.floor((i / activeBins) * colors.length);
                this.ctx.fillStyle = colors[colorIndex % colors.length];
            }
            
            if (this.ctx.roundRect && renderWidth >= 3) {
                this.ctx.beginPath();
                this.ctx.roundRect(x, y, renderWidth, height, Math.min(renderWidth / 2, 3));
                this.ctx.fill();
            } else {
                this.ctx.fillRect(x, y, renderWidth, height);
            }
        }
    }
    
    drawCircularSpectrum() {
        const centerX = this.canvas.width / 2;
        const centerY = this.canvas.height / 2;
        const radius = Math.min(centerX, centerY) * 0.45;
        const scheme = this.settings.colorScheme;
        const colors = this.colorSchemes[scheme] || this.colorSchemes.rainbow;
        const isGradientMode = scheme === 'gradient' || scheme === 'sunset' || scheme === 'neon';
        const activeBins = this.getActiveBinCount();
        
        // Inner subtle baseline circle
        this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
        this.ctx.lineWidth = 1.5;
        this.ctx.beginPath();
        this.ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        this.ctx.stroke();
        
        for (let i = 0; i < activeBins; i++) {
            const rawVal = (i === 0) ? this.dataArray[1] * 0.5 : this.dataArray[i];
            const intensity = rawVal / 255;
            const angle = (i / activeBins) * Math.PI * 2;
            const barHeight = intensity * radius * 0.9 * this.settings.gain;
            
            const x1 = centerX + Math.cos(angle) * radius;
            const y1 = centerY + Math.sin(angle) * radius;
            const x2 = centerX + Math.cos(angle) * (radius + barHeight);
            const y2 = centerY + Math.sin(angle) * (radius + barHeight);
            
            if (isGradientMode) {
                if (scheme === 'gradient') {
                    const hue = (i / activeBins) * 360;
                    this.ctx.strokeStyle = `hsl(${Math.round(hue)}, 100%, 55%)`;
                } else {
                    const t = (i / activeBins) * (colors.length - 1);
                    const idx = Math.floor(t);
                    const frac = t - idx;
                    const nextIdx = Math.min(idx + 1, colors.length - 1);
                    this.ctx.strokeStyle = this.interpolateHex(colors[idx], colors[nextIdx], frac);
                }
            } else {
                const colorIndex = Math.floor((i / activeBins) * colors.length);
                this.ctx.strokeStyle = colors[colorIndex % colors.length];
            }
            
            this.ctx.lineWidth = 2;
            this.ctx.beginPath();
            this.ctx.moveTo(x1, y1);
            this.ctx.lineTo(x2, y2);
            this.ctx.stroke();
        }
    }
    
    drawWaveform() {
        // Use full fftSize resolution with 32-bit floating point precision (eliminates 8-bit integer quantization steps)
        const sampleCount = this.analyser.fftSize;
        if (!this.floatTimeData || this.floatTimeData.length !== sampleCount) {
            this.floatTimeData = new Float32Array(sampleCount);
        }
        
        if (this.analyser.getFloatTimeDomainData) {
            this.analyser.getFloatTimeDomainData(this.floatTimeData);
        } else {
            // Fallback for older browsers
            if (!this.timeDataArray || this.timeDataArray.length !== sampleCount) {
                this.timeDataArray = new Uint8Array(sampleCount);
            }
            this.analyser.getByteTimeDomainData(this.timeDataArray);
            for (let i = 0; i < sampleCount; i++) {
                this.floatTimeData[i] = (this.timeDataArray[i] - 128) / 128.0;
            }
        }
        
        // Scan for peak amplitude to calculate adaptive scaling
        let maxDev = 0;
        for (let i = 0; i < sampleCount; i++) {
            const dev = Math.abs(this.floatTimeData[i]);
            if (dev > maxDev) {
                maxDev = dev;
            }
        }
        
        const normMax = maxDev;
        // Adaptive boost ensures the wave is never flat during active audio, scaling up to 4.5x for soft inputs
        const autoBoost = normMax > 0.002 ? Math.max(1.4, Math.min(4.5, 0.38 / normMax)) : 1.0;
        // Total dynamic scale amplified by sensitivity slider
        const scale = (this.canvas.height * 0.40) * autoBoost * this.settings.gain;
        const centerY = this.canvas.height / 2;
        const maxOffset = (this.canvas.height / 2) - 25;
        
        const colors = this.colorSchemes[this.settings.colorScheme] || this.colorSchemes.rainbow;
        
        // Create full spectrum linear gradient across the canvas
        const gradient = this.ctx.createLinearGradient(0, 0, this.canvas.width, 0);
        for (let c = 0; c < colors.length; c++) {
            gradient.addColorStop(c / (colors.length - 1), colors[c]);
        }
        
        this.ctx.save();
        
        // Ambient neon phosphor glow
        this.ctx.shadowBlur = 14;
        this.ctx.shadowColor = colors[Math.min(1, colors.length - 1)];
        this.ctx.strokeStyle = gradient;
        this.ctx.lineWidth = 3.5;
        this.ctx.lineCap = 'round';
        this.ctx.lineJoin = 'round';
        
        const sliceWidth = this.canvas.width / (sampleCount - 1);
        
        // Smooth soft-knee hyperbolic tangent compression prevents harsh clipping
        const getY = (val) => {
            const rawOffset = val * scale;
            return centerY + maxOffset * Math.tanh(rawOffset / maxOffset);
        };
        
        // Draw continuous smooth spline using midpoint quadratic curve interpolation
        this.ctx.beginPath();
        let prevX = 0;
        let prevY = getY(this.floatTimeData[0]);
        this.ctx.moveTo(prevX, prevY);
        
        for (let i = 1; i < sampleCount; i++) {
            const currX = i * sliceWidth;
            const currY = getY(this.floatTimeData[i]);
            const midX = (prevX + currX) / 2;
            const midY = (prevY + currY) / 2;
            this.ctx.quadraticCurveTo(prevX, prevY, midX, midY);
            prevX = currX;
            prevY = currY;
        }
        this.ctx.lineTo(prevX, prevY);
        this.ctx.stroke();
        
        // Crisp inner core beam for high-definition CRT / laser oscilloscope effect
        if (normMax > 0.005) {
            this.ctx.shadowBlur = 0;
            this.ctx.lineWidth = 1.2;
            this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
            this.ctx.stroke();
        }
        
        this.ctx.restore();
    }
    
    drawSpectrogram() {
        // High-performance canvas waterfall: shift previous frame down and draw top scanline
        const speed = 2;
        const w = this.canvas.width;
        const h = this.canvas.height;
        const activeBins = this.getActiveBinCount();
        
        // Shift existing canvas down by `speed` pixels
        this.ctx.drawImage(this.canvas, 0, 0, w, h - speed, 0, speed, w, h - speed);
        
        const colors = this.colorSchemes[this.settings.colorScheme];
        const barWidth = w / activeBins;
        
        // Render current audio frequency row at y = 0
        for (let x = 0; x < activeBins; x++) {
            const intensity = this.dataArray[x] / 255;
            const colorIndex = Math.min(Math.floor(intensity * colors.length), colors.length - 1);
            this.ctx.fillStyle = colors[colorIndex];
            this.ctx.fillRect(x * barWidth, 0, Math.ceil(barWidth), speed);
        }
    }
    
    initializeParticles() {
        this.particles = [];
        const numParticles = 120;
        const colors = this.colorSchemes[this.settings.colorScheme];
        
        for (let i = 0; i < numParticles; i++) {
            this.particles.push({
                x: Math.random() * this.canvas.width,
                y: Math.random() * this.canvas.height,
                vx: (Math.random() - 0.5) * 2,
                vy: (Math.random() - 0.5) * 2,
                size: Math.random() * 3 + 1,
                life: Math.random() * 0.8 + 0.2,
                decay: Math.random() * 0.01 + 0.005,
                colorIndex: Math.floor(Math.random() * colors.length)
            });
        }
    }
    
    updateParticles() {
        // Get bass frequencies (lower part of spectrum)
        const bassRange = Math.max(1, Math.floor(this.bufferLength * 0.1));
        let bassAverage = 0;
        
        for (let i = 0; i < bassRange; i++) {
            bassAverage += this.dataArray[i];
        }
        bassAverage /= bassRange;
        
        const bassIntensity = bassAverage / 255;
        const colors = this.colorSchemes[this.settings.colorScheme];
        
        this.particles.forEach(particle => {
            // Update position
            particle.x += particle.vx * (1 + bassIntensity * 2.5);
            particle.y += particle.vy * (1 + bassIntensity * 2.5);
            
            // Wrap around screen
            if (particle.x < 0) particle.x = this.canvas.width;
            if (particle.x > this.canvas.width) particle.x = 0;
            if (particle.y < 0) particle.y = this.canvas.height;
            if (particle.y > this.canvas.height) particle.y = 0;
            
            // Update life
            particle.life -= particle.decay;
            if (particle.life <= 0) {
                particle.x = Math.random() * this.canvas.width;
                particle.y = Math.random() * this.canvas.height;
                particle.life = 1.0;
                particle.colorIndex = Math.floor(Math.random() * colors.length);
            }
        });
    }
    
    drawParticles() {
        const colors = this.colorSchemes[this.settings.colorScheme];
        
        this.particles.forEach(particle => {
            const color = colors[particle.colorIndex % colors.length];
            const alpha = Math.max(0, Math.min(1, particle.life));
            
            this.ctx.fillStyle = this.hexToRgba(color, alpha);
            this.ctx.beginPath();
            this.ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
            this.ctx.fill();
        });
    }
    
    hexToRgba(hex, alpha) {
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    
    interpolateHex(hex1, hex2, factor) {
        const r1 = parseInt(hex1.slice(1, 3), 16);
        const g1 = parseInt(hex1.slice(3, 5), 16);
        const b1 = parseInt(hex1.slice(5, 7), 16);
        const r2 = parseInt(hex2.slice(1, 3), 16);
        const g2 = parseInt(hex2.slice(3, 5), 16);
        const b2 = parseInt(hex2.slice(5, 7), 16);
        const r = Math.round(r1 + (r2 - r1) * factor);
        const g = Math.round(g1 + (g2 - g1) * factor);
        const b = Math.round(b1 + (b2 - b1) * factor);
        return `rgb(${r}, ${g}, ${b})`;
    }
    
    updateStatus(message, type) {
        const statusEl = document.getElementById('audioStatus');
        statusEl.textContent = message;
        statusEl.className = `status status--${type}`;
    }
    
    showError(message) {
        document.getElementById('errorMessage').textContent = message;
        document.getElementById('errorDisplay').classList.remove('hidden');
    }
    
    setVisualization(type) {
        this.settings.visualizationType = type;
        document.querySelectorAll('#modeGroup [data-mode]').forEach((btn) => {
            btn.setAttribute('aria-pressed', String(btn.dataset.mode === type));
        });
        if (this.ctx) {
            this.ctx.fillStyle = '#000000';
            this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        }
        if (type === 'particles') {
            this.initializeParticles();
        }
    }

    toggleSettings(open) {
        const drawer = document.getElementById('settingsDrawer');
        const button = document.getElementById('toggleSettings');
        const isOpen = typeof open === 'boolean' ? open : !drawer.classList.contains('open');
        if (isOpen === drawer.classList.contains('open')) return;
        drawer.classList.toggle('open', isOpen);
        drawer.setAttribute('aria-hidden', String(!isOpen));
        drawer.inert = !isOpen;
        button.setAttribute('aria-expanded', String(isOpen));
        if (isOpen) {
            const tab = drawer.querySelector('[role="tab"][aria-selected="true"]');
            if (tab) tab.focus();
        } else if (drawer.contains(document.activeElement)) {
            button.focus();
        }
        if (this.resetUiIdle) {
            this.resetUiIdle();
        }
    }

    setupSettingsTabs() {
        const tabs = [...document.querySelectorAll('#settingsDrawer [role="tab"]')];
        const select = (tab) => {
            tabs.forEach((t) => {
                const selected = t === tab;
                t.setAttribute('aria-selected', String(selected));
                t.tabIndex = selected ? 0 : -1;
                document.getElementById(t.getAttribute('aria-controls')).hidden = !selected;
            });
        };
        tabs.forEach((tab, i) => {
            tab.addEventListener('click', () => select(tab));
            tab.addEventListener('keydown', (e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
                select(next);
                next.focus();
            });
        });
    }
    
    toggleFullscreen() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(err => {
                console.error('Error attempting to enable fullscreen:', err);
            });
        } else {
            document.exitFullscreen();
        }
    }
}

// Initialize the visualizer when the page loads
window.addEventListener('DOMContentLoaded', () => {
    // Exposed for debugging from the browser console
    window.visualizer = new AudioVisualizer();
});