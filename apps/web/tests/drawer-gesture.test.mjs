import assert from 'node:assert/strict';
import test from 'node:test';
import {canStartDrawerDrag, DrawerDrag} from '../src/app/drawer-gesture.ts';

test('opening reserves the return edge and starts anywhere up through the midpoint',()=>{
  for (const x of [24,100,200]) assert.equal(canStartDrawerDrag(x,400,false),true);
  for (const x of [0,23,201,399]) assert.equal(canStartDrawerDrag(x,400,false),false);
  assert.equal(canStartDrawerDrag(320,400,true),true);
  assert.equal(canStartDrawerDrag(390,400,true),false);
});

const opening=()=>new DrawerDrag(60,100,0,0,280,false);
const closing=()=>new DrawerDrag(240,100,0,280,280,true);

test('a tap, vertical scroll or wrong initial direction leaves the drawer alone',()=>{
  assert.equal(opening().move(64,103,10),'pending');
  assert.equal(opening().move(77,118,20),'cancel');
  assert.equal(opening().move(42,100,20),'cancel');
  assert.equal(closing().move(251,100,20),'cancel');
});

test('drawer follows the finger in both directions, clamps at the ends and settles by distance after a pause',()=>{
  const drag=opening();
  assert.equal(drag.move(130,100,120),0.25);
  assert.equal(drag.move(200,99,200),0.5);
  assert.equal(drag.move(130,101,300),0.25);
  assert.equal(drag.release(130,500),false);
  const more=opening();
  assert.equal(more.move(450,100,200),1);
  assert.equal(more.release(230,800),true);
  const close=closing();
  assert.equal(close.move(212,100,150),0.9);
  assert.equal(close.release(212,500),true);
  assert.equal(close.move(-60,100,700),0);
  assert.equal(close.release(-60,900),false);
});

test('release uses recent velocity, in either direction, including reversal',()=>{
  const drag=opening();
  drag.move(80,100,20);
  assert.equal(drag.release(107,45),true);
  const close=closing();
  close.move(209,100,22);
  assert.equal(close.release(195,45),false);
  const reversed=opening();
  reversed.move(280,102,200);
  reversed.move(250,101,240);
  assert.equal(reversed.release(215,270),false);
  const small=opening();
  small.move(70,100,8);
  assert.equal(small.release(75,12),false);
});
