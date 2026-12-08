export type ModelFinishReason = 'stop' | 'length' | 'tool_calls' | 'deferred';
export type ModelStopReason = 'aborted' | 'provider_error' | 'context_window_exceeded' | 'invalid_output' | 'incomplete_output';
