// Delay Calculator - Otimizado para iPhone
// Detecta onset de áudio e calcula delay entre duas caixas de som
// Especificações otimizadas para microfones iPhone (48kHz hardware, 44.1kHz Web Audio)

(function() {
    'use strict';

    // Configurações otimizadas para iPhone - Calibrado para 1000Hz
    const CONFIG = {
        sampleRate: 44100,
        fftSize: 4096,
        smoothingTimeConstant: 0.1,
        targetFrequency: 1000,
        filterBandwidth: 100,
        filterQ: 10,
        onsetThreshold: 0.15,
        binTolerance: 2
    };

    class DelayCalculator {
        constructor() {
            this.audioContext = null;
            this.analyser = null;
            this.mediaStream = null;
            this.source = null;
            this.bandpassFilter = null;
            this.isInitialized = false;
            this.isListening = false;
            this.listeningChannel = 0;
            this.startTime1 = null;
            this.startTime2 = null;
            this.detectionId = 0;
            this.targetBin = 0;
            this.freqResolution = 0;
            this.animationId = null;

            this.btnRecord1 = document.getElementById('btnRecord1');
            this.btnRecord2 = document.getElementById('btnRecord2');
            this.btnCalculate = document.getElementById('btnCalculate');
            this.btnReset = document.getElementById('btnReset');
            this.statusEl = document.getElementById('status');
            this.time1El = document.getElementById('time1');
            this.time2El = document.getElementById('time2');
            this.delayEl = document.getElementById('delay');
            this.deviceModelEl = document.getElementById('deviceModel');
            this.sampleRateEl = document.getElementById('sampleRate');
            this.inputLatencyEl = document.getElementById('inputLatency');
            this.baseLatencyEl = document.getElementById('baseLatency');
            this.energy1000El = document.getElementById('energy1000');
            this.targetFreqEl = document.getElementById('targetFreq');
            this.btnRecord1Text = document.getElementById('btnRecord1Text');
            this.btnRecord2Text = document.getElementById('btnRecord2Text');

            this.detectDevice();
            this.bindEvents();
        }

        detectDevice() {
            const ua = navigator.userAgent;
            let model = 'iPhone';

            if (ua.includes('iPhone')) {
                const match = ua.match(/iPhone OS (\d+_\d+)/);
                const iosVersion = match ? match[1].replace('_', '.') : 'unknown';

                if (ua.includes('iPhone17')) model = 'iPhone 16 series';
                else if (ua.includes('iPhone16')) model = 'iPhone 15 series';
                else if (ua.includes('iPhone15')) model = 'iPhone 14 series';
                else if (ua.includes('iPhone14')) model = 'iPhone 13 series';
                else if (ua.includes('iPhone13')) model = 'iPhone 12 series';
                else if (ua.includes('iPhone')) model = 'iPhone';

                this.deviceModelEl.textContent = `${model} • iOS ${iosVersion}`;
            } else {
                this.deviceModelEl.textContent = 'Não é iPhone';
            }
        }

        bindEvents() {
            document.addEventListener('touchstart', () => this.initAudio(), { once: true });
            document.addEventListener('click', () => this.initAudio(), { once: true });

            this.btnRecord1.addEventListener('click', (e) => {
                e.preventDefault();
                this.toggleListening(1);
            });

            this.btnRecord2.addEventListener('click', (e) => {
                e.preventDefault();
                this.toggleListening(2);
            });

            this.btnCalculate.addEventListener('click', (e) => {
                e.preventDefault();
                this.calculateDelay();
            });

            this.btnReset.addEventListener('click', (e) => {
                e.preventDefault();
                this.reset();
            });
        }

        async initAudio() {
            if (this.isInitialized) return;

            try {
                this.updateStatus('Inicializando microfone...', '');

                const AudioContextClass = window.AudioContext || window.webkitAudioContext;

                this.audioContext = new AudioContextClass({
                    latencyHint: 'interactive',
                    sampleRate: CONFIG.sampleRate
                });

                if (this.audioContext.state === 'suspended') {
                    await this.audioContext.resume();
                }

                const actualSampleRate = this.audioContext.sampleRate;
                this.sampleRateEl.textContent = `${actualSampleRate} Hz`;

                this.mediaStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: false,
                        noiseSuppression: false,
                        autoGainControl: false,
                        channelCount: 1,
                        sampleRate: { ideal: 48000 },
                        latency: { ideal: 0 }
                    }
                });

                this.source = this.audioContext.createMediaStreamSource(this.mediaStream);

                this.bandpassFilter = this.audioContext.createBiquadFilter();
                this.bandpassFilter.type = 'bandpass';
                this.bandpassFilter.frequency.value = CONFIG.targetFrequency;
                this.bandpassFilter.Q.value = CONFIG.filterQ;
                this.bandpassFilter.gain.value = 0;

                this.analyser = this.audioContext.createAnalyser();
                this.analyser.fftSize = CONFIG.fftSize;
                this.analyser.smoothingTimeConstant = CONFIG.smoothingTimeConstant;

                this.source.connect(this.bandpassFilter);
                this.bandpassFilter.connect(this.analyser);

                this.freqResolution = actualSampleRate / CONFIG.fftSize;
                this.targetBin = Math.round(CONFIG.targetFrequency / this.freqResolution);

                this.updateLatencyInfo();

                this.isInitialized = true;
                this.btnRecord1.disabled = false;
                this.updateStatus(`Pronto. Calibrado para ${CONFIG.targetFrequency}Hz`, 'ready');

            } catch (error) {
                console.error('Erro ao inicializar áudio:', error);
                this.updateStatus('Erro: Permissão do microfone negada', '');
            }
        }

        updateLatencyInfo() {
            if (!this.audioContext) return;
            const baseLatency = this.audioContext.baseLatency;
            this.baseLatencyEl.textContent = baseLatency ? `${(baseLatency * 1000).toFixed(2)} ms` : 'N/A';
            this.inputLatencyEl.textContent = 'N/A (Safari)';
        }

        toggleListening(channel) {
            if (!this.isInitialized) return;

            if (this.isListening && this.listeningChannel === channel) {
                this.registerTime(channel);
                return;
            }

            if (this.isListening) return;

            this.isListening = true;
            this.listeningChannel = channel;
            this.detectionId = Date.now();

            if (channel === 1) {
                this.btnRecord1.classList.add('btn-recording');
                this.btnRecord1Text.textContent = 'Registrar Tempo 1';
                this.updateStatus(`Ouvindo... Toque na Caixa ${channel} e aperte "Registrar"`, 'recording');
            } else {
                this.btnRecord2.classList.add('btn-recording');
                this.btnRecord2Text.textContent = 'Registrar Tempo 2';
                this.updateStatus(`Ouvindo... Toque na Caixa ${channel} e aperte "Registrar"`, 'recording');
            }

            this.startEnergyMonitor(this.detectionId);
        }

        registerTime(channel) {
            if (!this.isListening || this.listeningChannel !== channel) return;

            const audioTime = this.audioContext.currentTime;
            this.stopListening();

            if (channel === 1) {
                this.startTime1 = audioTime;
                this.time1El.textContent = `${(audioTime * 1000).toFixed(2)} ms`;
                this.updateStatus(`Tempo 1 registrado!`, 'detected');
                this.btnRecord1Text.textContent = 'Gravar Tempo 1';
                this.btnRecord2.disabled = false;
            } else {
                this.startTime2 = audioTime;
                this.time2El.textContent = `${(audioTime * 1000).toFixed(2)} ms`;
                this.updateStatus(`Tempo 2 registrado!`, 'detected');
                this.btnRecord2Text.textContent = 'Gravar Tempo 2';
                this.btnCalculate.disabled = false;
            }

            this.btnRecord1.disabled = this.startTime1 !== null;
        }

        stopListening() {
            this.isListening = false;
            this.listeningChannel = 0;
            this.btnRecord1.classList.remove('btn-recording');
            this.btnRecord2.classList.remove('btn-recording');

            if (this.animationId) {
                cancelAnimationFrame(this.animationId);
                this.animationId = null;
            }
        }

        startEnergyMonitor(myDetectionId) {
            const bufferLength = this.analyser.frequencyBinCount;
            const frequencyData = new Uint8Array(bufferLength);

            const monitor = () => {
                if (!this.isListening || this.detectionId !== myDetectionId) {
                    return;
                }

                this.analyser.getByteFrequencyData(frequencyData);

                let energy1000Hz = 0;
                let binCount = 0;
                for (let i = -CONFIG.binTolerance; i <= CONFIG.binTolerance; i++) {
                    const binIndex = this.targetBin + i;
                    if (binIndex >= 0 && binIndex < bufferLength) {
                        energy1000Hz += frequencyData[binIndex];
                        binCount++;
                    }
                }
                const normalizedEnergy = (energy1000Hz / binCount) / 255;

                if (this.energy1000El) {
                    this.energy1000El.textContent = `Energia: ${(normalizedEnergy * 100).toFixed(1)}%`;
                    if (normalizedEnergy > CONFIG.onsetThreshold) {
                        this.energy1000El.style.color = '#f85149';
                    } else if (normalizedEnergy > CONFIG.onsetThreshold * 0.5) {
                        this.energy1000El.style.color = '#d29922';
                    } else {
                        this.energy1000El.style.color = '#3fb950';
                    }
                }

                this.animationId = requestAnimationFrame(monitor);
            };

            this.animationId = requestAnimationFrame(monitor);
        }

        calculateDelay() {
            if (this.startTime1 === null || this.startTime2 === null) {
                this.updateStatus('Precisa de ambos os tempos', '');
                return;
            }

            const delayMs = Math.abs(this.startTime2 - this.startTime1) * 1000;

            this.delayEl.textContent = `${delayMs.toFixed(2)} ms`;
            this.updateStatus(`Delay: ${delayMs.toFixed(2)} ms`, 'detected');

            this.btnCalculate.disabled = true;
        }

        reset() {
            this.stopListening();

            this.startTime1 = null;
            this.startTime2 = null;
            this.detectionId = 0;

            this.time1El.textContent = '--';
            this.time2El.textContent = '--';
            this.delayEl.textContent = '--';

            this.btnRecord1.disabled = false;
            this.btnRecord1.classList.remove('btn-recording');
            this.btnRecord1Text.textContent = 'Gravar Tempo 1';

            this.btnRecord2.disabled = true;
            this.btnRecord2.classList.remove('btn-recording');
            this.btnRecord2Text.textContent = 'Gravar Tempo 2';

            this.btnCalculate.disabled = true;

            if (this.energy1000El) {
                this.energy1000El.textContent = 'Energia: --';
                this.energy1000El.style.color = '#3fb950';
            }

            this.updateStatus(`Pronto. Calibrado para ${CONFIG.targetFrequency}Hz`, 'ready');
        }

        updateStatus(message, className) {
            this.statusEl.textContent = message;
            this.statusEl.className = `status ${className}`;
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => new DelayCalculator());
    } else {
        new DelayCalculator();
    }

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js')
            .then(registration => {
                console.log('Service Worker registrado:', registration.scope);
            })
            .catch(error => {
                console.log('Erro ao registrar Service Worker:', error);
            });
    }

})();
