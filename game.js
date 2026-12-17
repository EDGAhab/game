'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const canvas = $('canvas'), bar = $('toolbar'), sheet = $('sheet'), controls = $('controls');
  // Godot keeps its 1152 × 648 design coordinates. Give WebGL the actual
  // pixel size of the letterboxed frame, including zoom and HiDPI screens.
  const frame = $('frame');
  const phone = matchMedia('(pointer:coarse)').matches ||
    (navigator.maxTouchPoints > 0 && !matchMedia('(hover:hover)').matches);
  const webkit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent);
  const stableBuffer = phone && webkit;
  const params=new URLSearchParams(location.search);
  // Pick one buffer for mobile WebKit before creating the GL context.
  // Resizing it during play can blank the canvas on WebKit. CSS, input
  // coordinates and the game's 1152x648 design space remain unchanged.
  const quality=params.get('quality');
  const phoneScreen=Math.min(window.screen.width,window.screen.height)<=560;
  const fixedWidth=quality==='hd' ? 1152 : quality==='fast' ? 768 : phoneScreen ? 864 : 1152;
  document.documentElement.classList.toggle('mobile-page',phone);
  document.body.classList.toggle('handheld',phone);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: fullscreen)').matches;
  const safariHelp = phone && /iPhone|iPod|iPad/.test(navigator.userAgent) && webkit && !installed && !document.fullscreenEnabled;
  const portrait = matchMedia('(orientation:portrait)');
  // During mobile WebKit rotations the media query can lag the window resize.
  const isPortrait = () => phone && window.innerHeight > window.innerWidth;
  let blocked = false;
  let playWidth = 1152;
  function sizeCanvas() {
    // A WebKit canvas can go transparent when reallocated between a comic
    // and gameplay. Keep one 16:9 buffer, including when booting in portrait.
    if (stableBuffer) {
      if (canvas.width!==fixedWidth) canvas.width=fixedWidth;
      if (canvas.height!==fixedWidth*9/16) canvas.height=fixedWidth*9/16;
      return;
    }
    const {width} = frame.getBoundingClientRect();
    if (!width) return;
    if (isPortrait()) return;
    const active = document.body.dataset.screen === 'play';
    const maxWidth = !phone ? 3840 : active ? playWidth : 1672;
    const w = Math.min(maxWidth, Math.max(1152, Math.round(width * window.devicePixelRatio)));
    const h = Math.round(w * 9 / 16);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }
  function watchDensity() {
    sizeCanvas();
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', watchDensity, {once:true});
  }
  watchDensity();
  new ResizeObserver(sizeCanvas).observe(frame);
  window.addEventListener('resize', sizeCanvas);
  const queue = [], pointers = new Map();
  const walk=$('walk'),ring=walk.querySelector('.stick-ring'),thumb=walk.querySelector('.stick-thumb');
  const directions=Object.fromEntries(Array.from(walk.querySelectorAll('[data-act]'),b=>[b.dataset.act,b]));
  let stick=null;
  let touch = phone;
  let screen = 'load', mode = '', state = [], panel = '', starting = false;
  const emit = name => queue.push(name);
  const release = id => {
    const b = pointers.get(id);
    if (!b) return;
    pointers.delete(id);
    if (![...pointers.values()].includes(b)) {
      b.classList.remove('held');
      emit('-' + b.dataset.act);
    }
  };
  const clear = () => {
    resetStick();
    for (const id of [...pointers.keys()]) release(id);
    emit('clear');
  };
  // Pointer events remain independent for movement + attack. Suppress the
  // browser's separate pinch gesture, including WebKit's legacy gesture events.
  const cancel = e => { if (e.cancelable) e.preventDefault(); };
  const multi = e => { if (e.touches.length > 1) cancel(e); };
  for (const type of ['touchstart','touchmove']) document.addEventListener(type,multi,{passive:false,capture:true});
  for (const type of ['gesturestart','gesturechange','gestureend']) document.addEventListener(type,cancel,{passive:false});
  const canLock = phone && typeof window.screen.orientation?.lock === 'function';
  async function lockLandscape() {
    if (!phone || installed) return;
    try {
      if (document.fullscreenEnabled && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen({navigationUI:'hide'});
      }
      if (canLock) await window.screen.orientation.lock('landscape');
    } catch {
      // Safari and embedded browsers may require a physical turn.
      $('landscape').hidden = true;
    }
  }
  $('landscape').hidden = !canLock;
  $('landscape').addEventListener('click',lockLandscape);
  function checkOrientation() {
    const stop = isPortrait();
    if (stop) {
      $('rotate').style.width = window.innerWidth + 'px';
      $('rotate').style.height = window.innerHeight + 'px';
    }
    if (blocked === stop) return;
    blocked = stop;
    queue.length = 0;
    if (screen==='ready') starting=false;
    clear();
    emit(stop ? 'portrait' : 'landscape');
    document.body.classList.toggle('rotated',stop);
    $('rotate').hidden = !stop;
    if (!stop) {
      sizeCanvas();
      canvas.focus({preventScroll:true});
    }
  }
  portrait.addEventListener('change',checkOrientation);
  window.addEventListener('resize',checkOrientation);
  window.visualViewport?.addEventListener('resize',checkOrientation);
  window.addEventListener('orientationchange',()=>requestAnimationFrame(checkOrientation));
  checkOrientation();
  function resume() {
    checkOrientation();
    if (!blocked) sizeCanvas();
  }
  window.addEventListener('pageshow',resume);
  window.addEventListener('focus',resume);

  // Pace Godot itself on ProMotion screens. Keep 120 Hz fixed physics.
  // A missed slot is never queued up as a second render on the same refresh.
  const frameMs=1000/60, levels=[1152,960,800];
  let due=0, runFrame, previous=0, since=0, frames=0, missed=0, relief=false;
  let index=0, bad=0, good=0, lastChange=0, lastCheck=0;
  // Use the same full-size frame throughout play. On 3x WebKit, select
  // the pixel-art filter before the first fight, not mid-swing.
  let fastBlit=stableBuffer && window.devicePixelRatio>=2.5;
  if (fastBlit) document.body.classList.add('fast-blit');
  function trimCompositing(fps) {
    if (!fastBlit && window.devicePixelRatio>=2 && (bad>=2 || fps<42)) {
      fastBlit=true;
      document.body.classList.add('fast-blit');
      bad=good=0;
    }
  }
  const meter=phone && params.get('fps')==='1'
    ? document.body.appendChild(document.createElement('output')) : null;
  if (meter) {meter.id='fps';meter.hidden=true;}
  function pace(now) {
    if (now-lastCheck>240) {
      lastCheck=now;
      if (blocked!==isPortrait()) checkOrientation();
    }
    if (now<due-1.5 && now-previous<14.5) {
      requestAnimationFrame(pace);
      return;
    }
    due=now+frameMs+Math.max(-frameMs*.5,Math.min(1.5,due ? due-now : 0));
    const active=screen==='play' && !blocked && !document.hidden;
    if (!active || !since || now-previous>500) {
      since=now; frames=missed=bad=good=0;
      if (meter && !meter.hidden) meter.hidden=true;
    } else {
      frames++;
      if (now-previous>22) missed++;
      if (now-since>=750) {
        const fps=frames*1000/(now-since);
        if (meter) {
          meter.textContent=Math.round(fps)+' FPS';
          meter.hidden=false;
        }
        bad=fps<53 || missed>frames*.18 ? bad+1 : 0;
        good=fps>57 && missed<frames*.07 ? good+1 : 0;
        if (bad>=1) relief=true;
        else if (good>=4) relief=false;
        // WebKit keeps the same WebGL context and bitmap across all scenes.
        if (stableBuffer) trimCompositing(fps);
        else {
          const next=bad>=3 ? Math.min(index+1,levels.length-1)
            : good>=14 && now-lastChange>30000 ? Math.max(0,index-1) : index;
          if (index!==next) {
            index=next;
            playWidth=levels[index];
            lastChange=now;
            bad=good=0;
            sizeCanvas();
          }
        }
        since=now; frames=missed=0;
      }
    }
    previous=now;
    runFrame(now);
  }
  function press(id,b) {
    if (pointers.get(id) === b) return;
    release(id);
    if (!b) return;
    if (![...pointers.values()].includes(b)) emit(b.dataset.act);
    pointers.set(id,b);
    b.classList.add('held');
  }
  // Appearance preferences are independent from the Godot save and hit areas.
  const padPrefs={
    size:{small:'小',normal:'中',large:'大'},
    tone:{light:'轻透',normal:'柔和',solid:'清晰'}
  };
  const prefKey='duole.controls.v1';
  try {
    const saved=JSON.parse(localStorage.getItem(prefKey));
    for (const [key,values] of Object.entries(padPrefs))
      if (Object.keys(values).includes(saved?.[key])) controls.dataset[key]=saved[key];
  } catch {} // A private tab may disable storage. Keep the defaults.
  function padSettings(panelList) {
    for (const [key,values] of Object.entries(padPrefs)) {
      const label=document.createElement('strong');
      label.textContent=key==='size'?'按键大小':'底色';
      panelList.append(label);
      for (const [value,title] of Object.entries(values)) {
        const b=document.createElement('button');
        b.textContent=title;
        b.dataset.choice=key;
        b.setAttribute('aria-pressed',String(value===(controls.dataset[key] || 'normal')));
        b.addEventListener('click',()=>{
          controls.dataset[key]=value;
          for (const sibling of panelList.querySelectorAll('[data-choice="'+key+'"]'))
            sibling.setAttribute('aria-pressed',String(sibling===b));
          try {localStorage.setItem(prefKey,JSON.stringify(controls.dataset));} catch {}
        });
        panelList.append(b);
      }
    }
  }
  // Resolve the stick into the same held directions and single down press
  // as the keyboard. Cache the geometry at touch start, not on every move.
  function steer(e) {
    const dx=e.clientX-stick.x, dy=e.clientY-stick.y;
    const ax=Math.abs(dx), distance=Math.hypot(dx,dy);
    const previous=pointers.get(stick.id);
    const r=stick.radius;
    let next=null;
    // A narrow cone and separate enter/leave thresholds keep a small
    // downward drift while running from dropping through a ledge.
    const down=previous===directions.down;
    if (dy>r*(down ? .28 : .44) && dy>ax*(down?1.05:1.55)) {
      next=directions.down;
    } else {
      const side=dx<0 ? directions.left : directions.right;
      if (ax>r*(previous===side ? .10 : .18) && ax>Math.abs(dy)*.35) next=side;
    }
    if ((previous || null)!==next) press(stick.id,next);
    const scale=distance>2 ? Math.min(1,stick.limit/distance) : 0;
    const x=Math.round(dx*scale), y=Math.round(dy*scale);
    if (stick.tx!==x || stick.ty!==y) {
      thumb.style.transform='translate3d('+x+'px,'+y+'px,0)';
      stick.tx=x;stick.ty=y;
    }
  }
  function resetStick() {
    if (!stick) return;
    release(stick.id);
    stick=null;
    walk.classList.remove('steering');
    thumb.style.removeProperty('transform');
  }
  window.addEventListener('resize',resetStick);
  controls.addEventListener('pointerdown',e=>{
    if (e.button!==0 || blocked || controls.hidden) return;
    if (walk.contains(e.target)) {
      e.preventDefault();
      if (stick) return;
      const rect=walk.getBoundingClientRect();
      const limit=ring.getBoundingClientRect().width*.28;
      walk.setPointerCapture(e.pointerId);
      stick={id:e.pointerId,x:rect.left+rect.width/2,y:rect.top+rect.height/2,radius:rect.width/2,limit};
      walk.classList.add('steering');
      steer(e);
      return;
    }
    const b=e.target.closest('[data-act]');
    if (!b) return;
    e.preventDefault();
    b.setPointerCapture(e.pointerId);
    press(e.pointerId,b);
  });
  walk.addEventListener('pointermove',e=>{
    if (stick?.id===e.pointerId) steer(e);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    controls.addEventListener(type,e=>{
      if (stick?.id===e.pointerId) resetStick();
      else release(e.pointerId);
    });
  }
  function add(parent,label,action,style='') {
    const b=document.createElement('button');
    b.textContent=label;
    b.className=style;
    b.dataset.command=action;
    b.addEventListener('click',e=>{
      e.preventDefault();
      if (action==='wide') {panel=action;draw();return;}
      if (action==='options' || action==='toys' || action==='pads') {clear();panel=action; draw();return;}
      if (action==='close') {panel='';canvas.focus({preventScroll:true});draw();return;}
      if (action==='full') {
        const full=document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
        full?.catch(()=>{});
        return;
      }
      clear();
      if (!['music','fx','mute'].includes(action)) panel='';
      canvas.focus({preventScroll:true});
      emit(action);
      draw();
    });
    parent.append(b);
  }
  function draw() {
    document.body.classList.toggle('touch',touch);
    if (document.body.dataset.screen!==screen) {
      document.body.dataset.screen=screen;
      if (phone) sizeCanvas();
    }
    const [,,tip,context,lesson,staff,room,muted,music,fx,still,slow,manual]=state;
    $('wide-help').hidden=!safariHelp || !['load','ready'].includes(screen) || !!panel;
    controls.hidden=screen!=='play'||!touch;
    $('context').hidden=!context||tip==='重试';
    $('context').textContent=context==='execute'?'斩杀':'互动';
    $('context').dataset.act=context;
    $('retry').hidden=tip!=='重试';
    const attack=controls.querySelector('[data-act=attack]');
    attack.classList.toggle('casting',staff==='1');
    attack.querySelector('span').textContent=staff==='1'?'施法':'攻击';
    attack.setAttribute('aria-label',staff==='1'?'施法':'攻击');
    const goals={向左:'left',向右:'right',切换:'change',翻滚:'roll',格挡:'guard',攻击:'attack',重试:'retry'};
    controls.querySelectorAll('button').forEach(b=>b.classList.toggle('goal',b.dataset.act===goals[tip]));
    bar.replaceChildren();
    bar.hidden=false;
    const tool=(...args)=>add(bar,...args);
    if (screen==='play' && touch) {
      tool('地图','map');
      if (mode==='practice') tool('换玩偶','toys');
      if (tip) tool('跳过教程','skip');
    } else if (screen==='map') {
      tool('继续','map','primary');
      tool('重试','retry');
      if (lesson==='1') tool('重玩教程','lesson');
      if (mode!=='adventure') tool('返回冒险',mode);
      if (touch) tool('按键','pads');
      tool('更多','options');
    } else if (screen==='album' && touch) {
      tool('玩偶','toys'); tool('换动作','next');
      tool(still==='1'?'播放':'暂停','pause');
      tool(slow==='1'?'原速':'半速','slow');
      tool('单帧','frame'); tool('收起','gallery','primary');
    } else if (screen==='result') {
      tool('重试','retry','primary'); tool('返回冒险',mode);
    } else if (touch && (screen==='comic'||screen==='last')) {
      tool('上一格','prev');
      if (screen==='last') {
        tool('回放','intro');
        if (mode==='preview') tool('退出','back');
      } else {
        tool(manual==='1'?'继续':'暂停','pause'); tool('下一格','next');
        tool('跳过漫画','back','primary');
        if (mode==='direct') tool('直接冒险','skip');
      }
    } else bar.hidden=true;
    sheet.hidden=!panel;
    if (!panel) {sheet.replaceChildren();return;}
    const h=document.createElement('h2');
    h.textContent=panel==='toys'?'挑一只玩偶':'冒险菜单';
    const list=document.createElement('div');
    list.className='list';
    sheet.replaceChildren(h,list);
    const item=(...args)=>add(list,...args);
    if (panel==='pads') {
      h.textContent='触屏按键';
      const guide=document.createElement('div');
      guide.className='key-guide';
      for (const key of $('fight').querySelectorAll('button:not(#context)')) {
        const entry=document.createElement('div');
        const icon=key.querySelector(key.classList.contains('casting')?'.staff':'svg');
        entry.append(icon.cloneNode(true),key.getAttribute('aria-label'));
        guide.append(entry);
      }
      list.before(guide);
      list.className='list pad-options';
      padSettings(list);
      const note=document.createElement('p');
      note.textContent='摇杆左右拨动可移动，向下拨可穿过平台。';
      sheet.append(note);
    } else if (panel==='wide') {
      h.textContent='在 iPhone 上横屏玩';
      list.className='instructions';
      for (const text of [
        '本次隐藏　点地址栏左边的页面菜单 → 更多 → 隐藏工具栏。',
        '每次全屏　点 Safari 的共享按钮 → 添加到主屏幕。若有“作为网页 App 打开”，请开启，再点“添加”。以后点桌面的爪印图标进入。'
      ]) {
        const p=document.createElement('p');
        p.textContent=text;
        list.append(p);
      }
    } else if (panel==='toys') {
      ['垂耳兔','腊肠犬','长颈鹿','灰绒蝠','蓝鸟','雏菊','玫瑰','卷毛狮','蜂后'].forEach((label,i)=>item(label,String(i+1)));
      if (screen==='album') item('全部','0');
    } else {
      const level=['100%','50%','关'];
      item(muted==='1'?'开启声音':'静音','mute');
      item('音乐 '+level[music],'music'); item('音效 '+level[fx],'fx');
      item('首领试炼','boss');item('大乱斗','wave');item('招式练习','practice');
      item('玩偶图鉴','gallery');item('重温开场','intro');item('预览结尾','ending');
      if (safariHelp) item('隐藏工具栏','wide');
      if (document.fullscreenEnabled) item(document.fullscreenElement?'退出全屏':'全屏','full');
      if (tip && screen==='map') item('跳过教程','skipLesson');
    }
    add(sheet,'收起','close','close');
  }
  function setTouch(value) {
    if (touch===value) return;
    clear(); touch=value; draw();
  }
  function begin(){
    if (screen!=='ready'||starting||blocked) return;
    if (phone && !document.fullscreenElement) lockLandscape();
    starting=true;
    canvas.focus({preventScroll:true});
    emit('begin');
  }
  $('wide-help').addEventListener('click',()=>{panel='wide';draw();});
  // The 2D renderer submits the same eight instancing flags for each batch.
  // Keep a shadow of the known state of this game's WebGL2 context only.
  // Vertex offsets, buffer uploads, draws and synchronization always go through.
  function cacheDrawState(gl) {
    if (!phone || !gl || gl.canvas!==canvas || typeof gl.bindVertexArray!=='function' ||
        params.get('glcache')==='0' || !Object.isExtensible(gl)) return;
    const native=name=>gl[name].bind(gl);
    const bindVA=native('bindVertexArray'), dropVA=native('deleteVertexArray');
    const enable=native('enableVertexAttribArray'), disable=native('disableVertexAttribArray');
    const divisor=native('vertexAttribDivisor'), program=native('useProgram');
    const bind=native('bindBuffer'), drop=native('deleteBuffer');
    const active=native('activeTexture'), texture=native('bindTexture'), remove=native('deleteTexture');
    const one=native('uniform1ui'), many=native('uniform1uiv'), link=native('linkProgram');
    const states=new WeakMap(), textures=[];
    let bound, attrs, current, arrayBuffer, unit=0, uniforms=new WeakMap();
    gl.bindVertexArray=vao=>{
      if (bound===vao) return;
      bindVA(vao);
      bound=vao;
      attrs=vao && states.get(vao);
      if (vao && !attrs) {
        attrs={enabled:0,known:0,instanced:0,divided:0};
        states.set(vao,attrs);
      }
    };
    gl.deleteVertexArray=vao=>{
      if (vao===bound) { bound=undefined; attrs=null; }
      states.delete(vao);
      dropVA(vao);
    };
    gl.enableVertexAttribArray=i=>{
      if (attrs && i<16) {
        const bit=1<<i;
        if (attrs.enabled&bit) return;
        attrs.known|=bit;
        attrs.enabled|=bit;
      }
      enable(i);
    };
    gl.disableVertexAttribArray=i=>{
      if (attrs && i<16) {
        const bit=1<<i;
        if ((attrs.known&bit) && !(attrs.enabled&bit)) return;
        attrs.known|=bit;
        attrs.enabled&=~bit;
      }
      disable(i);
    };
    gl.vertexAttribDivisor=(i,n)=>{
      if (attrs && i<16) {
        const bit=1<<i;
        if (n===0 || n===1) {
          if ((attrs.divided&bit) && !!(attrs.instanced&bit)===!!n) return;
          attrs.divided|=bit;
          attrs.instanced=(attrs.instanced&~bit)|(n<<i);
        } else attrs.divided&=~bit;
      }
      divisor(i,n);
    };
    gl.bindBuffer=(target,b)=>{
      if (target===gl.ARRAY_BUFFER) {
        if (b===arrayBuffer) return;
        arrayBuffer=b;
      }
      bind(target,b);
    };
    gl.deleteBuffer=b=>{if (b===arrayBuffer) arrayBuffer=undefined;drop(b);};
    gl.activeTexture=t=>{unit=t-gl.TEXTURE0;active(t);};
    gl.bindTexture=(target,tex)=>{
      if (target===gl.TEXTURE_2D) {
        if (textures[unit]===tex) return;
        textures[unit]=tex;
      }
      texture(target,tex);
    };
    gl.deleteTexture=tex=>{
      for (let i=0;i<textures.length;i++) if (textures[i]===tex) textures[i]=undefined;
      remove(tex);
    };
    gl.useProgram=p=>{if (current!==p) {program(p);current=p;}};
    gl.linkProgram=p=>{uniforms=new WeakMap();link(p);};
    gl.uniform1ui=(loc,v)=>{
      if (loc) {
        if (uniforms.get(loc)===v) return;
        uniforms.set(loc,v);
      }
      one(loc,v);
    };
    gl.uniform1uiv=(...args)=>{uniforms=new WeakMap();many(...args);};
    canvas.addEventListener('webglcontextrestored',()=>{
      // All previous handles are invalid after a context loss.
      bound=attrs=current=arrayBuffer=undefined;
      textures.length=unit=0;
      uniforms=new WeakMap();
    });
  }
  window.Duole={
    cacheDrawState,
    schedule(callback){ runFrame=callback; requestAnimationFrame(pace); },
    get relief(){return relief;},
    directCanvas: phone || webkit,
    mobile: phone,
    get touchMode(){return touch;},
    take(){return queue.length?queue.splice(0).join(','):'';},
    render(value){
      state=value.split('|');
      if (screen!==state[0] || mode!==state[1]) {
        clear();
        if (panel!=='wide' || state[0]!=='ready') panel='';
      }
      [screen,mode]=state;
      $('cover').hidden=screen!=='ready';
      draw();
    }
  };
  document.addEventListener('pointerdown',e=>{
    if (e.pointerType==='touch'||e.pointerType==='pen') setTouch(true);
    else if(e.target===canvas && e.pointerType==='mouse') setTouch(false);
  },true);
  canvas.addEventListener('click',begin);
  document.addEventListener('pointerdown',e=>{if (panel && !sheet.contains(e.target)) {panel='';draw();} },true);
  canvas.addEventListener('touchend',begin,{passive:true});
  window.addEventListener('keydown',e=>{
    if (blocked) {e.preventDefault();e.stopImmediatePropagation();return;}
    if (e.ctrlKey||e.metaKey||e.altKey) return;
    if (screen==='ready' && ['Enter','Space'].includes(e.code)) {begin(); e.preventDefault();return;}
    if (screen==='load') return;
    if (e.code==='Escape' && panel){panel='';canvas.focus({preventScroll:true});draw();e.stopImmediatePropagation();e.preventDefault();return;}
    if (e.code==='Tab' && (mode==='direct'||state[2])) e.preventDefault();
    if (/^F(1|2|4|5|6|7|8|9|10|11)$/.test(e.code)) e.preventDefault();
    if (e.code==='F11' && document.fullscreenEnabled){
      e.stopImmediatePropagation();
      if (!e.repeat) (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(()=>{});
      return;
    }
    if (/^Key|^Arrow|^Digit|^Shift|^Space$/.test(e.code)) setTouch(false);
  },true);
  window.addEventListener('blur',clear);
  window.addEventListener('pagehide',clear);
  window.addEventListener('orientationchange',clear);
  document.addEventListener('visibilitychange',()=>{if (document.hidden) clear();else resume();});
  document.addEventListener('fullscreenchange',draw);
  document.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('wheel',e=>e.preventDefault(),{passive:false});
  draw();
  const fail=msg=>{
    $('fault').hidden=false;
    $('fault').querySelector('p').textContent=msg;
  };
  canvas.addEventListener('webglcontextlost',()=>{
    clear();
    fail('游戏画面已中断，请重新载入。');
  });
  try {
    const missing=Engine.getMissingFeatures({threads:false});
    if (missing.length) {fail('当前浏览器无法启动游戏，请使用支持 WebGL 2 和 WebAssembly 的浏览器。');return;}
    // One URL and one engine. Fetch only the pack for this device. Version the
    // request independently of the path Godot opens inside its virtual FS.
    const pack = phone && gameOptions.fileSizes['mobile.pck'] ? 'mobile.pck' : 'index.pck';
    const url = pack + '?v=' + gameOptions.fileSizes[pack];
    gameOptions.fileSizes[url] = gameOptions.fileSizes[pack];
    const engine=new Engine({...gameOptions,canvas,args:['--main-pack',pack,...gameOptions.args],onProgress:(current,total)=>{
      if (screen!=='load'||total<=0) return;
      const progress=Math.min(100,Math.floor(100*current/total));
      $('notice').textContent=progress<100?'正在进入梦境　'+progress+'%':'正在唤醒多乐…';
      $('loading').querySelector('progress').value=progress;
    }});
    Promise.all([engine.init(gameOptions.executable),engine.preloadFile(url,pack)])
      .then(()=>engine.start()).catch(err=>{console.error(err);fail('载入失败，请检查网络后再试。');});
  } catch(err) {console.error(err);fail('游戏未能启动，请重新载入。');}
})();
