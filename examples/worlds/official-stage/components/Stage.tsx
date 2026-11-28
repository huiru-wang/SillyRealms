import React from 'react';
import WorldStory from './WorldStory';
import ActionSuggestions from './ActionSuggestions';
import Portraits from './Portraits';
import StatePanel from './StatePanel';
export default function Stage() {
  return (
    <section style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <WorldStory />
      </div>
      <ActionSuggestions />
      <Portraits />
      <StatePanel />
    </section>
  );
}
