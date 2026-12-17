// Exercise the public rules in the running host and its already mounted stage.
// Only the temporary browser profile changes. Nothing is submitted to the server.
export async function checkThemeScenes({origin,world,model,session,call,evaluate,until,shot}) {
  const css = [
    'body{--composer-material:solid;--radius-composer:7px}',
    '.sr-world-card,.sr-input,.sr-session-toolbar,.sr-world-content{border-radius:3px}',
    '[data-model-list] .sr-workspace-item[aria-current="page"]{border-radius:5px}',
    '[data-world-viewport] .sr-button[data-variant="tab"][aria-current="page"]{color:#987654}',
    '.sr-session-row[data-active="true"]{background-color:#235689}',
    '.sr-composer{background-color:rgba(255,255,255,.2)}',
  ].join('\n');
  const node = selector => 'document.querySelector('+JSON.stringify(selector)+')';
  async function go(path, selector) {
    await call('Page.navigate',{url:origin+path});
    await until(node(selector)+'?.getClientRects().length');
    await evaluate("import('/src/styles/load-themes.ts').then(m=>m.refreshThemes())");
  }
  async function theme(source) {
    await evaluate(`import('/src/styles/theme.ts').then(m=>m.applyTheme(m.builtinTheme('dark'),document.documentElement,${JSON.stringify(source)}))`);
  }
  async function expectStyle(selector,prop,value) {
    await until(node(selector)+' && getComputedStyle('+node(selector)+')['+JSON.stringify(prop)+']==='+JSON.stringify(value));
  }
  async function token(name) {
    return evaluate(`(() => {
      const style=document.createElement('span').style;
      style.color=getComputedStyle(document.documentElement).getPropertyValue('--${name}');
      return style.color;
    })()`);
  }
  async function hoverCurrent(selector) {
    const point=await evaluate(`(() => {
      const el=${node(selector)};
      el.scrollIntoView({block:'nearest'});
      const rect=el.getBoundingClientRect();
      return {x:rect.left+12,y:rect.top+rect.height/2};
    })()`);
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
    await until(node(selector)+'.matches(":hover")');
    await expectStyle(selector,'backgroundColor',await token('selection-bg'));
  }
  async function tab(back=false) {
    const event={key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:back?8:0};
    await call('Input.dispatchKeyEvent',{type:'rawKeyDown',...event});
    await call('Input.dispatchKeyEvent',{type:'keyUp',...event});
  }
  for (const width of [375,1280]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:width===375});
    await go('/worlds','.sr-world-card');
    await theme(css);
    await expectStyle('.sr-world-card','borderRadius','3px');
    await go('/worlds/'+encodeURIComponent(world.id),'.sr-world-content');
    await theme(css);
    await expectStyle('.sr-world-content','borderRadius','3px');
    await expectStyle('[data-world-section][aria-current=page]','color','rgb(152, 118, 84)');
    await until('getComputedStyle('+node('[data-world-section]:not([aria-current=page])')+').color!=="rgb(152, 118, 84)"');
    await shot('theme-world-'+width);

    await go('/models/'+encodeURIComponent(model.id),'[data-model-workspace]');
    await theme(css);
    if (width===1280) await expectStyle('[data-model-list] .sr-workspace-item[aria-current=page]','borderRadius','5px');
    await go('/settings','input[type=url]:enabled');
    const input = node('input[type=url]');
    const original = await evaluate(input+'.value');
    const write = value => evaluate('(()=>{const el='+input+';Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()');
    await write(original+'draft');
    await theme(css);
    await expectStyle('input[type=url]','borderRadius','3px');
    await theme(css.replaceAll('3px','6px'));
    await expectStyle('input[type=url]','borderRadius','6px');
    await until(input+'.value==='+JSON.stringify(original+'draft'));
    await shot('theme-settings-'+width);
    await write(original);
    await theme('');
    for (const mode of ['light','dark']) {
      const changeMode = () => evaluate(`import('/src/styles/theme.ts').then(m=>m.applyTheme(m.builtinTheme('${mode}')))`);
      if (width===1280) {
        await go('/models/'+encodeURIComponent(model.id),'[data-model-list] .sr-workspace-item[aria-current=page]');
        await changeMode();
        await hoverCurrent('aside nav a[aria-current=page]');
        const current='[data-model-list] .sr-workspace-item[aria-current=page]';
        await hoverCurrent(current);
        await until('getComputedStyle('+node(current)+').boxShadow.includes("inset")');
      }
      await go('/settings','input[type=url]:enabled');
      await changeMode();
      const field='input[type=url]';
      await evaluate(node(field)+'.focus()');
      // The proxy field is last when Save is disabled. Stay inside the page.
      await tab(true);
      await until('document.activeElement!=='+node(field));
      await tab();
      await until(node(field)+'.matches(":focus-visible")');
      await expectStyle(field,'outlineWidth','2px');
      await expectStyle(field,'outlineStyle','solid');
      await expectStyle(field,'outlineColor',await token('focus'));
      await shot('theme-focus-'+mode+'-'+width);
    }
  }
  if (!session) return;
  await go('/sessions/'+encodeURIComponent(session.id),'.sr-session-toolbar');
  await theme(css);
  await expectStyle('.sr-session-toolbar','borderRadius','3px');
  const folder = '[aria-expanded=false]';
  await until('!![...document.querySelectorAll("aside section button'+folder+'")].find(b=>b.textContent.startsWith('+JSON.stringify(session.worldName)+'))');
  await evaluate('[...document.querySelectorAll("aside section button'+folder+'")].find(b=>b.textContent.startsWith('+JSON.stringify(session.worldName)+')).click()');
  await expectStyle('.sr-session-row[data-active=true]','backgroundColor','rgb(35, 86, 137)');
  await until('!!'+node('.sr-session-row[data-active=true] a[aria-current=page]'));
  for (const mode of ['light','dark']) {
    await evaluate(`import('/src/styles/theme.ts').then(m=>m.applyTheme(m.builtinTheme('${mode}')))`);
    await hoverCurrent('.sr-session-row[data-active=true]');
    await expectStyle('.sr-session-row[data-active=true] > button','opacity','1');
  }
  await theme(css);
  await expectStyle('.sr-session-row[data-active=true]','backgroundColor','rgb(35, 86, 137)');
  await shot('theme-session');
  await until('!!'+node('iframe[src*="frame.html"]'));
  const tree = await call('Page.getFrameTree');
  const findStage = node => new URL(node.frame.url).pathname==='/frame.html' ? node.frame : node.childFrames?.map(findStage).find(Boolean);
  const stage = findStage(tree.frameTree);
  if (!stage) throw Error('Missing session stage');
  const {executionContextId} = await call('Page.createIsolatedWorld',{frameId:stage.id,worldName:'theme-scenes'});
  async function frameCheck(expression) {
    for(let i=0;i<100;i++){
      const r=await call('Runtime.evaluate',{expression,contextId:executionContextId,returnByValue:true});
      if(r.result.value) return;
      await new Promise(ok=>setTimeout(ok,100));
    }
    throw Error('Stage did not reach '+expression);
  }
  const composer = node('.sr-composer');
  await frameCheck(composer+' && getComputedStyle('+composer+').borderRadius==="7px" && getComputedStyle('+composer+').backdropFilter==="none"');
  await theme(css.replace('material:solid','material:glass'));
  await frameCheck('getComputedStyle('+composer+').backdropFilter.includes("blur(24px)")');
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]});
  await frameCheck('matchMedia("(prefers-reduced-transparency:reduce)").matches && getComputedStyle('+composer+').backdropFilter==="none" && getComputedStyle('+composer+').backgroundColor.startsWith("rgb(")');
  await call('Emulation.setEmulatedMedia',{features:[]});
  await frameCheck('getComputedStyle('+composer+').backdropFilter.includes("blur(24px)")');
  // Chromium supports both spellings. Force only the capability query to fail, using the shipped CSS body.
  await frameCheck(`(() => {
    const fallback = [...document.styleSheets].flatMap(sheet=>[...sheet.cssRules])
      .find(rule=>rule instanceof CSSSupportsRule && rule.conditionText.startsWith('not') && rule.conditionText.includes('backdrop-filter'));
    if (!fallback) return false;
    const style=document.createElement('style');
    style.textContent=fallback.cssText.replace(fallback.conditionText, 'not (sr-fixture-unsupported: 1)');
    document.head.append(style);
    try {
      const css=getComputedStyle(document.querySelector('.sr-composer'));
      return css.backgroundColor.startsWith('rgb(') && css.backdropFilter==='none';
    } finally {style.remove();}
  })()`);
  await theme('');
  await frameCheck('getComputedStyle('+composer+').borderRadius==="16px"');
}
