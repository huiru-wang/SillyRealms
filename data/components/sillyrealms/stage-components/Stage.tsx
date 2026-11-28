import React from 'react';
import ReadingPane from './ReadingPane';
import WorldStory from './WorldStory';
import ActionSuggestions from './ActionSuggestions';
import CharacterSprites from './CharacterSprites';
export default function Stage() {
  return (
    <section style={{ height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <ReadingPane>
        <WorldStory />
        <ActionSuggestions />
      </ReadingPane>
      <CharacterSprites />
    </section>
  );
}
