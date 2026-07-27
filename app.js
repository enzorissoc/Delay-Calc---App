// Delay Calculator - Otimizado para iPhone
// Detecta onset de áudio e calcula delay entre duas caixas de som
// Especificações otimizadas para microfones iPhone (48kHz hardware, 44.1kHz Web Audio)

(function() {
    'use strict';

    // Configurações otimizadas para iPhone
    const CONFIG = {
        // iOS Safari funciona melhor com 44100Hz (evita bugs de sample rate)
        sampleRate: 44100,
        
        // FFT size menor = processamento mais rápido (512 samples = ~11.6ms em 44.1kHz)
        // Melhor para onset detection em tempo real
        fftSize: 2048,
        
        // Suavização do analyser (0 = sem suavização, 1 = máxima)
        smoothingTimeConstant: 0.2,
        
        // Limiar de detecção de onset (energia normalizada 0-1)
        // Ajustado para microfones iPhone que têm boa sensibilidade
        onsetThreshold: 0.08,
        
        // Limiar de variação de energia para confirmar onset
        energyVariationThreshold: 0.03,
        
        // Tempo mínimo entre detecções (ms) - evita falsos positivos
        minDetectionInterval: 200,
        
        // Número de samples para média de energia (janela de análise)
        energyWindowSize: 8
    };

    class DelayCalculator {
        constructor() {
            this.audioContext = null;
            this.analyser = null;
            this.mediaStream = null;
            this.source = null;
            this.isInitialized = false;
            this.isRecording = false;
            this.startTime1 = null;
            this.startTime2 = null;
            this.lastDetectionTime = 0;
            this.energyHistory = [];
            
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
                
                // Criar AnalyserNode otimizado para onset detection
                this.analyser = this.audioContext.createAnalyser();
                this.analyser.fftSize = CONFIG.fftSize;
                this.analyser.smoothingTimeConstant = CONFIG.smoothingTimeConstant;
                
                // Conectar: Microfone → Analyser
                this.source.connect(this.analyser);
                
                // Atualizar informações de latência
                this.updateLatencyInfo();
                
                this.isInitialized = true;
                this.btnRecord1.disabled = false;
                this.updateStatus('Pronto. Toque "Gravar Tempo 1"', 'ready');
                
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
            this.updateStatus(`Ouvindo... Toque na Caixa ${channel}`, 'recording');
            
            // Desabilitar botões durante gravação
            this.btnRecord1.disabled = true;
            this.btnRecord2.disabled = true;
            
            // Iniciar detecção de onset
            this.detectOnset((timestamp) => {
                if (channel === 1) {
                    this.startTime1 = timestamp;
                    this.time1El.textContent = `${(timestamp * 1000).toFixed(2)} ms`;
                    this.updateStatus('Tempo 1 detectado!', 'detected');
                } else {
                    this.startTime2 = timestamp;
                    this.time2El.textContent = `${(timestamp * 1000).toFixed(2)} ms`;
                    this.updateStatus('Tempo 2 detectado!', 'detected');
                }
                
                this.isRecording = false;
                
                // Reabilitar botões apropriados
                if (this.startTime1 && !this.startTime2) {
                    this.btnRecord2.disabled = false;
                }
                if (this.startTime1 && this.startTime2) {
                    this.btnCalculate.disabled = false;
                }
                
                this.btnRecord1.disabled = this.startTime1 !== null;
            });
        }

        // Detecção de onset otimizada para iPhone
        detectOnset(callback) {
            const bufferLength = this.analyser.frequencyBinCount;
            const dataArray = new Uint8Array(bufferLength);
            
            // Usar Float32 para maior precisão
            const floatDataArray = new Float32Array(bufferLength);
            
            let previousEnergies = [];
            
            const checkAudio = () => {
                if (!this.isRecording) return;
                
                // Usar getByteTimeDomainData para detecção mais rápida
                this.analyser.getByteTimeDomainData(dataArray);
                
                // Calcular energia RMS (Root Mean Square)
                let energy = 0;
                for (let i = 0; i < bufferLength; i++) {
                    const sample = (dataArray[i] - 128) / 128;
                    energy += sample * sample;
                }
                energy = Math.sqrt(energy / bufferLength);
                
                const now = performance.now();
                
                // Manter histórico de energias para cálculo de variação
                previousEnergies.push(energy);
                if (previousEnergies.length > CONFIG.energyWindowSize) {
                    previousEnergies.shift();
                }
                
                // Calcular média e variação da energia
                const avgEnergy = previousEnergies.reduce((a, b) => a + b, 0) / previousEnergies.length;
                const energyVariation = energy - avgEnergy;
                
                // Detectar onset:
                // 1. Energia acima do limiar
                // 2. Variação significativa (aumento súbito)
                // 3. Intervalo mínimo entre detecções
                if (energy > CONFIG.onsetThreshold && 
                    energyVariation > CONFIG.energyVariationThreshold &&
                    (now - this.lastDetectionTime) > CONFIG.minDetectionInterval) {
                    
                    this.lastDetectionTime = now;
                    
                    // Usar audioContext.currentTime para timestamp preciso
                    // iPhone: precision depends on hardware clock (~48kHz)
                    const timestamp = this.audioContext.currentTime;
                    
                    // Callback com timestamp
                    callback(timestamp);
                    return;
                }
                
                requestAnimationFrame(checkAudio);
            };
            
            checkAudio();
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
