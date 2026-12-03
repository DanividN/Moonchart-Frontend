import { afterEach, expect, it, vi } from 'vitest';
import { APIClient } from '../../api';
import { audioEngine } from '../audioEngine';
import { useChartStore } from '../../../store/useChartStore';

afterEach(() => {
  audioEngine.clearMedia();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('discards a stem that finishes decoding after opening another project', async () => {
  const decoded = {
    duration: 1,
    sampleRate: 100,
    getChannelData: () => new Float32Array(100),
  };
  let finishDecode!: (buffer: typeof decoded) => void;
  const pendingDecode = new Promise<typeof decoded>(resolve => { finishDecode = resolve; });
  const decode = vi.fn().mockReturnValueOnce(pendingDecode).mockResolvedValue(decoded);
  class MockAudioContext {
    sampleRate = 100;
    createGain() { return { gain: { value: 0 }, connect: vi.fn() }; }
    createBuffer() { return decoded; }
    decodeAudioData = decode;
  }
  vi.stubGlobal('window', { AudioContext: MockAudioContext });
  const download = vi.spyOn(APIClient, 'downloadStem').mockResolvedValue(new ArrayBuffer(8));

  const oldLoad = audioEngine.loadStemsFromBackend('previous');
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
  const store = useChartStore.getState();
  expect(store.loadProject(store.exportProject())).toBe(true);
  finishDecode(decoded);
  expect(await oldLoad).toBeNull();
  expect(download).toHaveBeenCalledTimes(1);
  expect(audioEngine.getDuration()).toBe(0);
  expect(audioEngine.getWaveformEnvelope()).toBeNull();

  expect(await audioEngine.loadStemsFromBackend('current')).toBeInstanceOf(ArrayBuffer);
  expect(audioEngine.getDuration()).toBe(1);
  expect(audioEngine.getWaveformEnvelope()).not.toBeNull();
});
