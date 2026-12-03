import type { Backend } from '@llmrouter/shared';
import type { ProtocolAdapter } from './adapter';
import { OpenAIAdapter } from './openai';
import { AnthropicAdapter } from './anthropic';
import { NativeAdapter } from './native';
import { GrpcAdapter } from './grpc';

const adapters = new Map<string, ProtocolAdapter>();
const openai = new OpenAIAdapter();
const anthropic = new AnthropicAdapter();
const native = new NativeAdapter();
const grpc = new GrpcAdapter();
adapters.set('openai', openai);
adapters.set('anthropic', anthropic);
adapters.set('native', native);
adapters.set('grpc', grpc);

export function getAdapter(protocol: string): ProtocolAdapter {
  return adapters.get(protocol) ?? native;
}

export function getAdapterForBackend(backend: Backend): ProtocolAdapter {
  return getAdapter(backend.protocol.toLowerCase());
}

export * from './adapter';

