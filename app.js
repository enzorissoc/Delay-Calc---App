// Delay Calculator - Otimizado para iPhone
// Detecta onset de áudio e calcula delay entre duas caixas de som
// Especificações otimizadas para microfones iPhone (48kHz hardware, 44.1kHz Web Audio)

(function() {
    'use strict';

    // Configurações otimizadas para iPhone - Calibrado para 1000Hz
    const CONFIG = {
        // iOS Safari funciona melhor com 44100Hz (evita bugs de sample rate)
        sampleRate: 44100,
        
        // FFT size = 4096 para boa resolução de frequência
        // Resolução = sampleRate / fftSize = 44100 / 4096 ≈ 10.77 Hz por bin
        fftSize: 4096,
        
        // Suavização do analyser (0 = sem suavização, 1 = máxima)
        smoothingTimeConstant: 0.1,
        
        // Frequência-alvo: 1000Hz
        targetFrequency: 1000,
        
        // Largura de banda do filtro passa-faixa (Hz)
        // ±50Hz = 950Hz a 1050Hz
        filterBandwidth: 100,
        
        // Q factor para filtro bandpass: Q = centerFreq / bandwidth
        // Q = 1000 / 100 = 10
        filterQ: 10,
        
        // Limiar de detecção de onset (energia normalizada 0-1)
        onsetThreshold: 0.15,
        
        // Limiar de variação de energia para confirmar onset
        energyVariationThreshold: 0.05,
        
        // Tempo mínimo entre detecções (ms)
        minDetectionInterval: 200,
        
        // Número de samples para média de energia
        energyWindowSize: 6,
        
        // Número de bins adjacentes para somar energia de 1000Hz
        // ±2 bins = ~21.5Hz de tolerância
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
            this.isRecording = false;
            this.startTime1 = null;
            this.startTime2 = null;
            this.lastDetectionTime = 0;
            this.energyHistory = [];
            this.detectionId = 0;
            this.targetBin = 0; // Bin FFT para 1000Hz
            this.freqResolution = 0; // Hz por bin
            
            // DOM Elements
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
            
            this.detectDevice();
            this.bindEvents();
        }

        // Detectar modelo do iPhone
        detectDevice() {
            const ua = navigator.userAgent;
            let model = 'iPhone';
            
            if (ua.includes('iPhone')) {
                // Extrair modelo do iPhone do user agent
                const match = ua.match(/iPhone OS (\d+_\d+)/);
                const iosVersion = match ? match[1].replace('_', '.') : 'unknown';
                
                // Detectar modelo específico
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

        // Bind eventos (com tratamento especial para iOS)
        bindEvents() {
            // iOS requer que getUserMedia seja chamado a partir de gesto do usuário
            // no mesmo tick de execução
            document.addEventListener('touchstart', () => this.initAudio(), { once: true });
            document.addEventListener('click', () => this.initAudio(), { once: true });
            
            this.btnRecord1.addEventListener('click', (e) => {
                e.preventDefault();
                this.startRecording(1);
            });
            
            this.btnRecord2.addEventListener('click', (e) => {
                e.preventDefault();
                this.startRecording(2);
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

        // Inicializar áudio (ótimo para iOS - requer user gesture)
        async initAudio() {
            if (this.isInitialized) return;
            
            try {
                this.updateStatus('Inicializando microfone...', '');
                
                // Criar AudioContext com configurações otimizadas para iPhone
                const AudioContextClass = window.AudioContext || window.webkitAudioContext;
                
                this.audioContext = new AudioContextClass({
                    latencyHint: 'interactive', // Menor latência possível
                    sampleRate: CONFIG.sampleRate // 44.1kHz - mais compatível com iOS
                });
                
                // iOS pode criar o contexto em estado "suspended"
                if (this.audioContext.state === 'suspended') {
                    await this.audioContext.resume();
                }
                
                // Verificar sample rate real (iOS pode ignorar o pedido)
                const actualSampleRate = this.audioContext.sampleRate;
                this.sampleRateEl.textContent = `${actualSampleRate} Hz`;
                
                // Solicitar acesso ao microfone com constraints otimizadas para iPhone
                // iPhone 15 Pro Max: microfone bottom com resposta até ~20kHz
                this.mediaStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: false,    // Desabilitar para medição pura
                        noiseSuppression: false,    // Desabilitar para detectar onset real
                        autoGainControl: false,     // Desabilitar para amplitude consistente
                        channelCount: 1,            // Mono (suficiente para detecção)
                        sampleRate: { ideal: 48000 }, // Hardware iPhone usa 48kHz
                        latency: { ideal: 0 }       // Solicitar menor latência
                    }
                });
                
                // Criar source do microfone
                this.source = this.audioContext.createMediaStreamSource(this.mediaStream);
                
                // Criar filtro passa-faixa centrado em 1000Hz
                // Isso filtra tudo que não é 1000Hz, melhorando a detecção
                this.bandpassFilter = this.audioContext.createBiquadFilter();
                this.bandpassFilter.type = 'bandpass';
                this.bandpassFilter.frequency.value = CONFIG.targetFrequency; // 1000Hz
                this.bandpassFilter.Q.value = CONFIG.filterQ; // Q = 10
                this.bandpassFilter.gain.value = 0; // 0dB (sem atenuação na banda)
                
                // Criar AnalyserNode para análise de frequência
                this.analyser = this.audioContext.createAnalyser();
                this.analyser.fftSize = CONFIG.fftSize;
                this.analyser.smoothingTimeConstant = CONFIG.smoothingTimeConstant;
                
                // Conectar: Microfone → Filtro 1000Hz → Analyser
                this.source.connect(this.bandpassFilter);
                this.bandpassFilter.connect(this.analyser);
                
                // Calcular qual bin FFT corresponde a 1000Hz
                // Resolução de frequência = sampleRate / fftSize
                this.freqResolution = actualSampleRate / CONFIG.fftSize;
                // Bin para 1000Hz = 1000 / resolução
                this.targetBin = Math.round(CONFIG.targetFrequency / this.freqResolution);
                
                console.log(`[DelayCalc] Calibrado para ${CONFIG.targetFrequency}Hz`);
                console.log(`[DelayCalc] Resolução: ${this.freqResolution.toFixed(2)} Hz/bin`);
                console.log(`[DelayCalc] Bin alvo: ${this.targetBin}`);
                const lowFreq = CONFIG.targetFrequency - CONFIG.filterBandwidth / 2;
                const highFreq = CONFIG.targetFrequency + CONFIG.filterBandwidth / 2;
                console.log(`[DelayCalc] Filtro: ${lowFreq}Hz - ${highFreq}Hz`);
                
                // Atualizar informações de latência
                this.updateLatencyInfo();
                
                this.isInitialized = true;
                this.btnRecord1.disabled = false;
                this.updateStatus(`Pronto. Calibrado para ${CONFIG.targetFrequency}Hz`, 'ready');
                
            } catch (error) {
                console.error('Erro ao inicializar áudio:', error);
                this.updateStatus('Erro: Permissão do microfone negada', '');
            }
        }

        // Atualizar informações de latência (iOS Safari não expõe outputLatency)
        updateLatencyInfo() {
            if (!this.audioContext) return;
            
            // baseLatency está disponível no Safari
            const baseLatency = this.audioContext.baseLatency;
            this.baseLatencyEl.textContent = baseLatency ? `${(baseLatency * 1000).toFixed(2)} ms` : 'N/A';
            
            // outputLatency NÃO é suportado no Safari
            this.inputLatencyEl.textContent = 'N/A (Safari)';
        }

        // Iniciar gravação de onset
        startRecording(channel) {
            if (!this.isInitialized || this.isRecording) return;
            
            this.isRecording = true;
            this.detectionId = Date.now(); // ID único para esta sessão de detecção
            this.updateStatus(`Ouvindo... Toque na Caixa ${channel}`, 'recording');
            
            // Desabilitar botões durante gravação
            this.btnRecord1.disabled = true;
            this.btnRecord2.disabled = true;
            
            // Iniciar detecção de onset
            this.detectOnset(channel, this.detectionId);
        }

        // Detecção de onset calibrada para 1000Hz
        detectOnset(channel, myDetectionId) {
            const bufferLength = this.analyser.frequencyBinCount;
            const frequencyData = new Uint8Array(bufferLength);
            let previousEnergies = [];
            let detected = false;
            
            const checkAudio = () => {
                // Parar se: não está gravando, já detectou, ou ID mudou
                if (!this.isRecording || detected || this.detectionId !== myDetectionId) {
                    return;
                }
                
                // Obter dados de FREQUÊNCIA (não temporais!)
                // getByteFrequencyData retorna magnitude em dB (0-255)
                this.analyser.getByteFrequencyData(frequencyData);
                
                // Obter energia específica de 1000Hz
                // Somar bins adjacentes para maior precisão
                let energy1000Hz = 0;
                let binCount = 0;
                for (let i = -CONFIG.binTolerance; i <= CONFIG.binTolerance; i++) {
                    const binIndex = this.targetBin + i;
                    if (binIndex >= 0 && binIndex < bufferLength) {
                        energy1000Hz += frequencyData[binIndex];
                        binCount++;
                    }
                }
                // Média dos bins (normalizado 0-255 → 0-1)
                const normalizedEnergy = (energy1000Hz / binCount) / 255;
                
                // Atualizar display de energia em tempo real
                if (this.energy1000El) {
                    this.energy1000El.textContent = `Energia: ${(normalizedEnergy * 100).toFixed(1)}%`;
                    // Mudar cor baseado na intensidade
                    if (normalizedEnergy > CONFIG.onsetThreshold) {
                        this.energy1000El.style.color = '#f85149'; // Vermelho quando alto
                    } else if (normalizedEnergy > CONFIG.onsetThreshold * 0.5) {
                        this.energy1000El.style.color = '#d29922'; // Amarelo quando médio
                    } else {
                        this.energy1000El.style.color = '#3fb950'; // Verde quando baixo
                    }
                }
                
                const now = performance.now();
                
                // Manter histórico de energias
                previousEnergies.push(normalizedEnergy);
                if (previousEnergies.length > CONFIG.energyWindowSize) {
                    previousEnergies.shift();
                }
                
                // Calcular média e variação da energia
                const avgEnergy = previousEnergies.reduce((a, b) => a + b, 0) / previousEnergies.length;
                const energyVariation = normalizedEnergy - avgEnergy;
                
                // Detectar onset de 1000Hz
                if (normalizedEnergy > CONFIG.onsetThreshold && 
                    energyVariation > CONFIG.energyVariationThreshold &&
                    (now - this.lastDetectionTime) > CONFIG.minDetectionInterval) {
                    
                    // Marcar como detectado IMEDIATAMENTE
                    detected = true;
                    this.lastDetectionTime = now;
                    this.isRecording = false;
                    
                    const audioTime = this.audioContext.currentTime;
                    
                    // Atualizar UI
                    if (channel === 1) {
                        this.startTime1 = audioTime;
                        this.time1El.textContent = `${(audioTime * 1000).toFixed(2)} ms`;
                        this.updateStatus(`Tempo 1 detectado! (${CONFIG.targetFrequency}Hz)`, 'detected');
                        this.btnRecord2.disabled = false;
                    } else {
                        this.startTime2 = audioTime;
                        this.time2El.textContent = `${(audioTime * 1000).toFixed(2)} ms`;
                        this.updateStatus(`Tempo 2 detectado! (${CONFIG.targetFrequency}Hz)`, 'detected');
                        this.btnCalculate.disabled = false;
                    }
                    
                    this.btnRecord1.disabled = this.startTime1 !== null;
                    return;
                }
                
                requestAnimationFrame(checkAudio);
            };
            
            requestAnimationFrame(checkAudio);
        }

        // Calcular delay
        calculateDelay() {
            if (this.startTime1 === null || this.startTime2 === null) {
                this.updateStatus('Precisa de ambos os tempos', '');
                return;
            }
            
            // Calcular diferença absoluta em milissegundos
            const delayMs = Math.abs(this.startTime2 - this.startTime1) * 1000;
            
            this.delayEl.textContent = `${delayMs.toFixed(2)} ms`;
            this.updateStatus(`Delay: ${delayMs.toFixed(2)} ms`, 'detected');
            
            this.btnCalculate.disabled = true;
        }

        // Reset
        reset() {
            this.startTime1 = null;
            this.startTime2 = null;
            this.isRecording = false;
            this.lastDetectionTime = 0;
            this.energyHistory = [];
            this.detectionId = 0;
            
            this.time1El.textContent = '--';
            this.time2El.textContent = '--';
            this.delayEl.textContent = '--';
            
            this.btnRecord1.disabled = false;
            this.btnRecord2.disabled = true;
            this.btnCalculate.disabled = true;
            
            this.updateStatus('Pronto. Toque "Gravar Tempo 1"', 'ready');
        }

        // Atualizar status
        updateStatus(message, className) {
            this.statusEl.textContent = message;
            this.statusEl.className = `status ${className}`;
        }
    }

    // Inicializar quando DOM estiver pronto
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => new DelayCalculator());
    } else {
        new DelayCalculator();
    }

    // Registrar Service Worker para PWA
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
