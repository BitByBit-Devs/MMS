import { Loader2, Mic, Square } from 'lucide-react';
import { useRef, useState } from 'react';
import { post } from '../lib/api';
import { toast } from '../lib/hooks';

/** Records speech and turns it into text with the free Whisper model. */
export function VoiceButton({ onText, disabled }: { onText: (t: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<'idle' | 'rec' | 'busy'>('idle');
  const rec = useRef<MediaRecorder | null>(null);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setState('busy');
        try {
          const blob = new Blob(chunks, { type: mr.mimeType });
          const buf = new Uint8Array(await blob.arrayBuffer());
          let bin = '';
          for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
          const r = await post<{ text: string }>('/api/ai/transcribe', { audio: btoa(bin), mime: mr.mimeType });
          if (r.text) onText(r.text);
        } catch (e) {
          toast((e as Error).message, 'error');
        } finally {
          setState('idle');
        }
      };
      mr.start();
      rec.current = mr;
      setState('rec');
      setTimeout(() => mr.state === 'recording' && mr.stop(), 90_000);
    } catch {
      toast('Allow the microphone to speak instead of typing.', 'error');
    }
  };
  return (
    <button
      type="button"
      className={`btn${state === 'rec' ? ' primary' : ''}`}
      disabled={disabled || state === 'busy'}
      onClick={() => (state === 'rec' ? rec.current?.stop() : start())}
      title={state === 'rec' ? 'Stop' : 'Speak'}
    >
      {state === 'busy' ? <Loader2 className="spin" /> : state === 'rec' ? <Square /> : <Mic />}
      {state === 'rec' ? 'Stop' : state === 'busy' ? 'Listening…' : 'Speak'}
    </button>
  );
}
