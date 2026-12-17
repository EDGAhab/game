'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const canvas = $('canvas'), bar = $('toolbar'), sheet = $('sheet'), controls = $('controls');
  const queue = [], pointers = new Map();
  let touch = matchMedia('(pointer:coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(hover:hover)').matches);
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
    for (const id of [...pointers.keys()]) release(id);
    emit('clear');
  };
  function press(id,b) {
    if (pointers.get(id) === b) return;
    release(id);
    if (!b) return;
    if (![...pointers.values()].includes(b)) emit(b.dataset.act);
    pointers.set(id,b);
    b.classList.add('held');
  }
  controls.addEventListener('pointerdown', e => {
    const b=e.target.closest('[data-act]');
    if (!b || e.button!==0) return;
    e.preventDefault();
    b.setPointerCapture(e.pointerId);
    press(e.pointerId,b);
  });
  controls.addEventListener('pointermove',e=>{
    const b=pointers.get(e.pointerId);
    if (!b || !b.closest('#walk')) return;
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('#walk button');
    if (target) press(e.pointerId,target);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    controls.addEventListener(type,e=>release(e.pointerId));
  }
  function add(parent,label,action,style='') {
    const b=document.createElement('button');
    b.textContent=label;
    b.className=style;
    b.dataset.command=action;
    b.addEventListener('click',e=>{
      e.preventDefault();
      if (action==='options' || action==='toys') {clear();panel=action; draw();return;}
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
    document.body.dataset.screen=screen;
    const [,,tip,context,lesson,staff,room,muted,music,fx,still,slow,manual]=state;
    controls.hidden=screen!=='play'||!touch;
    $('tips').hidden=!touch;
    $('context').hidden=!context||tip==='重试';
    $('context').textContent=context==='execute'?'斩杀':'互动';
    $('context').dataset.act=context;
    $('retry').hidden=tip!=='重试';
    $('controls').querySelector('[data-act=attack] span').textContent=staff==='1'?'施法':'攻击';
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
    if (panel==='toys') {
      ['垂耳兔','腊肠犬','长颈鹿','灰绒蝠','蓝鸟','雏菊','玫瑰','卷毛狮','蜂后'].forEach((label,i)=>item(label,String(i+1)));
      if (screen==='album') item('全部','0');
    } else {
      const level=['100%','50%','关'];
      item(muted==='1'?'开启声音':'静音','mute');
      item('音乐 '+level[music],'music'); item('音效 '+level[fx],'fx');
      item('首领试炼','boss');item('大乱斗','wave');item('招式练习','practice');
      item('玩偶图鉴','gallery');item('重温开场','intro');item('预览结尾','ending');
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
    if (screen!=='ready'||starting) return;
    starting=true;
    canvas.focus({preventScroll:true});
    emit('begin');
  }
  window.Duole={
    get touchMode(){return touch;},
    take(){return queue.length?queue.splice(0).join(','):'';},
    render(value){
      state=value.split('|');
      if (screen!==state[0] || mode!==state[1]) {clear();panel='';}
      [screen,mode]=state;
      if (screen!=='ready') $('cover').hidden=true;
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
  document.addEventListener('visibilitychange',()=>{if (document.hidden) clear();});
  document.addEventListener('fullscreenchange',draw);
  document.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('wheel',e=>e.preventDefault(),{passive:false});
  draw();
  const fail=msg=>{
    $('fault').hidden=false;
    $('fault').querySelector('p').textContent=msg;
  };
  try {
    const missing=Engine.getMissingFeatures({threads:false});
    if (missing.length) {fail('当前浏览器无法启动游戏，请使用支持 WebGL 2 和 WebAssembly 的浏览器。');return;}
    const engine=new Engine(gameOptions);
    engine.startGame({canvas,onProgress:(current,total)=>{
      if (screen!=='load'||total<=0) return;
      const progress=Math.min(100,Math.floor(100*current/total));
      $('notice').textContent=progress<100?'正在进入梦境　'+progress+'%':'正在唤醒多乐…';
      $('loading').querySelector('progress').value=progress;
    }}).catch(err=>{console.error(err);fail('载入失败，请检查网络后再试。');});
  } catch(err) {console.error(err);fail('游戏未能启动，请重新载入。');}
})();
