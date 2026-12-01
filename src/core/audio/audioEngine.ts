// High Performance Multitrack & DSP Web Audio Engine.
import { AISuggestion } from '../../store/useChartStore';
import { APIClient } from '../api';
import { analyzeChannelPeaks } from './peakAnalyzer';
import { computeWaveformEnvelope, WaveformEnvelope } from './waveform';
import { BPMChange } from '../utils/timeUtils';

class AudioEngine {
  private ctx: AudioContext | null = null;
  private audio: HTMLAudioElement | null = null;
  private masterFile: File | null = null;
  private audioObjectUrl: string | null = null;
  private audioSourceNode: MediaElementAudioSourceNode | null = null;
  
  // Real stems buffers (loaded from backend Demucs output)
  private stems: Record<string, { buffer: AudioBuffer; source: AudioBufferSourceNode | null } | null> = {
    song: null,
    guitar: null,
    bass: null,
    drums: null,
    vocals: null,
    backing: null,
  };
  private gains: Record<string, GainNode> = {};
  
  // DSP Filters for single-audio track mock separation
  private filterBass: BiquadFilterNode | null = null;
  private filterMids: BiquadFilterNode | null = null;
  private filterHighs: BiquadFilterNode | null = null;
  
  private decodedBuffer: AudioBuffer | null = null;
  private waveformEnvelope: WaveformEnvelope | null = null;
  private waveformListeners = new Set<(env: WaveformEnvelope | null) => void>();
  private currentTime: number = 0;
  private isPlaying: boolean = false;
  private startTime: number = 0;
  private onTimeUpdateCallback: ((time: number) => void) | null = null;
  private tickerInterval: ReturnType<typeof setInterval> | null = null;
  private waveformPeaks: { min: number; max: number }[] = [];

  constructor() {}

  private initContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      
      // Initialize GainNode for each channel
      const channels = ['song', 'guitar', 'bass', 'drums', 'vocals', 'backing'];
      channels.forEach(ch => {
        const gain = this.ctx!.createGain();
        gain.gain.value = 0.8;
        gain.connect(this.ctx!.destination);
        this.gains[ch] = gain;
      });
    }
  }

  private updateWaveformFromBuffer(buffer: AudioBuffer | null) {
    this.waveformEnvelope = buffer
      ? computeWaveformEnvelope(buffer.getChannelData(0), buffer.sampleRate, 50)
      : null;
    this.waveformListeners.forEach((cb) => cb(this.waveformEnvelope));
  }

  public getWaveformEnvelope(): WaveformEnvelope | null {
    return this.waveformEnvelope;
  }

  public onWaveformReady(callback: (env: WaveformEnvelope | null) => void): () => void {
    this.waveformListeners.add(callback);
    return () => {
      this.waveformListeners.delete(callback);
    };
  }

  public setFile(file: File) {
    this.initContext();
    this.clearStems();
    this.masterFile = file;
    this.decodedBuffer = null;
    this.updateWaveformFromBuffer(null);
    
    if (this.audio) {
      this.audio.pause();
    }
    if (this.audioObjectUrl) {
      URL.revokeObjectURL(this.audioObjectUrl);
      this.audioObjectUrl = null;
    }
    
    // Decode audio file array buffer for offline high-precision peak transient analysis!
    const fileReader = new FileReader();
    fileReader.onload = async () => {
      try {
        const arrayBuffer = fileReader.result as ArrayBuffer;
        // Make sure context is active
        if (this.ctx && this.ctx.state === 'suspended') {
          await this.ctx.resume();
        }
        this.decodedBuffer = await this.ctx!.decodeAudioData(arrayBuffer);
        this.updateWaveformFromBuffer(this.decodedBuffer);
        console.log("Decoded audio successfully for precision transient analysis. Duration:", this.decodedBuffer.duration);
        this.generateWaveformPeaks();
      } catch (err) {
        console.warn("Could not decode audio buffer for analysis:", err);
      }
    };
    fileReader.readAsArrayBuffer(file);
    
    const url = URL.createObjectURL(file);
    this.audioObjectUrl = url;
    this.audio = new Audio(url);
    this.audio.crossOrigin = 'anonymous';

    // Route HTML5 Audio through Web Audio API to apply real DSP frequency separation!
    this.audioSourceNode = this.ctx!.createMediaElementSource(this.audio);

    // 1. Bass Filter (Lowpass under 200Hz)
    this.filterBass = this.ctx!.createBiquadFilter();
    this.filterBass.type = 'lowpass';
    this.filterBass.frequency.value = 180;
    this.audioSourceNode.connect(this.filterBass);
    this.filterBass.connect(this.gains['bass']); // Routes low-end to Bass slider

    // 2. Mid/Vocals Filter (Peaking between 300Hz and 3000Hz)
    this.filterMids = this.ctx!.createBiquadFilter();
    this.filterMids.type = 'bandpass';
    this.filterMids.frequency.value = 1000;
    this.filterMids.Q.value = 1.0;
    this.audioSourceNode.connect(this.filterMids);
    this.filterMids.connect(this.gains['guitar']); // Routes mids to Guitar
    this.filterMids.connect(this.gains['vocals']); // Routes mids to Vocals

    // 3. Highs Filter (Highpass above 3500Hz)
    this.filterHighs = this.ctx!.createBiquadFilter();
    this.filterHighs.type = 'highpass';
    this.filterHighs.frequency.value = 3500;
    this.audioSourceNode.connect(this.filterHighs);
    this.filterHighs.connect(this.gains['drums']); // Routes highs to Drums

    // 4. Master unfiltered pass
    this.audioSourceNode.connect(this.gains['song']); // Master / Banda sonora

    this.audio.addEventListener('timeupdate', () => {
      if (this.onTimeUpdateCallback && this.audio && !Object.values(this.stems).some(s => s !== null)) {
        this.currentTime = this.audio.currentTime;
        this.onTimeUpdateCallback(this.currentTime);
      }
    });
  }

  // Precision Peak/Transient Detection DSP Algorithm
  public analyzePeaks(bpms: number | BPMChange[], ticksPerBeat: number, instrument: string = 'guitar'): AISuggestion[] {
    if (!this.decodedBuffer) {
      console.warn("Audio buffer not decoded yet. Fallback to standard grid.");
      return [];
    }

    const results = analyzeChannelPeaks(
      this.decodedBuffer.getChannelData(0),
      this.decodedBuffer.sampleRate,
      bpms,
      ticksPerBeat,
      instrument
    );
    console.log(`DSP Peak Analysis finished for [${instrument}]. Detected ${results.length} note transient peaks.`);
    return results;
  }

  public async analyzeFilePeaks(
    file: File,
    bpms: number | BPMChange[],
    ticksPerBeat: number,
    instrument: string = 'guitar'
  ): Promise<AISuggestion[]> {
    this.initContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    let buffer: AudioBuffer;
    if (file === this.masterFile && this.decodedBuffer) {
      buffer = this.decodedBuffer;
    } else {
      const arrayBuffer = await file.arrayBuffer();
      buffer = await this.ctx!.decodeAudioData(arrayBuffer);
      if (file === this.masterFile) {
        this.decodedBuffer = buffer;
        this.updateWaveformFromBuffer(buffer);
      }
    }

    const results = analyzeChannelPeaks(
      buffer.getChannelData(0),
      buffer.sampleRate,
      bpms,
      ticksPerBeat,
      instrument
    );
    console.log(`Offline DSP Peak Analysis finished for [${instrument}]. Detected ${results.length} note transient peaks.`);
    return results;
  }

  public async loadStemsFromBackend(jobId: string) {
    this.initContext();
    this.clearStems();
    
    // Disconnect DSP filters since we have real stems now
    if (this.audio) {
      this.audio.pause();
      this.audio = null;
    }
    if (this.audioObjectUrl) {
      URL.revokeObjectURL(this.audioObjectUrl);
      this.audioObjectUrl = null;
    }

    const stemNames = ['vocals', 'guitar', 'bass', 'drums', 'song'];
    
    for (const name of stemNames) {
      try {
        console.log(`Loading stem: ${name} for job: ${jobId}...`);
        const arrayBuffer = await APIClient.downloadStem(jobId, name);
        const audioBuffer = await this.ctx!.decodeAudioData(arrayBuffer);
        
        const key = name === 'vocals' ? 'vocals' : (name === 'song' ? 'song' : name);
        this.stems[key] = { buffer: audioBuffer, source: null };
        if (key === 'song' || !this.waveformEnvelope) {
          this.updateWaveformFromBuffer(audioBuffer);
        }
      } catch (err) {
        console.warn(`Could not load stem ${name}:`, err);
      }
    }
  }

  public async setStemFile(stem: string, file: File) {
    this.initContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    const fileReader = new FileReader();
    fileReader.onload = async () => {
      try {
        const arrayBuffer = fileReader.result as ArrayBuffer;
        const audioBuffer = await this.ctx!.decodeAudioData(arrayBuffer);
        
        // Stop currently playing stem if any
        if (this.stems[stem] && this.stems[stem]!.source) {
          this.stopSource(this.stems[stem]!.source!);
        }
        
        this.stems[stem] = { buffer: audioBuffer, source: null };
        console.log(`Loaded custom stem for ${stem}.`);
        
        // If we are currently playing, we should start this stem
        if (this.isPlaying) {
          const startTimeCtx = this.ctx!.currentTime;
          const source = this.ctx!.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(this.gains[stem] || this.ctx!.destination);
          const offset = Math.min(this.currentTime, audioBuffer.duration);
          source.start(startTimeCtx, offset);
          this.stems[stem]!.source = source;
        }
      } catch (err) {
        console.warn(`Could not decode custom stem ${stem}:`, err);
      }
    };
    fileReader.readAsArrayBuffer(file);
  }

  private generateWaveformPeaks() {
    if (!this.decodedBuffer) return;
    const channelData = this.decodedBuffer.getChannelData(0);
    const peaks = [];
    const step = Math.ceil(channelData.length / 5000); // 5000 points for detail
    for (let i = 0; i < channelData.length; i += step) {
      let min = 0;
      let max = 0;
      for (let j = 0; j < step && i + j < channelData.length; j++) {
        const val = channelData[i + j];
        if (val < min) min = val;
        if (val > max) max = val;
      }
      peaks.push({ min, max });
    }
    this.waveformPeaks = peaks;
  }

  public getWaveformData() {
    return this.waveformPeaks;
  }

  public play() {
    this.initContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }

    if (this.isPlaying) return;

    if (this.audio) {
      this.audio.play().catch(console.warn);
    }

    const startTimeCtx = this.ctx!.currentTime;
    this.startTime = startTimeCtx - this.currentTime;
    
    Object.keys(this.stems).forEach(name => {
      const stem = this.stems[name];
      if (stem && stem.buffer) {
        if (stem.source) {
          this.stopSource(stem.source);
        }
        const source = this.ctx!.createBufferSource();
        source.buffer = stem.buffer;
        source.connect(this.gains[name] || this.ctx!.destination);
        const offset = Math.min(this.currentTime, stem.buffer.duration);
        source.start(startTimeCtx, offset);
        stem.source = source;
      }
    });

    this.isPlaying = true;

    if (this.tickerInterval) clearInterval(this.tickerInterval);
    this.tickerInterval = setInterval(() => {
      if (this.isPlaying && this.ctx) {
        this.currentTime = this.ctx.currentTime - this.startTime;
        if (this.onTimeUpdateCallback) {
          this.onTimeUpdateCallback(this.currentTime);
        }
      }
    }, 30);
  }

  public pause() {
    if (!this.isPlaying) return;

    if (this.audio) {
      this.audio.pause();
    }

    Object.keys(this.stems).forEach(name => {
      const stem = this.stems[name];
      if (stem && stem.source) {
        this.stopSource(stem.source);
        stem.source = null;
      }
    });

    this.isPlaying = false;
    if (this.tickerInterval) {
      clearInterval(this.tickerInterval);
      this.tickerInterval = null;
    }
  }

  public seek(seconds: number) {
    const wasPlaying = this.isPlaying;
    if (wasPlaying) {
      this.pause();
    }
    
    this.currentTime = Math.max(0, seconds);
    
    if (this.audio) {
      this.audio.currentTime = this.currentTime;
    }

    if (wasPlaying) {
      this.play();
    } else {
      if (this.onTimeUpdateCallback) {
        this.onTimeUpdateCallback(this.currentTime);
      }
    }
  }

  public setStemVolume(stem: string, volume: number) {
    this.initContext();
    const gainNode = this.gains[stem];
    if (gainNode) {
      gainNode.gain.setValueAtTime(volume, this.ctx!.currentTime);
    }
  }

  public setPlaybackRate(rate: number) {
    if (this.audio) {
      this.audio.playbackRate = rate;
    }
  }

  public onTimeUpdate(callback: (time: number) => void) {
    this.onTimeUpdateCallback = callback;
  }

  public getDuration(): number {
    if (this.audio) return this.audio.duration;
    
    let maxDur = 0;
    Object.values(this.stems).forEach(s => {
      if (s && s.buffer) {
        maxDur = Math.max(maxDur, s.buffer.duration);
      }
    });
    return maxDur;
  }
  
  public getCurrentTime(): number {
    return this.currentTime;
  }

  private stopSource(source: AudioBufferSourceNode) {
    try {
      source.stop();
    } catch {
      // Source may already be stopped
    }
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  private clearStems() {
    Object.keys(this.stems).forEach(name => {
      const stem = this.stems[name];
      if (stem && stem.source) {
        this.stopSource(stem.source);
      }
      this.stems[name] = null;
    });
  }
}

export const audioEngine = new AudioEngine();
