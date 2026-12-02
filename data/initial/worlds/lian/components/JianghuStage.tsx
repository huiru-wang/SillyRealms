import React from 'react';
import {useSRState} from '@sillyrealms/sdk';
import WorldStory from 'sillyrealms/stage-components/WorldStory';
import ReadingPane from 'sillyrealms/stage-components/ReadingPane';
import Handbook from './Handbook';
import FestivalClock from './FestivalClock';
import CharacterOpening from './CharacterOpening';

export default function JianghuStage() {
  const ready = useSRState('建角完成', {scope: 'session'});
  if (ready.error) return <p role="alert">{ready.error.message} <button onClick={ready.refresh}>重新读取</button></p>;
  if (typeof ready.value !== 'boolean') return <p role="status">正在读取本局人设…</p>;
  if (!ready.value) return <CharacterOpening/>;
  return <div className="jh-stage">
    <div className="jh-reading">
      <ReadingPane vnMode={false}><WorldStory/><FestivalClock/></ReadingPane>
    </div>
    <Handbook/>
  </div>;
}
