import {useLayoutEffect, useRef, useState} from 'react';
import {useSRAgent, useSRPlugin, useSRSession} from '@sillyrealms/sdk';
import defaults from '../defaults.json';
import generationTools from './generation.js';

const generation = generationTools();
// Only a live main-thread completion can start work. The event can precede React's idle render.
export default function ComposerPredictions() {
  const session = useSRSession();
  const {events, latestRunId, runtimeConfig, offerComposerPrediction} = session;
  const {data} = useSRPlugin();
  const agent = useSRAgent();
  const source = generation.source(session);
  const [completion, setCompletion] = useState<{runId:string}|null>(null);
  const current = useRef(latestRunId);
  useLayoutEffect(() => { current.current = latestRunId; }, [latestRunId]);
  const last = useRef('');
  const cancel = useRef<(() => void) | null>(null);
  const disconnected = session.status === 'unknown';

  useLayoutEffect(() => {
    if (disconnected) return;
    return events.subscribe(['run.created','run.completed','run.stopped','message.deleted','world.updated'], event => {
      if ('threadId' in event.data && event.data.threadId !== 'main') return;
      if (event.event === 'run.created') current.current = event.data.runId;
      if (event.event === 'run.completed') {
        if (event.data.runId !== current.current) return;
        const {runId, tipEntryId, timestamp} = event.data;
        const key = JSON.stringify([runId, tipEntryId, timestamp]);
        if (key === last.current) return;
        last.current = key;
        cancel.current?.();
        setCompletion({runId});
      } else {
        cancel.current?.();
        setCompletion(null);
      }
    });
  }, [events, disconnected]);

  useLayoutEffect(() => {
    if (!completion) return;
    // Never replay a completion when a model is selected later or the session reconnects.
    setCompletion(null);
    const agentId = runtimeConfig?.agentId;
    if (completion.runId !== latestRunId || !source || !agentId) return;
    const request = new AbortController();
    const {signal} = request;
    let withdraw: (() => void) | undefined;
    function clear() {
      request.abort();
      withdraw?.();
    }
    cancel.current = clear;
    async function predict(inputAgentId:string) {
      const row = await data.get(defaults.predictionAddress);
      if (signal.aborted || row?.value?.enabled !== true) return;
      const input = row.value.prompt ?? defaults.predictionPrompt;
      const answer = await generation.generate(agent, inputAgentId, input, 256, signal);
      const text = generation.prediction(answer);
      if (!text || signal.aborted) return;
      const current = await data.get(defaults.predictionAddress);
      if (!signal.aborted && current?.value?.enabled === true && current.id === row.id && current.version === row.version)
        withdraw = offerComposerPrediction(text);
    }
    void predict(agentId).catch(() => { /* Predictions are optional and never block the composer. */ });
  }, [completion, latestRunId, source, runtimeConfig?.agentId, data, agent, offerComposerPrediction]);

  useLayoutEffect(() => () => {
    cancel.current?.();
    cancel.current = null;
  }, [source, events]);
  return null;
}
