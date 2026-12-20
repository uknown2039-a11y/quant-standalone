export interface TtsSynthesizeOptions {
  text: string;
  voice: string;
  style?: string;
}

export interface TtsSynthesizeResult {
  buffer: Buffer;
  mimeType: string;
  durationSec: number;
  provider: string;
}

export interface TtsProvider {
  readonly id: string;
  readonly supportedVoices: string[];
  synthesize(options: TtsSynthesizeOptions): Promise<TtsSynthesizeResult>;
}
