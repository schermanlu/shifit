/* 食Fit · 决策中心逻辑模块（多玩法 / 场景联动主题 / 候选范围 / 趣味点评）
 * 纯逻辑，不操作 DOM。候选池由 index.html 按当前档案组装后传入（元素形如 {d,s,why}）。
 * 所有数据仅存本地 localStorage，不上传。
 */
const Decision = (function(){
  'use strict';

  /* ============ 场景决策主题：场景 key -> 专属决策皮肤 ============ */
  const THEMES = {
    '':        {name:'命运抉择',   emoji:'🎡', tag:'选择困难？交给运气',   color:'#FF6B35', grad:'linear-gradient(135deg,#FF8A5B,#FF6B35)', tip:'只在你档案允许的范围内抽取，放心转'},
    'fatloss': {name:'燃脂大转盘', emoji:'🔥', tag:'低卡又抗饿，转出好身材', color:'#FF6B35', grad:'linear-gradient(135deg,#FF9A5B,#FF5722)', tip:'减脂场景 · 优先低卡高蛋白'},
    'muscle':  {name:'增肌补给站', emoji:'💪', tag:'蛋白拉满，练完就开吃',   color:'#7B61FF', grad:'linear-gradient(135deg,#9B8AFF,#6C4CF0)', tip:'增肌场景 · 优先高蛋白足热量'},
    'lowcarb': {name:'稳糖抽签',   emoji:'🩸', tag:'低碳稳糖，转出好状态',   color:'#00A9A5', grad:'linear-gradient(135deg,#3DD6C4,#039A96)', tip:'控糖场景 · 优先低碳水'},
    'lowsalt': {name:'轻负担盲盒', emoji:'🫀', tag:'少盐少酱，清爽一餐',     color:'#2E90FA', grad:'linear-gradient(135deg,#69B1FF,#1570EF)', tip:'低钠场景 · 优先少盐清淡'},
    'budget':  {name:'省钱骰子',   emoji:'💰', tag:'好吃不贵，学生党福音',   color:'#F79009', grad:'linear-gradient(135deg,#FDB022,#DC6803)', tip:'省钱场景 · 优先低价高性价比'},
    'night':   {name:'深夜食堂',   emoji:'🌙', tag:'加班晚了，也要吃好点',   color:'#667085', grad:'linear-gradient(135deg,#98A2B3,#475467)', tip:'宵夜场景 · 晚间轻负担'},
    'weekend': {name:'周末轻断食', emoji:'🍃', tag:'给身体放个假',           color:'#12B76A', grad:'linear-gradient(135deg,#6CE9A6,#039855)', tip:'轻断食场景 · 蛋奶素清淡'},
    'training':{name:'能量补给轮', emoji:'🏃', tag:'训练日，能量要跟上',     color:'#E43636', grad:'linear-gradient(135deg,#FF6B6B,#D92D20)', tip:'运动日 · 高能量补给'}
  };
  function themeOf(scene){ return THEMES[scene] || THEMES['']; }
  function allThemes(){ return THEMES; }

  /* ============ 玩法定义 ============ */
  const GAMES = [
    {key:'wheel', name:'幸运转盘', emoji:'🎡', desc:'转动指针，看运气落在哪'},
    {key:'pk',    name:'二选一PK', emoji:'⚔️', desc:'两两对决，胜者晋级夺冠'},
    {key:'blind', name:'盲盒三选一', emoji:'🎁', desc:'翻开盲盒，惊喜揭晓'},
    {key:'dice',  name:'骰子速选', emoji:'🎲', desc:'掷个骰子，一秒定生死'}
  ];
  function games(){ return GAMES; }

  /* ============ 候选范围 ============ */
  const SCOPES = [
    {key:'match',   name:'智能推荐', desc:'按档案匹配的高分菜'},
    {key:'all',     name:'全部可吃', desc:'放宽到所有符合忌口的菜'},
    {key:'fav',     name:'我的收藏', desc:'只从收藏里挑'},
    {key:'takeout', name:'只要外卖', desc:'外卖池'},
    {key:'cook',    name:'只要自炊', desc:'快手菜池'}
  ];
  const SIZES = [6,8,10,12];
  function scopes(){ return SCOPES; }
  function sizes(){ return SIZES; }

  /* ============ 候选池处理 ============ */
  function shuffle(arr){
    const a=arr.slice();
    for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));const t=a[i];a[i]=a[j];a[j]=t;}
    return a;
  }
  /* 从已排序的候选组装决策池：size 截断，weighted 时按匹配度加权随机 */
  function buildPool(items,size,weighted){
    const src=(items||[]).slice(0,Math.max(4,size||8));
    if(src.length<2)return src;
    if(!weighted)return shuffle(src);
    // 加权洗牌：分数越高越容易靠前（轮盘赌式无放回抽取）
    const pool=src.slice(),out=[];
    while(pool.length){
      const total=pool.reduce((a,x)=>a+Math.max(1,(x.s||60)-30),0);
      let r=Math.random()*total,pick=0;
      for(let i=0;i<pool.length;i++){r-=Math.max(1,(pool[i].s||60)-30);if(r<=0){pick=i;break;}}
      out.push(pool.splice(pick,1)[0]);
    }
    return out;
  }

  /* ============ 玩法：二选一 PK 淘汰赛 ============ */
  /* 返回把 pool 两两配对的对阵数组 [[a,b],...]；奇数时最后一个轮空直接晋级 */
  function pairUp(pool){
    const a=shuffle(pool),pairs=[];
    for(let i=0;i<a.length;i+=2){ if(i+1<a.length)pairs.push([a[i],a[i+1]]); else pairs.push([a[i],null]); }
    return pairs;
  }
  /* 由胜者数组推进到下一轮对阵；剩 1 人时返回 {champion} */
  function pkNextRound(winners){
    const w=winners.filter(Boolean);
    if(w.length===1)return {champion:w[0]};
    return {pairs:pairUp(w)};
  }
  function totalRounds(n){ let r=0;while(n>1){r++;n=Math.ceil(n/2);}return r; }

  /* ============ 玩法：盲盒三选一 ============ */
  function blindPick(pool,n){
    return shuffle(pool).slice(0,Math.min(n||3,pool.length));
  }

  /* ============ 玩法：骰子速选 ============ */
  function diceRoll(pool){
    const face=1+Math.floor(Math.random()*6);
    const idx=pool.length?((face-1)%pool.length):0;
    return {face:face,dish:pool[idx]||null};
  }
  function diceFaces(n){ // 骰子点数对应的候选序号（1-6 循环映射到池）
    return Array.from({length:6},(_,i)=>i%Math.max(1,n));
  }

  /* ============ 玩法：转盘落点角度 ============ */
  /* 指针在顶部，idx 扇区中心需转到顶部；turns 为额外圈数 */
  function wheelTarget(idx,n,turns){
    const arc=360/n;
    return 360*(turns||5)+(360-idx*arc-arc/2);
  }

  /* ============ 趣味点评：结合菜品属性 + 场景 + 随机彩蛋 ============ */
  function luckLine(d,scene){
    if(!d)return '';
    const lines=[];
    if((d.kcal||999)<=420)lines.push('低卡轻负担，吃完没有罪恶感 ✨');
    if((d.p||0)>=30)lines.push('蛋白质拉满，今天也是自律的人 💪');
    if((d.price||999)<=25)lines.push('这个价格，钱包笑开了花 💰');
    if((d.spicy||0)>=3)lines.push(' spicy 警报🌶️ 胃好的勇士请冲');
    if((d.na||9999)<=500)lines.push('钠含量友好，清爽不水肿 🫀');
    if((d.tags||[]).some(t=>/经典|招牌|常见/.test(t)))lines.push('人气经典，闭眼点也不踩雷 👍');
    const byScene={
      fatloss:'低卡高蛋白，减脂期也能安心吃 🔥',
      muscle:'能量和蛋白都到位，练完就开吃 💪',
      lowcarb:'碳水友好，血糖不坐过山车 🩸',
      lowsalt:'清爽少盐，身体轻装上阵 🫀',
      budget:'好吃不贵，省钱也能吃很好 💰',
      night:'深夜来一份，慰藉加班的自己 🌙',
      weekend:'清淡一点，给肠胃放个假 🍃',
      training:'补给到位，下组还能再冲 🏃'
    };
    if(byScene[scene])lines.push(byScene[scene]);
    const fortune=['今日幸运指数 ⭐⭐⭐⭐','命中注定就是它了 🎯','手气爆棚，这顿稳了 🍀','命运之选，别犹豫了 ⚡'];
    lines.push(fortune[Math.floor(Math.random()*fortune.length)]);
    return shuffle(lines)[0];
  }
  /* 结果副标题：显示关键营养，随场景强调不同指标 */
  function resultMetrics(d,scene){
    const p=d.p||0,k=d.kcal||0,c=d.c||0,f=d.f||0;
    if(scene==='fatloss')return `仅 ${k} 千卡 · 蛋白 ${p}g · 脂肪 ${f}g`;
    if(scene==='muscle')return `蛋白 ${p}g · ${k} 千卡 · 足量补给`;
    if(scene==='lowcarb')return `碳水 ${c}g · 蛋白 ${p}g · 稳糖友好`;
    if(scene==='budget')return `¥${d.price} · ${k} 千卡 · 性价比之选`;
    return `${k} 千卡 · 蛋白 ${p}g · 碳水 ${c}g · 脂肪 ${f}g`;
  }

  return {
    THEMES:THEMES, GAMES:GAMES, SCOPES:SCOPES, SIZES:SIZES,
    themeOf:themeOf, allThemes:allThemes, games:games, scopes:scopes, sizes:sizes,
    shuffle:shuffle, buildPool:buildPool,
    pairUp:pairUp, pkNextRound:pkNextRound, totalRounds:totalRounds,
    blindPick:blindPick, diceRoll:diceRoll, diceFaces:diceFaces,
    wheelTarget:wheelTarget, luckLine:luckLine, resultMetrics:resultMetrics
  };
})();
