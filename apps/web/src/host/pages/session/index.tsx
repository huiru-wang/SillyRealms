import {useParams} from 'react-router-dom';
import {StageHost} from '../../stage/index.js';
import {useSurface} from '../../controls/appearance/index.js';
export function SessionPage(){
  const {sessionId}=useParams();
  return <StageHost key={sessionId} {...useSurface()} sessionId={sessionId!}/>;
}
